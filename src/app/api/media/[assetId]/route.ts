import { eq,sql } from "drizzle-orm";
import { apiError, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { canConfigure } from "@/lib/auth/roles";
import { ensureAssetAvailable, leerAdjunto } from "@/server/whatsapp/media";
import { mediaResponseHeaders } from "@/server/whatsapp/media-headers";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ assetId: string }> };

/**
 * 008 — Sirve el binario de un adjunto desde el volumen local. Solo con
 * sesión y dentro de la organización (un asset ajeno responde 404: jamás se
 * filtra existencia entre tenants). Si el archivo aún no se descargó,
 * intenta on-demand contra Graph; si Meta ya lo expiró → 410.
 */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { assetId } = await ctx.params;
  if (!/^[\w.-]{1,64}$/.test(assetId)) {
    return apiError(422, "invalid", "assetId inválido");
  }

  const db = getDb();
  const rows = await db
    .select()
    .from(schema.mediaAsset)
    .where(
      scoped(
        schema.mediaAsset.organizationId,
        session.organizationId,
        eq(schema.mediaAsset.id, assetId),
        sql`(not exists(select 1 from message dm where dm.organization_id=${session.organizationId} and dm.media_asset_id=${assetId} and coalesce(dm.scope_kind,'commercial')<>'commercial') or exists(select 1 from message cm where cm.organization_id=${session.organizationId} and cm.media_asset_id=${assetId} and coalesce(cm.scope_kind,'commercial')='commercial'))`,
        sql`(${canConfigure(session.role)}::boolean or not exists(select 1 from comercial_comprobante r where r.organization_id=${session.organizationId} and r.asset_id=${assetId}))`
      )
    )
    .limit(1);
  let asset = rows[0];
  if (!asset) return apiError(404, "not_found", "Adjunto no encontrado");

  if (asset.kind === "location" || asset.kind === "contacts") {
    // Sin binario: el payload viaja en el DTO del mensaje.
    return apiError(404, "no_binary", "Este adjunto no tiene archivo");
  }

  if (asset.fetchStatus !== "available") {
    // On-demand: reintenta la descarga en el momento (pending o failed).
    asset = (await ensureAssetAvailable(session.organizationId, assetId)) ?? asset;
  }
  if (asset.fetchStatus !== "available" || !asset.storagePath) {
    return apiError(
      410,
      "gone",
      "El contenido ya no está disponible (expiró en WhatsApp antes de poder copiarse)"
    );
  }

  // Si el archivo se perdió del volumen, `leerAdjunto` lo vuelve a bajar de Meta.
  const leido = await leerAdjunto(session.organizationId, asset);
  if (!leido) {
    return apiError(
      410,
      "gone",
      "El archivo del adjunto ya no está en el volumen ni en WhatsApp"
    );
  }
  // #78: nosniff + CSP sandbox siempre; inline solo para lo previsualizable.
  return new Response(new Uint8Array(leido.data), {
    headers: mediaResponseHeaders(leido.asset, leido.data.byteLength),
  });
});
