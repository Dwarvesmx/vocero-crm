import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getSql } from "@/lib/db";
import type { Sql,TransactionSql } from "postgres";
import type { SessionContext } from "@/lib/auth/session";
import { facultadAdminConsultiva } from "./admin-consulta";
import { entradaPendienteDeAviso,evidenciaGestion } from "./seguimiento";

const prefijo="comercial-respuesta-admin:";
type Db=Sql|TransactionSql;

function ruta(sql:Db,org:string,consulta:string,usuario:string) {
  return sql`select c.id hilo,c.channel_thread_ref hilo_externo,z.account_ref
    from comercial_evento q join conversation c on c.organization_id=q.organization_id and c.id=q.data->>'conversationId'
      and c.contact_id=q.data->>'contactoId'
    join member m on m.organization_id=c.organization_id and m.user_id=${usuario} and m.role in ('owner','admin')
    join zernio_whatsapp_credentials z on z.organization_id=c.organization_id and z.enabled
    join lateral (${evidenciaGestion(sql,sql`c.organization_id`,sql`c.id`,sql`c.contact_id`,{
      proyecto:sql`(q.data->>'proyecto')`,consultaId:sql`q.id`,
    })} limit 1) permiso on true
    where q.id=${consulta} and q.organization_id=${org} and q.action='consulta_interna'
      and c.channel='whatsapp' and not c.is_test and nullif(c.channel_thread_ref,'') is not null
      and c.last_inbound_at>clock_timestamp()-interval '24 hours' and c.last_inbound_at<=clock_timestamp()
      and not ${entradaPendienteDeAviso(sql,sql`c.organization_id`,sql`c.id`,sql`permiso.evidencia_en`)}
      and not exists(select 1 from demo_whatsapp_link l
        join demo_session d on d.organization_id=l.organization_id and d.id=l.external_session_id
        join demo_identity_route dr on dr.organization_id=l.organization_id and dr.channel='whatsapp' and dr.identity_lookup=l.phone_lookup
        where d.organization_id=c.organization_id and d.conversation_id=c.id and dr.mode<>'commercial')`;
}

function activo() {
  return process.env.LUKAS_ADMIN_COMUNICACION_ENABLED==="true" && process.env.ZERNIO_WHATSAPP_ENABLED==="true";
}

export async function prepararRespuestaAdmin(session:SessionContext, datos:unknown) {
  const entrada=z.object({id:z.string().uuid(),consulta:z.string().min(1).max(128),texto:z.string().trim().min(1).max(2000)}).safeParse(datos);
  if (!activo() || !facultadAdminConsultiva(session) || !entrada.success) return false;
  const sql=getSql();
  const d=entrada.data;
  const [gestion]=await sql`select q.id from comercial_evento q join conversation c
    on c.organization_id=q.organization_id and c.id=q.data->>'conversationId' and not c.is_test
    where q.organization_id=${session.organizationId} and q.id=${d.consulta} and q.action='consulta_interna'`;
  if (!gestion) return false;
  await sql`insert into comercial_evento(id,organization_id,actor,action,data)
    values(${"admin-borrador:"+d.id},${session.organizationId},${"admin:"+session.userId},'admin_borrador',
      ${JSON.stringify({...d,usuario:session.userId})}::jsonb) on conflict(id) do nothing`;
  return true;
}

export async function confirmarRespuestaAdmin(session:SessionContext,id:string) {
  if (!activo() || !facultadAdminConsultiva(session) || !id.startsWith("admin-borrador:")) return false;
  const org=session.organizationId, actor="admin:"+session.userId;
  return getSql().begin(async sql=>{
    const [e]=await sql`select data from comercial_evento where organization_id=${org} and id=${id}
      and action='admin_borrador' and actor=${actor} and created_at>clock_timestamp()-interval '15 minutes' for update`;
    if (!e || e.data.job) return false;
    const [destino]=await ruta(sql,org,String(e.data.consulta),session.userId);
    if (!destino) return false;
    const mensaje=randomUUID(),job=randomUUID();
    await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,scope_kind,ai_generated)
      values(${mensaje},${org},${destino.hilo},'out','text',${e.data.texto},'pending','operator','commercial',false)`;
    await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status)
      values(${job},${org},${destino.hilo},${mensaje},${destino.account_ref},${destino.hilo_externo},${prefijo+id},'pendiente')`;
    await sql`update comercial_evento set data=data||jsonb_build_object('job',${job}::text,
      'confirmado',clock_timestamp()) where organization_id=${org} and id=${id}`;
    return true;
  });
}

export async function motivoBloqueoRespuestaAdmin(job:{id:string;organizationId:string;conversationId:string;accountRef:string;threadRef:string;requestKey:string}) {
  if (!activo()) return "comunicacion_admin_deshabilitada";
  const sql=getSql();
  const [b]=await sql`select data from comercial_evento where organization_id=${job.organizationId} and action='admin_borrador'
    and id=${job.requestKey.slice(prefijo.length)} and data->>'job'=${job.id}
    and data->>'confirmado' is not null`;
  if (!b) return "respuesta_admin_sin_confirmacion";
  const [d]=await ruta(sql,job.organizationId,String(b.data.consulta),String(b.data.usuario));
  return d && d.hilo===job.conversationId && d.account_ref===job.accountRef && d.hilo_externo===job.threadRef
    ? null : "permiso_o_ventana_no_vigente";
}

export async function borradoresPropios(session:SessionContext) {
  if (!activo() || !facultadAdminConsultiva(session)) return [];
  const sql=getSql();
  const borradores=await sql<{id:string;texto:string;consulta:string;envio:string|null;entrega:string|null;vigente:boolean}[]>`select e.id,e.data->>'texto' texto,e.data->>'consulta' consulta,o.status envio,m.status entrega,
    e.created_at>clock_timestamp()-interval '15 minutes' vigente
    from comercial_evento e left join zernio_whatsapp_outbox o on o.organization_id=e.organization_id and o.id=e.data->>'job'
    left join message m on m.organization_id=o.organization_id and m.id=o.message_id
    where e.organization_id=${session.organizationId} and e.actor=${"admin:"+session.userId} and e.action='admin_borrador'
    order by e.created_at desc,e.id limit 12`;
  return Promise.all(borradores.map(async b=>({...b,permitida:Boolean(!b.envio && b.vigente &&
    (await ruta(sql,session.organizationId,String(b.consulta),session.userId)).length)})));
}
