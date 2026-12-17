import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { canConfigure } from "@/lib/auth/roles";
import { NOTA_MAX } from "@/lib/notas";
import type { SessionContext } from "@/lib/auth/session";

const propiedades = z.object({
  asunto:z.string().trim().min(1).max(240),
  urgente:z.boolean(),
  responsable:z.string().max(160).optional(),
  personal:z.boolean().optional(),
  recordar:z.string().datetime({offset:true}).optional(),
});
type Datos = z.input<typeof propiedades>;

export async function guardarTareaAdministrativa(session:SessionContext, datos:Datos, nonce:string, tareaId?:string) {
  const validacion=propiedades.safeParse(datos);
  if (!canConfigure(session.role) || !validacion.success || !z.string().uuid().safeParse(nonce).success) return false;
  const tarea=validacion.data;
  const responsable=tarea.personal ? session.userId : tarea.responsable || session.userId;
  const org=session.organizationId;
  const actor="admin:"+session.userId;
  const id=tareaId || "admin-tarea:"+createHash("sha256").update(org+"\0"+session.userId+"\0"+nonce).digest("hex");
  return getSql().begin(async sql=>{
    const [miembro]=await sql`select 1 from member where organization_id=${org}
      and user_id=${responsable} and role in ('admin','owner')`;
    if (!miembro) return false;
    const data={asunto:tarea.asunto,prioridad:tarea.urgente ? "urgente":"normal",estado:"pendiente",
      destinatario:tarea.personal ? "personal":"owner_admin",responsable,recordar:tarea.recordar ?? null};
    if (!tareaId) {
      await sql`insert into comercial_evento(id,organization_id,actor,action,data)
        values(${id},${org},${actor},'admin_tarea',${JSON.stringify(data)}::jsonb) on conflict(id) do nothing`;
      return true;
    }
    const [anterior]=await sql`select data from comercial_evento e where e.organization_id=${org} and e.id=${id}
      and e.action='admin_tarea' and (e.data->>'destinatario' is distinct from 'personal' or e.actor=${actor})
      and (e.data->>'destinatario'='personal')=${Boolean(tarea.personal)}
      and not exists(select 1 from comercial_evento r where r.id=e.id||':resuelta' and r.organization_id=e.organization_id)
      for update`;
    if (!anterior) return false;
    const [edicion]=await sql`insert into comercial_evento(id,organization_id,actor,action,data)
      values(${id+":editar:"+nonce},${org},${actor},'admin_tarea_editar',
        ${JSON.stringify({tareaId:id,anterior:anterior.data,actual:data})}::jsonb)
      on conflict(id) do nothing returning id`;
    if (edicion) await sql`update comercial_evento set data=${JSON.stringify(data)}::jsonb where organization_id=${org} and id=${id}`;
    return true;
  });
}

export async function registrarNotaAdministrativa(session:SessionContext, texto:string, nonce:string, hilo?:string) {
  const nota=z.string().trim().min(1).max(hilo ? NOTA_MAX : 4000).safeParse(texto);
  if (!canConfigure(session.role) || !nota.success || !z.string().uuid().safeParse(nonce).success) return false;
  const sql=getSql();
  const id="admin-nota:"+createHash("sha256").update(session.organizationId+"\0"+session.userId+"\0"+nonce).digest("hex");
  if (!hilo) {
    await sql`insert into comercial_evento(id,organization_id,actor,action,data)
      values(${id},${session.organizationId},${"admin:"+session.userId},'admin_nota_personal',
        jsonb_build_object('texto',${nota.data}::text)) on conflict(id) do nothing`;
    return true;
  }
  return sql.begin(async tx=>{
    const [destino]=await tx`select id from conversation where organization_id=${session.organizationId}
      and id=${hilo} and not is_test`;
    if (!destino) return false;
    const [creada]=await tx`insert into conversation_note(id,organization_id,conversation_id,author_user_id,texto)
      values(${id},${session.organizationId},${hilo},${session.userId},${nota.data})
      on conflict(id) do nothing returning id`;
    if (creada) await tx`insert into comercial_evento(id,organization_id,actor,action,data)
      values(${randomUUID()},${session.organizationId},${"admin:"+session.userId},'admin_nota_vinculada',
        jsonb_build_object('hilo',${hilo}::text,'nota',${id}::text))`;
    return true;
  });
}

export async function leerNotasPersonales(session:SessionContext) {
  if (!canConfigure(session.role)) return [];
  return getSql()`select id,created_at,data->>'texto' texto from comercial_evento
    where organization_id=${session.organizationId} and actor=${"admin:"+session.userId} and action='admin_nota_personal'
    order by created_at desc,id limit 30`;
}

export async function registrarRecordatoriosAdministrativos(ahora = new Date()) {
  if (process.env.ADMIN_ALERTAS_ENABLED!=="true") return;
  const sql=getSql();
  await sql`insert into comercial_evento(id,organization_id,actor,action,data)
    select e.id||':recordar:'||md5(e.data->>'recordar'),e.organization_id,e.actor,'admin_recordatorio',
      jsonb_build_object('hito','recordatorio','tarea',e.id,'usuario',e.data->>'responsable',
        'personal',e.data->>'destinatario'='personal','fechaObjetivo',e.data->>'recordar')
    from comercial_evento e join member m on m.organization_id=e.organization_id
      and m.user_id=e.data->>'responsable' and m.role in ('admin','owner')
    where e.action='admin_tarea' and nullif(e.data->>'recordar','')::timestamptz<=${ahora.toISOString()}::timestamptz
      and not exists(select 1 from comercial_evento r where r.id=e.id||':resuelta' and r.organization_id=e.organization_id)
      and not exists(select 1 from comercial_evento a where a.id=e.id||':recordar:'||md5(e.data->>'recordar'))
    order by (e.data->>'recordar')::timestamptz,e.id limit 100 on conflict(id) do nothing`;
}
