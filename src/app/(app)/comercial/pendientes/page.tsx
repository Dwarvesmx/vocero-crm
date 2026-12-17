import Link from "next/link";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { canConfigure } from "@/lib/auth/roles";
import { businessTimezone } from "@/server/analytics/period";
import { leerPendientesAdministrativos, configuracionAlertas } from "@/server/comercial/pendientes-admin";
import { crearTarea, resolverTarea } from "./acciones";
import { leerTareasAdministrativas } from "@/server/comercial/tareas-admin";
import { consultaAdministrativa, facultadAdminConsultiva } from "@/server/comercial/admin-consulta";

export const dynamic = "force-dynamic";

const tipos: Record<string,string> = {
  consulta:"Consulta",cotizacion:"Cotización",pago:"Pago",comprobante:"Comprobante",
  cita:"Cita",seguimiento:"Seguimiento",incidencia_despacho:"Incidencia de atención",
  incidencia_envio:"Incidencia de envío",contratacion:"Contratación",sin_respuesta:"Sin respuesta",
  integracion:"Integración",tarea:"Tarea",entrega:"Entrega por evaluar",
};
const fases: Record<string,string> = {
  alta:"Nueva gestión",intermedia:"Recordatorio",urgencia:"Urgencia",critica:"Crítica",ventana_vencida:"Ventana vencida",
};

export default async function Pendientes({ searchParams }: { searchParams: Promise<{buscar?:string;contacto?:string}> }) {
  const session = await requireSession();
  if (!canConfigure(session.role)) notFound();
  const admin = facultadAdminConsultiva(session);
  const params = await searchParams;
  const buscar = admin ? params.buscar?.trim().slice(0,120) : undefined;
  const contacto = admin ? params.contacto?.slice(0,128) : undefined;
  const resultado = admin ? await consultaAdministrativa(session, buscar ? undefined : contacto, buscar) : null;
  if (resultado && "noEncontrado" in resultado) notFound();
  const base = resultado && "gestiones" in resultado ? resultado : await leerPendientesAdministrativos(session.organizationId);
  const tareas = buscar || contacto ? [] : await leerTareasAdministrativas(session.organizationId);
  const timezone = await businessTimezone(session.organizationId);
  const fecha = (value: unknown) => new Intl.DateTimeFormat("es-MX", { dateStyle:"short",timeStyle:"short",timeZone:timezone })
    .format(new Date(String(value)));
  const config = configuracionAlertas();
  return <main className="mx-auto max-w-5xl space-y-6 p-6">
    <Link href="/comercial" className="text-sm underline">Volver a Comercial</Link>
    <h1 className="text-2xl font-semibold">Pendientes administrativos</h1>
    <p className="text-sm text-muted-foreground">
      Recordatorio a las {config.intermedia} h de registro. Urgencia y alerta crítica a las {config.urgente} y {config.critica} h del último entrante de WhatsApp.
    </p>
    {admin && <section className="space-y-3 rounded-md border p-4">
      <h2 className="text-lg font-semibold"><Link className="underline" href="/comercial/administrador">Lukas Administrador</Link></h2>
      <p className="text-sm">Consulta autorizada de solo lectura en Vocero.</p>
      <form className="flex flex-wrap gap-2">
        <input name="buscar" placeholder="Nombre del cliente" aria-label="Nombre del cliente" defaultValue={buscar} className="rounded-md border bg-background px-3 py-2" />
        <button className="rounded-md border px-3">Buscar</button>
        {contacto && <Link href="/comercial/pendientes" className="self-center underline">Ver todos</Link>}
      </form>
      {resultado && "contactos" in resultado && resultado.contactos && (resultado.contactos.length ?
        <ul>{resultado.contactos.map(c => <li key={String(c.id)}><Link
          href={`/comercial/pendientes?contacto=${encodeURIComponent(String(c.id))}`} className="underline">
          {String(c.name ?? "Cliente")}
        </Link></li>)}</ul> : <p>No hay coincidencias.</p>)}
    </section>}
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Consultas y cotizaciones</h2>
      {!base.gestiones.length && <p>Sin gestiones abiertas en esta vista.</p>}
      <ul className="space-y-2">{base.gestiones.map(g => <li key={g.tipo+g.id} className="rounded-md border p-3">
        <strong>{tipos[g.tipo]} · {g.cliente || "Cliente"}{g.proyecto ? ` · ${g.proyecto}` : ""}</strong>
        <Link href={`/inbox?conversation=${encodeURIComponent(g.hilo)}`} className="ml-3 text-sm underline">Abrir conversación</Link>
        <p className="text-sm">{g.estado.replaceAll("_"," ")} · {g.antiguedadHoras} h de antigüedad · {g.prioridad}
          {g.restanteMinutos !== null && ` · ${g.restanteMinutos} min de ventana`}</p>
        {g.restanteMinutos !== null && g.restanteMinutos > 0 && (g.prioridad === "urgente" || g.prioridad === "critica") &&
          <p className="text-sm">Revisar si hay novedades comunicables. Vocero gestiona las resoluciones aprobadas desde la cola de entregas.</p>}
      </li>)}</ul>
    </section>
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Operación</h2>
      <ul className="divide-y">{base.operacion.map(o => <li key={String(o.tipo)+String(o.id)} className="py-2">
        {tipos[String(o.tipo)]} · {String(o.estado).replaceAll("_"," ")} · {fecha(o.fecha)}
      </li>)}</ul>
    </section>
    {!buscar && !contacto && <section className="space-y-3">
      <h2 className="text-lg font-semibold">Tareas del equipo</h2>
      <form action={crearTarea} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="nonce" value={randomUUID()} />
        <input name="asunto" required maxLength={240} aria-label="Asunto de la tarea" placeholder="Asunto de la tarea"
          className="min-w-56 rounded-md border bg-background px-3 py-2" />
        <label className="text-sm"><input type="checkbox" name="urgente" /> Urgente</label>
        <button className="rounded-md border px-3 py-2">Registrar</button>
      </form>
      <ul className="divide-y">{tareas.map(t => <li key={String(t.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span>{String(t.asunto)} · {t.resuelta ? `Resuelta el ${fecha(t.resuelta)}` : String(t.prioridad)}</span>
        {!t.resuelta && <form action={resolverTarea}>
          <input type="hidden" name="id" value={String(t.id)} />
          <button className="rounded-md border px-3 py-1">Resolver</button>
        </form>}
      </li>)}</ul>
    </section>}
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Historial de alertas</h2>
      <ul className="divide-y">{base.alertas.map(a => <li key={String(a.id)} className="py-2">
        {fecha(a.created_at)} · {tipos[String(a.data.tipo)]} · {fases[String(a.data.hito)]}
        {a.data.motivo ? ` · ${String(a.data.motivo).replaceAll("_"," ")}` : ""}
      </li>)}</ul>
    </section>
  </main>;
}
