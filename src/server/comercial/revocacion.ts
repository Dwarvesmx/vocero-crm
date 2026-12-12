import type { Sql, TransactionSql } from "postgres";

// Se aplica a avisos comerciales, nunca a respuestas al cliente ni a pagos.
// La evidencia es el mensaje entrante conservado, no el texto generado por Nea.
export function revocacionPosterior(sql:Sql | TransactionSql, consulta=false) {
  return sql`exists(select 1 from message posterior where posterior.organization_id=m.organization_id
    and posterior.conversation_id=m.conversation_id and posterior.direction='in'
    and posterior.scope_kind='commercial' and posterior.id<>m.id and posterior.created_at>=m.created_at
    and (posterior.text ~* ${"(no|nunca)[[:space:]]+(me[[:space:]]+)?((est[eé]n?[[:space:]]+)?(avis|notifi|envi|escrib|contact)|((est[eé]n?[[:space:]]+)?mand)[[:alpha:]]*[[:space:]]+(mensajes|avisos|whatsapp))"}
      ${consulta ? sql`or exists(select 1 from comercial_evento r where r.organization_id=m.organization_id
        and r.action='decision_revocar_aviso' and r.data->>'conversationId'=m.conversation_id
        and r.data->>'consultaId'=s.data->>'consultaId' and r.data->>'mensajeOrigenId'=posterior.id)` : sql``}))`;
}
