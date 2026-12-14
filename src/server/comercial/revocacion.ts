import type { Sql, TransactionSql } from "postgres";

// Se aplica a avisos comerciales, nunca a respuestas al cliente ni a pagos.
// La evidencia es el mensaje entrante conservado, no el texto generado por Nea.
export function revocacionPosterior(sql:Sql | TransactionSql, consulta=false, permiso:"a"|"e"="a") {
  const a=sql(permiso);
  return sql`exists(select 1 from message posterior where posterior.organization_id=m.organization_id
    and posterior.conversation_id=m.conversation_id and posterior.direction='in'
    and posterior.scope_kind='commercial' and posterior.id<>m.id and posterior.created_at>=m.created_at
    and ((${consulta ? sql`not (s.data ? 'decisionId' or s.data ? 'declaracionDirecta')` : sql`not (${a}.data ? 'decisionContextual')`}
      and posterior.text ~* ${"(no|nunca)[[:space:]]+(me[[:space:]]+)?((est[eé]n?[[:space:]]+)?(avis|notifi|envi|escrib|contact)|((est[eé]n?[[:space:]]+)?mand)[[:alpha:]]*[[:space:]]+(mensajes|avisos|whatsapp))"})
      ${consulta ? sql`or exists(select 1 from comercial_evento r where r.organization_id=m.organization_id
        and r.action='decision_revocar_aviso' and r.data->>'conversationId'=m.conversation_id
        and r.data->>'consultaId'=s.data->>'consultaId' and r.data->>'mensajeOrigenId'=posterior.id)` :
        sql`or exists(select 1 from comercial_evento r where r.organization_id=m.organization_id
          and r.action='decision_revocar_aviso' and r.data->>'conversationId'=m.conversation_id
          and r.cotizacion_id=${a}.cotizacion_id
          and r.data->>'mensajeOrigenId'=posterior.id)`}))`;
}

// Valida el vínculo con la versión de origen. La versión que se entrega al
// cliente se valida por separado en el despachador.
export function procedenciaPermisoAprobacion(sql:Sql | TransactionSql, permiso:"a"|"e"="a") {
  const a=sql(permiso);
  return sql`exists(select 1 from comercial_version origen
    where origen.organization_id=${a}.organization_id and origen.cotizacion_id=${a}.cotizacion_id
      and origen.version::text=${a}.data->>'version'
      and (m.created_at>=origen.created_at or exists(select 1 from comercial_evento preparacion
        where preparacion.organization_id=origen.organization_id and preparacion.cotizacion_id=origen.cotizacion_id
          and preparacion.action='preparar' and preparacion.data->>'versionCreada'=origen.version::text
          and preparacion.data->>'mensajeOrigenId'=m.id)))`;
}
