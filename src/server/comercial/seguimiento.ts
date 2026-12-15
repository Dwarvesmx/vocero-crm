import { createHash, randomUUID } from "node:crypto";
import type { Fragment, Sql, TransactionSql } from "postgres";
import { getSql } from "@/lib/db";
import { franjaSeguimiento, HORA_SEGUIMIENTO_MS, seguimientoConfig } from "@/lib/seguimiento-comercial";
import { procedenciaPermisoAprobacion, revocacionPosterior } from "./revocacion";

export const AMBITO_SEGUIMIENTO = "commercial_followup";
const PREFIJO = "comercial-seguimiento:";

export async function programarSeguimiento(
  sql:TransactionSql,org:string,hilo:string,referencia:{cotizacionId:string}|{gestionId:string},mensajeId:string,desde?:string,
) {
  const [row]=await sql`select p.commercial_followup as config,c.contact_id,
    to_char(m.created_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as fecha
    from conversation c join agent_profile p on p.organization_id=c.organization_id
    join message m on m.organization_id=c.organization_id and m.conversation_id=c.id and m.id=${mensajeId}
    where c.organization_id=${org} and c.id=${hilo} and c.channel='whatsapp' and not c.is_test
      and m.direction='in' and m.scope_kind='commercial' and m.created_at<=clock_timestamp()
      and not exists(select 1 from message n where n.organization_id=m.organization_id and n.conversation_id=m.conversation_id
        and n.direction='in' and n.scope_kind='commercial' and (n.created_at,n.id)>(m.created_at,m.id))`;
  const config=seguimientoConfig.safeParse(row?.config);
  if(!row || !config.success || !config.data.habilitado) return 0;
  const base=Date.parse(row.fecha);
  let count=0;
  for(const [i,horas] of [config.data.primero,config.data.segundo].slice(0,config.data.maximo).entries()) {
    const hora=Math.max(base+horas*HORA_SEGUIMIENTO_MS,desde ? Date.parse(desde) : base);
    if(hora>=base+24*HORA_SEGUIMIENTO_MS) continue;
    const slot=i+1;
    // El cliente, el entrante y la franja identifican el episodio. Una
    // segunda cotización del mismo contacto no multiplica los envíos.
    const id="seg_"+createHash("sha256").update(JSON.stringify([org,row.contact_id,mensajeId,slot])).digest("hex");
    const [creada]=await sql`insert into dispatch(id,organization_id,conversation_id,scope_kind,snapshot,not_before,first_message_at,last_message_at,message_ids)
      values(${id},${org},${hilo},${AMBITO_SEGUIMIENTO},
        ${JSON.stringify({...referencia,mensajeId,slot,desde,soloPiloto:config.data.soloPiloto===true})}::jsonb,${new Date(hora).toISOString()},${new Date(base).toISOString()},${new Date(base).toISOString()},'[]'::jsonb)
      on conflict (id) do update set not_before=excluded.not_before,snapshot=excluded.snapshot
        where dispatch.status='pendiente' and dispatch.snapshot->>'cotizacionId' is not distinct from excluded.snapshot->>'cotizacionId'
          and dispatch.snapshot->>'gestionId' is not distinct from excluded.snapshot->>'gestionId'
          and excluded.snapshot->>'desde' is not null and excluded.not_before>dispatch.not_before
        returning id`;
    if(creada) count++;
  }
  return count;
}

export async function permisoSeguimiento(sql:TransactionSql,org:string,hilo:string,id:string) {
  const [permiso]=await sql`select 1 from comercial_evento a join message m on m.organization_id=a.organization_id
    and m.id=a.data->>'mensajeAvisoId' and m.conversation_id=${hilo}
    where a.organization_id=${org} and a.cotizacion_id=${id} and a.action='solicitar_aprobacion'
      and a.data->>'conversationId'=${hilo} and a.data->>'alcance'='gestion'
      and m.direction='in' and m.scope_kind='commercial'
      and ${procedenciaPermisoAprobacion(sql)} and not ${revocacionPosterior(sql)}`;
  return Boolean(permiso);
}

// La gestión es la decisión contextual ya acreditada. No crea una oportunidad,
// consulta ni cotización nueva. La referencia original no cambia de etapa.
export function evidenciaGestion(
  sql:Sql|TransactionSql,
  org:string|Fragment,hilo:string|Fragment,contacto:string|Fragment,
  alcance?:{proyecto:Fragment;cotizacionId?:Fragment;consultaId?:Fragment;historico?:boolean},
  id?:string,
) {
  return sql`select o.id as "gestionId",o.data->>'proyecto' as proyecto,m.created_at as evidencia_en
    from comercial_evento o join comercial_evento a on a.organization_id=o.organization_id
      and a.action='decision_responder' and a.data->>'decisionId'=o.id
      and a.data->>'resultadoNegocio'='gestion_seguimiento_autorizado' and a.data->>'conversationId'=${hilo}
    join message m on m.organization_id=o.organization_id and m.conversation_id=${hilo}
      and m.id=a.data->>'mensajeOrigenId' and m.direction='in' and m.scope_kind='commercial'
      and m.created_at<=clock_timestamp()
    where o.organization_id=${org} and o.action='decision_ofrecer' and o.data->>'operacion'='seguimiento_gestion'
      and o.data->>'conversationId'=${hilo} and o.data->>'contactoId'=${contacto}
      ${id ? sql`and o.id=${id}` : sql``}
      ${alcance ? sql`and o.data->>'proyecto'=${alcance.proyecto}` : sql``}
      ${alcance?.historico ? sql`` : sql`and not exists(select 1 from comercial_evento r join message retiro on retiro.organization_id=r.organization_id
        and retiro.conversation_id=m.conversation_id and retiro.id=r.data->>'mensajeOrigenId'
        and retiro.direction='in' and retiro.scope_kind='commercial' and retiro.created_at>=m.created_at
        where r.organization_id=o.organization_id and r.action='decision_revocar_aviso'
          and r.data->>'conversationId'=${hilo} and (r.data->>'gestionId'=o.id
          ${alcance?.cotizacionId ? sql`or r.cotizacion_id=${alcance.cotizacionId}` : sql``}
          ${alcance?.consultaId ? sql`or r.data->>'consultaId'=${alcance.consultaId}` : sql``}))`}
      ${alcance?.cotizacionId && !alcance.historico ? sql`and not exists(select 1 from comercial_evento pausa
        where pausa.organization_id=o.organization_id and pausa.cotizacion_id=${alcance.cotizacionId}
        and pausa.action='continuidad_propuesta' and pausa.data->>'operacion'='posponer'
        and pausa.created_at>=m.created_at)` : sql``}
    order by m.created_at desc,o.id desc`;
}

export async function permisosGestion(sql:TransactionSql,org:string,hilo:string,contacto:string,id?:string) {
  return sql`${evidenciaGestion(sql,org,hilo,contacto,undefined,id)} limit 20`;
}

/** Nombre del proyecto acreditado por el evento de creación de la propuesta. */
export function proyectoCotizacion(sql:Sql|TransactionSql,org:Fragment,cotizacion:Fragment) {
  return sql`(select preparacion.data->>'proyecto' from comercial_evento preparacion
    where preparacion.organization_id=${org} and preparacion.cotizacion_id=${cotizacion}
      and preparacion.action='preparar' and preparacion.data->>'proyecto' is not null
    order by preparacion.created_at desc,preparacion.id desc limit 1)`;
}

/** Reserva el aviso ante una entrada posterior que todavía puede cambiar el permiso. */
export function entradaPendienteDeAviso(sql:Sql|TransactionSql,org:Fragment,hilo:Fragment,desde:Fragment) {
  return sql`exists(select 1 from message nuevo where nuevo.organization_id=${org}
    and nuevo.conversation_id=${hilo} and nuevo.direction='in' and nuevo.scope_kind='commercial'
    and nuevo.created_at>${desde}
    and not exists(select 1 from dispatch d join zernio_whatsapp_outbox respuesta
      on respuesta.organization_id=d.organization_id and respuesta.conversation_id=d.conversation_id
      and respuesta.source_dispatch_id=d.id and respuesta.status='completado'
      where d.organization_id=nuevo.organization_id and d.conversation_id=nuevo.conversation_id
        and d.scope_kind='commercial' and d.status='entregado' and d.message_ids ? nuevo.id))`;
}

async function estadoGestion(sql:TransactionSql,org:string,hilo:string,contacto:string,proyecto:string) {
  const cotizaciones=await sql`select c.id,c.estado,c.version,c.aprobada_version,to_char(c.created_at,'YYYY-MM-DD HH24:MI:SS.US') as fecha,p.estado as pedido from comercial_cotizacion c
    join lateral (select e.data->>'proyecto' as proyecto from comercial_evento e
      where e.organization_id=c.organization_id and e.cotizacion_id=c.id and e.action='preparar'
        and e.data->>'proyecto' is not null order by e.created_at desc,e.id desc limit 1) e on true
    left join lateral (select p.estado from comercial_pedido p where p.organization_id=c.organization_id
      and p.cotizacion_id=c.id and p.version=c.version order by p.created_at desc limit 1) p on true
    where c.organization_id=${org} and c.conversation_id=${hilo} and c.contact_id=${contacto}
      and e.proyecto=${proyecto}
    order by c.created_at desc limit 2`;
  if(cotizaciones.length>1) return {etapa:"ambigua"};
  const [q]=cotizaciones;
  if(q?.estado==="pendiente") return {etapa:"administracion",cotizacionId:q.id};
  if(q && !["aprobada","aceptada"].includes(q.estado)) return {etapa:"detenida",cotizacionId:q.id};
  if(q?.estado==="aceptada") return {etapa:!q.pedido || q.pedido==="pendiente" ? "asistencia" : "detenida",cotizacionId:q.id};
  const [c]=await sql`select coalesce(r.estado,'pendiente') as estado,to_char(c.created_at,'YYYY-MM-DD HH24:MI:SS.US') as fecha from comercial_evento c
    left join lateral (select e.data->>'estado' as estado from comercial_evento e
      where e.organization_id=c.organization_id and e.data->>'consultaId'=c.id
        and e.action in ('consulta_resolver','consulta_contexto')
      order by e.created_at desc,e.id desc limit 1) r on true
    where c.organization_id=${org} and c.action='consulta_interna' and c.data->>'conversationId'=${hilo}
      and c.data->>'contactoId'=${contacto} and c.data->>'proyecto'=${proyecto}
    order by c.created_at desc,c.id desc limit 1`;
  if(q?.estado==="aprobada" && q.aprobada_version===q.version && (!c || String(q.fecha)>=String(c.fecha) || c.estado==="resuelta"))
    return {etapa:"propuesta",cotizacionId:q.id,version:q.version};
  return {etapa:c?.estado==="requiere_informacion"?"informacion":c && c.estado!=="resuelta"?"administracion":"asesoramiento"};
}

function horarioLocal(zona:string,horario:Record<string,{start:string;end:string}[]>) {
  const formato=new Intl.DateTimeFormat("en-US",{timeZone:zona,weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  return (fecha:Date)=>{
    const valores=Object.fromEntries(formato.formatToParts(fecha).map(x=>[x.type,x.value]));
    const hora=valores.hour+":"+valores.minute;
    return horario[valores.weekday?.toLowerCase()??""]?.some(x=>x.start<=hora && hora<x.end)===true;
  };
}

export async function evaluarSeguimiento(sql:TransactionSql,id:string,ahora=new Date()) {
  if(process.env.COMERCIAL_V1_ENABLED!=="true" || process.env.ZERNIO_WHATSAPP_ENABLED!=="true" ||
     process.env.ZERNIO_NEA_AUTO_ENABLED!=="true") return {motivo:"seguimiento_desactivado"};
  const [d]=await sql`select d.*,p.enabled as perfil,p.commercial_followup as config,c.channel,c.is_test,c.ai_enabled,c.handoff_at,
    c.handoff_pending_message_id,c.channel_thread_ref,c.contact_id,
    z.account_ref,z.enabled as canal,s.timezone,s.weekly_hours,q.estado as gestion,q.id as cotizacion_id,q.aprobada_version,q.version,
    to_char(m.created_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as ultimo,
    m.id as mensaje_id,
    exists(select 1 from dispatch activo where activo.organization_id=d.organization_id
      and activo.conversation_id=d.conversation_id and activo.scope_kind='commercial' and activo.status in ('pendiente','en_vuelo')) as ocupado,
    (exists(select 1 from demo_session demo where demo.organization_id=d.organization_id
      and demo.conversation_id=d.conversation_id and demo.kind='external' and demo.state='active')
     or exists(select 1 from demo_whatsapp_link l
      join demo_session demo on demo.organization_id=l.organization_id and demo.id=l.external_session_id
      join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
      where demo.organization_id=d.organization_id and demo.conversation_id=d.conversation_id and r.mode<>'commercial')) as demo,
    exists(select 1 from zernio_whatsapp_outbox aviso join message salida on salida.organization_id=aviso.organization_id
      and salida.id=aviso.message_id join conversation destino on destino.organization_id=aviso.organization_id
      and destino.id=aviso.conversation_id where aviso.organization_id=d.organization_id and destino.contact_id=c.contact_id
      and aviso.request_key<>${PREFIJO+id}
      and (aviso.request_key like 'comercial-aviso:%' or aviso.request_key like 'comercial-resolucion:%'
        or aviso.request_key like 'comercial-seguimiento:%' or aviso.request_key like 'comercial-pago:%')
      and (aviso.status in ('pendiente','procesando','retenido','incierto') or
        (aviso.status='completado' and aviso.updated_at>${new Date(ahora.getTime()-2*HORA_SEGUIMIENTO_MS).toISOString()}))) as aviso_reciente
    from dispatch d join conversation c on c.organization_id=d.organization_id and c.id=d.conversation_id
    left join agent_profile p on p.organization_id=c.organization_id
    left join zernio_whatsapp_credentials z on z.organization_id=c.organization_id
    left join calendar_settings s on s.organization_id=c.organization_id
    left join comercial_cotizacion q on q.organization_id=c.organization_id and q.conversation_id=c.id
      and q.contact_id=c.contact_id and q.id=d.snapshot->>'cotizacionId'
    left join lateral (select id,created_at from message e where e.organization_id=c.organization_id
      and e.direction='in' and e.scope_kind='commercial'
      and exists(select 1 from conversation h where h.organization_id=c.organization_id and h.id=e.conversation_id
        and h.contact_id=c.contact_id and h.channel='whatsapp' and not h.is_test)
      order by e.created_at desc,e.id desc limit 1) m on true
    where d.id=${id} and d.scope_kind=${AMBITO_SEGUIMIENTO}`;
  const config=seguimientoConfig.safeParse(d?.config);
  if(!d || !config.success || !config.data.habilitado || !d.perfil) return {motivo:"seguimiento_desactivado"};
  if(Boolean(d.snapshot.soloPiloto)!==Boolean(config.data.soloPiloto)) return {motivo:"alcance_de_piloto_modificado"};
  if(d.status==="descartado") return {motivo:"seguimiento_cancelado"};
  if(!d.canal || d.channel!=="whatsapp" || d.is_test || d.demo || !d.channel_thread_ref) return {motivo:"canal_no_disponible"};
  if(!d.ai_enabled || d.handoff_at || d.handoff_pending_message_id) return {motivo:"atencion_humana"};
  if(d.mensaje_id!==d.snapshot.mensajeId || d.ocupado) return {motivo:"episodio_superado"};
  const gestionId=d.snapshot.gestionId as string|undefined;
  let objetivo:{gestionId?:string;cotizacionId?:string;proyecto?:string;etapa:string;version?:number};
  if(gestionId) {
    const [permiso]=await permisosGestion(sql,d.organization_id,d.conversation_id,d.contact_id,gestionId);
    if(!permiso) return {motivo:"sin_permiso_de_seguimiento"};
    const estado=await estadoGestion(sql,d.organization_id,d.conversation_id,d.contact_id,permiso.proyecto);
    objetivo={gestionId,proyecto:permiso.proyecto,...estado};
  } else {
    if(d.gestion!=="aprobada" || d.aprobada_version!==d.version) return {motivo:"gestion_no_disponible"};
    if(!await permisoSeguimiento(sql,d.organization_id,d.conversation_id,d.cotizacion_id)) return {motivo:"sin_permiso_de_seguimiento"};
    objetivo={cotizacionId:d.cotizacion_id,etapa:"propuesta",version:d.version};
  }
  if(objetivo.etapa==="administracion") return {motivo:"accion_pendiente_de_modonext"};
  if(objetivo.etapa==="ambigua") return {motivo:"referencia_ambigua"};
  if(objetivo.etapa==="detenida") return {motivo:"gestion_no_disponible"};
  const inicio=new Date(d.ultimo);
  const vence=inicio.getTime()+24*HORA_SEGUIMIENTO_MS;
  const slot=d.snapshot.slot;
  if(ahora.getTime()>=vence) return {motivo:"ventana_cerrada_sin_plantilla"};
  if(slot>config.data.maximo || (slot===1 && franjaSeguimiento(ahora,inicio,config.data)===2)) return {motivo:"franja_superada"};
  const venceFranja=slot===1 && config.data.maximo===2 ? inicio.getTime()+config.data.segundo*HORA_SEGUIMIENTO_MS : vence;
  const nominal=inicio.getTime()+ (slot===1? config.data.primero:config.data.segundo)*HORA_SEGUIMIENTO_MS;
  const desde=Math.max(nominal,d.snapshot.desde?Date.parse(d.snapshot.desde):nominal);
  const abierto=horarioLocal(d.timezone??"America/Mexico_City",d.weekly_hours??{});
  if(ahora.getTime()<desde || !abierto(ahora)) {
    for(let t=Math.max(ahora.getTime()+60_000,desde);t<venceFranja;t+=60_000) {
      if(abierto(new Date(t))) return {motivo:"fuera_de_horario",reprogramar:new Date(t)};
    }
    return {motivo:"sin_horario_en_ventana"};
  }
  if(d.aviso_reciente) return {motivo:"contacto_reciente"};
  return {motivo:null,datos:d,vence:new Date(venceFranja),objetivo};
}

export async function guardarSeguimiento(
  sql:TransactionSql,org:string,hilo:string,id:string,texto:string|undefined,omision:string|undefined,
) {
  const [fila]=await sql`select status,snapshot from dispatch where id=${id} and organization_id=${org}
    and conversation_id=${hilo} and scope_kind=${AMBITO_SEGUIMIENTO} for update`;
  if(!fila || !["en_vuelo","entregado"].includes(fila.status)) return {resultadoNegocio:"seguimiento_no_vigente"};
  if(fila.snapshot.resultado) return {resultadoNegocio:fila.snapshot.resultado};
  const aviso=await evaluarSeguimiento(sql,id);
  const reserva=fila.snapshot.objetivoReserva;
  const objetivo=aviso.objetivo;
  const etapaModificada=reserva && objetivo && (
    reserva.etapa!==objetivo.etapa || reserva.cotizacionId!==objetivo.cotizacionId || reserva.version!==objetivo.version
  );
  const motivo=aviso.motivo??omision??(etapaModificada ? "etapa_modificada" : !texto?.trim() ? "sin_valor_para_cliente" : undefined);
  const resultado=motivo ? "seguimiento_omitido" : "seguimiento_encolado";
  if(!motivo && aviso.datos && texto) {
    const mensaje=randomUUID(),job=randomUUID(),d=aviso.datos;
    await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,ai_generated)
      values(${mensaje},${org},${hilo},'out','text',${texto},'pending','ai',true)`;
    await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status,source_dispatch_id)
      values(${job},${org},${hilo},${mensaje},${d.account_ref},${d.channel_thread_ref},${PREFIJO+id},'pendiente',${id})`;
  }
  await sql`update dispatch set snapshot=snapshot||${JSON.stringify({
    resultado,motivo:motivo??null,objetivoGenerado:motivo?null:aviso.objetivo,
  })}::jsonb where id=${id}`;
  return {resultadoNegocio:resultado,motivo};
}

export async function iniciarSeguimiento(job:{id:string;organizationId:string;conversationId:string;
  attempts:number;accountRef:string;threadRef:string;requestKey:string}) {
  return getSql().begin(async sql=>{
    // Consent and quote changes use the same organization lock. Pause and
    // channel changes use the control rows also locked by automatic replies.
    await sql`select id from organization where id=${job.organizationId} for update`;
    await sql`select id from conversation where organization_id=${job.organizationId} and id=${job.conversationId} for update`;
    await sql`select id from agent_profile where organization_id=${job.organizationId} for update`;
    await sql`select id from zernio_whatsapp_credentials where organization_id=${job.organizationId} for update`;
    const control=await evaluarSeguimiento(sql,job.requestKey.slice(PREFIJO.length));
    if(control.motivo || !control.datos) return {iniciado:false,motivo:control.motivo,reprogramar:control.reprogramar};
    const d=control.datos;
    const generado=d.snapshot.objetivoGenerado;
    const vigente=control.objetivo;
    if(!generado || !vigente || generado.etapa!==vigente.etapa || generado.cotizacionId!==vigente.cotizacionId ||
       generado.version!==vigente.version || generado.gestionId!==vigente.gestionId) {
      return {iniciado:false,motivo:"etapa_modificada"};
    }
    if(d.organization_id!==job.organizationId || d.conversation_id!==job.conversationId ||
       d.account_ref!==job.accountRef || d.channel_thread_ref!==job.threadRef) {
      return {iniciado:false,motivo:"destino_modificado"};
    }
    const [guardado]=await sql`update zernio_whatsapp_outbox set status='iniciado',updated_at=clock_timestamp()
      where id=${job.id} and organization_id=${job.organizationId} and leased_until>clock_timestamp()
        and status='procesando' and attempts=${job.attempts} returning id`;
    return {iniciado:Boolean(guardado),motivo:null};
  });
}
