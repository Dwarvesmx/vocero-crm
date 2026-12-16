import {and,desc,eq,gt,sql} from "drizzle-orm";
import {getDb,schema} from "@/lib/db";
import {commercialMessageScope} from "@/server/inbox/message-scope";
import { apiError } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { getCredentialsByOrg } from "@/server/whatsapp/credentials";
import { downloadGraphMedia, MediaFetchError, MEDIA_LIMITS, readMediaFile } from "@/server/whatsapp/media";
import { extraerTextoDocx } from "@/server/kb/extract";
import { diasRetencionZernio } from "@/server/zernio/whatsapp-retencion";
import { LIMITE_DOCUMENTO_COMERCIAL, LIMITE_AUDIO_WHATSAPP, LIMITE_IMAGEN_WHATSAPP } from "@/server/zernio/whatsapp-limites";

export const dynamic = "force-dynamic";

/**
 * 006 (amendment 002) — Descarga de un adjunto de Meta para el bot.
 * GET /api/bot/media/{mediaId} → binario + content-type.
 *
 * El token de WhatsApp NO sale del CRM: el bot pide aquí, jamás a Meta.
 * Flujo Graph delegado al helper compartido (008): src/server/whatsapp/media.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ mediaId: string }> }
) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }
  const { mediaId } = await ctx.params;
  const local = /^zernio\.(cv_[a-z0-9_-]{1,64})(?:\.(msg_[a-z0-9_-]{1,64}))?$/.exec(mediaId);
  if (local) {
    const scope = and(commercialMessageScope(), eq(schema.message.organizationId, organizationId),
      eq(schema.message.conversationId, local[1]!), eq(schema.message.direction, "in"),
      eq(schema.mediaAsset.fetchStatus, "available"),
      gt(schema.mediaAsset.createdAt, new Date(Date.now() - diasRetencionZernio() * 86_400_000)),
      sql`${schema.mediaAsset.payload}->'multimediaZernio' = 'true'::jsonb`);
    const join = and(eq(schema.message.mediaAssetId, schema.mediaAsset.id), eq(schema.mediaAsset.organizationId, organizationId));
    if (!local[2]) {
      const offset = Number(new URL(req.url).searchParams.get("offset") ?? 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > 2_147_483_647)
        return apiError(422, "invalid", "Paginación inválida.");
      const documentos = await getDb().select({ mensaje: schema.message.id, nombre: schema.mediaAsset.fileName })
        .from(schema.message).innerJoin(schema.mediaAsset, join)
        .where(and(scope, eq(schema.message.type, "document"),
          sql`${schema.mediaAsset.mimeType} in ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain', 'text/csv')`))
        .orderBy(desc(schema.mediaAsset.createdAt), desc(schema.message.id)).limit(7).offset(offset);
      return Response.json({ documentos: documentos.slice(0, 6).map(item => ({
        id: `zernio.${local[1]}.${item.mensaje}`, nombre: item.nombre,
      })), siguiente: documentos.length > 6 ? offset + 6 : null }, { headers: { "cache-control": "no-store" } });
    }
    const [asset] = await getDb().select({ id: schema.mediaAsset.id, mime: schema.mediaAsset.mimeType,
      name: schema.mediaAsset.fileName, size: schema.mediaAsset.fileSize, tipo: schema.message.type })
      .from(schema.message).innerJoin(schema.mediaAsset, join)
      .where(and(scope, eq(schema.message.id, local[2]))).limit(1);
    const limite = asset?.tipo === "audio" ? LIMITE_AUDIO_WHATSAPP :
      asset?.tipo === "image" ? LIMITE_IMAGEN_WHATSAPP : LIMITE_DOCUMENTO_COMERCIAL;
    if (!asset?.size || asset.size > limite) return apiError(404, "not_found", "Adjunto no disponible.");
    try {
      const data = await readMediaFile(organizationId, asset.id);
      if (data.length !== asset.size) return apiError(404, "not_found", "Adjunto no disponible.");
      if (asset.mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" && asset.name) {
        const texto = await extraerTextoDocx(asset.name, asset.mime, data, LIMITE_DOCUMENTO_COMERCIAL);
        return new Response(texto, {
          headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store",
            "x-content-type-options": "nosniff" },
        });
      }
      return new Response(new Uint8Array(data), { headers: {
        "content-type": asset.mime ?? "application/octet-stream", "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      } });
    } catch {
      return apiError(404, "not_found", "Adjunto no disponible.");
    }
  }
  const creds = await getCredentialsByOrg(organizationId);
  if (!creds) {
    return apiError(409, "no_connection", "WhatsApp no está conectado");
  }

  if (!/^[\w.-]{1,64}$/.test(mediaId)) {
    return apiError(422, "invalid", "mediaId inválido");
  }

  const [owned]=await getDb().select({tipo:schema.message.type}).from(schema.message).innerJoin(schema.mediaAsset,eq(schema.message.mediaAssetId,schema.mediaAsset.id)).where(and(commercialMessageScope(),eq(schema.message.organizationId,organizationId),eq(schema.mediaAsset.waMediaId,mediaId))).limit(1);
  if(!owned)return apiError(404,"not_found","Adjunto no disponible.");
  const graphLimit = owned.tipo === "document" ? MEDIA_LIMITS.document.maxBytes :
    owned.tipo === "image" ? MEDIA_LIMITS.image.maxBytes : MEDIA_LIMITS.audio.maxBytes;
  try {
    const { data, mimeType } = await downloadGraphMedia(
      creds.token,
      mediaId,
      graphLimit
    );
    return new Response(new Uint8Array(data), {
      headers: {
        "content-type": mimeType ?? "application/octet-stream",
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof MediaFetchError) {
      if (err.message.includes("límite")) {
        return apiError(413, "too_large", "El adjunto excede el límite de su tipo en WhatsApp");
      }
      return apiError(
        err.gone ? 404 : 502,
        "media_download_failed",
        err.message
      );
    }
    return apiError(502, "media_download_failed", "No se pudo descargar el adjunto");
  }
}
