import { createHash } from "node:crypto";
import { getSql } from "@/lib/db";
import { canConfigure } from "@/lib/auth/roles";
import type { SessionContext } from "@/lib/auth/session";

export async function crearTareaAdministrativa(session: SessionContext, nonce: string, asunto: string, urgente: boolean) {
  if (!canConfigure(session.role) || !/^[0-9a-f-]{36}$/i.test(nonce) || !asunto.trim() || asunto.length > 240)
    return false;
  const id = "admin-tarea:" + createHash("sha256").update(session.organizationId+"\0"+nonce).digest("hex");
  const sql = getSql();
  await sql`insert into comercial_evento(id,organization_id,actor,action,data)
    values(${id},${session.organizationId},${"admin:"+session.userId},'admin_tarea',
      jsonb_build_object('asunto',${asunto.trim()}::text,'prioridad',${urgente ? "urgente" : "normal"}::text,
        'estado','pendiente','destinatario','owner_admin'))
    on conflict(id) do nothing`;
  return true;
}
export async function resolverTareaAdministrativa(session: SessionContext, id: string) {
  if (!canConfigure(session.role) || !id.startsWith("admin-tarea:")) return false;
  const sql = getSql();
  const [cambio] = await sql`insert into comercial_evento(id,organization_id,actor,action,data)
    select id||':resuelta',organization_id,${"admin:"+session.userId},'admin_tarea_resolver',
      jsonb_build_object('tareaId',id,'estado','resuelta')
    from comercial_evento where organization_id=${session.organizationId} and id=${id} and action='admin_tarea'
    on conflict(id) do nothing returning id`;
  return Boolean(cambio);
}
export async function leerTareasAdministrativas(org: string) {
  const sql = getSql();
  return sql`select e.id,e.data->>'asunto' asunto,e.data->>'prioridad' prioridad,e.created_at,
    r.created_at resuelta from comercial_evento e left join comercial_evento r
    on r.organization_id=e.organization_id and r.id=e.id||':resuelta'
    where e.organization_id=${org} and e.action='admin_tarea'
    order by (r.id is null) desc,(e.data->>'prioridad'='urgente') desc,e.created_at desc limit 50`;
}
