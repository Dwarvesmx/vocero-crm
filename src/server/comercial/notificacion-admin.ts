import { getSql } from "@/lib/db";
import { randomUUID } from "node:crypto";
import { businessTimezone } from "@/server/analytics/period";
import { canConfigure } from "@/lib/auth/roles";
import type { SessionContext } from "@/lib/auth/session";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";

import { configuracionAlertas, gestiones } from "./pendientes-admin";

const prefijo = "admin-alerta-wa:";
const prefijoLote = prefijo + "lote:";
const esperaAgrupacionMs = 60_000;
const rutas = z.array(z.object({
  organizacion: z.string().min(1), usuario: z.string().min(1), hilo: z.string().min(1),
  plantilla: z.object({ nombre:z.string().regex(/^[a-z0-9_]+$/), idioma:z.string().min(2) }).optional(),
}));
const preferencias = z.object({ activo:z.boolean(), prioridad:z.enum(["todas","urgentes","criticas"]),
  inicio:z.coerce.number().int().min(0).max(23), fin:z.coerce.number().int().min(1).max(24) })
  .refine(p=>p.inicio<p.fin);
const defecto = { activo:false, prioridad:"urgentes", inicio:8, fin:21 } as const;
type Db = Sql | TransactionSql;
type Alerta = {
  id: string; creado_ms: number; hito: string; tipo: string | null; gestion: string | null;
  estado: string | null; proyecto: string | null; origen_ms: number | null;
  version: number | null; unico: unknown; mensual: unknown; asunto: string | null;
  libre: boolean; account_ref: string; channel_thread_ref: string;
};

function prioridad(hito: string) {
  return ["ventana_vencida", "critica", "urgencia", "recordatorio", "intermedia", "alta"].indexOf(hito);
}

function etiqueta(valor: string | null) {
  return valor?.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 90);
}

function importe(valor: unknown) {
  if (typeof valor !== "number" || !Number.isSafeInteger(valor) || valor < 0) return null;
  return new Intl.NumberFormat("es-MX",{style:"currency",currency:"MXN"}).format(valor/100);
}

function resumenAlertas(alertas: Alerta[], ahora: Date) {
  const gestionesUnicas = new Map<string, Alerta>();
  for (const alerta of alertas.sort((a, b) => prioridad(a.hito) - prioridad(b.hito))) {
    const clave = alerta.tipo && alerta.gestion ? `${alerta.tipo}:${alerta.gestion}` : alerta.id;
    if (!gestionesUnicas.has(clave)) gestionesUnicas.set(clave, alerta);
  }
  const asuntos = [...gestionesUnicas.values()];
  const criticas = asuntos.filter(a => a.hito === "critica" || a.hito === "ventana_vencida").length;
  const urgentes = asuntos.filter(a => a.hito === "urgencia").length;
  const encabezado = asuntos.length === 1 ? "Vocero · 1 asunto por atender" : `Vocero · ${asuntos.length} asuntos por atender`;
  const config = configuracionAlertas();
  const detalle = asuntos.slice(0, 3).map(a => {
    if (a.hito === "recordatorio") {
      const asunto=etiqueta(a.asunto);
      return `Recordatorio programado${asunto ? ` · ${asunto}` : ""} · revisa tu tarea en Pendientes.`;
    }
    const tipo = a.tipo === "cotizacion" ? "Cotización" : "Consulta interna";
    const proyecto = etiqueta(a.proyecto);
    const estado = a.estado?.replaceAll("_", " ");
    const motivo = a.hito === "ventana_vencida" ? "ventana de atención vencida"
      : a.hito === "critica" ? `crítica · umbral de ${config.critica} h desde el último mensaje`
      : a.hito === "urgencia" ? `urgente · umbral de ${config.urgente} h desde el último mensaje`
      : a.hito === "intermedia" ? "sigue abierta tras el umbral de antigüedad" : "alta reciente";
    const edad = a.origen_ms === null ? "" : ` · ${Math.max(0, Math.floor((ahora.getTime() - a.origen_ms) / 3_600_000))} h abierta`;
    const unico=importe(a.unico), mensual=importe(a.mensual);
    const version=a.version===null ? "" : ` · v${a.version}${unico ? ` · ${unico} MXN único` : ""}${mensual ? ` · ${mensual} MXN/mes` : ""}`;
    return `${tipo}${proyecto ? ` · ${proyecto}` : ""} · ref. ${a.gestion} · ${estado}${version} · ${motivo}${edad}. ${a.tipo === "cotizacion" ? "Revisa la propuesta." : "Revisa y resuelve la consulta."}`;
  });
  const base = process.env.APP_BASE_URL;
  const enlace = base?.startsWith("https://") && URL.canParse(base) ? new URL("/comercial/pendientes", base).href : "";
  return [encabezado, criticas || urgentes ? `Prioridad: ${criticas} críticas o vencidas · ${urgentes} urgentes.` : "",
    ...detalle, asuntos.length > detalle.length ? `Otros ${asuntos.length - detalle.length} asuntos en Vocero.` : "",
    enlace ? `Abrir Pendientes en Vocero: ${enlace}` : "Abrir Pendientes en Vocero."].filter(Boolean).join("\n");
}

function destinos() {
  if (process.env.ADMIN_ALERTAS_WHATSAPP_ENABLED !== "true" || process.env.ZERNIO_WHATSAPP_ENABLED !== "true") return [];
  try {
    const configuracion=rutas.parse(JSON.parse(process.env.ADMIN_ALERTAS_WHATSAPP_RUTAS ?? "[]"));
    return configuracion.filter(r=>configuracion.filter(x=>x.organizacion===r.organizacion &&
      (x.usuario===r.usuario || x.hilo===r.hilo)).length===1);
  } catch {
    return [];
  }
}

export async function preferenciasAlertas(session:SessionContext) {
  const sql=getSql();
  const [evento]=await sql`select data from comercial_evento where organization_id=${session.organizationId}
    and id=${"admin-preferencias:"+session.organizationId+":"+session.userId} and action='admin_preferencias'`;
  const parse=preferencias.safeParse(evento?.data);
  return parse.success ? parse.data : defecto;
}

export async function guardarPreferenciasAlertas(session:SessionContext, datos:unknown) {
  const entrada=preferencias.safeParse(datos);
  if (!canConfigure(session.role) || !entrada.success) return false;
  const sql=getSql();
  await sql`insert into comercial_evento(id,organization_id,actor,action,data)
    values (${"admin-preferencias:"+session.organizationId+":"+session.userId},${session.organizationId},
      ${"admin:"+session.userId},'admin_preferencias',${JSON.stringify(entrada.data)}::jsonb)
    on conflict(id) do update set data=excluded.data,
      created_at=case when comercial_evento.data->>'activo' is distinct from excluded.data->>'activo'
        then clock_timestamp() else comercial_evento.created_at end
    where comercial_evento.organization_id=excluded.organization_id`;
  return true;
}

function elegibles(sql:Db, destino:z.infer<typeof rutas>[number], ahora:Date) {
  return sql<Alerta[]>`with gestiones_actuales as materialized (${gestiones(sql,destino.organizacion)})
    select a.id,a.created_at,(extract(epoch from a.created_at)*1000)::double precision creado_ms,
    a.organization_id,c.id hilo,c.channel_thread_ref,z.account_ref,
    ${prefijo}::text || md5(jsonb_build_array(a.id,${destino.usuario}::text)::text) clave,
    a.data->>'hito' hito,g.tipo,g.id gestion,g.estado,g.proyecto,
    (extract(epoch from g.origen)*1000)::double precision origen_ms,
    v.version,v.snapshot->'unico' unico,v.snapshot->'mensual' mensual,t.data->>'asunto' asunto,
    coalesce(c.last_inbound_at>${ahora.toISOString()}::timestamp-interval '24 hours' and c.last_inbound_at<=${ahora.toISOString()}::timestamp,false) libre
    from comercial_evento a
    join member m on m.organization_id=a.organization_id and m.user_id=${destino.usuario} and m.role in ('owner','admin')
    join comercial_evento p on p.organization_id=a.organization_id
      and p.id=${"admin-preferencias:"+destino.organizacion+":"+destino.usuario} and p.action='admin_preferencias'
    join conversation c on c.organization_id=a.organization_id and c.id=${destino.hilo} and c.channel='whatsapp' and not c.is_test
    join zernio_whatsapp_credentials z on z.organization_id=c.organization_id and z.enabled
    left join gestiones_actuales g on a.action='admin_alerta' and g.organization_id=a.organization_id
      and g.tipo=a.data->>'tipo' and g.id=a.data->>'gestionId'
    left join comercial_cotizacion q on g.tipo='cotizacion' and q.organization_id=g.organization_id and q.id=g.id
    left join comercial_version v on v.organization_id=q.organization_id and v.cotizacion_id=q.id and v.version=q.version
    left join comercial_evento t on a.action='admin_recordatorio' and a.data->>'usuario'=${destino.usuario}
      and t.organization_id=a.organization_id and t.id=a.data->>'tarea' and t.action='admin_tarea'
      and t.data->>'recordar'=a.data->>'fechaObjetivo' and t.data->>'responsable'=${destino.usuario}
    where a.organization_id=${destino.organizacion} and a.action in ('admin_alerta','admin_recordatorio')
      and a.created_at>=greatest(p.created_at,${ahora.toISOString()}::timestamp-interval '24 hours') and a.created_at<=${ahora.toISOString()}::timestamp
      and p.data->>'activo'='true' and nullif(c.channel_thread_ref,'') is not null
      and (
        a.action='admin_alerta' and g.estado in ('pendiente','en_revision','requiere_informacion')
          and (a.data->>'episodio' is null or g.entrada::text=a.data->>'episodio')
        or a.action='admin_recordatorio' and a.data->>'usuario'=${destino.usuario}
          and t.id is not null and not exists(select 1 from comercial_evento r
            where r.organization_id=t.organization_id and r.id=t.id||':resuelta'))
      and (p.data->>'prioridad'='todas' or a.data->>'hito' in ('critica','ventana_vencida') or
        (p.data->>'prioridad'='urgentes' and a.data->>'hito'='urgencia'))
      and not exists(select 1 from comercial_evento fin where fin.organization_id=a.organization_id and fin.id=a.id||':cierre')
      and not exists(select 1 from demo_whatsapp_link l
        join demo_session d on d.organization_id=l.organization_id and d.id=l.external_session_id
        join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
        where d.organization_id=c.organization_id and d.conversation_id=c.id and r.mode<>'commercial')`;
}

function enHorario(ahora:Date, inicio:number, fin:number, timeZone:string) {
  const hora=Number(new Intl.DateTimeFormat("es-MX",{timeZone,hour:"numeric",hourCycle:"h23"}).format(ahora));
  return hora>=inicio && hora<fin;
}

export async function prepararAlertasWhatsAppAdmin(ahora=new Date()) {
  for (const destino of destinos()) {
    const p=await preferenciasAlertas({organizationId:destino.organizacion,userId:destino.usuario,role:"admin"});
    if (!p.activo || !enHorario(ahora,p.inicio,p.fin,await businessTimezone(destino.organizacion))) continue;
    await getSql().begin(async sql=>{
      const [lock]=await sql`select pg_try_advisory_xact_lock(
        hashtext('vocero:alertas-wa:'||${destino.organizacion}),hashtext(${destino.usuario})) adquirido`;
      if (!lock?.adquirido) return;
      // Solo trabajos sin intento o rechazados explícitamente por el proveedor.
      // Un worker que ya posee el trabajo conserva el control del resultado.
      await sql`with sustituidos as (
        update zernio_whatsapp_outbox o set status='cancelado',leased_until=null,updated_at=clock_timestamp()
        from message m
        where o.organization_id=${destino.organizacion} and o.conversation_id=${destino.hilo}
          and o.request_key like 'admin-alerta-wa:%' and o.request_key not like 'admin-alerta-wa:lote:%'
          and o.status='pendiente' and m.organization_id=o.organization_id and m.id=o.message_id
          and (o.attempts=0 or m.error='zernio_http_429')
        returning o.message_id
      ) update message m set status='failed',error='alerta_admin_reagrupable'
        from sustituidos s where m.organization_id=${destino.organizacion} and m.id=s.message_id`;
      const lista=await sql<Alerta[]>`select a.* from (${elegibles(sql,destino,ahora)}) a
        where (a.libre or ${Boolean(destino.plantilla)})
          and not exists(select 1 from zernio_whatsapp_outbox o join message m
            on m.organization_id=o.organization_id and m.id=o.message_id
            where o.organization_id=a.organization_id and o.request_key=a.clave
              and not (o.status='cancelado' and m.error is not distinct from 'alerta_admin_reagrupable'))
          and not exists(select 1 from comercial_evento lote
            where lote.organization_id=a.organization_id and lote.action='admin_alerta_lote'
              and lote.actor=${"admin:"+destino.usuario} and lote.data->'alertas' ? a.id)
        order by a.created_at,a.id`;
      const primero=lista[0];
      if (!primero) return;
      if (ahora.getTime()-primero.creado_ms<esperaAgrupacionMs
        && !lista.some(a=>a.hito==="critica" || a.hito==="ventana_vencida")) return;
      const clave=prefijoLote+randomUUID();
      const [m]=await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,scope_kind,ai_generated)
        values(gen_random_uuid()::text,${destino.organizacion},${destino.hilo},'out','text',
          ${resumenAlertas(lista,ahora)},'pending','operator','admin',false) returning id`;
      if (!m) throw new Error("No se pudo registrar la alerta");
      await sql`insert into comercial_evento(id,organization_id,actor,action,data)
        values(${clave},${destino.organizacion},${"admin:"+destino.usuario},'admin_alerta_lote',
          jsonb_build_object('alertas',${JSON.stringify(lista.map(a=>a.id))}::jsonb,'hilo',${destino.hilo}::text))`;
      await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status)
        values(gen_random_uuid()::text,${destino.organizacion},${destino.hilo},${m.id},${primero.account_ref},
          ${primero.channel_thread_ref},${clave},'pendiente')`;
    });
  }
}

export async function rutaAlertaWhatsAppAdmin(job:{
  id:string; messageId:string; attempts:number; organizationId:string; conversationId:string;
  requestKey:string; accountRef:string; threadRef:string;
}, ahora=new Date()): Promise<{bloqueo:string|null; plantilla?:{nombre:string;idioma:string;parametros:string[]}}> {
  if (!job.requestKey.startsWith(prefijoLote)) {
    return { bloqueo: job.attempts===1 ? "alerta_admin_reagrupable" : "alerta_admin_formato_anterior" };
  }
  const destino=destinos().find(d=>d.organizacion===job.organizationId && d.hilo===job.conversationId);
  if (!destino) return { bloqueo:"destino_admin_inactivo" };
  const p=await preferenciasAlertas({organizationId:destino.organizacion,userId:destino.usuario,role:"admin"});
  if (!p.activo || !enHorario(ahora,p.inicio,p.fin,await businessTimezone(destino.organizacion))) return { bloqueo:"preferencia_admin_inactiva" };
  return getSql().begin(async sql=>{
    const [reserva]=await sql`select id from zernio_whatsapp_outbox where id=${job.id}
      and organization_id=${job.organizationId} and status='procesando' and attempts=${job.attempts}
      and leased_until>clock_timestamp() for update`;
    if (!reserva) return { bloqueo:"alerta_admin_sin_reserva" };
    const lista=await sql<Alerta[]>`select a.* from (${elegibles(sql,destino,ahora)}) a
      join comercial_evento lote on lote.organization_id=a.organization_id and lote.id=${job.requestKey}
        and lote.action='admin_alerta_lote' and lote.actor=${"admin:"+destino.usuario}
        and lote.data->>'hilo'=${destino.hilo} and lote.data->'alertas' ? a.id
      where a.account_ref=${job.accountRef} and a.channel_thread_ref=${job.threadRef}
      order by a.created_at,a.id`;
    const primera=lista[0];
    if (!primera) return { bloqueo:"alerta_admin_no_vigente" };
    if (!primera.libre && !destino.plantilla) return { bloqueo:"ventana_cerrada_sin_plantilla" };
    const plantilla=primera.libre || !destino.plantilla ? undefined : {...destino.plantilla,parametros:[]};
    const texto=resumenAlertas(lista,ahora);
    await sql`update comercial_evento set data=data || jsonb_build_object(
      'vigentesAlDespacho',${JSON.stringify(lista.map(a=>a.id))}::jsonb,'formato',${plantilla ? "plantilla" : "texto"}::text)
      where organization_id=${job.organizationId} and id=${job.requestKey}`;
    await sql`update message set text=${texto} where organization_id=${job.organizationId}
      and id=${job.messageId} and scope_kind='admin'`;
    return {bloqueo:null,plantilla};
  });
}

export async function estadosAlertasPropias(session:SessionContext) {
  if (!canConfigure(session.role)) return [];
  const sql=getSql();
  return sql`select a.id,a.data->>'hito' hito,a.created_at,
    case when control.omitida then 'omitida' else o.status end estado,
    case when control.omitida then 'sin envío' else m.status end entrega,
    case when control.omitida then 'alerta_admin_no_vigente'
      when o.status in ('cancelado','fallido','incierto') then m.error end motivo
    from comercial_evento a
    left join comercial_evento lote on lote.organization_id=a.organization_id and lote.action='admin_alerta_lote'
      and lote.actor=${"admin:"+session.userId} and lote.data->'alertas' ? a.id
    join zernio_whatsapp_outbox o on o.organization_id=a.organization_id and o.request_key=coalesce(lote.id,
      ${prefijo}::text||md5(jsonb_build_array(a.id,${session.userId}::text)::text))
    join message m on m.organization_id=o.organization_id and m.id=o.message_id
    cross join lateral (select lote.data ? 'vigentesAlDespacho'
      and not (lote.data->'vigentesAlDespacho' ? a.id) omitida) control
    where a.organization_id=${session.organizationId} and a.action in ('admin_alerta','admin_recordatorio')
    order by a.created_at desc,a.id limit 20`;
}
