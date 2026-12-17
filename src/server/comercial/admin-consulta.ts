import type { SessionContext } from "@/lib/auth/session";
import { canConfigure } from "@/lib/auth/roles";
import { getSql } from "@/lib/db";
import { leerTareasAdministrativas } from "./tareas-admin";
import { leerPendientesAdministrativos } from "@/server/comercial/pendientes-admin";

export const facultadAdminConsultiva = (session: SessionContext) =>
  process.env.LUKAS_ADMIN_CONSULTA_ENABLED === "true" && canConfigure(session.role);

export function configuracionAsistenteAdmin() {
  return {
    identidad: "Lukas Administrador",
    perfil: "admin-consulta-v1",
    proposito: "Supervisar pendientes y consultar estados autorizados en Vocero.",
    canal: "vocero",
    permisos: ["lectura_operativa"],
    inferenciaActiva: false,
    proveedor: process.env.LUKAS_ADMIN_PROVEEDOR || null,
    modelo: process.env.LUKAS_ADMIN_MODELO || null,
    presupuestoUsd: 0,
  };
}

export async function consultaAdministrativa(session: SessionContext, contacto?: string, buscar?: string) {
  if (!facultadAdminConsultiva(session)) return null;
  const sql = getSql();
  const org = session.organizationId;
  if (contacto) {
    const [pertenece] = await sql`select id from contact where organization_id=${org}
      and id=${contacto} and exists(select 1 from conversation c
      where c.organization_id=${org} and c.contact_id=contact.id and not c.is_test)`;
    if (!pertenece) return { noEncontrado: true };
  }

  // La lectura del usuario administrativo se acredita en la misma bitácora
  // operativa, sin guardar el término de búsqueda, nombres ni conversaciones.
  const salida = buscar ? { contactos: await sql`select p.id,p.name from contact p
    where p.organization_id=${org} and position(lower(${buscar}) in lower(coalesce(p.name,'')))>0
    and exists(select 1 from conversation c where c.organization_id=${org} and c.contact_id=p.id and not c.is_test)
    order by p.name,p.id limit 20` } : { ...await leerPendientesAdministrativos(org, new Date(), contacto),
      tareas: contacto ? [] : await leerTareasAdministrativas(org) };
  await sql`insert into comercial_evento(id,organization_id,actor,action,data)
    values(gen_random_uuid()::text,${org},${"admin:"+session.userId},'admin_consulta',
      jsonb_build_object('canal','vocero','operacion',${buscar ? "buscar_cliente" : contacto ? "expediente" : "pendientes"}::text,
        'contactoId',${contacto??null}::text))`;
  return { asistente: configuracionAsistenteAdmin(), ...salida };
}
