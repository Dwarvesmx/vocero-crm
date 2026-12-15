import type { TransactionSql } from "postgres";
import { evidenciaGestion } from "./seguimiento";
import { ComercialError, type Comando } from "./contracts";

type Oferta = Extract<Comando,{action:"decision_ofrecer"}>;
type Respuesta = Extract<Comando,{action:"decision_responder"}>;
type Revocacion = Extract<Comando,{action:"decision_revocar_aviso"}>;
type Autorizacion = Extract<Comando,{action:"decision_autorizar_aviso"}>;
type Ambito = { org:string; hilo:string; contacto:string };

export async function leerDecisiones(sql:TransactionSql,a:Ambito) {
  return sql`select e.id as "decisionId",q.id as "consultaId",c.id as "cotizacionId",c.version,
    coalesce(q.data->>'proyecto',propuesta.nombre,e.data->>'proyecto') as proyecto,
    e.data->>'pregunta' as pregunta,e.data->>'operacion' as operacion,
    coalesce((e.data->'seguimientoGestion')='true'::jsonb,false) as "seguimientoGestion",salida.id as "mensajePreguntaId"
    from comercial_evento e left join comercial_evento q on q.organization_id=e.organization_id
      and q.id=e.data->>'consultaId' and q.action='consulta_interna'
      and q.data->>'conversationId'=${a.hilo} and q.data->>'contactoId'=${a.contacto}
    left join comercial_cotizacion c on c.organization_id=e.organization_id and c.id=e.data->>'cotizacionId'
      and c.conversation_id=${a.hilo} and c.contact_id=${a.contacto} and c.version::text=e.data->>'version'
    left join lateral (select p.data->>'proyecto' as nombre from comercial_evento p
      where p.organization_id=c.organization_id and p.cotizacion_id=c.id and p.action='preparar'
        and p.data->>'proyecto' is not null order by p.created_at desc,p.id desc limit 1) propuesta on true
    join zernio_whatsapp_outbox j on j.organization_id=e.organization_id and j.conversation_id=${a.hilo}
      and j.source_dispatch_id=e.data->>'dispatchId' and j.status='completado'
    join message salida on salida.organization_id=j.organization_id and salida.conversation_id=j.conversation_id
      and salida.id=j.message_id and salida.direction='out' and salida.ai_generated and salida.scope_kind='commercial'
      and salida.status in ('sent','delivered','read')
    where e.organization_id=${a.org} and e.action='decision_ofrecer' and e.data->>'conversationId'=${a.hilo}
      and e.data->>'contactoId'=${a.contacto}
      and ((e.data->>'operacion'='aviso_resolucion' and q.id is not null)
        or (e.data->>'operacion' in ('aviso_aprobacion','posponer_propuesta') and c.estado in ('pendiente','aprobada'))
        or (e.data->>'operacion'='retomar_propuesta' and c.estado='pospuesta')
        or (e.data->>'operacion'='seguimiento_gestion' and e.data->>'proyecto' is not null))
      and salida.created_at>=e.created_at and salida.created_at>clock_timestamp()-interval '24 hours'
      and right(rtrim(salida.text),length(e.data->>'pregunta'))=e.data->>'pregunta'
      and not exists(select 1 from message otra where otra.organization_id=salida.organization_id
        and otra.conversation_id=salida.conversation_id and otra.direction='out' and otra.scope_kind='commercial'
        and (otra.created_at,otra.id)>(salida.created_at,salida.id) and otra.status in ('sent','delivered','read'))
      and not exists(select 1 from comercial_evento r where r.organization_id=e.organization_id
        and r.action='decision_responder' and r.data->>'decisionId'=e.id)
      and not exists(select 1 from comercial_evento r where r.organization_id=e.organization_id
        and r.cotizacion_id=c.id and r.action='continuidad_propuesta' and r.created_at>=e.created_at)
    limit 2`;
}

async function consulta(sql:TransactionSql,a:Ambito,id:string) {
  const [q]=await sql`select id from comercial_evento where organization_id=${a.org} and id=${id}
    and action='consulta_interna' and data->>'conversationId'=${a.hilo} and data->>'contactoId'=${a.contacto}`;
  if(!q) throw new ComercialError("consulta_no_encontrada",404);
}

export async function cotizacionAviso(sql:TransactionSql,a:Ambito,id:string,version:number) {
  const [q]=await sql`select estado from comercial_cotizacion where organization_id=${a.org}
    and id=${id} and conversation_id=${a.hilo} and contact_id=${a.contacto} and version=${version}`;
  if(!q) throw new ComercialError("decision_no_vigente",422);
  return q;
}

export async function ofrecerDecision(sql:TransactionSql,a:Ambito,cmd:Oferta) {
  if(cmd.seguimientoGestion && cmd.operacion!=="aviso_aprobacion") throw new ComercialError("decision_sin_objeto",422);
  if(cmd.operacion==="seguimiento_gestion") {
    if(!cmd.proyecto || cmd.cotizacionId || cmd.version || cmd.consultaId) throw new ComercialError("decision_sin_objeto",422);
  } else if(cmd.proyecto) {
    throw new ComercialError("decision_sin_objeto",422);
  } else if(cmd.operacion==="aviso_resolucion") {
    if(!cmd.consultaId || cmd.cotizacionId || cmd.version) throw new ComercialError("decision_sin_objeto",422);
    await consulta(sql,a,cmd.consultaId);
  } else {
    if(!cmd.cotizacionId || !cmd.version || cmd.consultaId) throw new ComercialError("decision_sin_objeto",422);
    const propuesta=await cotizacionAviso(sql,a,cmd.cotizacionId,cmd.version);
    if((cmd.operacion==="retomar_propuesta" ? propuesta.estado!=="pospuesta" :
      !["pendiente","aprobada"].includes(propuesta.estado))) throw new ComercialError("decision_no_vigente",422);
  }
  const [despacho]=await sql`select id from dispatch where organization_id=${a.org} and conversation_id=${a.hilo}
    and id=${cmd.dispatchId} and scope_kind='commercial' and status in ('en_vuelo','entregado')`;
  if(!despacho) throw new ComercialError("despacho_no_acreditado",422);
  const [anterior]=await sql`select id from comercial_evento where organization_id=${a.org} and action='decision_ofrecer'
    and data->>'conversationId'=${a.hilo} and data->>'dispatchId'=${cmd.dispatchId}`;
  if(anterior) throw new ComercialError("decision_ya_ofrecida");
}

export async function origenDecision(sql:TransactionSql,a:Ambito,cmd:Pick<Respuesta,"dispatchId"|"mensajeOrigenId"|"evidencia">) {
  const [m]=await sql`select m.id,m.text,m.created_at,d.message_ids,rafaga.hasta,rafaga.antes from dispatch d join message m
    on m.organization_id=d.organization_id and m.conversation_id=d.conversation_id and m.id=${cmd.mensajeOrigenId}
    join conversation c on c.organization_id=m.organization_id and c.id=m.conversation_id
    join lateral (
      select string_agg(parte.text,E'\n' order by lista.n) filter(where lista.n<=origen.n) as hasta,
        string_agg(parte.text,E'\n' order by lista.n) filter(where lista.n<origen.n) as antes
      from jsonb_array_elements_text(d.message_ids) with ordinality origen(id,n)
      cross join jsonb_array_elements_text(d.message_ids) with ordinality lista(id,n)
      join message parte on parte.organization_id=m.organization_id and parte.conversation_id=m.conversation_id
        and parte.id=lista.id and parte.direction='in' and parte.scope_kind='commercial'
      where origen.id=m.id
    ) rafaga on true
    where d.organization_id=${a.org} and d.conversation_id=${a.hilo} and d.id=${cmd.dispatchId}
      and d.scope_kind='commercial' and d.status='entregado'
      and d.message_ids ? m.id and m.direction='in' and m.scope_kind='commercial'
      and m.created_at<=clock_timestamp() and c.contact_id=${a.contacto} and c.channel='whatsapp'
      and c.ai_enabled and c.handoff_at is null and c.handoff_pending_message_id is null`;
  const literal=(s:string)=>s.normalize("NFC").toLowerCase().replace(/\s+/gu," ").trim();
  const evidencia=literal(cmd.evidencia);
  if(!m?.text || (!literal(m.text).includes(evidencia) &&
    (!literal(m.hasta??"").includes(evidencia) || literal(m.antes??"").includes(evidencia))))
    throw new ComercialError("decision_sin_evidencia",422);
  return m;
}

export async function responderDecision(sql:TransactionSql,a:Ambito,cmd:Respuesta) {
  const m=await origenDecision(sql,a,cmd);
  const candidatas=await leerDecisiones(sql,a);
  const [objeto]=candidatas;
  if(candidatas.length!==1 || objeto?.decisionId!==cmd.decisionId)
    throw new ComercialError("decision_no_vigente",422);
  const [vinculo]=await sql`select 1 from message entrada join zernio_whatsapp_outbox j
      on j.organization_id=entrada.organization_id and j.conversation_id=entrada.conversation_id
      and j.message_id=${objeto.mensajePreguntaId} and j.status='completado'
    where entrada.organization_id=${a.org} and entrada.id=${m.id} and entrada.created_at>j.updated_at
      and not exists(select 1 from message otro where otro.organization_id=entrada.organization_id
        and otro.conversation_id=entrada.conversation_id and otro.scope_kind='commercial' and otro.direction='in'
        and otro.created_at>j.updated_at
        -- Una entrada futura nunca cancela por sí sola una autorización de
        -- aviso. El despachador espera su respuesta antes de enviar.
        and (${objeto.operacion} not in ('aviso_resolucion','aviso_aprobacion','seguimiento_gestion') or otro.created_at<=entrada.created_at)
        and not (${JSON.stringify(m.message_ids)}::jsonb ? otro.id))`;
  if(!vinculo) throw new ComercialError("decision_fuera_de_contexto",422);
  return objeto;
}

export async function comprobarObjetoAviso(sql:TransactionSql,a:Ambito,id:string,mensajeId:string) {
  const [anterior]=await sql`select data->>'consultaId' as id from comercial_evento where organization_id=${a.org}
    and data->>'conversationId'=${a.hilo} and (
      (action='consulta_seguimiento' and data->>'mensajeOrigenId'=${mensajeId} and data->>'consultaId' is distinct from ${id})
      or (action='solicitar_aprobacion' and data->>'mensajeAvisoId'=${mensajeId}))`;
  if(anterior) throw new ComercialError("evidencia_de_otra_consulta",422);
}

export async function autorizarAvisoDirecto(sql:TransactionSql,a:Ambito,cmd:Autorizacion) {
  if(!cmd.consultaId) throw new ComercialError("decision_sin_objeto",422);
  await consulta(sql,a,cmd.consultaId);
  await origenDecision(sql,a,cmd);
  await comprobarObjetoAviso(sql,a,cmd.consultaId,cmd.mensajeOrigenId);
  // Si el texto responde a una pregunta de aviso vigente, solo ese objeto puede
  // producir el permiso. El camino contextual conserva la pregunta de origen.
  if((await leerDecisiones(sql,a)).some(d=>["aviso_resolucion","aviso_aprobacion","seguimiento_gestion"].includes(d.operacion)))
    throw new ComercialError("usar_decision_ofrecida",422);
  const [existente]=await sql`select 1 from comercial_evento where organization_id=${a.org}
    and action='consulta_seguimiento' and data->>'conversationId'=${a.hilo}
    and data->>'consultaId'=${cmd.consultaId} and data->>'mensajeOrigenId'=${cmd.mensajeOrigenId}`;
  return !existente;
}

export async function revocarDecision(sql:TransactionSql,a:Ambito,cmd:Revocacion) {
  if(!cmd.consultaId) throw new ComercialError("decision_sin_objeto",422);
  await consulta(sql,a,cmd.consultaId);
  const m=await origenDecision(sql,a,cmd);
  const [previa]=await sql`select 1 from comercial_evento where organization_id=${a.org}
    and action='decision_revocar_aviso' and data->>'conversationId'=${a.hilo}
    and data->>'consultaId'=${cmd.consultaId} and data->>'mensajeOrigenId'=${cmd.mensajeOrigenId}`;
  if(previa) return false;
  const [permiso]=await sql`select 1 from comercial_evento s join message evidencia
     on evidencia.organization_id=s.organization_id and evidencia.id=s.data->>'mensajeOrigenId'
       and evidencia.conversation_id=${a.hilo} and evidencia.direction='in' and evidencia.scope_kind='commercial'
    where s.organization_id=${a.org} and s.action='consulta_seguimiento'
      and s.data->>'conversationId'=${a.hilo} and s.data->>'consultaId'=${cmd.consultaId}
      and evidencia.created_at<=${m.created_at}`;
  if(!permiso) {
    const [gestion]=await sql`select 1 from comercial_evento q join lateral (
      ${evidenciaGestion(sql,a.org,a.hilo,a.contacto,{proyecto:sql`(q.data->>'proyecto')`,consultaId:sql`q.id`})}
    ) g on g.evidencia_en<=${m.created_at}
      where q.organization_id=${a.org} and q.id=${cmd.consultaId} and q.action='consulta_interna'
        and q.data->>'conversationId'=${a.hilo} and q.data->>'contactoId'=${a.contacto} limit 1`;
    if(!gestion) throw new ComercialError("permiso_aviso_no_encontrado",422);
  }
  return true;
}
