import type { TransactionSql } from "postgres";

export async function hayColisionDeFolio(sql: TransactionSql, org: string, conversacion: string, id: string, folio: string) {
  const [otra] = await sql`select 1 from comercial_cotizacion
    where organization_id=${org} and conversation_id=${conversacion} and id<>${id}
      and lower(left(id,${folio.length}))=${folio} limit 1`;
  return Boolean(otra);
}

export async function folioVisible(sql: TransactionSql, org: string, conversacion: string, id: string) {
  const corto = id.slice(0, 6).toLowerCase();
  return await hayColisionDeFolio(sql, org, conversacion, id, corto) ? id.slice(0, 8).toLowerCase() : corto;
}
