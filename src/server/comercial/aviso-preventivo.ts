import { getSql } from "@/lib/db";
import type { Sql, TransactionSql } from "postgres";
import { entradaPendienteDeAviso, evidenciaGestion } from "./seguimiento";

const prefijo = "comercial-preventivo:";
type Db = Sql | TransactionSql;

function habilitado() {
  return process.env.ADMIN_AVISO_PREVENTIVO_ENABLED === "true" &&
    process.env.COMERCIAL_V1_ENABLED === "true" && process.env.ZERNIO_WHATSAPP_ENABLED === "true" &&
    process.env.ZERNIO_NEA_AUTO_ENABLED === "true";
}

function candidatos(sql: Db, ahora: Date, hilo: string | null) {
  const ajuste = Number(process.env.ADMIN_AVISO_PREVENTIVO_HORA);
  const hora = ajuste >= 20 && ajuste < 24 ? ajuste : 22;
  return sql`
    select distinct on(c.organization_id,c.contact_id) c.organization_id,c.contact_id,c.id hilo,
      z.account_ref,c.channel_thread_ref, q.id consulta,
      ${prefijo} || md5(jsonb_build_array(c.organization_id,c.contact_id,c.last_inbound_at)::text) clave
    from comercial_evento q
    join conversation c on c.organization_id=q.organization_id and c.id=q.data->>'conversationId'
      and c.contact_id=q.data->>'contactoId'
    join zernio_whatsapp_credentials z on z.organization_id=c.organization_id and z.enabled
    join lateral (
      select r.data->>'estado' estado,r.created_at from comercial_evento r
      where r.organization_id=q.organization_id and r.action='consulta_resolver'
        and r.data->>'consultaId'=q.id and r.data->>'conversationId'=c.id
      order by r.created_at desc,r.id desc limit 1
    ) revision on revision.estado='en_revision'
    join lateral (${evidenciaGestion(sql,sql`c.organization_id`,sql`c.id`,sql`c.contact_id`,{
      proyecto:sql`(q.data->>'proyecto')`,consultaId:sql`q.id`,
    })} limit 1) permiso on true
    where q.action='consulta_interna' and c.channel='whatsapp' and not c.is_test
      and c.ai_enabled and c.handoff_at is null and c.handoff_pending_message_id is null
      and nullif(c.channel_thread_ref,'') is not null
      and c.last_inbound_at <= ${ahora.toISOString()}::timestamp - ${hora}::double precision * interval '1 hour'
      and c.last_inbound_at > ${ahora.toISOString()}::timestamp - interval '24 hours'
      and (${hilo}::text is null or c.id=${hilo})
      and not ${entradaPendienteDeAviso(sql,sql`c.organization_id`,sql`c.id`,sql`permiso.evidencia_en`)}
      and not exists(select 1 from demo_whatsapp_link l
        join demo_session d on d.organization_id=l.organization_id and d.id=l.external_session_id
        join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
        where d.organization_id=c.organization_id and d.conversation_id=c.id and r.mode<>'commercial')
      and not exists(select 1 from message m where m.organization_id=c.organization_id
        and m.conversation_id=c.id and m.direction='out' and m.scope_kind='commercial'
        and m.created_at>greatest(c.last_inbound_at,${ahora.toISOString()}::timestamp-interval '6 hours')
        and m.status in ('pending','sent','delivered','read')
        and not exists(select 1 from zernio_whatsapp_outbox o where o.organization_id=c.organization_id
          and o.message_id=m.id and o.request_key like ${prefijo+"%"}))
    order by c.organization_id,c.contact_id,c.last_inbound_at desc,revision.created_at,q.id
  `;
}

export async function prepararAvisosPreventivos(ahora = new Date()) {
  if (!habilitado()) return;
  await getSql().begin(async sql => {
    const [lock] = await sql`select pg_try_advisory_xact_lock(hashtext('vocero:aviso-preventivo')) adquirido`;
    if (!lock?.adquirido) return;
    await sql`with candidatos as materialized (${candidatos(sql,ahora,null)}),
      trabajos as (select c.*,gen_random_uuid()::text mensaje,gen_random_uuid()::text job from candidatos c
        where not exists(select 1 from zernio_whatsapp_outbox o where o.organization_id=c.organization_id and o.request_key=c.clave)
        limit 25),
      mensajes as (insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,scope_kind,ai_generated)
        select mensaje,organization_id,hilo,'out','text',
        'Te comparto una actualización: tu solicitud está en revisión y todavía no hay una respuesta definitiva. Cuando esté lista, podremos retomar lo que necesitas.',
        'pending','operator','commercial',false from trabajos returning id)
      insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status)
      select t.job,t.organization_id,t.hilo,m.id,t.account_ref,t.channel_thread_ref,t.clave,'pendiente'
      from trabajos t join mensajes m on m.id=t.mensaje`;
  });
}

export async function motivoBloqueoPreventivo(job:{organizationId:string;conversationId:string;requestKey:string;accountRef:string;threadRef:string}, ahora = new Date()) {
  if (!habilitado()) return "preventivo_deshabilitado";
  const sql = getSql();
  const [vigente] = await sql`select 1 from (${candidatos(sql,ahora,job.conversationId)}) c
    where c.organization_id=${job.organizationId} and c.clave=${job.requestKey}
      and c.account_ref=${job.accountRef} and c.channel_thread_ref=${job.threadRef}`;
  return vigente ? null : "preventivo_no_vigente";
}
