import type { TransactionSql } from "postgres";
import { randomUUID } from "node:crypto";
import { getSql } from "@/lib/db";
import { ComercialError, type Actor, type Comando } from "./contracts";
import { evidenciaGestion, entradaPendienteDeAviso } from "./seguimiento";
import { programarNarrativaAviso } from "./narrativa-aviso";
import { revocacionPosterior } from "./revocacion";

type Resolver = Extract<Comando,{action:"consulta_resolver"}>;

export async function leerConsultas(sql:TransactionSql,org:string,hilo?:string) {
  return sql`select e.id, c.id as "conversationId",p.name as cliente,
    e.data->>'proyecto' as proyecto,e.data->>'tipo' as tipo,e.data->>'consulta' as consulta,
    to_char(e.created_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "creadaEn",
    to_char(greatest(transicion.created_at,aporte.created_at),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "actualizadaEn",transicion.responsable,
    transicion.respuesta,
    array(select a.data->>'ampliacion' from comercial_evento a
      where a.organization_id=e.organization_id and a.action='consulta_contexto'
        and a.data->>'conversationId'=c.id and a.data->>'consultaId'=e.id and a.data ? 'ampliacion'
      order by a.created_at desc,a.id desc limit 5) as ampliaciones,
    (coalesce(transicion.revision,0)+coalesce(aporte.revisiones,0))::int as revision,
    case when aporte.created_at>transicion.created_at then 'en_revision'
      when salida.id is not null then 'comunicada' else coalesce(transicion.estado,'pendiente') end as estado,
    coalesce(aporte.created_at>transicion.created_at,false) as "informacionNueva",
    (select count(distinct ids.id)::int from comercial_evento a
      cross join lateral jsonb_array_elements_text(a.data->'materiales') ids(id)
      where a.organization_id=e.organization_id and a.action='consulta_contexto'
        and a.data->>'conversationId'=c.id and a.data->>'consultaId'=e.id) as "materialesVinculados",
    salida.id as "mensajeSalidaId",presupuesto.valor as presupuesto,
    case when aviso.status='incierto' then 'incierto'
      else coalesce(avisoMensaje.status,aviso.status,transicion.aviso) end as "estadoAviso",
    case when avisoMensaje.status in ('sent','delivered','read') then null
      else coalesce(avisoMensaje.error,transicion.motivo) end as "motivoAviso",
    (gestion."gestionId" is not null or exists(select 1 from comercial_evento s where s.organization_id=e.organization_id
      and s.action='consulta_seguimiento' and s.data->>'conversationId'=c.id
      and s.data->>'consultaId'=e.id)) as "seguimientoSolicitado",
    (gestion."gestionId" is not null or exists(select 1 from comercial_evento s join message m on m.organization_id=s.organization_id
      and m.id=s.data->>'mensajeOrigenId' and m.conversation_id=c.id and m.direction='in' and m.scope_kind='commercial'
      where s.organization_id=e.organization_id and s.action='consulta_seguimiento'
        and s.data->>'conversationId'=c.id and s.data->>'consultaId'=e.id
        and (aporte.created_at is null or s.created_at>aporte.created_at)
        and not ${revocacionPosterior(sql,true)})) as "seguimientoVigente",
    exists(select 1 from comercial_evento v
      join comercial_cotizacion q on q.organization_id=v.organization_id and q.id=v.cotizacion_id
        and q.conversation_id=c.id and q.contact_id=p.id and q.aprobada_version=q.version
      where v.organization_id=e.organization_id and v.action='preparar'
        and v.data->>'consultaId'=e.id and (v.data->>'versionCreada')::int=q.version
        and q.estado in ('aprobada','aceptada')) as "precioAutorizado"
  from comercial_evento e
  join conversation c on c.organization_id=e.organization_id and c.id=e.data->>'conversationId'
  join contact p on p.organization_id=c.organization_id and p.id=c.contact_id and p.id=e.data->>'contactoId'
  left join lateral (
    select coalesce(data->>'estado','resuelta') as estado,data->>'respuesta' as respuesta,
      u.name as responsable,r.created_at,data->>'estadoAviso' as aviso,data->>'motivoAviso' as motivo,
      data->>'jobId' as job,
      count(*) over() as revision
    from comercial_evento r left join "user" u on 'admin:'||u.id=r.actor
    where r.organization_id=e.organization_id and r.action='consulta_resolver'
      and r.data->>'consultaId'=e.id and r.data->>'conversationId'=c.id
    order by r.created_at desc,r.id desc limit 1
  ) transicion on true
  left join lateral (
    select max(a.created_at) as created_at,count(*) as revisiones from comercial_evento a
    where a.organization_id=e.organization_id and a.action='consulta_contexto'
      and a.data->>'conversationId'=c.id and a.data->>'consultaId'=e.id and a.data->>'reanuda'='true'
  ) aporte on true
  left join lateral (${evidenciaGestion(sql,sql`e.organization_id`,sql`c.id`,sql`c.contact_id`,{
    proyecto:sql`(e.data->>'proyecto')`,consultaId:sql`e.id`,
  })} limit 1) gestion on true
  left join zernio_whatsapp_outbox aviso on aviso.organization_id=e.organization_id and aviso.id=transicion.job
  left join message avisoMensaje on avisoMensaje.organization_id=e.organization_id and avisoMensaje.id=aviso.message_id
  left join lateral (
    select m.id from message m where m.organization_id=e.organization_id and m.conversation_id=c.id
      and m.direction='out' and m.scope_kind='commercial' and m.ai_generated
      and m.status in ('sent','delivered','read') and m.created_at>=transicion.created_at
      and position(('Sobre «'||(e.data->>'proyecto')||'»: '||transicion.respuesta) in m.text)>0
    order by m.created_at,m.id limit 1
  ) salida on transicion.estado='resuelta'
  left join lateral (
    select dato->>'valor' as valor from comercial_evento memoria
    join message original on original.organization_id=memoria.organization_id and original.conversation_id=c.id
      and original.id=memoria.data->>'mensajeOrigenId'
    cross join lateral jsonb_array_elements(memoria.data->'datos') as lista(dato)
    where memoria.organization_id=e.organization_id and memoria.action='memoria'
      and memoria.data->>'conversationId'=c.id and memoria.data->>'contactoId'=p.id
      and lower(dato->>'proyecto')=lower(e.data->>'proyecto')
      and dato->>'campo'='presupuesto' and dato->>'clase'='hecho_cliente'
    order by original.created_at desc,memoria.created_at desc limit 1
  ) presupuesto on true
  where e.organization_id=${org} and e.action='consulta_interna' and not c.is_test
    and (${hilo??null}::text is null or c.id=${hilo??null})
  order by (coalesce(transicion.estado,'pendiente')='resuelta' and not coalesce(aporte.created_at>transicion.created_at,false)),
    greatest(e.created_at,aporte.created_at) desc,e.id desc
  limit ${hilo?12:60}`;
}

export async function estadoConsulta(sql:TransactionSql,actor:Actor,cmd:Resolver) {
  const [solicitud] = await sql`select id from comercial_evento where organization_id=${actor.organizationId}
    and id=${cmd.consultaId} and action='consulta_interna' and data->>'conversationId'=${cmd.conversationId}`;
  if(!solicitud) throw new ComercialError("no_encontrada",404);
  const [anterior] = await sql`select coalesce(data->>'estado','resuelta') as estado,created_at,count(*) over()::int as revision
    from comercial_evento where organization_id=${actor.organizationId} and action='consulta_resolver'
    and data->>'consultaId'=${cmd.consultaId} and data->>'conversationId'=${cmd.conversationId}
    order by created_at desc,id desc limit 1`;
  const estado=cmd.estado??"resuelta";
  const [aporte]=await sql`select max(created_at) as fecha,count(*)::int as revisiones from comercial_evento
    where organization_id=${actor.organizationId} and action='consulta_contexto' and data->>'reanuda'='true'
      and data->>'consultaId'=${cmd.consultaId} and data->>'conversationId'=${cmd.conversationId}`;
  const revision=(anterior?.revision??0)+(aporte?.revisiones??0);
  if(anterior?.estado==="resuelta" && !(aporte?.fecha && aporte.fecha>anterior.created_at))
    throw new ComercialError("consulta_ya_resuelta");
  if((cmd.revision??0)!==revision) throw new ComercialError("consulta_revision_desactualizada");
  if(estado!=="en_revision" && !cmd.respuesta) throw new ComercialError("falta_respuesta_interna",422);
  return {consultaId:cmd.consultaId,estado,revision:revision+1,
    resultadoNegocio:estado==="resuelta"?"consulta_resuelta":"consulta_actualizada"};
}
async function rutaResolucion(sql:TransactionSql,org:string,evento:string) {
  const [ruta]=await sql`select c.id as hilo,c.channel_thread_ref as thread,z.account_ref as cuenta,
    q.data->>'proyecto' as proyecto,r.data->>'respuesta' as respuesta,r.data->>'jobId' as job,
    case
      when c.id is null or c.channel<>'whatsapp' or c.is_test or not coalesce(z.enabled,false)
        or nullif(c.channel_thread_ref,'') is null then 'canal_no_disponible'
      when not c.ai_enabled or c.handoff_at is not null or c.handoff_pending_message_id is not null then 'atencion_humana'
      when ciclo.fecha>r.created_at or exists(select 1 from comercial_evento revision
        where revision.organization_id=r.organization_id and revision.action='consulta_resolver'
          and revision.data->>'consultaId'=q.id and revision.data->>'conversationId'=c.id
          and (revision.created_at,revision.id)>(r.created_at,r.id))
        then 'resolucion_no_vigente'
      when exists(select 1 from demo_session d where d.organization_id=c.organization_id
        and d.conversation_id=c.id and d.kind='external' and d.state='active')
        or exists(select 1 from demo_whatsapp_link l
          join demo_session d on d.organization_id=l.organization_id and d.id=l.external_session_id
          join demo_identity_route dr on dr.organization_id=l.organization_id and dr.channel='whatsapp' and dr.identity_lookup=l.phone_lookup
          where d.organization_id=c.organization_id and d.conversation_id=c.id and dr.mode<>'commercial') then 'ambito_no_comercial'
      when r.data->>'estado'='requiere_informacion' and gestion."gestionId" is null then 'consentimiento_no_acreditado'
      when gestion."gestionId" is null and not exists(select 1 from comercial_evento s
        join message m on m.organization_id=s.organization_id and m.id=s.data->>'mensajeOrigenId'
          and m.conversation_id=c.id and m.direction='in' and m.scope_kind='commercial'
        where s.organization_id=r.organization_id and s.action='consulta_seguimiento'
          and s.data->>'consultaId'=q.id and s.data->>'conversationId'=c.id
          and (ciclo.fecha is null or s.created_at>ciclo.fecha)
          and not ${revocacionPosterior(sql,true)})
        then case when exists(select 1 from comercial_evento s
          where s.organization_id=r.organization_id and s.action='consulta_seguimiento'
            and s.data->>'consultaId'=q.id and s.data->>'conversationId'=c.id
            and (ciclo.fecha is null or s.created_at>ciclo.fecha))
          then 'permiso_aviso_revocado' else 'consentimiento_no_acreditado' end
      when c.last_inbound_at is null or c.last_inbound_at<=clock_timestamp()-interval '24 hours'
        or c.last_inbound_at>clock_timestamp() then 'ventana_cerrada_sin_plantilla'
      when gestion."gestionId" is not null and ${entradaPendienteDeAviso(sql,sql`c.organization_id`,sql`c.id`,sql`gestion.evidencia_en`)}
        then 'decision_entrante_pendiente'
      when exists(select 1 from comercial_evento s
        join message m on m.organization_id=s.organization_id and m.conversation_id=c.id and m.id=s.data->>'mensajeOrigenId'
        join message nuevo on nuevo.organization_id=m.organization_id and nuevo.conversation_id=m.conversation_id
          and nuevo.direction='in' and nuevo.scope_kind='commercial' and nuevo.created_at>m.created_at
        where s.organization_id=r.organization_id and s.action='consulta_seguimiento'
          and s.data->>'consultaId'=q.id and s.data->>'operacion'='aviso_resolucion'
          and (ciclo.fecha is null or s.created_at>ciclo.fecha)
          and not ${revocacionPosterior(sql,true)}
          and not exists(select 1 from comercial_evento mas_reciente join message permiso
            on permiso.organization_id=mas_reciente.organization_id and permiso.id=mas_reciente.data->>'mensajeOrigenId'
            and permiso.conversation_id=m.conversation_id and permiso.direction='in' and permiso.scope_kind='commercial'
            where mas_reciente.organization_id=s.organization_id and mas_reciente.action='consulta_seguimiento'
              and mas_reciente.data->>'consultaId'=q.id and permiso.created_at>m.created_at)
          and not exists(select 1 from dispatch d join zernio_whatsapp_outbox respuesta
            on respuesta.organization_id=d.organization_id and respuesta.conversation_id=d.conversation_id
            and respuesta.source_dispatch_id=d.id and respuesta.status='completado'
            where d.organization_id=nuevo.organization_id
            and d.conversation_id=nuevo.conversation_id and d.scope_kind='commercial'
            and d.status='entregado' and d.message_ids ? nuevo.id))
        then 'decision_entrante_pendiente'
      when exists(select 1 from message m where m.organization_id=c.organization_id and m.conversation_id=c.id
        and m.direction='out' and m.scope_kind='commercial' and m.ai_generated and m.status in ('sent','delivered','read')
        and m.created_at>=r.created_at
        and position(('Sobre «'||(q.data->>'proyecto')||'»: '||(r.data->>'respuesta')) in m.text)>0)
        then 'resolucion_ya_comunicada'
    end as motivo
    from comercial_evento r
    join comercial_evento q on q.organization_id=r.organization_id and q.id=r.data->>'consultaId'
      and q.action='consulta_interna' and q.data->>'conversationId'=r.data->>'conversationId'
    left join conversation c on c.organization_id=q.organization_id and c.id=q.data->>'conversationId'
      and c.contact_id=q.data->>'contactoId'
    left join zernio_whatsapp_credentials z on z.organization_id=c.organization_id
    left join lateral (select max(a.created_at) as fecha from comercial_evento a
      where a.organization_id=q.organization_id and a.action='consulta_contexto'
        and a.data->>'consultaId'=q.id and a.data->>'conversationId'=c.id and a.data->>'reanuda'='true') ciclo on true
    left join lateral (${evidenciaGestion(sql,sql`q.organization_id`,sql`c.id`,sql`c.contact_id`,{
      proyecto:sql`(q.data->>'proyecto')`,consultaId:sql`q.id`,
    })} limit 1) gestion on true
    where r.organization_id=${org} and r.id=${evento} and r.action='consulta_resolver'
      and r.data->>'estado' in ('resuelta','requiere_informacion') and r.data ? 'estadoAviso'`;
  return ruta;
}

export async function prepararAvisosResolucion() {
  if (process.env.COMERCIAL_V1_ENABLED !== "true" || process.env.ZERNIO_WHATSAPP_ENABLED !== "true" ||
      process.env.ZERNIO_NEA_AUTO_ENABLED !== "true") return;
  await getSql().begin(async sql => {
    const eventos=await sql`select r.id,r.organization_id from comercial_evento r where r.action='consulta_resolver'
      and (r.data->>'estadoAviso'='pendiente' or (
        r.data->>'estadoAviso'='bloqueado' and r.data->>'motivoAviso'='ventana_cerrada_sin_plantilla'
        and r.data->>'jobId' is null and exists(select 1 from conversation c
          where c.organization_id=r.organization_id and c.id=r.data->>'conversationId'
          and c.last_inbound_at>clock_timestamp()-interval '24 hours' and c.last_inbound_at<=clock_timestamp())))
      order by r.created_at limit 20 for update of r skip locked`;
    for (const evento of eventos) {
      const ruta=await rutaResolucion(sql,evento.organization_id,evento.id);
      if (ruta?.motivo==="decision_entrante_pendiente") continue;
      if (!ruta || ruta.motivo) {
        await sql`update comercial_evento set data=data||${JSON.stringify({
          estadoAviso:"bloqueado",motivoAviso:ruta?.motivo??"resolucion_no_vigente",
        })}::jsonb where organization_id=${evento.organization_id} and id=${evento.id}`;
        continue;
      }
      const mensaje=randomUUID(),job=randomUUID();
      const texto=`Sobre «${ruta.proyecto}»: ${ruta.respuesta}\n\nSi te parece, podemos revisar juntos el siguiente paso.`;
      await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,scope_kind,ai_generated)
        values(${mensaje},${evento.organization_id},${ruta.hilo},'out','text',${texto},'pending','operator','commercial',true)`;
      await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status)
        values(${job},${evento.organization_id},${ruta.hilo},${mensaje},${ruta.cuenta},${ruta.thread},${"comercial-resolucion:"+evento.id},'pendiente')`;
      await sql`update comercial_evento set data=data||${JSON.stringify({estadoAviso:"encolado",motivoAviso:null,jobId:job})}::jsonb
        where organization_id=${evento.organization_id} and id=${evento.id}`;
      await programarNarrativaAviso(sql,{org:evento.organization_id,hilo:ruta.hilo,jobId:job,proyecto:ruta.proyecto,tipo:"resolucion"});
    }
  });
}
export async function motivoBloqueoResolucion(job:{id:string;organizationId:string;conversationId:string;requestKey:string;accountRef:string;threadRef:string}) {
  if (process.env.COMERCIAL_V1_ENABLED !== "true" || process.env.ZERNIO_WHATSAPP_ENABLED !== "true" ||
      process.env.ZERNIO_NEA_AUTO_ENABLED !== "true") return "emisor_desactivado";
  return getSql().begin(async sql => {
    const ruta=await rutaResolucion(sql,job.organizationId,job.requestKey.slice("comercial-resolucion:".length));
    if (!ruta || ruta.job!==job.id || ruta.hilo!==job.conversationId) return "resolucion_no_vigente";
    return ruta.motivo ?? (ruta.cuenta!==job.accountRef || ruta.thread!==job.threadRef ? "destinatario_no_vigente" : null);
  });
}
