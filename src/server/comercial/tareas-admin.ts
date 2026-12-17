import { guardarTareaAdministrativa } from "./productividad-admin";
import { getSql } from "@/lib/db";
import { canConfigure } from "@/lib/auth/roles";
import type { SessionContext } from "@/lib/auth/session";

export async function crearTareaAdministrativa(session: SessionContext, nonce: string, asunto: string, urgente: boolean) {
  return guardarTareaAdministrativa(session,{asunto,urgente},nonce);
}

export async function resolverTareaAdministrativa(session: SessionContext, id: string) {
  if (!canConfigure(session.role) || !id.startsWith("admin-tarea:")) return false;
  const sql = getSql();
  const [cambio] = await sql`insert into comercial_evento(id,organization_id,actor,action,data)
    select id||':resuelta',organization_id,${"admin:"+session.userId},'admin_tarea_resolver',
      jsonb_build_object('tareaId',id,'estado','resuelta')
    from comercial_evento where organization_id=${session.organizationId} and id=${id} and action='admin_tarea'
      and (data->>'destinatario' is distinct from 'personal' or actor=${"admin:"+session.userId})
    on conflict(id) do nothing returning id`;
  return Boolean(cambio);
}
export async function leerTareasAdministrativas(org: string, usuario?: string) {
  const sql = getSql();
  return sql`select e.id,e.data->>'asunto' asunto,e.data->>'prioridad' prioridad,e.created_at,
    e.data->>'responsable' responsable,e.data->>'recordar' recordar,e.data->>'destinatario' destinatario,
    r.created_at resuelta from comercial_evento e left join comercial_evento r
    on r.organization_id=e.organization_id and r.id=e.id||':resuelta'
    where e.organization_id=${org} and e.action='admin_tarea'
      and (e.data->>'destinatario' is distinct from 'personal' or e.actor=${usuario ? "admin:"+usuario : null})
    order by (r.id is null) desc,(e.data->>'prioridad'='urgente') desc,e.created_at desc limit 50`;
}
