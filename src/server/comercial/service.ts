import { createHash, randomUUID } from "node:crypto";
import { verificarPublicacion, type Delegacion } from "./delegacion";
import { identidad as servicioCodex } from "../operaciones/identidad";
import type { TransactionSql } from "postgres";
import { getSql } from "@/lib/db";
import { mxnACentavos } from "@/lib/mxn";
import { calcular, ComercialError, comandoSchema, enlaceSeguro, exigirAdmin, politicaRevisionDe, productoSchema, promocionVigente,
  type Actor, type Comando, type Producto, type Snapshot } from "./contracts";
import { preguntaDeAviso, respuestaAvisoEnContexto, autorizacionAvisoNatural, referenciaAvisoExplicita, objetoAvisoNatural, coincideObjetoAviso } from "./consentimiento";
import semilla from "./catalogo-v3.json";
import cambiosConciliacion from "./catalogo-conciliacion-v3.json";
import { previsualizarCatalogo } from "./catalogo-preview";
import { coincideAceptacionComercial, interpretarAceptacion } from "./aceptacion";
import { ejecutarClip } from "./clip/cobro";
import { idPedidoPilotoClip } from "./clip/pedido-piloto";
import { metodosClipVerificados, organizacionClip } from "./clip/cliente";
import { alcanceCobro, cobrosGenerales, aceptacionConPreferencia, importeDefinitivo, metodosPagoDisponibles, metodosPagoAutorizados, organizacionMetodosPago } from "./metodos-pago";
import { conciliarSpei } from "./spei";
import { confirmaPreparacion } from "./intencion-cotizacion";
import { folioVisible, hayColisionDeFolio } from "./folio";
import { guardarMemoria, leerEcp } from "./ecp";
import { registrarAltaAdministrativa } from "./pendientes-admin";
import { estadoConsulta, leerConsultas } from "./consultas";
import { requiereVersionAlRetomar, verificarContinuidad } from "./continuidad";
import { procedenciaPermisoAprobacion, revocacionPosterior } from "./revocacion";
import { autorizarAvisoDirecto, comprobarObjetoAviso, cotizacionAviso, leerDecisiones, ofrecerDecision, origenDecision, responderDecision, revocarDecision } from "./decisiones";
import { publish } from "@/server/events/bus";
import { canConfigure } from "@/lib/auth/roles";
import { contextoNarrativaAviso, guardarNarrativaAviso } from "./narrativa-aviso";
import { evidenciaGestion, proyectoCotizacion, evaluarSeguimiento, guardarSeguimiento, permisoSeguimiento, permisosGestion, programarSeguimiento } from "./seguimiento";

export const comercialEnabled = () => process.env.COMERCIAL_V1_ENABLED === "true";
function habilitado() { if (!comercialEnabled()) throw new ComercialError("no_disponible",404); }
function identidad(actor: Actor) { return actor.userId ? `admin:${actor.userId}` : `bot:${actor.conversationId}`; }
function palabrasProyecto(texto: string): string[] {
  return texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").match(/[a-z0-9]+/gu) ?? [];
}
function objetoConsulta(texto: string) {
  const genericas = new Set("cliente pregunta pide confirmar equipo evaluar evaluacion saber puede pueden posibilidad alcance condiciones consulta cotizacion taller sistema existente informacion solo por ahora revisar viabilidad servicio solicita sobre".split(" "));
  return new Set(palabrasProyecto(texto).filter(p=>p.length>=5 && !genericas.has(p)).map(p=>p.startsWith("integra")?"integracion":p));
}

function objetoEquivalente(a:string,b:string,entrada:string) {
  const izquierda=objetoConsulta(a), derecha=objetoConsulta(b), evidencia=objetoConsulta(entrada);
  const objetoComun=[...izquierda].filter(p=>derecha.has(p));
  const compartidas=objetoComun.filter(p=>evidencia.has(p));
  const accion = new Set(["integracion","migracion","automatizacion","publicidad","instalacion","personalizacion"]);
  return (objetoComun.length>=3 && compartidas.length>=2 && compartidas.some(p=>accion.has(p)))
    || (compartidas.length>=2 && compartidas.length>=Math.min(izquierda.size,derecha.size)*0.6);
}
async function contexto(sql: TransactionSql, actor: Actor, conversationId: string) {
  if (!actor.userId && (actor.role !== "bot" || actor.conversationId !== conversationId)) throw new ComercialError("sin_permiso",403);
  const [c] = await sql`select c.id,c.contact_id,c.channel,c.channel_thread_ref,p.name as contacto_nombre from conversation c join contact p on p.id=c.contact_id and p.organization_id=c.organization_id
    where c.organization_id=${actor.organizationId} and c.id=${conversationId} and c.is_test=false
      and not exists(select 1 from demo_session s where s.organization_id=c.organization_id and s.conversation_id=c.id and s.kind='external' and s.state='active')`;
  if (!c) throw new ComercialError("conversacion_no_disponible",404);
  return c;
}
export async function leerFichas(organizationId:string) {
  habilitado();
  return getSql().begin(async sql => {
    await sql`set transaction isolation level repeatable read, read only`;
    const productos = await catalogo(sql, organizationId);
    const fichas = await sql`select producto_id, revision, data, publicada_at from comercial_ficha_revision
      where organization_id=${organizationId} order by producto_id, revision desc`;
    return {productos, fichas};
  });
}
async function catalogo(sql: TransactionSql, org: string) {
  const rows = await sql`select c.data,f.revision,f.ficha from comercial_catalogo c
    left join lateral (
      select revision,data->'ficha' as ficha from comercial_ficha_revision
      where organization_id=c.organization_id and producto_id=c.id and publicada_at is not null
      order by revision desc limit 1
    ) f on true where c.organization_id=${org} order by c.id`;
  return rows.map(r => productoSchema.parse(r.ficha ? {...r.data, ficha:{...r.ficha, version:r.revision}} : r.data));
}
async function consentimiento(sql: TransactionSql, org:string, quote:string, version:number) {
  const [e]=await sql`select e.data,m.id as mensaje from comercial_evento e
    join comercial_cotizacion q on q.organization_id=e.organization_id and q.id=e.cotizacion_id
    join comercial_version v on v.organization_id=q.organization_id and v.cotizacion_id=q.id and v.version=${version}
    left join message m on m.organization_id=e.organization_id and m.id=e.data->>'mensajeAvisoId' and m.conversation_id=q.conversation_id
      and m.direction='in' and m.scope_kind='commercial' and m.created_at<=clock_timestamp()
      and ${procedenciaPermisoAprobacion(sql,"e")}
      and not ${revocacionPosterior(sql,false,"e")}
    where e.organization_id=${org} and e.cotizacion_id=${quote} and e.action='solicitar_aprobacion'
    and exists(select 1 from comercial_version fuente where fuente.organization_id=e.organization_id
      and fuente.cotizacion_id=e.cotizacion_id and fuente.version::text=e.data->>'version'
      and fuente.version<=v.version)
    and e.data->>'conversationId'=q.conversation_id
    and not exists(select 1 from comercial_evento pausa where pausa.organization_id=e.organization_id
      and pausa.cotizacion_id=e.cotizacion_id and pausa.action='continuidad_propuesta'
      and pausa.data->>'operacion'='posponer' and pausa.created_at>=coalesce(m.created_at,e.created_at))
    order by (m.id is not null) desc,(e.data->>'version'=v.version::text) desc,e.created_at desc limit 1`;
  if(e?.mensaje) return {registrado:true,preguntaPendiente:false};
  const [gestion]=await sql`select g."gestionId" from comercial_cotizacion q
    join lateral (${evidenciaGestion(sql,sql`q.organization_id`,sql`q.conversation_id`,sql`q.contact_id`,{
      proyecto:proyectoCotizacion(sql,sql`q.organization_id`,sql`q.id`),cotizacionId:sql`q.id`,
    })} limit 1) g on true where q.organization_id=${org} and q.id=${quote}`;
  return {registrado:Boolean(gestion),preguntaPendiente:!gestion && e?.data?.version===version&&!e.mensaje};
}
async function estadoCotizacion(sql:TransactionSql,org:string,q:Record<string,unknown>) {
  const [v]=await sql`select snapshot from comercial_version where organization_id=${org} and cotizacion_id=${String(q.id)} and version=${Number(q.version)}`;
  return {cotizacionId:String(q.id),negociacionId:String(q.id),version:Number(q.version),estado:String(q.estado),snapshot:v!.snapshot,
    folio:await folioVisible(sql,org,String(q.conversation_id),String(q.id)),
    consentimiento:await consentimiento(sql,org,String(q.id),Number(q.version)),
    aviso:await estadoAviso(sql,org,String(q.id),Number(q.version))};
}

async function cambiarContinuidad(sql:TransactionSql,org:string,q:Record<string,unknown>,snapshot:Snapshot,posponer:boolean) {
  if (posponer ? !["pendiente","aprobada"].includes(String(q.estado)) : q.estado!=="pospuesta")
    throw new ComercialError("estado_invalido");
  const requiereNuevaVersion=!posponer && requiereVersionAlRetomar(snapshot,await catalogo(sql,org));
  const estado=posponer ? "pospuesta" : "pendiente";
  const cotizacionId=String(q.id);
  await sql`update comercial_cotizacion set estado=${estado},aprobada_version=null
    where organization_id=${org} and id=${cotizacionId}`;
  return {cotizacionId,version:Number(q.version),estado,requiereNuevaVersion,estadoAnterior:q.estado,
    resultadoNegocio:posponer?"propuesta_pospuesta":"propuesta_retomada",
    folio:await folioVisible(sql,org,String(q.conversation_id),cotizacionId)};
}

function permisoAvisoConsulta(texto: string): boolean {
  const entrada=texto.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
  return entrada.split(/[.!?;\n]+/u).some(frase =>
    /\bwhatsapp\b/u.test(frase) &&
    !/\b(?:no|nunca|sin)\b[^,]{0,32}\b(?:avis|notifi|comunic|respond|envi)\w*/u.test(frase) &&
    /\b(?:autoriz\w*|avisame|notificame|comunicame|informame|mandame|enviame)\b/u.test(frase) &&
    /\b(?:resolucion|respuesta|resultados?)\b/u.test(frase) &&
    !/\b(?:cotizacion|pago|cobro|contratacion|propuesta)\b/u.test(frase));
}

type EvidenciaAvisoResolucion = NonNullable<Extract<Comando,{action:"consulta_interna"}>["avisoResolucion"]>;

function acreditaAvisoResolucion(texto:string, consulta:string, evidencia:EvidenciaAvisoResolucion):boolean {
  // El modelo cita evidencia. Solo texto entrante intacto puede acreditar el permiso.
  const normalizar=(valor:string)=>valor.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/\s+/gu," ").trim();
  const entrada=normalizar(texto);
  const asunto=normalizar(evidencia.asunto).replace(/^[¿¡]+|[.!?;]+$/gu,"").trim();
  const frase=normalizar(evidencia.autorizacion).replace(/[.!?;]+$/u,"");
  const partes=entrada.split(/[.!?;]+/u).map(p=>p.trim()).filter(Boolean);
  const indice=partes.indexOf(frase);
  if (indice<0 || partes.filter(p=>p===frase).length!==1) return false;
  const alcance=frase.includes(asunto) ||
    partes.slice(Math.max(0,indice-2),indice).some(p=>p.includes(asunto));
  const palabras=palabrasProyecto(asunto).filter(p=>p.length>=5);
  const compartidas=[...objetoConsulta(asunto)].filter(p=>objetoConsulta(consulta).has(p));
  if (!alcance || !palabras.length || !compartidas.length) return false;
  if (/["“”«»]/u.test(frase)) return false;
  const introduccion=frase.includes(",")?frase.slice(0,frase.indexOf(",")):"";
  if (/^si\b/u.test(introduccion) && !/\b(?:confirm|evalu|consult|revis)\w*/u.test(introduccion)) return false;
  if (!/\bwhatsapp\b/u.test(frase) ||
      !/(?:^|,\s*)(?:(?:si|les|te)\s+)?(?:autorizo|avisame|notificame|comunicame|informame|mandame|enviame)\b/u.test(frase) ||
      !/\b(?:avis|notifi|comunic|respond|envi|inform)\w*/u.test(frase) ||
      /\b(?:cotizacion|pago|cobro|contratacion|propuesta)\b/u.test(frase)) return false;
  const objetoNombrado=(parte:string)=>parte.split(/\b(?:sobre|acerca de)\b/u)[1];
  const objetoPositivo=objetoNombrado(frase);
  if (objetoPositivo && ![...objetoConsulta(objetoPositivo)].some(p=>compartidas.includes(p))) return false;
  // Una revocación general prevalece. Las dos decisiones solo se separan si
  // ambas identifican objetos de negocio distintos de forma explícita.
  return !partes.some(p=>{
    if(!/\b(?:no|nunca|sin)\b[^,]{0,32}\b(?:autoriz|avis|notifi|comunic|respond|envi|inform)\w*/u.test(p)) return false;
    const negativo=objetoNombrado(p);
    if(!objetoPositivo || !negativo) return true;
    const claves=objetoConsulta(negativo);
    return !claves.size || [...claves].some(k=>objetoConsulta(objetoPositivo).has(k) || compartidas.includes(k));
  });
}

async function guardarPermisoAvisoConsulta(
  sql: TransactionSql, organizationId: string, actor: string,
  conversationId: string, consultaId: string, mensajeOrigenId: string, evidencia?:EvidenciaAvisoResolucion,
  contextoDecision?:{decisionId?:string;mensajePreguntaId?:string;declaracionDirecta?:string},
) {
  const datos={conversationId,consultaId,mensajeOrigenId,...(evidencia && {avisoResolucion:evidencia}),
    ...(contextoDecision && {...contextoDecision,canal:"whatsapp",operacion:"aviso_resolucion"})};
  await sql`insert into comercial_evento(id,organization_id,actor,action,data)
    select ${randomUUID()},${organizationId},${actor},'consulta_seguimiento',${JSON.stringify(datos)}::text::jsonb
    where not exists(select 1 from comercial_evento where organization_id=${organizationId}
      and action='consulta_seguimiento' and data->>'conversationId'=${conversationId}
      and data->>'consultaId'=${consultaId} and data->>'mensajeOrigenId'=${mensajeOrigenId})`;
}

async function reactivarResolucionSinEnvio(sql:TransactionSql,org:string,hilo:string,consultaId:string) {
  await sql`update comercial_evento set data=data||'{"estadoAviso":"pendiente","motivoAviso":null}'::jsonb
    where organization_id=${org} and action='consulta_resolver'
      and data->>'consultaId'=${consultaId} and data->>'conversationId'=${hilo}
      and data->>'estadoAviso'='bloqueado' and data->>'jobId' is null
      and data->>'motivoAviso' in ('consentimiento_no_acreditado','permiso_aviso_revocado','ventana_cerrada_sin_plantilla')`;
}

async function estadoAviso(sql: TransactionSql, org: string, quote: string, version: number) {
  const [aviso] = await sql`select e.data->>'estado' as estado, j.status as outbox, m.status as mensaje
    from comercial_evento e
    left join zernio_whatsapp_outbox j on j.organization_id=e.organization_id and j.id=e.data->>'jobId'
    left join message m on m.organization_id=j.organization_id and m.id=j.message_id
    where e.organization_id=${org} and e.cotizacion_id=${quote} and e.action='aviso_aprobacion'
      and e.data->>'version'=${String(version)} order by e.created_at desc limit 1`;
  if (!aviso) return null;
  if (aviso.outbox === 'cancelado') return {estado:'bloqueado'};
  if (aviso.mensaje === 'read' || aviso.mensaje === 'delivered') return {estado:'entregado'};
  if (aviso.outbox === 'incierto') return {estado:'incierto'};
  if (aviso.outbox === 'fallido' || aviso.mensaje === 'failed') return {estado:'fallido'};
  if (aviso.outbox === 'completado') return {estado:'enviado'};
  return {estado:aviso.estado};
}

async function opcionesPedido(sql: TransactionSql, org: string, conversacion: string, pedido: Record<string, unknown>, snapshot: Snapshot | null) {
  if (typeof pedido.id !== "string" || !metodosPagoAutorizados(org, conversacion, pedido.id)) return undefined;
  const [actual] = await sql`select coalesce(cc.metodo_solicitado,case when cc.pedido_id is not null then 'clip' end,
      case when s.pedido_id is not null then 'spei' end) as metodo,(s.pedido_id is not null) as spei_registrado,s.referencia,
    (c.channel='whatsapp' and c.ai_enabled and c.handoff_at is null and c.handoff_pending_message_id is null
      and c.channel_thread_ref is not null and c.last_inbound_at between clock_timestamp()-interval '24 hours' and clock_timestamp()
      and exists(select 1 from zernio_whatsapp_credentials z where z.organization_id=c.organization_id and z.enabled)
      and exists(select 1 from agent_profile a where a.organization_id=c.organization_id and a.enabled)) as whatsapp
    from comercial_pedido p
    join comercial_cotizacion q on q.organization_id=p.organization_id and q.id=p.cotizacion_id
    join conversation c on c.organization_id=q.organization_id and c.id=q.conversation_id and c.contact_id=q.contact_id
    left join comercial_cobro_clip cc on cc.organization_id=p.organization_id and cc.pedido_id=p.id
    left join comercial_cobro_spei s on s.organization_id=p.organization_id and s.pedido_id=p.id
    where p.organization_id=${org} and p.id=${pedido.id}`;
  const elegible = actual?.whatsapp && pedido.estado === "pendiente" && !pedido.enlace && !pedido.evidencia && importeDefinitivo(snapshot) !== null;
  const metodos = elegible ? metodosPagoDisponibles() : [];
  return { disponibles: metodos, actual: actual?.metodo ?? null, speiRegistrado: actual?.spei_registrado === true,
    ...(cobrosGenerales(org) && actual?.referencia && { referenciaSpei: String(actual.referencia) }),
    tarjetas: metodos.includes("tarjeta") ? metodosClipVerificados().filter(m => m !== "cash") : [] };
}

export async function comercialLeerVersionAprobada(actor: Actor, conversationId: string, cotizacionId: string, version: number) {
  habilitado();
  return getSql().begin(async sql => {
    const conversacion = await contexto(sql, actor, conversationId);
    const [historica] = await sql`select v.version, v.snapshot, v.created_at from comercial_version v
      join comercial_cotizacion q on q.organization_id=v.organization_id and q.id=v.cotizacion_id
      where q.organization_id=${actor.organizationId} and q.conversation_id=${conversationId} and q.contact_id=${String(conversacion.contact_id)}
      and q.id=${cotizacionId} and v.version=${version} and v.version<q.version
      and ((v.version=1 and v.snapshot->>'requiereAprobacion'='false') or exists(
        select 1 from comercial_evento e where e.organization_id=v.organization_id and e.cotizacion_id=v.cotizacion_id
          and e.action='decidir' and e.data->>'decision'='aprobar' and e.data->>'version'=v.version::text))`;
    if (!historica) throw new ComercialError("no_encontrada",404);
    return { versionHistorica: { ...historica, folio: await folioVisible(sql, actor.organizationId, conversationId, cotizacionId) } };
  });
}

export async function comercialLeer(actor: Actor, conversationId?: string, cotizacionId?: string, pedidoId?: string) {
  habilitado();
  if (actor.userId) exigirAdmin(actor);
  return getSql().begin(async sql => {
    if (pedidoId) {
      exigirAdmin(actor);
      const [pedido] = await sql`select cotizacion_id from comercial_pedido where organization_id=${actor.organizationId} and id=${pedidoId}`;
      if (!pedido) throw new ComercialError("no_encontrada", 404);
      cotizacionId = pedido.cotizacion_id;
    }
    const conversacion = !actor.userId || conversationId ? await contexto(sql,actor,conversationId ?? "") : null;
    const contactoBot = !actor.userId && conversacion ? String(conversacion.contact_id) : null;
    const productos = await catalogo(sql,actor.organizationId);
    const cotizaciones = await sql`select q.*,to_char(q.created_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAtUtc",
      v.snapshot,proyecto.nombre as proyecto from comercial_cotizacion q join comercial_version v
      on v.organization_id=q.organization_id and v.cotizacion_id=q.id and v.version=q.version
      left join lateral (select data->>'proyecto' as nombre from comercial_evento
        where organization_id=q.organization_id and cotizacion_id=q.id and action='preparar'
        and data->>'versionCreada' is not null and data->>'proyecto' is not null
        order by created_at desc limit 1) proyecto on true
      where q.organization_id=${actor.organizationId} and (${conversationId ?? null}::text is null or q.conversation_id=${conversationId ?? null})
      and (${contactoBot}::text is null or q.contact_id=${contactoBot})
      and (${cotizacionId ?? null}::text is null or q.id=${cotizacionId ?? null}) order by q.created_at desc limit 100`;
    if (cotizacionId && !cotizaciones.length) throw new ComercialError("no_encontrada",404);
    for(const q of cotizaciones) {
      q.folio = await folioVisible(sql, actor.organizationId, String(q.conversation_id), String(q.id));
      q.consentimiento=await consentimiento(sql,actor.organizationId,String(q.id),Number(q.version));
      q.aviso=await estadoAviso(sql,actor.organizationId,String(q.id),Number(q.version));
    }
    const [activa]=conversationId ? await sql`select e.id,e.cotizacion_id,e.action,e.data->>'proyecto' as proyecto,e.data->>'tipo' as tipo from comercial_evento e
      where e.organization_id=${actor.organizationId} and e.data->>'conversationId'=${conversationId}
      and ((e.action='preparar' and e.data->>'versionCreada' is not null) or e.action='consulta_interna'
        or (e.action='continuidad_propuesta' and e.data->>'operacion'='retomar'))
      and not exists(select 1 from comercial_cotizacion q where q.organization_id=e.organization_id
        and q.id=e.cotizacion_id and q.estado='pospuesta')
      order by e.created_at desc,e.id desc limit 1` : [];
    let negociacionActiva=activa?.cotizacion_id??null;
    const activaActual=cotizaciones.find(q=>q.id===negociacionActiva);
    const [proyectoNuevo]=conversationId && activaActual ? await sql`select id from message where organization_id=${actor.organizationId} and conversation_id=${conversationId}
      and direction='in' and scope_kind='commercial' and created_at>${activaActual.created_at} and created_at<=clock_timestamp()
      and text ~* '(proyecto[[:space:]]+nuevo|nuevo[[:space:]]+proyecto|otro[[:space:]]+proyecto)' and text !~* '(no[[:space:]]+(es[[:space:]]+)?(un[[:space:]]+)?(proyecto[[:space:]]+nuevo|nuevo[[:space:]]+proyecto|otro[[:space:]]+proyecto))' limit 1` : [];
    if(proyectoNuevo)negociacionActiva=null;
    if(conversationId){
      const [salida]=await sql`select text from message where organization_id=${actor.organizationId} and conversation_id=${conversationId} and direction='out' and scope_kind='commercial' order by created_at desc limit 1`;
      const [pregunta]=await sql`select cotizacion_id,data from comercial_evento where organization_id=${actor.organizationId} and action='solicitar_aprobacion' and data->>'conversationId'=${conversationId} order by created_at desc limit 1`;
      for(const q of cotizaciones) q.preguntaAvisoActual=Boolean(!q.consentimiento.registrado && pregunta?.cotizacion_id===q.id && pregunta?.data?.version===q.version && preguntaDeAviso(String(salida?.text??'')));
    }
    const pedidos = await sql`select p.* from comercial_pedido p join comercial_cotizacion q on q.id=p.cotizacion_id and q.organization_id=p.organization_id
      where p.organization_id=${actor.organizationId} and (${conversationId ?? null}::text is null or q.conversation_id=${conversationId ?? null})
      and (${contactoBot}::text is null or q.contact_id=${contactoBot})
      and (${cotizacionId ?? null}::text is null or q.id=${cotizacionId ?? null}) order by p.created_at desc limit 100`;
    const general = !actor.userId && cobrosGenerales(actor.organizationId) && conversacion?.channel === "whatsapp";
    const clipDisponible = organizacionClip() === actor.organizationId &&
      (!cobrosGenerales(actor.organizationId) || Boolean(actor.userId) || general && metodosPagoDisponibles().some(metodo => metodo !== "spei")) &&
      (Boolean(actor.userId) || Boolean(conversationId && alcanceCobro(actor.organizationId, conversationId)));
    if (actor.userId && pedidos.length) {
      const cobros = await sql`select cc.pedido_id,cc.clip_id,cc.importe,cc.moneda,
        case when cc.estado='generado' and cc.expires_at<=clock_timestamp() then 'vencido'
             when cc.estado='creando' and cc.created_at<clock_timestamp()-interval '30 seconds' then 'incierto'
             else cc.estado end as estado,
        cc.metodo,cc.metodo_solicitado,cc.recibo,cc.transaccion_id,
        cc.incidencia,cc.created_at,cc.expires_at,cc.verified_at,cc.confirmed_at,j.status as envio,
        case when cc.estado in ('generado','en_verificacion') and cc.expires_at>clock_timestamp() then cc.url end as url
        from comercial_cobro_clip cc
        left join zernio_whatsapp_outbox j on j.id=cc.job_id and j.organization_id=cc.organization_id
        where cc.organization_id=${actor.organizationId} and cc.pedido_id in ${sql(pedidos.map(p => p.id))}`;
      for (const pedido of pedidos) pedido.clip = cobros.find(c => c.pedido_id === pedido.id) ?? null;
    }
    if (actor.userId && pedidos.length) {
      const transferencias = await sql`select s.pedido_id,s.importe,s.referencia,s.comprobante_id,a.media_asset_id as adjunto_id,
        s.rastreo,s.verificado_por,s.conciliado_at,m.text as instrucciones,j.status as envio
        from comercial_cobro_spei s
        left join message m on m.organization_id=s.organization_id and m.id=s.mensaje_id
        left join message a on a.organization_id=s.organization_id and a.id=s.comprobante_id
        left join zernio_whatsapp_outbox j on j.organization_id=s.organization_id and j.id=s.job_id
        where s.organization_id=${actor.organizationId} and s.pedido_id in ${sql(pedidos.map(p => p.id))}`;
      for (const pedido of pedidos) pedido.spei = transferencias.find(s => s.pedido_id === pedido.id) ?? null;
      const ids = pedidos.map(p => p.id);
      const ingresos = await sql`select pedido_id,proveedor,referencia,importe,aplicado,evidencia,created_at from comercial_ingreso
        where organization_id=${actor.organizationId} and pedido_id in ${sql(ids)} order by created_at`;
      const avisosPago = await sql`select a.pedido_id,a.evento_id,a.tipo,coalesce(j.status,'pendiente') as estado,a.motivo,m.status as entrega,m.error
        from comercial_aviso_pago a left join zernio_whatsapp_outbox j on j.organization_id=a.organization_id and j.id=a.job_id
        left join message m on m.organization_id=j.organization_id and m.id=j.message_id
        where a.organization_id=${actor.organizationId} and a.pedido_id in ${sql(ids)}`;
      const totales = await sql`select pedido_id,importe from comercial_oferta_pago where organization_id=${actor.organizationId} and pedido_id in ${sql(ids)}`;
      for (const pedido of pedidos) {
        pedido.ingresos = ingresos.filter(i => i.pedido_id === pedido.id);
        pedido.avisosPago = avisosPago.filter(a => a.pedido_id === pedido.id);
        pedido.importeCobro = totales.find(o => o.pedido_id === pedido.id)?.importe ?? pedido.spei?.importe ?? null;
      }
    }
    if (!actor.userId && conversationId && alcanceCobro(actor.organizationId, conversationId)) {
      for (const pedido of pedidos) {
        const q = cotizaciones.find(c => c.id === pedido.cotizacion_id);
        pedido.opcionesPago = await opcionesPedido(sql, actor.organizationId, conversationId, pedido,
          q?.estado === "aceptada" && q.aprobada_version === pedido.version && q.version === pedido.version && q.accepted_message_id ? q.snapshot : null);
      }
    }
    // Historial interno no se devuelve al bot: puede contener motivos administrativos.
    const eventos = actor.userId ? await sql`select e.*, j.status as estado_outbox, j.attempts as intentos,
      m.status as estado_mensaje, m.wa_message_id as referencia_proveedor, m.error as error_envio
      from comercial_evento e
      left join zernio_whatsapp_outbox j on e.action='aviso_aprobacion' and j.organization_id=e.organization_id and j.id=e.data->>'jobId'
      left join message m on m.organization_id=j.organization_id and m.id=j.message_id
      where e.organization_id=${actor.organizationId}
      and left(e.action,6)<>'admin_'
      and (${cotizacionId ?? null}::text is null or e.cotizacion_id=${cotizacionId ?? null}) order by e.created_at desc limit 100` : [];
    const versiones = actor.userId && cotizacionId ? await sql`select version,snapshot,created_at from comercial_version
      where organization_id=${actor.organizationId} and cotizacion_id=${cotizacionId} order by version` : [];
    const verificacion = actor.userId ? await sql`select r.id,r.pedido_id,r.asset_id,r.estado,r.importe_declarado,
      r.created_at,s.importe,s.referencia,q.id as cotizacion_id,q.conversation_id,p.version,t.name as cliente
      from comercial_comprobante r join comercial_pedido p on p.organization_id=r.organization_id and p.id=r.pedido_id
      join comercial_cobro_spei s on s.organization_id=p.organization_id and s.pedido_id=p.id
      join comercial_cotizacion q on q.organization_id=p.organization_id and q.id=p.cotizacion_id
      join contact t on t.organization_id=q.organization_id and t.id=q.contact_id
      where r.organization_id=${actor.organizationId} and (${pedidoId ?? null}::text is null or p.id=${pedidoId ?? null})
      order by (r.estado='conciliado'),r.created_at desc limit 100` : [];
    const fichas = actor.userId ? await sql`select producto_id, revision, data, publicada_at
      from comercial_ficha_revision where organization_id=${actor.organizationId}
      order by producto_id, revision desc` : undefined;
    const ahora = new Date();
    const consulta = productos.filter(p => p.activo).map(p => p.ficha
      ? { ...p, ficha: { ...p.ficha, politicaRevision: politicaRevisionDe(p), promocion: promocionVigente(p, ahora) } } : p);
    const consultas = (!actor.userId && conversationId && !cotizacionId) || (actor.userId && canConfigure(actor.role) && !cotizacionId && !pedidoId)
      ? await leerConsultas(sql,actor.organizationId,conversationId) : [];
    const consultaActiva=!actor.userId && activa?.action==='consulta_interna'
      ? consultas.find(c=>c.id===activa.id) : undefined;
    const decisionesContextuales = conversacion?.channel==="whatsapp" && Boolean(conversacion.channel_thread_ref);
    const [configSeguimiento]=decisionesContextuales && !actor.userId ? await sql`select commercial_followup
      from agent_profile where organization_id=${actor.organizationId}` : [];
    const permisos=decisionesContextuales && !actor.userId && conversationId && contactoBot
      ? await permisosGestion(sql,actor.organizationId,conversationId,contactoBot) : [];
    const seguimientos=actor.userId ? await sql`select d.snapshot->>'cotizacionId' as "cotizacionId",
      d.id,d.conversation_id as "conversationId",d.snapshot->>'gestionId' as "gestionId",o.data->>'proyecto' as proyecto,
      (d.snapshot->>'slot')::int as franja,d.status,d.snapshot->>'resultado' as resultado,
      coalesce(m.error,d.snapshot->>'motivo',d.last_error) as motivo,
      to_char(d.not_before,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "programadoEn",
      j.status as despacho,m.status as entrega
      from dispatch d left join comercial_evento o on o.organization_id=d.organization_id
        and o.id=d.snapshot->>'gestionId' and o.action='decision_ofrecer' and o.data->>'conversationId'=d.conversation_id
      left join zernio_whatsapp_outbox j on j.organization_id=d.organization_id
        and j.request_key='comercial-seguimiento:'||d.id
      left join message m on m.organization_id=j.organization_id and m.id=j.message_id
      where d.organization_id=${actor.organizationId} and d.scope_kind='commercial_followup'
      and (${conversationId??null}::text is null or d.conversation_id=${conversationId??null})
      and (${cotizacionId??null}::text is null or d.snapshot->>'cotizacionId'=${cotizacionId??null})
      order by d.created_at desc limit 100` : [];
    const decisiones = decisionesContextuales && !actor.userId && conversationId && contactoBot && !cotizacionId
      ? await leerDecisiones(sql,{org:actor.organizationId,hilo:conversationId,contacto:contactoBot}) : [];
    const ecp=contactoBot && conversationId && conversacion && !cotizacionId
      ? await leerEcp(sql,actor.organizationId,contactoBot,conversationId,typeof conversacion.contacto_nombre==='string'?conversacion.contacto_nombre:null)
      : undefined;
    return { productos: actor.userId ? productos : consulta, fichas, cotizaciones,
      ...(cotizacionId && { resultadoNegocio: "consulta_recuperada" }),
      ...(consultaActiva && {consultaActiva:{proyecto:consultaActiva.proyecto,tipo:consultaActiva.tipo,estado:consultaActiva.estado,
        ...(consultaActiva.respuesta && {respuesta:consultaActiva.respuesta})}}),
      ...(ecp && {ecp:{...ecp,proyectos:cotizaciones.slice(0,8).map(q=>({
        proyecto:q.proyecto as string|null,folio:q.folio as string,version:q.version as number,estado:q.estado as string,
        avisoAutorizado:Boolean(q.consentimiento?.registrado)}))}}),
      ...(actor.userId && canConfigure(actor.role) && {consultas}),
      ...(!actor.userId && {consultas:consultas.map(({id,proyecto,tipo,estado,consulta,respuesta,seguimientoSolicitado,seguimientoVigente,estadoAviso,ampliaciones,informacionNueva,materialesVinculados,actualizadaEn})=>({
        id,proyecto,tipo,estado,consulta,seguimientoSolicitado,seguimientoVigente,estadoAviso,informacionNueva,materialesVinculados,actualizadaEn,
        ampliaciones,
        objeto:[...objetoConsulta([consulta,...(ampliaciones??[])].join(" "))].slice(0,60),
        ...((estado!=='en_revision' || informacionNueva) && respuesta && {respuesta})
      }))}),
      ...(!actor.userId && { modalidadesComerciales: true, seguimientoConsultas: true, evidenciaAvisoResolucion: true,
        compararAlternativas: true, continuidadPropuestas: true, continuidadConsultas:true, decisionesContextuales,
        avisoAprobacionContextual:decisionesContextuales,
        seguimientoGestion:configSeguimiento?.commercial_followup?.habilitado===true, seguimientoGestionContextual:true, evidenciaComercialContextual:true, permisosSeguimiento:permisos.map(({gestionId,proyecto})=>({gestionId,proyecto})), decisiones }),
      ...(!actor.userId && { aceptacionConEvidencia: conversacion?.channel === "whatsapp", mediosPagoInformativos: {
        disponibles: conversacion?.channel === "whatsapp" && conversationId &&
          organizacionMetodosPago() === actor.organizationId && alcanceCobro(actor.organizationId, conversationId)
          ? metodosPagoDisponibles() : [],
        porPedido: !general,
      } }),
      ...(clipDisponible && { clipDisponible: true }), ...(general && { cobrosGenerales: true }),
      negociacionActiva, nuevoProyectoPendiente:Boolean(proyectoNuevo || activa?.action === 'consulta_interna'), pedidos: actor.userId ? pedidos : pedidos.map(p => ({ id:p.id,cotizacion_id:p.cotizacion_id,version:p.version,estado:p.estado,enlace:p.enlace,...(p.opcionesPago && { opcionesPago:p.opcionesPago }) })), eventos, versiones,
      ...(actor.userId && { verificacion,seguimientos }) };
  });
}

export async function comercialEjecutar(actor: Actor, input: Comando, delegacion?:Delegacion) {
  habilitado();
  const cmd = comandoSchema.parse(input);
  if (delegacion || actor.userId === servicioCodex) {
    if (!delegacion || actor.userId !== servicioCodex ||
        (cmd.action !== "ficha_borrador" && cmd.action !== "ficha_publicar"))
      throw new ComercialError("sin_permiso",403);
  }
  if (cmd.action === "clip_enlace" || cmd.action === "clip_enlace_automatico" || cmd.action === "clip_estado") return ejecutarClip(actor, cmd);
  if (cmd.action === 'solicitar_aprobacion' && cmd.eventoDiagnosticoId) exigirAdmin(actor);
  if (actor.userId) exigirAdmin(actor);
  else if (!["comparar_alternativas","preparar","memoria","consulta_interna","consulta_seguimiento","continuidad_propuesta","solicitar_aprobacion","aceptar","contratar","spei_comprobante","decision_ofrecer","decision_responder","decision_revocar_aviso","decision_autorizar_aviso","decision_programar_seguimiento","seguimiento_resultado","seguimiento_reservar"].includes(cmd.action) ||
    actor.role !== "bot" || (cmd.action === "preparar" &&
      (cmd.propuesta.promocion !== undefined || cmd.propuesta.importeUnico !== undefined || cmd.propuesta.importeMensual !== undefined || cmd.propuesta.condiciones !== undefined ||
        cmd.propuesta.pendientes?.some(p=>p.estado!=='pendiente'||p.unico!==null||p.mensual!==null)))) {
    throw new ComercialError("sin_permiso",403);
  }
  if(cmd.action==="comparar_alternativas") return getSql().begin(async sql=>{
    await contexto(sql,actor,cmd.conversationId);
    const productos=await catalogo(sql,actor.organizationId);
    const ahora=new Date();
    return {resultadoNegocio:"alternativas_evaluadas",alternativas:cmd.alternativas.map(alternativa=>{
      try {
        const s=calcular(alternativa,productos,ahora);
        return {estado:s.unico===null || s.mensual===null ? "requiere_evaluacion" :
          s.requiereAprobacion ? "referencia_sujeta_a_revision" : "importe_catalogo",
          unico:s.unico,mensual:s.mensual,conceptos:s.conceptos.map(c=>({
            producto:c.producto.id,nombre:c.producto.nombre,cantidad:c.cantidad,
            precioEstado:c.producto.precioEstado,condiciones:c.producto.condiciones,
          }))};
      } catch(error) {
        if(!(error instanceof ComercialError)) throw error;
        return {estado:"no_combinable",motivo:error.code};
      }
    })};
  });
  const hash = createHash("sha256").update(JSON.stringify(cmd)).digest("hex");
  const resultado = await getSql().begin(async sql => {
    // Serializa comandos y reintentos de una organización; nunca hay HTTP en la transacción.
    await sql`select id from organization where id=${actor.organizationId} for update`;
    if ("conversationId" in cmd) await contexto(sql,actor,cmd.conversationId);
    const who = identidad(actor);
    const [previo] = await sql`select hash,result from comercial_reintento where organization_id=${actor.organizationId} and actor=${who} and key=${cmd.requestKey}`;
    if (previo && previo.hash !== hash) throw new ComercialError("clave_reutilizada");
    const revalidarDiagnostico = cmd.action === 'solicitar_aprobacion' && previo?.result.diagnosticoInc01 === true &&
      process.env.INC01_DIAGNOSTICO_ACTIVO === 'true';
    if (previo && !revalidarDiagnostico) {
      if (cmd.action==="continuidad_propuesta") {
        const [actual]=await sql`select * from comercial_cotizacion where organization_id=${actor.organizationId}
          and conversation_id=${cmd.conversationId} and id=${cmd.cotizacionId}`;
        if(!actual) throw new ComercialError("no_encontrada",404);
        return {...await estadoCotizacion(sql,actor.organizationId,actual),resultadoNegocio:"sin_cambios"};
      }
      if(cmd.action==='preparar'||cmd.action==='solicitar_aprobacion'){
        const id=cmd.action==='preparar'?previo.result.cotizacionId:cmd.cotizacionId;
        const [actual]=await sql`select * from comercial_cotizacion where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId} and id=${id}`;
        if(!actual)throw new ComercialError('no_encontrada',404);
        if(cmd.action==='solicitar_aprobacion' && actual.version!==cmd.version)throw new ComercialError('version_desactualizada');
        if(cmd.action==='preparar') {
          if(typeof previo.result.resultadoNegocio==='string' && actual.version===previo.result.version && actual.estado===previo.result.estado)
            return previo.result;
          return {...await estadoCotizacion(sql,actor.organizationId,actual),resultadoNegocio:'sin_cambios'};
        }
        return estadoCotizacion(sql,actor.organizationId,actual);
      }
      if(cmd.action==="consulta_interna"){
        const [ultima]=await sql`select case when action='consulta_contexto' then 'en_revision'
          else coalesce(data->>'estado','resuelta') end as estado from comercial_evento
          where organization_id=${actor.organizationId} and (action='consulta_resolver'
            or (action='consulta_contexto' and data->>'reanuda'='true'))
          and data->>'conversationId'=${cmd.conversationId} and data->>'consultaId'=${previo.result.consultaId}
          order by created_at desc,id desc limit 1`;
        return {...previo.result,estado:ultima?.estado??"pendiente",resultadoNegocio:"sin_cambios",reintento:true};
      }
      return cmd.action==="consulta_resolver" ? {...previo.result,reintento:true} : previo.result;
    }
    let result: Record<string, unknown> = {};
    let diagnosticoAviso: Record<string, unknown> | null = null;
    let quoteId: string | null = "cotizacionId" in cmd ? cmd.cotizacionId??null : null;
    if (cmd.action === "sembrar") {
      exigirAdmin(actor);
      for (const raw of semilla) {
        const p = productoSchema.parse(raw);
        await sql`insert into comercial_catalogo(organization_id,id,data) values(${actor.organizationId},${p.id},${JSON.stringify(p)}::text::jsonb) on conflict(organization_id,id) do nothing`;
      }
      result = { sembrado: true };
    } else if (cmd.action === "conciliar_catalogo") {
      exigirAdmin(actor);
      const actual = await catalogo(sql,actor.organizationId);
      if (JSON.stringify(actual) !== JSON.stringify(cmd.esperado)) throw new ComercialError("catalogo_modificado",409);
      const vista=previsualizarCatalogo(actual);
      const resultados: {id:string;antes:Producto|null;despues:Producto}[]=[];
      for(const cambio of cambiosConciliacion){
        const estado=vista.find(x=>x.id===cambio.id);
        const anterior=actual.find(x=>x.id===cambio.id);
        if ("nuevo" in cambio && cambio.nuevo && estado?.estado==='nuevo') {
          const siguiente=productoSchema.parse(cambio.nuevo);
          await sql`insert into comercial_catalogo(organization_id,id,data) values(${actor.organizationId},${siguiente.id},${JSON.stringify(siguiente)}::text::jsonb)`;
          resultados.push({id:siguiente.id,antes:null,despues:siguiente});
        } else if (anterior && !anterior.ficha && estado?.estado === 'propuesto' && 'campos' in estado && estado.campos) {
          const siguiente:Record<string,unknown>={...anterior};
          for(const campo of estado.campos) if(campo.estado==='propuesto') siguiente[campo.campo]=campo.despues;
          if(JSON.stringify(siguiente)!==JSON.stringify(anterior)){
            const validado=productoSchema.parse(siguiente);
            await sql`update comercial_catalogo set data=${JSON.stringify(validado)}::text::jsonb,updated_at=now() where organization_id=${actor.organizationId} and id=${validado.id}`;
            resultados.push({id:validado.id,antes:anterior,despues:validado});
          }
        }
      }
      result={cambios:resultados,vista};
    } else if (cmd.action === "catalogo") {
      exigirAdmin(actor);
      const actual = (await catalogo(sql,actor.organizationId)).find(p => p.id === cmd.producto.id);
      if (actual?.ficha || cmd.producto.ficha) throw new ComercialError("usa_revision_ficha");
      await sql`insert into comercial_catalogo(organization_id,id,data) values(${actor.organizationId},${cmd.producto.id},${JSON.stringify(cmd.producto)}::text::jsonb)
        on conflict(organization_id,id) do update set data=excluded.data,updated_at=now()`;
      result = { producto: cmd.producto.id };
    } else if (cmd.action === "ficha_borrador" || cmd.action === "ficha_publicar") {
      exigirAdmin(actor);
      const org = actor.organizationId;
      const id = cmd.action === "ficha_borrador" ? cmd.producto.id : cmd.productoId;
      const [ultima] = await sql`select revision,data,publicada_at from comercial_ficha_revision
        where organization_id=${org} and producto_id=${id} order by revision desc limit 1`;
      if (cmd.action === "ficha_borrador") {
        const revision = Number(ultima?.revision ?? 0) + 1;
        if (delegacion && revision-1 !== delegacion.base) throw new ComercialError("revision_ficha_no_vigente");
        await sql`insert into comercial_ficha_revision(organization_id,producto_id,revision,data)
          values(${org},${id},${revision},${JSON.stringify(cmd.producto)}::jsonb)`;
        result = { producto: id, revision, publicada: false };
      } else {
        if (!ultima || ultima.revision !== cmd.revision || ultima.publicada_at) throw new ComercialError("revision_ficha_no_vigente");
        const p = productoSchema.required({ficha:true}).parse(ultima.data);
        const ficha = p.ficha;
        if ((p.precioEstado === "aprobado" && (p.unico === null || p.mensual === null)) ||
          (p.precioEstado === "pendiente" && (p.unico !== null || p.mensual !== null)) ||
          (ficha.independiente && (p.tipo !== "extra" || p.precioEstado !== "aprobado")) ||
          (ficha.promocion && (p.precioEstado !== "aprobado" || Date.parse(ficha.promocion.desde) >= Date.parse(ficha.promocion.hasta) ||
            ficha.promocion.descuento > Math.min(p.unico ?? 0, ficha.independiente?.unico ?? Infinity))))
          throw new ComercialError("condiciones_ficha_invalidas",422);
        const existentes = await catalogo(sql,org);
        if (delegacion) verificarPublicacion(p,existentes);
        if ([...ficha.incluyeIds, ...p.compatibles].some(ref => ref === id || !existentes.some(item => item.id === ref && item.activo)))
          throw new ComercialError("referencia_ficha_invalida",422);
        // El catálogo base conserva el contrato que leen las imágenes anteriores.
        const datosBase = productoSchema.omit({ficha:true}).strip().parse(p);
        await sql`insert into comercial_catalogo(organization_id,id,data) values(${org},${id},${JSON.stringify(datosBase)}::jsonb)
          on conflict(organization_id,id) do update set data=excluded.data,updated_at=now()`;
        await sql`update comercial_ficha_revision set publicada_at=now()
          where organization_id=${org} and producto_id=${id} and revision=${cmd.revision}`;
        result = { producto: id, revision: cmd.revision, publicada: true };
      }
    } else if (cmd.action === "memoria") {
      const c=await contexto(sql,actor,cmd.conversationId);
      const {datos,descartados}=await guardarMemoria(sql,actor,cmd,String(c.contact_id));
      if(!datos.length) return {resultadoNegocio:"sin_cambios",datos:0};
      result={resultadoNegocio:"memoria_actualizada",datos:datos.length,...(descartados ? {descartados} : {}),
        memoriaEvento:{...cmd,datos,contactoId:String(c.contact_id)}};
    } else if(cmd.action==="suspender_seguimiento") {
      exigirAdmin(actor);
      const afectados=await sql`update dispatch d set status='descartado',leased_until=null,last_error='suspension_administrativa'
        where d.organization_id=${actor.organizationId} and d.conversation_id=${cmd.conversationId}
          and d.scope_kind='commercial_followup'
          and (${cmd.gestionId ? sql`d.snapshot->>'gestionId'=${cmd.gestionId}` : sql`d.snapshot->>'cotizacionId'=${cmd.cotizacionId!}`})
          and d.status in ('pendiente','en_vuelo','entregado')
          and not exists(select 1 from zernio_whatsapp_outbox j where j.organization_id=d.organization_id
            and j.request_key='comercial-seguimiento:'||d.id and j.status in ('iniciado','completado','incierto')) returning d.id`;
      const ids=afectados.map(d=>String(d.id));
      if(ids.length) {
        await sql`with cancelados as (
          update zernio_whatsapp_outbox set status='cancelado',leased_until=null,updated_at=clock_timestamp()
          where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
            and source_dispatch_id in ${sql(ids)}
            and request_key like 'comercial-seguimiento:%' and status in ('pendiente','procesando','retenido')
          returning message_id
        ) update message set status='failed',error='suspension_administrativa'
          where organization_id=${actor.organizationId} and id in (select message_id from cancelados)`;
      }
      result={resultadoNegocio:"seguimiento_suspendido",cantidad:afectados.length};
    } else if(cmd.action==="seguimiento_reservar") {
      if(actor.userId) throw new ComercialError("sin_permiso",403);
      const [fila]=await sql`select snapshot from dispatch where id=${cmd.dispatchId} and organization_id=${actor.organizationId}
        and conversation_id=${cmd.conversationId} and scope_kind='commercial_followup' and status in ('en_vuelo','entregado') for update`;
      if(!fila || fila.snapshot.resultado) return {resultadoNegocio:"seguimiento_no_vigente"};
      const intentos=Number(fila.snapshot.intentosGeneracion??0);
      const aviso=Boolean(fila.snapshot.aviso);
      const control=aviso
        ? {motivo:await contextoNarrativaAviso(sql,actor.organizationId,cmd.conversationId,cmd.dispatchId)?null:"aviso_no_vigente",objetivo:undefined}
        : await evaluarSeguimiento(sql,cmd.dispatchId);
      if(control.motivo || intentos>=(aviso?1:2)) return {resultadoNegocio:"seguimiento_no_vigente",motivo:control.motivo};
      await sql`update dispatch set snapshot=snapshot||${JSON.stringify({
        intentosGeneracion:intentos+1,objetivoReserva:control.objetivo,
      })}::jsonb where id=${cmd.dispatchId}`;
      return {resultadoNegocio:"generacion_reservada",intento:intentos+1,objetivo:control.objetivo};
    } else if (cmd.action==="seguimiento_resultado") {
      if(actor.userId) throw new ComercialError("sin_permiso",403);
      return await guardarNarrativaAviso(sql,actor.organizationId,cmd.conversationId,cmd.dispatchId,cmd.texto) ??
        guardarSeguimiento(sql,actor.organizationId,cmd.conversationId,cmd.dispatchId,cmd.texto,cmd.omision);
    } else if (cmd.action==="decision_programar_seguimiento") {
      if(actor.userId) throw new ComercialError("sin_permiso",403);
      const c=await contexto(sql,actor,cmd.conversationId);
      const a={org:actor.organizationId,hilo:cmd.conversationId,contacto:String(c.contact_id)};
      await origenDecision(sql,a,cmd);
      let referencia:{gestionId:string}|{cotizacionId:string};
      if(cmd.gestionId) {
        if(!(await permisosGestion(sql,a.org,a.hilo,a.contacto,cmd.gestionId)).length)
          throw new ComercialError("sin_permiso_de_seguimiento",422);
        referencia={gestionId:cmd.gestionId};
      } else {
        if(!cmd.cotizacionId || !cmd.version) throw new ComercialError("decision_sin_objeto",422);
        const q=await cotizacionAviso(sql,a,cmd.cotizacionId,cmd.version);
        if(!["pendiente","aprobada"].includes(q.estado)) throw new ComercialError("decision_no_vigente",422);
        if(!await permisoSeguimiento(sql,a.org,a.hilo,cmd.cotizacionId))
          throw new ComercialError("sin_permiso_de_seguimiento",422);
        quoteId=cmd.cotizacionId;
        referencia={cotizacionId:quoteId};
      }
      const cantidad=await programarSeguimiento(sql,a.org,a.hilo,referencia,cmd.mensajeOrigenId,cmd.contactarDesde);
      result={...referencia,resultadoNegocio:cantidad?"seguimiento_programado":"sin_cambios",cantidad};
    } else if (cmd.action === "decision_ofrecer" || cmd.action === "decision_responder" ||
        cmd.action === "decision_revocar_aviso" || cmd.action === "decision_autorizar_aviso") {
      if (actor.userId) throw new ComercialError("sin_permiso",403);
      const c=await contexto(sql,actor,cmd.conversationId);
      if(c.channel!=="whatsapp" || !c.channel_thread_ref) throw new ComercialError("canal_no_disponible",422);
      const ambito={org:actor.organizationId,hilo:cmd.conversationId,contacto:String(c.contact_id)};
      const guardarAvisoAprobacion=async(id:string,version:number,mensaje:string,decisionId?:string,seguimiento?:boolean)=>{
        const [otro]=await sql`select 1 from comercial_evento a where a.organization_id=${ambito.org}
          and a.data->>'conversationId'=${ambito.hilo} and (
            (a.action='consulta_seguimiento' and a.data->>'mensajeOrigenId'=${mensaje})
            or (a.action='decision_responder' and a.data->>'resultadoNegocio'='gestion_seguimiento_autorizado'
              and a.data->>'mensajeOrigenId'=${mensaje})
            or (a.action='solicitar_aprobacion' and a.data->>'mensajeAvisoId'=${mensaje}
              and (a.cotizacion_id is distinct from ${id} or a.data->>'version' is distinct from ${String(version)})))`;
        if(otro) throw new ComercialError("evidencia_de_otro_aviso",422);
        const [revocado]=await sql`select 1 from message m where m.organization_id=${ambito.org}
          and m.conversation_id=${ambito.hilo} and m.id=${mensaje} and exists(
            select 1 from comercial_evento r join message posterior on posterior.organization_id=r.organization_id
              and posterior.id=r.data->>'mensajeOrigenId' and posterior.conversation_id=m.conversation_id
            where r.organization_id=m.organization_id and r.cotizacion_id=${id}
              and r.action='decision_revocar_aviso'
              and posterior.direction='in' and posterior.scope_kind='commercial'
              and posterior.created_at>=m.created_at)`;
        if(revocado) throw new ComercialError("permiso_aviso_revocado",422);
        const datos={conversationId:ambito.hilo,cotizacionId:id,version,mensajeAvisoId:mensaje,decisionContextual:true,decisionId,
          alcance:seguimiento?"gestion":"aprobacion"};
        await sql`insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
          select ${randomUUID()},${ambito.org},${id},${who},'solicitar_aprobacion',${JSON.stringify(datos)}::jsonb
          where not exists(select 1 from comercial_evento a where a.organization_id=${ambito.org}
            and a.cotizacion_id=${id} and a.action='solicitar_aprobacion'
            and a.data->>'version'=${String(version)} and a.data->>'mensajeAvisoId'=${mensaje})`;
        await sql`update comercial_evento set data=data||'{"estado":"pendiente","motivo":null}'::jsonb
          where organization_id=${ambito.org} and cotizacion_id=${id} and action='aviso_aprobacion'
            and data->>'version'=${String(version)} and data->>'estado'='bloqueado' and data->>'jobId' is null
            and data->>'motivo' in ('consentimiento_no_acreditado','permiso_aviso_revocado')`;
        const [conservado]=await sql`select data->>'alcance' as alcance from comercial_evento
          where organization_id=${ambito.org} and cotizacion_id=${id} and action='solicitar_aprobacion'
          and data->>'version'=${String(version)} and data->>'mensajeAvisoId'=${mensaje}
          order by created_at desc limit 1`;
        const alcance=conservado?.alcance==="gestion"?"gestion":"aprobacion";
        const seguimientosProgramados=alcance==="gestion" && await permisoSeguimiento(sql,ambito.org,ambito.hilo,id)
          ? await programarSeguimiento(sql,ambito.org,ambito.hilo,{cotizacionId:id},mensaje) : 0;
        return {cotizacionId:id,version,resultadoNegocio:"aviso_aprobacion_autorizado",alcance,seguimientosProgramados};
      };
      if(cmd.action==="decision_ofrecer") {
        if(cmd.operacion==="seguimiento_gestion") {
          const existentes=await permisosGestion(sql,ambito.org,ambito.hilo,ambito.contacto);
          if(existentes.some(p=>p.proyecto===cmd.proyecto)) throw new ComercialError("permiso_gestion_vigente",422);
        }
        await ofrecerDecision(sql,ambito,cmd);
        result={decisionId:randomUUID(),contactoId:ambito.contacto,resultadoNegocio:"pregunta_preparada"};
      } else if(cmd.action==="decision_responder") {
        const objeto=await responderDecision(sql,ambito,cmd);
        const recibo = {decisionId:objeto.decisionId,mensajePreguntaId:objeto.mensajePreguntaId,operacion:objeto.operacion};
        if(cmd.decision==="declinar") {
          result={...recibo,resultadoNegocio:"decision_declina_gestion"};
        } else if(objeto.operacion==="seguimiento_gestion") {
          const gestionId=String(objeto.decisionId);
          const cantidad=await programarSeguimiento(sql,ambito.org,ambito.hilo,{gestionId},cmd.mensajeOrigenId);
          result={...recibo,gestionId,alcance:"gestion",cantidad,resultadoNegocio:"gestion_seguimiento_autorizado"};
        } else if(objeto.operacion==="aviso_resolucion") {
          await comprobarObjetoAviso(sql,ambito,objeto.consultaId,cmd.mensajeOrigenId);
          await guardarPermisoAvisoConsulta(sql,ambito.org,who,ambito.hilo,objeto.consultaId,cmd.mensajeOrigenId,undefined,
            {decisionId:objeto.decisionId,mensajePreguntaId:objeto.mensajePreguntaId});
          await reactivarResolucionSinEnvio(sql,ambito.org,ambito.hilo,objeto.consultaId);
          result={...recibo,consultaId:objeto.consultaId,resultadoNegocio:"seguimiento_registrado"};
        } else if(objeto.operacion==="aviso_aprobacion") {
          quoteId=String(objeto.cotizacionId);
          result={...recibo,...await guardarAvisoAprobacion(quoteId,Number(objeto.version),cmd.mensajeOrigenId,objeto.decisionId,objeto.seguimientoGestion)};
        } else {
          quoteId=String(objeto.cotizacionId);
          const [q]=await sql`select q.*,v.snapshot from comercial_cotizacion q join comercial_version v
            on v.organization_id=q.organization_id and v.cotizacion_id=q.id and v.version=q.version
            where q.organization_id=${ambito.org} and q.conversation_id=${ambito.hilo} and q.contact_id=${ambito.contacto}
              and q.id=${quoteId} and q.version=${Number(objeto.version)} for update of q`;
          if(!q) throw new ComercialError("decision_no_vigente",422);
          const posponer=objeto.operacion==="posponer_propuesta";
          const cambio=await cambiarContinuidad(sql,ambito.org,q,q.snapshot as Snapshot,posponer);
          const evento={...cambio,conversationId:ambito.hilo,operacion:posponer?"posponer":"retomar",
            mensajeOrigenId:cmd.mensajeOrigenId,decisionId:objeto.decisionId,mensajePreguntaId:objeto.mensajePreguntaId};
          await sql`insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
            values(${randomUUID()},${ambito.org},${quoteId},${who},'continuidad_propuesta',${JSON.stringify(evento)}::jsonb)`;
          result={...recibo,...cambio};
        }
      } else if(cmd.action==="decision_revocar_aviso" && cmd.gestionId) {
        if(cmd.cotizacionId || cmd.version || cmd.consultaId) throw new ComercialError("decision_sin_objeto",422);
        const origen=await origenDecision(sql,ambito,cmd);
        const [permiso]=await permisosGestion(sql,ambito.org,ambito.hilo,ambito.contacto,cmd.gestionId);
        if(!permiso || String(origen.created_at)<String(permiso.evidencia_en))
          throw new ComercialError("permiso_aviso_no_encontrado",422);
        result={gestionId:cmd.gestionId,resultadoNegocio:"gestion_seguimiento_revocado"};
      } else if(cmd.cotizacionId && cmd.version && !cmd.consultaId) {
        quoteId=cmd.cotizacionId;
        const q=await cotizacionAviso(sql,ambito,quoteId,cmd.version);
        const m=await origenDecision(sql,ambito,cmd);
        if(cmd.action==="decision_revocar_aviso") {
          const [permiso]=await sql`select 1 from comercial_evento a join message evidencia
            on evidencia.organization_id=a.organization_id and evidencia.id=a.data->>'mensajeAvisoId'
            where a.organization_id=${ambito.org} and a.cotizacion_id=${quoteId} and a.action='solicitar_aprobacion'
              and evidencia.conversation_id=${ambito.hilo}
              and evidencia.direction='in' and evidencia.scope_kind='commercial' and evidencia.id<>${m.id}
              and evidencia.created_at<=${m.created_at}`;
          if(!permiso) {
            const [gestion]=await sql`select 1 from (${evidenciaGestion(sql,ambito.org,ambito.hilo,ambito.contacto,{
              proyecto:proyectoCotizacion(sql,sql`${ambito.org}`,sql`${quoteId}`),cotizacionId:sql`${quoteId}`,
            })}) g where g.evidencia_en<=${m.created_at} limit 1`;
            if(!gestion) throw new ComercialError("permiso_aviso_no_encontrado",422);
          }
          result={cotizacionId:quoteId,version:cmd.version,resultadoNegocio:"aviso_aprobacion_revocado"};
        } else {
          if(!["pendiente","aprobada"].includes(String(q.estado))) throw new ComercialError("decision_no_vigente",422);
          if((await leerDecisiones(sql,ambito)).some(d=>["aviso_aprobacion","aviso_resolucion","seguimiento_gestion"].includes(d.operacion)))
            throw new ComercialError("usar_decision_ofrecida",422);
          const [vigente]=await sql`select 1 from comercial_version v where v.organization_id=${ambito.org}
            and v.cotizacion_id=${quoteId} and v.version=${cmd.version}
            and (v.created_at<=${m.created_at} or exists(select 1 from comercial_evento e
              where e.organization_id=v.organization_id and e.cotizacion_id=v.cotizacion_id and e.action='preparar'
                and e.data->>'versionCreada'=v.version::text and e.data->>'mensajeOrigenId'=${m.id}))`;
          if(!vigente) throw new ComercialError("decision_fuera_de_contexto",422);
          result=await guardarAvisoAprobacion(quoteId,cmd.version,cmd.mensajeOrigenId,undefined,cmd.seguimientoGestion);
        }
      } else if(!cmd.consultaId || cmd.cotizacionId || cmd.version) {
        throw new ComercialError("decision_sin_objeto",422);
      } else if(cmd.action==="decision_revocar_aviso") {
        result={consultaId:cmd.consultaId,resultadoNegocio:"seguimiento_revocado"};
        if(!await revocarDecision(sql,ambito,cmd)) return result;
      } else {
        result={consultaId:cmd.consultaId,resultadoNegocio:"seguimiento_registrado"};
        if(!await autorizarAvisoDirecto(sql,ambito,cmd)) return result;
        await guardarPermisoAvisoConsulta(sql,ambito.org,who,ambito.hilo,cmd.consultaId,cmd.mensajeOrigenId,undefined,
          {declaracionDirecta:cmd.evidencia});
        await reactivarResolucionSinEnvio(sql,ambito.org,ambito.hilo,cmd.consultaId);
      }
    } else if (cmd.action === "consulta_seguimiento") {
      const solicitudes=await sql`select e.id,m.text,e.data->>'proyecto' as proyecto,e.data->>'consulta' as pregunta,
        exists(select 1 from comercial_evento s where s.organization_id=e.organization_id
          and s.action='consulta_seguimiento' and s.data->>'consultaId'=e.id
          and s.data->>'mensajeOrigenId'=m.id) as registrado
        from comercial_evento e join message m on m.organization_id=e.organization_id and m.conversation_id=${cmd.conversationId}
        join conversation c on c.id=m.conversation_id and c.organization_id=m.organization_id
        where e.organization_id=${actor.organizationId} and e.action='consulta_interna'
          and e.data->>'conversationId'=c.id and e.data->>'contactoId'=c.contact_id
          and m.id=${cmd.mensajeOrigenId} and m.direction='in' and m.scope_kind='commercial'
          and m.created_at>=e.created_at and m.created_at<=clock_timestamp()`;
      const normalizar=(s:string)=>s.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
      const texto=normalizar(String(solicitudes[0]?.text??""));
      const asunto=texto.split(/\b(?:sobre|acerca de)\b/u).at(-1)??"";
      const palabras=new Set(asunto.match(/\p{L}{4,}/gu)??[]);
      const coincidencias=solicitudes.filter(s=>{
        const palabrasTema=(valor:string)=>[...new Set(normalizar(valor).match(/\p{L}{4,}/gu)??[])].filter(p=>!["para","sobre","este","esta","consulta","proyecto","cuando","respuesta","whatsapp","tengan","exista"].includes(p));
        const titulo=palabrasTema(String(s.proyecto));
        const tema=new Set([...titulo,...palabrasTema(String(s.pregunta))]);
        const porTitulo=titulo.some(p=>palabras.has(p)) && [...tema].filter(p=>palabras.has(p)).length>=Math.min(2,titulo.length);
        return porTitulo || objetoEquivalente(String(s.pregunta),asunto,asunto);
      });
      const evidencia=cmd.avisoResolucion ? solicitudes.find(c=>c.id===cmd.consultaId) : coincidencias[0];
      const anteriores=cmd.avisoResolucion && await sql`select data->>'consultaId' as id from comercial_evento
        where organization_id=${actor.organizationId} and action='consulta_seguimiento'
        and data->>'conversationId'=${cmd.conversationId} and data->>'mensajeOrigenId'=${cmd.mensajeOrigenId}`;
      const acreditado=cmd.avisoResolucion
        ? evidencia && anteriores && anteriores.every(a=>a.id===cmd.consultaId) &&
          acreditaAvisoResolucion(String(evidencia.text),String(evidencia.pregunta),cmd.avisoResolucion)
        : /\bavisame\b[^.!?]{0,80}\bwhatsapp\b[^.!?]{0,120}\b(?:sobre|acerca de)\b/u.test(texto)
          && !/\b(?:no|nunca|cotizacion|pago)\b/u.test(texto) && coincidencias.length===1;
      if(!acreditado || evidencia?.id!==cmd.consultaId) throw new ComercialError("seguimiento_no_acreditado",422);
      if(evidencia.registrado) return {consultaId:cmd.consultaId,resultadoNegocio:"seguimiento_registrado"};
      await reactivarResolucionSinEnvio(sql,actor.organizationId,cmd.conversationId,cmd.consultaId);
      result={consultaId:cmd.consultaId,resultadoNegocio:"seguimiento_registrado"};
    } else if (cmd.action === "consulta_resolver") {
      exigirAdmin(actor);
      result=await estadoConsulta(sql,actor,cmd);
    } else if (cmd.action === "consulta_interna") {
      const c=await contexto(sql,actor,cmd.conversationId);
      const [origen]=await sql`select id,text,created_at from message where organization_id=${actor.organizationId}
        and conversation_id=${cmd.conversationId} and id=${cmd.mensajeOrigenId}
        and direction='in' and scope_kind='commercial' and created_at<=clock_timestamp()`;
      if(!origen) throw new ComercialError('mensaje_origen_invalido',422);
      const materiales=cmd.materiales ? await sql`select distinct m.id from dispatch d join message m
        on m.organization_id=d.organization_id and m.conversation_id=d.conversation_id and d.message_ids ? m.id
        join media_asset archivo on archivo.organization_id=m.organization_id and archivo.id=m.media_asset_id
        where d.organization_id=${actor.organizationId} and d.conversation_id=${cmd.conversationId}
          and d.id=${cmd.dispatchId??null} and d.status='entregado' and d.scope_kind='commercial'
          and d.message_ids ? ${cmd.mensajeOrigenId} and m.id=any(${cmd.materiales}::text[])
          and m.direction='in' and m.scope_kind='commercial' and m.type in ('image','document')
          and archivo.fetch_status='available' order by m.id` : [];
      if(cmd.materiales && (!cmd.consultaId || materiales.length!==new Set(cmd.materiales).size))
        throw new ComercialError("material_consulta_no_acreditado",422);
      const candidatas=await sql`select e.id,e.data,
        case when aporte.fecha>ultima.created_at then 'en_revision' else coalesce(ultima.estado,'pendiente') end as estado,
        ultima.created_at as respuesta_at
        from comercial_evento e left join lateral (
          select coalesce(r.data->>'estado','resuelta') as estado,r.created_at from comercial_evento r
          where r.organization_id=e.organization_id and r.action='consulta_resolver' and r.data->>'consultaId'=e.id
          order by r.created_at desc,r.id desc limit 1
        ) ultima on true
        left join lateral (select max(a.created_at) as fecha from comercial_evento a
          where a.organization_id=e.organization_id and a.action='consulta_contexto'
            and a.data->>'consultaId'=e.id and a.data->>'conversationId'=${cmd.conversationId}
            and a.data->>'reanuda'='true') aporte on true
        where e.organization_id=${actor.organizationId} and e.action='consulta_interna'
          and e.data->>'contactoId'=${String(c.contact_id)}
          and e.data->>'conversationId'=${cmd.conversationId} and (e.data->>'mensajeOrigenId'=${cmd.mensajeOrigenId}
          or e.id=${cmd.consultaId??null}
          or ((coalesce(ultima.estado,'pendiente')<>'resuelta' or aporte.fecha>ultima.created_at) and e.data->>'proyecto'=${cmd.proyecto}
            and e.data->>'tipo'=${cmd.tipo}))`;
      const frasesOrigen=String(origen.text).split(/[.!?;]+/u).map(f=>f.trim()).filter(Boolean);
      const indiceAsunto=(fragmento:string)=>{
        const limpiar=(f:string)=>f.replace(/^[¿¡]+|[.!?;]+$/gu,"").trim();
        const pista=limpiar(fragmento);
        if(!pista) return undefined;
        const coincidencias=frasesOrigen.map((f,i)=>limpiar(f).includes(pista)?i:-1).filter(i=>i>=0);
        return coincidencias.length===1?coincidencias[0]:undefined;
      };
      const asunto=cmd.asuntoConsulta;
      const indice=asunto ? indiceAsunto(asunto) : undefined;
      const ampliacionContextual=cmd.alcanceContextual && cmd.consultaId;
      if(asunto && (indice===undefined || (!cmd.alcanceContextual && !ampliacionContextual &&
          ![...objetoConsulta(asunto)].some(p=>objetoConsulta(cmd.consulta).has(p)))))
        throw new ComercialError("asunto_consulta_no_acreditado",422);
      const mismoOrigen=candidatas.find(x=>x.data.mensajeOrigenId===cmd.mensajeOrigenId &&
        (indice===undefined || typeof x.data.asuntoConsulta!=="string" || indiceAsunto(x.data.asuntoConsulta)===indice));
      const equivalentes=candidatas.filter(x=>x.data.consulta===cmd.consulta ||
        (!cmd.alcanceContextual && objetoEquivalente(String(x.data.consulta),cmd.consulta,String(origen.text))));
      const seleccionada=cmd.consultaId && candidatas.find(x=>x.id===cmd.consultaId &&
        x.data.proyecto===cmd.proyecto && x.data.tipo===cmd.tipo);
      if(cmd.consultaId && (!seleccionada || (mismoOrigen && mismoOrigen.id!==cmd.consultaId)))
        throw new ComercialError("consulta_no_ampliable",422);
      if(!seleccionada && !mismoOrigen && equivalentes.length>1) throw new ComercialError("seleccionar_consulta",422);
      const evidencia=cmd.alcanceContextual ? undefined : cmd.avisoResolucion;
      const antecedente=evidencia ? await sql`select data->>'consultaId' as id from comercial_evento
        where organization_id=${actor.organizationId} and action='consulta_seguimiento'
        and data->>'conversationId'=${cmd.conversationId} and data->>'mensajeOrigenId'=${cmd.mensajeOrigenId}` : [];
      const permiso=evidencia
        ? c.channel==="whatsapp" && (!asunto || indiceAsunto(evidencia.asunto)===indice) &&
          acreditaAvisoResolucion(String(origen.text),cmd.consulta,evidencia) && antecedente.every(a=>a.id===(mismoOrigen || seleccionada || equivalentes[0])?.id)
        : !cmd.alcanceContextual && !asunto && permisoAvisoConsulta(String(origen.text));
      const avisoResultado=evidencia ? {avisoResultado:permiso?"registrado":"no_acreditado"} : {};
      const anterior=mismoOrigen || seleccionada || equivalentes[0];
      if(anterior) {
        if(mismoOrigen && (anterior.data.proyecto!==cmd.proyecto || anterior.data.tipo!==cmd.tipo || anterior.data.consulta!==cmd.consulta))
          throw new ComercialError('mensaje_origen_reutilizado',422);
        const objetoOriginal=objetoConsulta(String(anterior.data.consulta));
        const aportes=[...objetoConsulta(String(origen.text))].filter(p=>!objetoOriginal.has(p));
        let ampliada=false;
        const reanuda=Boolean(seleccionada && ["resuelta","requiere_informacion"].includes(anterior.estado));
        if(reanuda && (!anterior.respuesta_at || origen.created_at<=anterior.respuesta_at))
          throw new ComercialError("aporte_anterior_a_respuesta",422);
        if(!mismoOrigen && (materiales.length || anterior.data.consulta!==cmd.consulta) && (seleccionada ||
          (aportes.length && aportes.some(p=>objetoConsulta(cmd.consulta).has(p))))) {
          const evidencia={conversationId:cmd.conversationId,consultaId:anterior.id,
            mensajeOrigenId:cmd.mensajeOrigenId,ampliacion:cmd.consulta,
            ...(reanuda && {reanuda:true}),
            ...(materiales.length && {materiales:materiales.map(m=>m.id)})};
          const [guardada]=await sql`insert into comercial_evento(id,organization_id,actor,action,data)
            select ${randomUUID()},${actor.organizationId},${who},'consulta_contexto',${JSON.stringify(evidencia)}::text::jsonb
            where not exists(select 1 from comercial_evento where organization_id=${actor.organizationId} and action='consulta_contexto'
            and data->>'consultaId'=${anterior.id} and data->>'conversationId'=${cmd.conversationId}
            and (data->>'mensajeOrigenId'=${cmd.mensajeOrigenId} or
              (data->>'ampliacion'=${cmd.consulta} and coalesce(data->'materiales','null'::jsonb)=${JSON.stringify(evidencia.materiales??null)}::jsonb
                and created_at>coalesce(${anterior.respuesta_at??null}::timestamp,'-infinity')))) returning id`;
          ampliada=Boolean(guardada);
        }
        const nuevoPermiso=permiso && !reanuda;
        if(nuevoPermiso) await guardarPermisoAvisoConsulta(sql,actor.organizationId,who,cmd.conversationId,anterior.id,cmd.mensajeOrigenId,evidencia);
        const existente={consultaId:anterior.id,proyecto:cmd.proyecto,estado:reanuda && ampliada?"en_revision":anterior.estado,
          ...(ampliada && materiales.length && {materialesVinculados:materiales.length}),
          resultadoNegocio:ampliada && cmd.consultaId?'consulta_ampliada':'sin_cambios',
          ...(evidencia && {avisoResultado:nuevoPermiso?"registrado":"no_acreditado"}),
          ...(nuevoPermiso && {seguimientoSolicitado:true})};
        await sql`insert into comercial_reintento(organization_id,actor,key,hash,result)
          values(${actor.organizationId},${who},${cmd.requestKey},${hash},${JSON.stringify(existente)}::text::jsonb)`;
        return existente;
      }
      const consultaId=randomUUID();
      result={consultaId,proyecto:cmd.proyecto,estado:'pendiente',resultadoNegocio:'consulta_registrada',...avisoResultado,
        contactoId:String(c.contact_id)};
      if(permiso) {
        await guardarPermisoAvisoConsulta(sql,actor.organizationId,who,cmd.conversationId,consultaId,cmd.mensajeOrigenId,evidencia);
        result.seguimientoSolicitado=true;
      }
    } else {
      let q: Record<string, unknown> | undefined;
      if (cmd.action === 'preparar' && !actor.userId) {
        if(!cmd.mensajeOrigenId)throw new ComercialError('falta_mensaje_origen',422);
        const [origen]=await sql`select id,text,created_at from message where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
          and id=${cmd.mensajeOrigenId} and direction='in' and scope_kind='commercial' and created_at<=clock_timestamp()`;
        if(!origen)throw new ComercialError('mensaje_origen_invalido',422);
        const contextual=cmd.evidencia!==undefined || cmd.dispatchId!==undefined;
        if(contextual) {
          if(!cmd.evidencia || !cmd.dispatchId) throw new ComercialError("decision_sin_evidencia",422);
          const c=await contexto(sql,actor,cmd.conversationId);
          await origenDecision(sql,{org:actor.organizationId,hilo:cmd.conversationId,contacto:String(c.contact_id)},
            {dispatchId:cmd.dispatchId,mensajeOrigenId:cmd.mensajeOrigenId,evidencia:cmd.evidencia});
        }
        const [anterior]=await sql`select q.* from comercial_evento e join comercial_cotizacion q on q.organization_id=e.organization_id and q.id=e.cotizacion_id
          where e.organization_id=${actor.organizationId} and q.conversation_id=${cmd.conversationId} and e.action='preparar'
          and e.data->>'mensajeOrigenId'=${cmd.mensajeOrigenId} order by e.created_at desc limit 1`;
        if(anterior){if(cmd.cotizacionId && cmd.cotizacionId!==anterior.id)throw new ComercialError('mensaje_origen_reutilizado',422);return {...await estadoCotizacion(sql,actor.organizationId,anterior),resultadoNegocio:'sin_cambios'};}
        const textoSolicitud=String(origen.text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
        if(!contextual && /\b(?:no|sin|evita)\s+(?:[\w]+\s+){0,8}(?:cotizar|cotice[sn]?|cotizacion(?:es)?|propuestas?)\b|\bno\s+(?:quiero|deseo|necesito|solicito|prepares?|generes?|registres?)\b[^.!?\n]{0,50}\bpresupuesto\b/u.test(textoSolicitud))
          throw new ComercialError('cotizacion_no_solicitada',422);
        const todas=await sql`select q.*,v.snapshot,v.created_at as version_created_at,proyecto.nombre as proyecto
          from comercial_cotizacion q join comercial_version v
          on v.organization_id=q.organization_id and v.cotizacion_id=q.id and v.version=q.version
          left join lateral (select data->>'proyecto' as nombre from comercial_evento
            where organization_id=q.organization_id and cotizacion_id=q.id and action='preparar'
            and data->>'versionCreada' is not null and data->>'proyecto' is not null
            order by created_at desc limit 1) proyecto on true
          where q.organization_id=${actor.organizationId} and q.conversation_id=${cmd.conversationId}`;
        if(cmd.nuevaNegociacion && (cmd.cotizacionId || cmd.actualizarAlcance))
          throw new ComercialError('intencion_proyecto_incompatible',422);
        if(cmd.cotizacionId || cmd.actualizarAlcance){
          q=todas.find(x=>x.id===cmd.cotizacionId);
          if(!q || !cmd.actualizarAlcance)throw new ComercialError('seleccionar_negociacion',422);
          if(cmd.version!==q.version)throw new ComercialError('version_desactualizada');
          const snapshot=q.snapshot as Snapshot;
          const anteriores=new Set(snapshot.conceptos.filter(({producto})=>producto.tipo!=='extra').map(({producto})=>producto.id));
          const vigentes=await catalogo(sql,actor.organizationId);
          const solicitados=cmd.propuesta.conceptos.filter(({productoId})=>vigentes.some(p=>p.id===productoId && p.tipo!=='extra'));
          if(!solicitados.some(({productoId})=>anteriores.has(productoId)) ||
            solicitados.some(({productoId})=>!anteriores.has(productoId)))
            throw new ComercialError('alcance_de_otro_proyecto',422);
          if(new Date(origen.created_at).getTime()<new Date(String(q.version_created_at)).getTime())
            throw new ComercialError('mensaje_anterior_a_version',422);
          if(contextual && q.proyecto && cmd.proyecto!==q.proyecto)
            throw new ComercialError("alcance_de_otro_proyecto",422);
          if(!contextual) {
          const palabras = palabrasProyecto(String(origen.text));
          if(q.proyecto) {
            if(!cmd.proyecto || palabrasProyecto(cmd.proyecto).join(" ")!==palabrasProyecto(String(q.proyecto)).join(" "))
              throw new ComercialError('alcance_de_otro_proyecto',422);
            const candidatas=todas.filter(x=>x.proyecto && palabrasProyecto(String(x.proyecto))
              .filter(p=>p.length>3).some(p=>palabras.includes(p)));
            const porFolio=palabras.some(p=>[6,8].includes(p.length) && String(q!.id).startsWith(p)
              && todas.filter(x=>String(x.id).startsWith(p)).length===1);
            if(!porFolio && (candidatas.length!==1 || candidatas[0]?.id!==q.id))
              throw new ComercialError('seleccionar_negociacion',422);
          } else {
            const [otroProyecto] = await sql`select id from message where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
              and direction='in' and scope_kind='commercial' and created_at>${String(q.version_created_at)} and created_at<=${origen.created_at}
              and text ~* '(proyecto[[:space:]]+nuevo|nuevo[[:space:]]+proyecto|otro[[:space:]]+proyecto)'
              and text !~* '(no[[:space:]]+(es[[:space:]]+)?(un[[:space:]]+)?(proyecto[[:space:]]+nuevo|nuevo[[:space:]]+proyecto|otro[[:space:]]+proyecto))'
              limit 1`;
            if(otroProyecto) throw new ComercialError('seleccionar_negociacion',422);
          }
          if(/^(s[ií]|ok|vale|de acuerdo|s[ií][,\s]+av[ií]same)[.!\s]*$/iu.test(String(origen.text).trim()))throw new ComercialError('cambio_alcance_no_acreditado',422);
          }
        } else if(todas.length && !cmd.nuevaNegociacion) {
          throw new ComercialError('seleccionar_negociacion',422);
        } else if(!contextual && !/\bcotiz(?:ame|alo|arla)\b|\b(?:quiero|necesito|solicito|deseo|prepara|genera|envia|manda|haz|dame|podrias|puedes)\w*\b[^.!?\n]{0,60}\b(?:cotizar|cotizacion|contratar|propuesta)\b/u.test(textoSolicitud)) {
          const [previo] = await sql`select direction,text,status,ai_generated from message
            where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
            and scope_kind='commercial' and created_at < ${origen.created_at}
            order by created_at desc, id desc limit 1`;
          if (previo?.direction !== "out" || !previo.ai_generated ||
            !["sent","delivered","read"].includes(previo.status) || !confirmaPreparacion(String(origen.text ?? ""), String(previo.text ?? "")))
            throw new ComercialError("falta_solicitud_comercial",422);
        }
      }
      if (cmd.action !== "preparar") {
        [q] = await sql`select * from comercial_cotizacion where organization_id=${actor.organizationId} and id=${cmd.cotizacionId} and conversation_id=${cmd.conversationId} for update`;
        if (!q) throw new ComercialError("no_encontrada",404);
        if (q.version !== cmd.version) throw new ComercialError("version_desactualizada");
      }
      if (cmd.action === "preparar" || cmd.action === "revisar") {
        if (q?.estado === "aceptada") throw new ComercialError("ya_aceptada");
        if (q?.estado === "pospuesta") throw new ComercialError("propuesta_pospuesta");
        const consultaId=cmd.action==="preparar"?cmd.consultaId:undefined;
        if(consultaId && cmd.action==="preparar"){
          const [consulta]=await sql`select data->>'proyecto' as proyecto from comercial_evento
            where organization_id=${actor.organizationId} and id=${consultaId} and action='consulta_interna'
            and data->>'conversationId'=${cmd.conversationId}`;
          if(!consulta?.proyecto || !cmd.proyecto ||
             palabrasProyecto(cmd.proyecto).join(" ")!==palabrasProyecto(consulta.proyecto).join(" "))
            throw new ComercialError("alcance_de_otro_proyecto",422);
        }
        const snapshot = calcular(cmd.propuesta, await catalogo(sql,actor.organizationId), new Date(), Boolean(actor.userId));
        if(consultaId) snapshot.requiereAprobacion=true;
        const version = q ? Number(q.version) + 1 : 1;
        quoteId = q ? String(q.id) : randomUUID();
        // Toda revisión requiere decisión nueva, incluso con precios del catálogo aprobados.
        const estado = q || snapshot.requiereAprobacion ? "pendiente" : "aprobada";
        if (!q) {
          const c = await contexto(sql,actor,cmd.conversationId);
          await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado,aprobada_version)
            values(${quoteId},${actor.organizationId},${cmd.conversationId},${String(c.contact_id)},${version},${estado},${estado === "aprobada" ? version : null})`;
        } else await sql`update comercial_cotizacion set version=${version},estado=${estado},aprobada_version=null where organization_id=${actor.organizationId} and id=${quoteId}`;
        await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot) values(${randomUUID()},${actor.organizationId},${quoteId},${version},${JSON.stringify(snapshot)}::text::jsonb)`;
        result = { cotizacionId: quoteId, negociacionId:quoteId, version, estado, snapshot,
          resultadoNegocio: q ? 'revision_creada' : 'cotizacion_creada',
          folio: await folioVisible(sql, actor.organizationId, cmd.conversationId, quoteId),
          consentimiento:await consentimiento(sql,actor.organizationId,quoteId,version) };
      } else if (q) {
        quoteId = String(q.id);
        const [v] = await sql`select snapshot,created_at from comercial_version where organization_id=${actor.organizationId} and cotizacion_id=${quoteId} and version=${cmd.version}`;
        const snapshot = v!.snapshot as Snapshot;
        if (cmd.action === "continuidad_propuesta") {
          const c = await contexto(sql,actor,cmd.conversationId);
          if (q.contact_id!==c.contact_id) throw new ComercialError("no_encontrada",404);
          const cambia = await verificarContinuidad(sql,actor.organizationId,cmd);
          const posponer=cmd.operacion==="posponer";
          if (!cambia || (posponer && q.estado==="pospuesta")) {
            return {...await estadoCotizacion(sql,actor.organizationId,q),resultadoNegocio:"sin_cambios"};
          }
          result=await cambiarContinuidad(sql,actor.organizationId,q,snapshot,posponer);
        } else if (cmd.action === "decidir") {
          exigirAdmin(actor);
          if (q.estado !== "pendiente") throw new ComercialError("estado_invalido");
          if (cmd.decision==="aprobar") {
            const [revisar] = await sql`select data->>'requiereNuevaVersion' as nueva from comercial_evento where organization_id=${actor.organizationId}
              and cotizacion_id=${quoteId} and action='continuidad_propuesta' and data->>'operacion'='retomar'
              and data->>'version'=${String(cmd.version)} order by created_at desc,id desc limit 1`;
            if (revisar && (revisar.nueva==="true" || requiereVersionAlRetomar(snapshot, await catalogo(sql,actor.organizationId))))
              throw new ComercialError("requiere_nueva_version");
          }
          if (cmd.decision === "aprobar" && (snapshot.unico === null || snapshot.mensual === null)) throw new ComercialError("importe_pendiente");
          await sql`update comercial_cotizacion set estado=${cmd.decision === "aprobar" ? "aprobada" : "rechazada"},aprobada_version=${cmd.decision === "aprobar" ? cmd.version : null}
            where organization_id=${actor.organizationId} and id=${quoteId}`;
          if (cmd.decision === "aprobar") {
            // Registrar la intención junto a la decisión, sin enviar mientras
            // no exista evidencia verificable de autorización del destinatario.
            const aviso = { version: cmd.version, conversationId: cmd.conversationId,
              contactId: q.contact_id, estado: "pendiente", motivo: "consentimiento_no_acreditado" };
            await sql`insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
              select ${randomUUID()},${actor.organizationId},${quoteId},'sistema','aviso_aprobacion',${JSON.stringify(aviso)}::text::jsonb
              where not exists(select 1 from comercial_evento anterior where anterior.organization_id=${actor.organizationId}
                and anterior.cotizacion_id=${quoteId} and anterior.action='aviso_aprobacion'
                and anterior.data->>'version'=${String(cmd.version)} and anterior.data ? 'jobId')`;
          }
          result = { cotizacionId: quoteId, version: cmd.version, estado: cmd.decision === "aprobar" ? "aprobada" : "rechazada" };
        } else if (cmd.action === "solicitar_aprobacion") {
          if (!['pendiente','aprobada'].includes(String(q.estado))) throw new ComercialError("estado_invalido");
          const permiso=await consentimiento(sql,actor.organizationId,quoteId,cmd.version);
          const recuperacion = cmd.eventoDiagnosticoId;
          if (recuperacion) {
            const c = await contexto(sql, actor, cmd.conversationId);
            const hashOrigen = createHash('sha256').update(cmd.conversationId + ':' + cmd.mensajeAvisoId).digest('hex');
            const [evento] = await sql`select id from comercial_evento where id=${recuperacion}
              and organization_id=${actor.organizationId} and cotizacion_id=${quoteId} and action='diagnostico_consentimiento_inc01'
              and data->>'conversationId'=${cmd.conversationId} and data->>'version'=${String(cmd.version)}
              and data->>'mensajeAvisoId'=${cmd.mensajeAvisoId ?? null}
              and data->'diagnosticoInc01'->>'resultadoRegistro'='persistido'
              and data->'diagnosticoInc01'->>'origenHash'=${hashOrigen}`;
            if (!evento || c.contact_id !== q.contact_id) throw new ComercialError('evidencia_diagnostica_invalida',422);
          }
          const alcance = process.env.INC01_DIAGNOSTICO_ACTIVO === 'true' && actor.role === 'bot' && !actor.userId &&
            actor.organizationId === 'org_cp8uoa1ukrhkgtv5kix0' && q.contact_id === 'ct_1nldr78yp983ivg9x7jt' &&
            cmd.conversationId === 'cv_23blpiykaljo7xnuwywg' && quoteId === '7cca677e-38ab-4395-8386-6df9435c0da2' &&
            cmd.version === 1 && q.estado === 'pendiente';
          if(permiso.registrado)return {...await estadoCotizacion(sql,actor.organizationId,q),consentimiento:permiso};
          if (cmd.mensajeAvisoId) {
            const c = await contexto(sql, actor, cmd.conversationId);
            if (c.contact_id !== q.contact_id) throw new ComercialError('consentimiento_no_acreditado',422);
            const [origenVinculado]=await sql`select cotizacion_id,data->>'versionCreada' as version from comercial_evento where organization_id=${actor.organizationId} and action='preparar'
              and data->>'mensajeOrigenId'=${cmd.mensajeAvisoId} and data->>'versionCreada' is not null order by created_at desc limit 1`;
            if(origenVinculado && origenVinculado.cotizacion_id!==quoteId)throw new ComercialError('consentimiento_de_otra_negociacion',422);
            if(origenVinculado && origenVinculado.version!==String(cmd.version))throw new ComercialError('consentimiento_no_acreditado',422);

            const [m] = await sql`select text,created_at,wa_message_id from message where organization_id=${actor.organizationId}
              and conversation_id=${cmd.conversationId} and id=${cmd.mensajeAvisoId} and direction='in'
              and scope_kind='commercial' and created_at<=clock_timestamp() and (created_at>=${v!.created_at} or exists(select 1 from comercial_evento origen where origen.organization_id=${actor.organizationId} and origen.cotizacion_id=${quoteId} and origen.action='preparar' and origen.data->>'mensajeOrigenId'=${cmd.mensajeAvisoId} and origen.data->>'versionCreada'=${String(cmd.version)}))`;
            if (recuperacion && !m?.wa_message_id) throw new ComercialError('evidencia_diagnostica_invalida',422);
            const diagnostico = Boolean(alcance && m?.wa_message_id);
            const [usado] = diagnostico ? await sql`select id from comercial_evento
              where organization_id=${actor.organizationId} and cotizacion_id=${quoteId} and action='diagnostico_consentimiento_inc01'
                and data->>'version'=${String(cmd.version)} and data->>'mensajeAvisoId'=${cmd.mensajeAvisoId} limit 1` : [];
            if (usado) return {cotizacionId:quoteId,version:cmd.version,estado:q.estado,
              consentimiento:{registrado:false,preguntaPendiente:false},diagnosticoInc01:true,eventoId:usado.id};
            if (revalidarDiagnostico) return estadoCotizacion(sql,actor.organizationId,q);
            const [consultaPosterior] = m && !origenVinculado ? await sql`select id from comercial_evento
              where organization_id=${actor.organizationId} and action='consulta_interna'
              and data->>'conversationId'=${cmd.conversationId} and created_at>${v!.created_at} and created_at<=${m.created_at}
              order by created_at desc limit 1` : [];
            if(m && consultaPosterior) {
              const ref=referenciaAvisoExplicita(String(m.text));
              if(!ref || ref.version!==cmd.version || (ref.id!==quoteId &&
                (![6,8].includes(ref.id.length) || !quoteId.startsWith(ref.id) ||
                  await hayColisionDeFolio(sql,actor.organizationId,cmd.conversationId,quoteId,ref.id))))
                throw new ComercialError('consentimiento_de_otra_negociacion',422);
            }
            // Sin el vínculo de creación, una frase espontánea no elige entre varias cotizaciones.
            const natural = m ? autorizacionAvisoNatural(String(m.text)) : null;
            const [alternativa]=m&&natural&&!origenVinculado?await sql`select 1 from comercial_cotizacion
              where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
                and id<>${quoteId} and created_at<=${m.created_at} limit 1`:[];
            const [nuevoProyecto] = m && natural && !origenVinculado ? await sql`select 1 from message
              where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
                and direction='in' and scope_kind='commercial' and created_at>${String(q.created_at)}::timestamp and created_at<=${m.created_at}
                and text ~* '(proyecto[[:space:]]+nuevo|nuevo[[:space:]]+proyecto|otro[[:space:]]+proyecto)'
                and text !~* '(no[[:space:]]+(es[[:space:]]+)?(un[[:space:]]+)?(proyecto[[:space:]]+nuevo|nuevo[[:space:]]+proyecto|otro[[:space:]]+proyecto))'
              limit 1` : [];
            let completa = Boolean(natural && !alternativa && !nuevoProyecto);
            const objeto = m && objetoAvisoNatural(String(m.text));
            if (m && objeto) {
              // Usa la versión que existía al recibir el mensaje y sus conceptos congelados.
              const candidatas = await sql`select c.id,version_en_origen.version,version_en_origen.snapshot
                from comercial_cotizacion c join lateral (
                  select version,snapshot from comercial_version where organization_id=c.organization_id
                    and cotizacion_id=c.id and created_at<=${m.created_at} order by version desc limit 1
                ) version_en_origen on true
                where c.organization_id=${actor.organizationId} and c.conversation_id=${cmd.conversationId}`;
              const coincide = candidatas.filter(({snapshot}) => (snapshot as Snapshot).conceptos
                .some(({producto})=>coincideObjetoAviso(objeto,producto.nombre)));
              if (coincide.length !== 1 || coincide[0]!.id !== quoteId) throw new ComercialError('seleccionar_negociacion',422);
              if (coincide[0]!.version !== cmd.version) throw new ComercialError('consentimiento_no_acreditado',422);
              completa = true;
            }
            if (m && natural === 'vigente' && alternativa && !nuevoProyecto) {
              // Solo una preparación persistida puede anclar «vigente» entre varias propuestas.
              const activas = await sql`select distinct e.cotizacion_id,e.created_at from comercial_evento e
                join message origen on origen.organization_id=e.organization_id and origen.id=e.data->>'mensajeOrigenId'
                where e.organization_id=${actor.organizationId} and e.action='preparar'
                  and e.data->>'conversationId'=${cmd.conversationId} and e.data->>'versionCreada' is not null
                  and origen.conversation_id=${cmd.conversationId} and origen.scope_kind='commercial' and origen.direction='in'
                  and e.created_at<=${m.created_at}
                order by e.created_at desc fetch first 1 row with ties`;
              const activa = activas.length === 1 ? activas[0] : undefined;
              if (activa && activa.cotizacion_id !== quoteId) throw new ComercialError('seleccionar_negociacion',422);
              completa = activa?.cotizacion_id === quoteId;
            }
            if (m && !completa) {
              const referencia = referenciaAvisoExplicita(String(m.text));
              if (diagnostico && referencia && (referencia.version !== cmd.version ||
                (referencia.id !== quoteId.toLowerCase() && !([6, 8].includes(referencia.id.length) && quoteId.toLowerCase().startsWith(referencia.id))))) {
                throw new ComercialError('consentimiento_de_otra_negociacion',422);
              }
              if (referencia?.version === cmd.version) {
                const id = quoteId.toLowerCase();
                if (referencia.id === id) completa = true;
                else if ([6, 8].includes(referencia.id.length) && id.startsWith(referencia.id)) {
                  if (await hayColisionDeFolio(sql, actor.organizationId, cmd.conversationId, quoteId, referencia.id)) {
                    throw new ComercialError('seleccionar_negociacion',422);
                  }
                  completa = true;
                }
              }
            }
            if (recuperacion && !completa) throw new ComercialError('consentimiento_no_acreditado',422);
            if(!completa){
              const [pregunta]=m?await sql`select e.created_at from comercial_evento e where e.organization_id=${actor.organizationId} and e.cotizacion_id=${quoteId}
                and e.action='solicitar_aprobacion' and e.data->>'version'=${String(cmd.version)} and e.created_at<=${m.created_at}
                and not exists(select 1 from comercial_evento otra where otra.organization_id=e.organization_id and otra.action='solicitar_aprobacion'
                  and otra.data->>'conversationId'=${cmd.conversationId} and otra.created_at>e.created_at and otra.created_at<=${m.created_at}) limit 1`:[];
              const [salida]=m&&pregunta?await sql`select text,direction from message where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
                and scope_kind='commercial' and id<>${cmd.mensajeAvisoId} and created_at>=${pregunta.created_at} and created_at<=${m.created_at}
                order by created_at desc,id desc limit 1`:[];
              const preguntaVigente = salida?.direction === 'out' && preguntaDeAviso(String(salida.text));
              const ambigua = Boolean(natural && (nuevoProyecto || (alternativa && !preguntaVigente)));
              const rechazada = !m || salida?.direction !== 'out' ||
                !(natural && preguntaVigente) && !respuestaAvisoEnContexto(String(m.text),String(salida.text));
              if (diagnostico && (ambigua || rechazada)) {
                const motivoNormal = ambigua ? nuevoProyecto ? 'proyecto_nuevo' : 'varias_cotizaciones_sin_pregunta_vigente'
                  : !pregunta ? 'solicitud_previa_no_vigente' : salida?.direction !== 'out' ? 'salida_previa_no_inequivoca'
                  : !preguntaVigente ? 'pregunta_de_aviso_no_reconocida' : 'respuesta_de_aviso_no_reconocida';
                diagnosticoAviso = { aplicado: true, herramienta: 'comercial_solicitar_aprobacion',
                  resultadoNormal: ambigua ? 'seleccionar_negociacion' : 'consentimiento_no_acreditado', motivoNormal,
                  bloqueoEspontaneo: !natural ? 'autorizacion_no_reconocida' : nuevoProyecto ? 'proyecto_nuevo' : alternativa ? 'cotizacion_anterior' : null,
                  condicionesOmitidas: [motivoNormal], consentimientoRegistrado:true, resultadoRegistro:'persistido',
                  origenHash: createHash('sha256').update(`${cmd.conversationId}:${cmd.mensajeAvisoId}`).digest('hex') };
              }
              if (ambigua && !diagnosticoAviso) throw new ComercialError('seleccionar_negociacion',422);
              if (rechazada && !diagnosticoAviso) {
                throw new ComercialError('consentimiento_no_acreditado',422);
              }
            }
          }else if(permiso.preguntaPendiente)return await estadoCotizacion(sql,actor.organizationId,q);
          if(cmd.mensajeAvisoId && !diagnosticoAviso) await sql`update comercial_evento set data=data||'{"estado":"pendiente","motivo":null}'::jsonb where organization_id=${actor.organizationId} and cotizacion_id=${quoteId} and action='aviso_aprobacion' and data->>'version'=${String(cmd.version)} and data->>'estado'='bloqueado' and data->>'motivo'='consentimiento_no_acreditado' and data->>'jobId' is null`;
          result = { cotizacionId: quoteId, version: cmd.version, estado: q.estado, consentimiento:{registrado:Boolean(cmd.mensajeAvisoId && !diagnosticoAviso),preguntaPendiente:!cmd.mensajeAvisoId} };
        } else if (cmd.action === "aceptar") {
          if (q.estado === "aceptada" && q.aprobada_version === cmd.version && q.accepted_message_id === cmd.mensajeId) {
            return { cotizacionId: quoteId, version: cmd.version, estado: "aceptada" };
          }
          if (q.estado !== "aprobada" || q.aprobada_version !== cmd.version) throw new ComercialError("falta_aprobacion");
          const general = cobrosGenerales(actor.organizationId);
          const contextual = cmd.tipoAceptacion !== undefined;
          const [m] = await sql`select m.id,m.text,m.created_at from message m join comercial_version v on v.organization_id=m.organization_id
            and v.cotizacion_id=${quoteId} and v.version=${cmd.version}
            where m.organization_id=${actor.organizationId} and m.conversation_id=${cmd.conversationId} and m.id=${cmd.mensajeId}
            and m.direction='in' and m.scope_kind='commercial' and m.created_at >= v.created_at
            and m.created_at <= clock_timestamp()
            and (not ${general || contextual} or (m.created_at>clock_timestamp()-interval '24 hours'
              and (${Boolean(actor.userId)} or exists(select 1 from dispatch d
                where d.organization_id=m.organization_id and d.conversation_id=m.conversation_id
                and d.id=${cmd.dispatchId ?? null} and d.scope_kind='commercial'
                and d.status in ('en_vuelo','entregado') and d.message_ids ? m.id))
              and not exists(select 1 from message posterior where posterior.organization_id=m.organization_id
                and posterior.conversation_id=m.conversation_id and posterior.direction='in' and posterior.scope_kind='commercial'
                and (posterior.created_at,posterior.id)>(m.created_at,m.id))
              and not exists(select 1 from comercial_cotizacion usada where usada.organization_id=m.organization_id
                and usada.conversation_id=m.conversation_id and usada.accepted_message_id=m.id)))
            and m.created_at >= coalesce((select max(created_at) from comercial_evento where organization_id=${actor.organizationId}
              and cotizacion_id=${quoteId} and action='decidir'),v.created_at)`;
          if (!m) throw new ComercialError("evidencia_aceptacion_invalida",422);
          const texto = String(m.text ?? "");
          const pedidoPrevisto = idPedidoPilotoClip(actor.organizationId, cmd.conversationId, quoteId, cmd.version);
          const intencion = cmd.evidencia===undefined ? interpretarAceptacion(metodosPagoAutorizados(actor.organizationId, cmd.conversationId, pedidoPrevisto)
            ? aceptacionConPreferencia(texto) : texto, [
            snapshot.especial ?? "", ...snapshot.conceptos.map(concepto => concepto.producto.nombre),
          ]) : null;
          const [pregunta] = await sql`select e.cotizacion_id,e.data->>'version' as version
            from comercial_evento e join message anterior on anterior.id=e.data->>'messageId'
              and anterior.organization_id=e.organization_id
            where e.organization_id=${actor.organizationId} and e.action='aviso_aprobacion'
              and anterior.conversation_id=${cmd.conversationId} and anterior.direction='out'
              and anterior.scope_kind='commercial' and anterior.status in ('sent','delivered','read')
              and anterior.id=(select id from message where organization_id=${actor.organizationId}
                and conversation_id=${cmd.conversationId} and scope_kind='commercial' and id<>${cmd.mensajeId}
                and created_at<=${m.created_at} order by created_at desc,id desc limit 1)`;
          const preguntaCoincide = pregunta?.cotizacion_id === quoteId && pregunta?.version === String(cmd.version);
          let acreditada: boolean;
          if (contextual) {
            if (!cmd.dispatchId || !cmd.evidencia || actor.userId) throw new ComercialError("evidencia_aceptacion_invalida",422);
            await origenDecision(sql,{org:actor.organizationId,hilo:cmd.conversationId,contacto:String(q.contact_id)},
              {dispatchId:cmd.dispatchId,mensajeOrigenId:cmd.mensajeId,evidencia:cmd.evidencia});
            if (cmd.importeAceptado !== undefined && (cmd.importeAceptado !== snapshot.unico ||
                !Array.from(texto.matchAll(/(?<![\d.,])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?!\d|[.,]\d)/gu)).some(([monto]) => {
                  try { return mxnACentavos(monto.replaceAll(",","")) === cmd.importeAceptado; }
                  catch { return false; }
                }))) throw new ComercialError("importe_aceptacion_distinto",422);
            if (cmd.versionAceptada !== undefined && (cmd.versionAceptada !== cmd.version ||
                !new RegExp(`\\bversion\\s+${cmd.versionAceptada}\\b`, "u").test(palabrasProyecto(texto).join(" "))))
              throw new ComercialError("version_desactualizada",422);
            const candidatas = await sql<{id:string;proyecto:string|null}[]>`select c.id,
              coalesce(${proyectoCotizacion(sql,sql`c.organization_id`,sql`c.id`)},v.snapshot->>'especial') proyecto
              from comercial_cotizacion c join comercial_version v on v.organization_id=c.organization_id
                and v.cotizacion_id=c.id and v.version=c.version
              where c.organization_id=${actor.organizationId} and c.conversation_id=${cmd.conversationId}
                and (${cmd.versionAceptada ?? null}::int is null or c.version=${cmd.versionAceptada ?? null})
                and (${cmd.importeAceptado ?? null}::text is null or v.snapshot->>'unico'=${cmd.importeAceptado?.toString() ?? null})
                and c.contact_id=${String(q.contact_id)} and c.estado='aprobada' and c.aprobada_version=c.version`;
            let seleccion: (typeof candidatas)[number][] = candidatas;
            if (cmd.referenciaAceptacion) {
              const normal = (s:string) => palabrasProyecto(s).join(" ");
              const referencia = normal(cmd.referenciaAceptacion);
              if (!referencia || !(` ${normal(texto)} `).includes(` ${referencia} `))
                throw new ComercialError("seleccionar_negociacion",422);
              seleccion = candidatas.filter(c => (c.proyecto && normal(c.proyecto) === referencia)
                || normal(c.id) === referencia || ([6,8].includes(referencia.length) && c.id.toLowerCase().startsWith(referencia)));
              if (seleccion.length !== 1 || seleccion[0]?.id !== quoteId)
                throw new ComercialError("seleccionar_negociacion",422);
            }
            acreditada = cmd.tipoAceptacion === "respuesta" ? preguntaCoincide :
              preguntaCoincide || (seleccion.length === 1 && seleccion[0]?.id === quoteId && (!pregunta || Boolean(cmd.referenciaAceptacion)));
          } else if(cmd.evidencia!==undefined) {
            if(!cmd.dispatchId || !preguntaCoincide) throw new ComercialError("evidencia_aceptacion_invalida",422);
            await origenDecision(sql,{org:actor.organizationId,hilo:cmd.conversationId,contacto:String(q.contact_id)},
              {dispatchId:cmd.dispatchId,mensajeOrigenId:cmd.mensajeId,evidencia:cmd.evidencia});
            const [usada]=await sql`select 1 from comercial_cotizacion usada
              where usada.organization_id=${actor.organizationId} and usada.conversation_id=${cmd.conversationId}
                and usada.accepted_message_id=${cmd.mensajeId}`;
            acreditada=!usada;
          } else if (general) {
            const folioCorto = texto.match(/\bfolio\s+([a-f0-9]{6})\b/i)?.[1]?.toLowerCase();
            if (folioCorto && await hayColisionDeFolio(sql, actor.organizationId, cmd.conversationId, quoteId, folioCorto)) {
              throw new ComercialError('seleccionar_negociacion',422);
            }
            const candidatas = await sql<{id:string;version:number;snapshot:Snapshot}[]>`select c.id,c.version,v.snapshot
              from comercial_cotizacion c join comercial_version v on v.organization_id=c.organization_id
                and v.cotizacion_id=c.id and v.version=c.version
              where c.organization_id=${actor.organizationId} and c.conversation_id=${cmd.conversationId}
                and c.estado='aprobada' and c.aprobada_version=c.version`;
            const frase = aceptacionConPreferencia(texto);
            const coincidencias = candidatas.filter(c => coincideAceptacionComercial(frase, {
              id:c.id, version:c.version, importe:c.snapshot.unico,
              alcances:[c.snapshot.especial ?? "", ...c.snapshot.conceptos.map(concepto => concepto.producto.nombre)],
            }) === "explicita");
            const sinProyectoNiFolio = !/\bfolio\b/i.test(frase) && coincideAceptacionComercial(frase, {
              id:quoteId, version:cmd.version, importe:snapshot.unico, alcances:[],
            }) === "explicita";
            acreditada = coincidencias.length === 1 ? coincidencias[0]?.id === quoteId && (!sinProyectoNiFolio || !pregunta || preguntaCoincide) :
              Boolean(preguntaCoincide && (intencion === "breve" ||
                coincidencias.some(c => c.id === quoteId)));
          } else {
            const [otraAprobada] = await sql`select 1 from comercial_cotizacion
              where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
                and id<>${quoteId} and estado='aprobada' limit 1`;
            acreditada = Boolean(intencion && (pregunta ? preguntaCoincide : intencion === 'explicita' && !otraAprobada));
          }
          if (!acreditada) {
            throw new ComercialError("intencion_aceptacion_no_acreditada",422);
          }
          await sql`update comercial_cotizacion set estado='aceptada',accepted_message_id=${cmd.mensajeId} where organization_id=${actor.organizationId} and id=${quoteId}`;
          result = { cotizacionId: quoteId, version: cmd.version, estado: "aceptada" };
        } else if (cmd.action === "contratar") {
          if (q.estado !== "aceptada" || q.aprobada_version !== cmd.version) throw new ComercialError("falta_aceptacion");
          const idPrevisto = idPedidoPilotoClip(actor.organizationId, cmd.conversationId, quoteId, cmd.version);
          const dentroDelAlcance = (organizacionClip() === actor.organizationId &&
            alcanceCobro(actor.organizationId, cmd.conversationId, idPrevisto)) ||
            metodosPagoAutorizados(actor.organizationId, cmd.conversationId, idPrevisto);
          await sql`insert into comercial_pedido(id,organization_id,cotizacion_id,version)
            values(${dentroDelAlcance ? idPrevisto : randomUUID()},${actor.organizationId},${quoteId},${cmd.version})
            on conflict(organization_id,cotizacion_id) do nothing`;
          const [p] = await sql`select * from comercial_pedido where organization_id=${actor.organizationId} and cotizacion_id=${quoteId}`;
          const opcionesPago = !actor.userId && p && await opcionesPedido(sql, actor.organizationId, cmd.conversationId, p, snapshot);
          result = { pedido: actor.userId ? p : { id:p!.id,cotizacion_id:p!.cotizacion_id,version:p!.version,estado:p!.estado,enlace:p!.enlace },
            ...(opcionesPago && { opcionesPago }),
            ...(!opcionesPago && !actor.userId && dentroDelAlcance && (p?.id === idPrevisto || cobrosGenerales(actor.organizationId)) && p?.estado === "pendiente" && !p.enlace && !p.evidencia &&
              { clipAutomatico: true }) };
        } else if (cmd.action === "spei_comprobante" || cmd.action === "spei_revision" || cmd.action === "spei_confirmar" || cmd.action === "spei_incidencia") {
          result = await conciliarSpei(sql, actor, cmd);
          if (result.duplicado) return result;
        } else if (cmd.action === "pago") {
          exigirAdmin(actor);
          const [p] = await sql`select * from comercial_pedido where organization_id=${actor.organizationId} and cotizacion_id=${quoteId} for update`;
          if (!p) throw new ComercialError("falta_contratacion");
          const [spei] = await sql`select 1 from comercial_cobro_spei where organization_id=${actor.organizationId} and pedido_id=${p.id}`;
          if (spei) throw new ComercialError("spei_gestionado_por_conciliacion");
          const [clip] = await sql`select 1 from comercial_cobro_clip where organization_id=${actor.organizationId} and pedido_id=${p.id} and estado<>'creacion_rechazada'`;
          if (clip) throw new ComercialError("clip_gestionado_por_proveedor");
          if (["pagado","cancelado"].includes(p.estado)) throw new ComercialError("pago_terminal");
          if (cmd.estado === "pagado" && !cmd.evidencia) throw new ComercialError("falta_evidencia",422);
          const enlace = cmd.enlace ? enlaceSeguro(cmd.enlace) : p.enlace;
          const evidencia = cmd.evidencia ?? p.evidencia;
          const [updated] = await sql`update comercial_pedido set estado=${cmd.estado},enlace=${enlace},evidencia=${evidencia}
            where organization_id=${actor.organizationId} and cotizacion_id=${quoteId} returning *`;
          result = { pedido: updated };
        }
      }
    }
    // Motivos de aprobación y referencias de evidencia permanecen internos.
    const eventoId = cmd.action === "consulta_interna" ? String(result.consultaId) :
      cmd.action==="decision_ofrecer" ? String(result.decisionId) : randomUUID();
    if (diagnosticoAviso) Object.assign(result, { diagnosticoInc01:true, eventoId });
    const datosEvento = cmd.action==="continuidad_propuesta" || cmd.action==="decision_ofrecer" ||
      cmd.action==="decision_responder" || cmd.action==="decision_revocar_aviso" ||
      cmd.action==="decision_autorizar_aviso" ? {...cmd,...result} :
      cmd.action==='preparar'?{...cmd,versionCreada:result.version}:cmd.action==='consulta_interna'?{...cmd,contactoId:result.contactoId,estado:result.estado}:cmd.action==='consulta_resolver' && ["resuelta","requiere_informacion"].includes(String(result.estado))?{...cmd,estado:result.estado,estadoAviso:"pendiente"}:cmd.action==='memoria'?result.memoriaEvento:diagnosticoAviso?{...cmd,diagnosticoInc01:diagnosticoAviso}:cmd;
    await sql`insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
      values(${eventoId},${actor.organizationId},${quoteId},${who},${diagnosticoAviso?'diagnostico_consentimiento_inc01':cmd.action},${JSON.stringify(datosEvento)}::text::jsonb)`;
    if (cmd.action === "consulta_interna") {
      await registrarAltaAdministrativa(sql, actor.organizationId, "consulta", eventoId, cmd.conversationId);
    } else if (cmd.action === "preparar" && quoteId && result.estado === "pendiente") {
      await registrarAltaAdministrativa(sql, actor.organizationId, "cotizacion", quoteId, cmd.conversationId);
    }
    if(cmd.action==='consulta_interna' || cmd.action==='decision_ofrecer') delete result.contactoId;
    if(cmd.action==='memoria') delete result.memoriaEvento;
    await sql`insert into comercial_reintento(organization_id,actor,key,hash,result) values(${actor.organizationId},${who},${cmd.requestKey},${hash},${JSON.stringify(result)}::text::jsonb)`;
    return result;
  });
  if((cmd.action==="consulta_interna" || cmd.action==="consulta_resolver") &&
    !("reintento" in resultado) && resultado.resultadoNegocio!=="sin_cambios") {
    publish(actor.organizationId,{type:"comercial.consulta",data:{}});
  }
  return resultado;
}
