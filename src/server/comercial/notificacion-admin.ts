import { getSql } from "@/lib/db";
import { businessTimezone } from "@/server/analytics/period";
import { canConfigure } from "@/lib/auth/roles";
import type { SessionContext } from "@/lib/auth/session";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";

import { gestiones } from "./pendientes-admin";

const prefijo = "admin-alerta-wa:";
const rutas = z.array(z.object({
  organizacion: z.string().min(1), usuario: z.string().min(1), hilo: z.string().min(1),
  plantilla: z.object({ nombre:z.string().regex(/^[a-z0-9_]+$/), idioma:z.string().min(2) }).optional(),
}));
const preferencias = z.object({ activo:z.boolean(), prioridad:z.enum(["todas","urgentes","criticas"]),
  inicio:z.coerce.number().int().min(0).max(23), fin:z.coerce.number().int().min(1).max(24) })
  .refine(p=>p.inicio<p.fin);
const defecto = { activo:false, prioridad:"urgentes", inicio:8, fin:21 } as const;
const textos: Record<string,string> = {
  alta:"Hay una nueva gestión", intermedia:"Hay una gestión pendiente",
  urgencia:"Hay una gestión urgente", critica:"Hay una gestión crítica",
  ventana_vencida:"Venció la ventana de una gestión", recordatorio:"Tienes un recordatorio",
};
type Db = Sql | TransactionSql;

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
  return sql`select a.id,a.organization_id,c.id hilo,c.channel_thread_ref,z.account_ref,
    ${prefijo}::text || md5(jsonb_build_array(a.id,${destino.usuario}::text)::text) clave,
    a.data->>'hito' hito,
    coalesce(c.last_inbound_at>${ahora.toISOString()}::timestamp-interval '24 hours' and c.last_inbound_at<=${ahora.toISOString()}::timestamp,false) libre
    from comercial_evento a
    join member m on m.organization_id=a.organization_id and m.user_id=${destino.usuario} and m.role in ('owner','admin')
    join comercial_evento p on p.organization_id=a.organization_id
      and p.id=${"admin-preferencias:"+destino.organizacion+":"+destino.usuario} and p.action='admin_preferencias'
    join conversation c on c.organization_id=a.organization_id and c.id=${destino.hilo} and c.channel='whatsapp' and not c.is_test
    join zernio_whatsapp_credentials z on z.organization_id=c.organization_id and z.enabled
    where a.organization_id=${destino.organizacion} and a.action in ('admin_alerta','admin_recordatorio')
      and a.created_at>=greatest(p.created_at,${ahora.toISOString()}::timestamp-interval '24 hours') and a.created_at<=${ahora.toISOString()}::timestamp
      and p.data->>'activo'='true' and nullif(c.channel_thread_ref,'') is not null
      and (
        a.action='admin_alerta' and exists (select 1 from (${gestiones(sql,destino.organizacion)}) g
          where g.organization_id=a.organization_id and g.tipo=a.data->>'tipo' and g.id=a.data->>'gestionId'
            and g.estado in ('pendiente','en_revision','requiere_informacion')
            and (a.data->>'episodio' is null or g.entrada::text=a.data->>'episodio'))
        or a.action='admin_recordatorio' and a.data->>'usuario'=${destino.usuario}
          and exists(select 1 from comercial_evento t where t.organization_id=a.organization_id and t.id=a.data->>'tarea'
            and t.action='admin_tarea' and t.data->>'recordar'=a.data->>'fechaObjetivo' and t.data->>'responsable'=${destino.usuario}
            and not exists(select 1 from comercial_evento r where r.organization_id=t.organization_id and r.id=t.id||':resuelta')))
      and (p.data->>'prioridad'='todas' or a.data->>'hito'='critica' or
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
      const [lock]=await sql`select pg_try_advisory_xact_lock(hashtext('vocero:alertas-wa:'||${destino.hilo})) adquirido`;
      if (!lock?.adquirido) return;
      const lista=await sql`select * from (${elegibles(sql,destino,ahora)}) a
        where (a.libre or ${Boolean(destino.plantilla)}) and not exists(select 1 from zernio_whatsapp_outbox o
          where o.organization_id=a.organization_id and o.request_key=a.clave)
        order by case a.hito when 'critica' then 0 when 'urgencia' then 1 else 2 end,a.id limit 8`;
      for (const a of lista) {
        const [m]=await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,scope_kind,ai_generated)
          values(gen_random_uuid()::text,${a.organization_id},${a.hilo},'out','text',
            ${(textos[a.hito] ?? "Hay una alerta administrativa")+" en Vocero. Consulta el panel de pendientes."},
            'pending','operator','admin',false) returning id`;
        if (!m) throw new Error("No se pudo registrar la alerta");
        await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status)
          values(gen_random_uuid()::text,${a.organization_id},${a.hilo},${m.id},${a.account_ref},${a.channel_thread_ref},${a.clave},'pendiente')`;
      }
    });
  }
}

export async function rutaAlertaWhatsAppAdmin(job:{organizationId:string;conversationId:string;requestKey:string;accountRef:string;threadRef:string}, ahora=new Date()) {
  const destino=destinos().find(d=>d.organizacion===job.organizationId && d.hilo===job.conversationId);
  if (!destino) return { bloqueo:"destino_admin_inactivo" };
  const p=await preferenciasAlertas({organizationId:destino.organizacion,userId:destino.usuario,role:"admin"});
  if (!p.activo || !enHorario(ahora,p.inicio,p.fin,await businessTimezone(destino.organizacion))) return { bloqueo:"preferencia_admin_inactiva" };
  const sql=getSql();
  const [a]=await sql`select * from (${elegibles(sql,destino,ahora)}) a where a.clave=${job.requestKey}
    and a.account_ref=${job.accountRef} and a.channel_thread_ref=${job.threadRef}`;
  if (!a) return { bloqueo:"alerta_admin_no_vigente" };
  if (a.libre) return { bloqueo:null };
  if (!destino.plantilla) return { bloqueo:"ventana_cerrada_sin_plantilla" };
  return {bloqueo:null,plantilla:{...destino.plantilla,parametros:[]}};
}

export async function estadosAlertasPropias(session:SessionContext) {
  const sql=getSql();
  return sql`select a.id,a.data->>'hito' hito,a.created_at,o.status estado,m.status entrega,
    case when o.status in ('cancelado','fallido','incierto') then m.error end motivo
    from comercial_evento a join zernio_whatsapp_outbox o on o.organization_id=a.organization_id
      and o.request_key=${prefijo}::text||md5(jsonb_build_array(a.id,${session.userId}::text)::text)
    join message m on m.organization_id=o.organization_id and m.id=o.message_id
    where a.organization_id=${session.organizationId} and a.action in ('admin_alerta','admin_recordatorio')
    order by a.created_at desc,a.id limit 20`;
}
