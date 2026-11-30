import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { readMediaFile } from "@/server/whatsapp/media";
import { firmaNotaValida, MAX_NOTA_BYTES } from "@/server/zernio/whatsapp-nota";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ archivo: string }> }) {
  const archivo = (await ctx.params).archivo;
  const id = archivo.endsWith(".ogg") ? archivo.slice(0, -4) : "";
  if (!firmaNotaValida(id, new URL(req.url).searchParams)) return new Response(null, { status: 404 });
  const [nota] = await getDb().select({ id: schema.mediaAsset.id, org: schema.mediaAsset.organizationId,
    size: schema.mediaAsset.fileSize }).from(schema.message).innerJoin(schema.mediaAsset, and(
    eq(schema.message.mediaAssetId, schema.mediaAsset.id), eq(schema.message.organizationId, schema.mediaAsset.organizationId),
  )).where(and(eq(schema.message.id, id), eq(schema.message.direction, "out"), eq(schema.message.aiGenerated, true),
    eq(schema.mediaAsset.mimeType, "audio/ogg"), eq(schema.mediaAsset.fetchStatus, "available"),
    sql`${schema.mediaAsset.payload}->'notaZernio'= 'true'::jsonb`)).limit(1);
  if (!nota?.size || nota.size > MAX_NOTA_BYTES) return new Response(null, { status: 404 });
  try {
    const data = await readMediaFile(nota.org, nota.id);
    if (data.length === nota.size) return new Response(new Uint8Array(data), {
      headers: { "content-type": "audio/ogg", "cache-control": "private, no-store", "x-content-type-options": "nosniff",
        "content-length": String(data.length) },
    });
  } catch { /* Archivo vencido o ausente. */ }
  return new Response(null, { status: 404 });
}
