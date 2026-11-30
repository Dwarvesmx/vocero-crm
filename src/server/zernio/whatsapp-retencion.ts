import { getSql } from "@/lib/db";
import { deleteMediaFile } from "@/server/whatsapp/media";

export function diasRetencionZernio(): number {
  const dias = Number(process.env.ZERNIO_NEA_MEDIA_RETENTION_DAYS ?? "7");
  return Number.isInteger(dias) && dias >= 1 && dias <= 30 ? dias : 7;
}

/** Conserva el mensaje y separa la retención de adjuntos de consulta de los comprobantes. */
export async function purgarAdjuntosZernio(ahora: Date): Promise<number> {
  const multimedia = process.env.ZERNIO_NEA_MEDIA_ENABLED === "true";
  const corte = new Date(ahora.getTime() - diasRetencionZernio() * 86_400_000);
  return getSql().begin(async sql => {
    const archivos = await sql<{id:string; organization_id:string}[]>`select id,organization_id from media_asset
      where storage_path is not null and (
        (${multimedia} and created_at < ${corte.toISOString()}::timestamp and payload->'multimediaZernio'='true'::jsonb)
        or (created_at < ${new Date(ahora.getTime() - 86_400_000).toISOString()}::timestamp and payload->'notaZernio'='true'::jsonb)
      )
      order by created_at limit 50 for update skip locked`;
    for (const archivo of archivos) {
      await deleteMediaFile(archivo.organization_id, archivo.id);
      await sql`update media_asset set storage_path=null, fetch_status='failed', fetch_error='retencion_vencida', updated_at=now()
        where organization_id=${archivo.organization_id} and id=${archivo.id}`;
    }
    return archivos.length;
  });
}
