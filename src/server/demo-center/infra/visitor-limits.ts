import type { Row, TransactionSql } from "postgres";
import { SimulatorError } from "./simulator";

export async function comprobarSesionesVisitante(sql: TransactionSql, org: string, phoneHash: string, policies: Row[]) {
  for (const p of policies) {
    const [used] = await sql`select count(*)::int as n from demo_session s
      left join demo_authorization a on (a.organization_id,a.space_id,a.id)=(s.organization_id,s.space_id,s.authorization_id)
      where s.organization_id=${org} and coalesce(a.phone_lookup,s.visitor_lookup)=${phoneHash} and not s.invitation_pending
        and (${p.space_id}::text is null or s.space_id=${p.space_id}) and s.started_at>=${p.visitor_period_start}`;
    if (used!.n >= (p.visitor_max_sessions ?? p.max_sessions_started)) throw new SimulatorError("quota_exceeded",429);
  }
}

export async function revocacionComercial(sql: TransactionSql, org: string, space: string, phoneHash: string) {
  const [blocked] = await sql`select 1 where exists(select 1 from demo_pilot_participant
    where organization_id=${org} and space_id=${space} and channel='whatsapp' and phone_lookup=${phoneHash} and state='blocked')
    or exists(select 1 from demo_authorization a join demo_admin_audit audit
      on (audit.organization_id,audit.space_id,audit.target_id)=(a.organization_id,a.space_id,a.id)
      where a.organization_id=${org} and a.space_id=${space} and a.channel='whatsapp' and a.phone_lookup=${phoneHash}
      and a.state='revoked' and audit.action='revoke' and audit.result='success')`;
  return Boolean(blocked);
}
