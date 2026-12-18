import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireSession } from "@/lib/auth/session";
import { getSql } from "@/lib/db";
import { consultaAdministrativa, facultadAdminConsultiva } from "@/server/comercial/admin-consulta";
import { buscarProyectosAdmin, historialEjecutivo } from "@/server/comercial/ejecutivo-admin";
import { leerNotasPersonales } from "@/server/comercial/productividad-admin";
import { preferenciasAlertas, estadosAlertasPropias } from "@/server/comercial/notificacion-admin";
import { borradoresPropios } from "@/server/comercial/comunicacion-admin";
import { contarGestionesAbiertas } from "@/server/comercial/pendientes-admin";
import { leerTareasAdministrativas } from "@/server/comercial/tareas-admin";
import { antiguedadLegible, prioridades } from "../presentacion-admin";
import { productividad, preferencias, comunicacion } from "./acciones";
import { ConversacionAdmin } from "./conversacion";

export const dynamic = "force-dynamic";
const campo = "min-w-0 max-w-full rounded-md border bg-background px-3 py-2 text-base sm:text-sm";
const boton = "min-h-10 rounded-md border px-3 py-2 text-sm font-medium hover:bg-accent";
const seccion = "min-w-0 space-y-4 rounded-xl border bg-card p-4 [overflow-wrap:anywhere] sm:p-5";
const ruta = "/comercial/administrador";
const areas = [
  ["conversacion", "Conversación"], ["resumen", "Resumen ejecutivo"], ["pendientes", "Pendientes y alertas"],
  ["tareas", "Tareas y recordatorios"], ["notas", "Notas y acuerdos"], ["buscar", "Clientes y proyectos"],
  ["comunicaciones", "Comunicaciones"], ["avisos", "Preferencias de notificaciones"],
] as const;

export default async function Administrador({searchParams}: {
  searchParams: Promise<Record<string,string|string[]|undefined>>;
}) {
  const session = await requireSession();
  if (!facultadAdminConsultiva(session)) notFound();
  const params = await searchParams;
  const valor = (campo: string) => typeof params[campo] === "string" ? params[campo].trim().slice(0,128) : undefined;
  const contacto = valor("contacto") || undefined;
  const busqueda = valor("buscar")?.slice(0,120);
  const antes = valor("antes");
  const canal = process.env.LUKAS_ADMIN_COMUNICACION_ENABLED === "true" && process.env.ZERNIO_WHATSAPP_ENABLED === "true";
  const visibles = areas.filter(([key]) => key !== "comunicaciones" || canal);
  const area = visibles.find(([key]) => key === valor("area"))?.[0] ?? (busqueda ? "buscar" : "conversacion");
  const construir = (destino: string, opciones: Record<string,string> = {}) =>
    `${ruta}?${new URLSearchParams({ area: destino, ...(contacto ? { contacto } : {}), ...opciones })}`;
  const base = contacto || ["resumen","notas","comunicaciones"].includes(area)
    ? await consultaAdministrativa(session, contacto) : null;
  if (base && "noEncontrado" in base) notFound();
  const gestiones = base && "gestiones" in base ? base.gestiones ?? [] : [];
  const operaciones = base && "operacion" in base ? base.operacion ?? [] : [];
  const sql = getSql();
  const [historial, notas, avisos, proyectos, clientes, equipo, recordatorios, entregas, borradores, tareas, conteos] = await Promise.all([
    area === "conversacion" ? historialEjecutivo(session, antes, 17) : [],
    area === "notas" ? leerNotasPersonales(session) : [],
    area === "avisos" ? preferenciasAlertas(session) : null,
    area === "buscar" && busqueda ? buscarProyectosAdmin(session, busqueda) : [],
    area === "buscar" && busqueda ? consultaAdministrativa(session, undefined, busqueda) : null,
    area === "tareas" ? sql`select u.id,u.name from member m join "user" u on u.id=m.user_id
      where m.organization_id=${session.organizationId} and m.role in ('owner','admin') order by u.name,u.id` : [],
    area === "tareas" || area === "resumen" ? sql`select a.id,t.data->>'asunto' asunto,a.data->>'fechaObjetivo' fecha
      from comercial_evento a join comercial_evento t on t.organization_id=a.organization_id
        and t.id=a.data->>'tarea' and t.action='admin_tarea'
      where a.organization_id=${session.organizationId} and a.action='admin_recordatorio'
        and a.data->>'usuario'=${session.userId} order by a.created_at desc limit 15` : [],
    area === "avisos" ? estadosAlertasPropias(session) : [],
    area === "comunicaciones" ? borradoresPropios(session) : [],
    area === "tareas" || area === "resumen" ? leerTareasAdministrativas(session.organizationId, session.userId) : [],
    area === "resumen" ? contarGestionesAbiertas(session.organizationId, contacto) : null,
  ]);
  const turnos = historial.slice(0,16);
  const pendientes = (filtro: Record<string,string> = {}) =>
    `/comercial/pendientes?${new URLSearchParams({ ...(contacto ? { contacto } : {}), ...filtro })}`;
  const enlaces = visibles.map(([key,label]) => <Link key={key} href={key === "pendientes" ? pendientes() : construir(key)}
    aria-current={key === area ? "page" : undefined} className={`rounded-md px-3 py-2.5 text-sm font-medium
    ${key === area ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>{label}</Link>);

  return <div role="region" aria-label="Espacio de Lukas Administrador" data-admin-scroll tabIndex={0}
    className="h-full min-w-0 overflow-y-auto overscroll-contain">
    <div className={`mx-auto max-w-6xl px-3 py-3 sm:px-6 sm:py-5 ${area === "conversacion" ? "flex h-full flex-col gap-3" : "space-y-4"}`}>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold sm:text-2xl">Lukas Administrador</h1>
        {contacto && <Link href={ruta} className="text-sm underline">Quitar filtro de expediente</Link>}
      </header>
      <nav aria-label="Áreas administrativas" className="hidden shrink-0 flex-wrap gap-1 rounded-xl border bg-card p-1 md:flex">{enlaces}</nav>
      <details key={area} className="shrink-0 rounded-lg border bg-card md:hidden">
        <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium">Áreas · {visibles.find(([key])=>key===area)?.[1]}</summary>
        <nav aria-label="Áreas administrativas" className="grid gap-0.5 border-t p-1 sm:grid-cols-2">{enlaces}</nav>
      </details>

      {area === "conversacion" && <ConversacionAdmin key={antes ?? "reciente"} nonce={randomUUID()} contacto={contacto}
        vistaReciente={antes ? construir("conversacion") : undefined}
        paginaAnterior={historial.length > 16 && turnos.at(-1) ? construir("conversacion",{antes:String(turnos.at(-1)?.id)}) : undefined}
        turnos={[...turnos].reverse().map(h=>({id:String(h.id),pregunta:String(h.data.pregunta),
          respuesta:String(h.data.respuesta),modo:String(h.data.modo)}))} />}

      {area === "resumen" && conteos && <section className="space-y-4">
        <h2 className="text-lg font-semibold">Resumen ejecutivo</h2>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[
            ["Gestiones abiertas", conteos.abiertas, pendientes(), "Total"],
            ["Urgentes y críticas", gestiones.filter(g => g.prioridad==="urgente" || g.prioridad==="critica").length, pendientes({prioridad:"alta"}), "Muestra"],
            ["Ventanas de WhatsApp vencidas", gestiones.filter(g => g.prioridad==="vencida").length, pendientes({ventana:"vencida"}), "Muestra"],
            ["Cotizaciones pendientes", conteos.cotizaciones, pendientes({tipo:"cotizacion",estado:"pendiente"}), "Total"],
            ["Tareas abiertas", tareas.filter(t=>!t.resuelta).length, construir("tareas"), "Muestra"],
            ["Recordatorios registrados", recordatorios.length, construir("tareas"), "Muestra"],
            ["Incidencias operativas", operaciones.filter(o=>String(o.tipo).startsWith("incidencia") || o.tipo==="integracion").length, pendientes({seccion:"operacion",incidencias:"1"}), "Muestra"],
            ["Comunicaciones pendientes", operaciones.filter(o=>o.tipo==="entrega").length, pendientes({seccion:"operacion",comunicaciones:"1"}), "Muestra"],
          ].map(([label,numero,href,alcance]) => <Link key={label} href={String(href)}
            className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-3 hover:bg-accent sm:p-4">
            <span className="text-xs text-muted-foreground">{alcance}</span>
            <strong className="text-2xl tabular-nums">{numero}</strong>
            <span className="text-sm font-medium">{label}</span>
          </Link>)}
        </div>
        <section className={seccion}>
          <h3 className="font-semibold">Gestiones que requieren atención</h3>
          <ul className="space-y-2 text-sm">{gestiones.filter(g=>["urgente","critica","vencida"].includes(g.prioridad)).slice(0,5).map(g=>
            <li key={g.id}><Link className="underline" href={`/inbox?conversation=${encodeURIComponent(g.hilo)}`}>{g.cliente || "Cliente"}{g.proyecto && ` · ${g.proyecto}`}</Link>
              <span className="text-muted-foreground"> · {prioridades[g.prioridad]} · {antiguedadLegible(g.antiguedadHoras)}</span>
            </li>)}</ul>
          <Link className="text-sm underline" href={pendientes()}>Abrir pendientes</Link>
        </section>
      </section>}

      {area === "buscar" && <section className={seccion}>
        <h2 className="text-lg font-semibold">Clientes y proyectos</h2>
        <form className="flex flex-wrap gap-2">
          <input type="hidden" name="area" value="buscar"/>
          <input name="buscar" aria-label="Nombre del cliente o proyecto" placeholder="Nombre del cliente o proyecto" className={`${campo} w-full sm:w-auto`} defaultValue={busqueda}/>
          <button className={boton}>Buscar</button>
        </form>
        {busqueda && <div className="grid gap-4 sm:grid-cols-2">
          <div><h3 className="font-semibold">Clientes</h3>
            {clientes && "contactos" in clientes && clientes.contactos?.length ? <ul className="space-y-2">{clientes.contactos.map(c=>
              <li key={String(c.id)}><Link className="underline" href={construir("resumen",{contacto:String(c.id)})}>{String(c.name ?? "Cliente")}</Link></li>)}</ul> : <p className="text-sm text-muted-foreground">Sin coincidencias.</p>}
          </div>
          <div><h3 className="font-semibold">Proyectos</h3>
            {proyectos.length ? <ul className="space-y-2">{proyectos.map(p=>
              <li key={`${p.contact_id}:${p.proyecto}`}><Link className="underline" href={construir("resumen",{contacto:String(p.contact_id)})}>{String(p.proyecto)} · {String(p.cliente)}</Link></li>)}</ul> : <p className="text-sm text-muted-foreground">Sin coincidencias.</p>}
          </div>
        </div>}
      </section>}
      {area === "tareas" && <section className={seccion}>
      <h2 className="text-lg font-semibold">Tareas y recordatorios</h2>
      {tareas.filter(t=>!t.resuelta).map(t=><details key={String(t.id)} className="rounded-md border p-3">
        <summary>{String(t.asunto)}{t.destinatario==="personal" ? " · Personal" : ""}</summary>
        <form action={productividad} className="mt-2 flex flex-wrap gap-2">
          <input name="accion" type="hidden" value="tarea"/>
          <input name="nonce" type="hidden" value={randomUUID()}/>
          <input name="id" type="hidden" value={String(t.id)}/>
          <input name="asunto" aria-label="Asunto" required maxLength={240} className={campo} defaultValue={String(t.asunto)}/>
          <select name="responsable" aria-label="Responsable" className={campo} defaultValue={String(t.responsable ?? session.userId)}>
            {equipo.map(m=><option key={String(m.id)} value={String(m.id)}>{String(m.name)}</option>)}
          </select>
          {t.destinatario==="personal" && <input name="personal" type="hidden" value="on"/>}
          <label className="text-sm"><input name="urgente" type="checkbox" defaultChecked={t.prioridad==="urgente"}/> Urgente</label>
          <input name="recordar" aria-label="Fecha con zona horaria" placeholder="2026-12-18T09:00:00-06:00" className={campo} defaultValue={String(t.recordar ?? "")}/>
          <button className={boton}>Guardar cambios</button>
        </form>
        <form action={productividad} className="mt-2">
          <input name="accion" type="hidden" value="resolver"/>
          <input name="id" type="hidden" value={String(t.id)}/>
          <button className={boton}>Resolver tarea</button>
        </form>
      </details>)}
      <form action={productividad} className="flex flex-wrap items-center gap-2">
        <input name="accion" type="hidden" value="tarea"/>
        <input name="nonce" type="hidden" value={randomUUID()}/>
        <input name="asunto" required aria-label="Nueva tarea" placeholder="Nueva tarea" maxLength={240} className={campo}/>
        <select name="responsable" aria-label="Responsable" className={campo} defaultValue={session.userId}>
          {equipo.map(m=><option key={String(m.id)} value={String(m.id)}>{String(m.name)}</option>)}
        </select>
        <input name="recordar" aria-label="Fecha con zona horaria" placeholder="2026-12-18T09:00:00-06:00" className={campo}/>
        <label className="text-sm"><input name="personal" type="checkbox"/> Personal</label>
        <label className="text-sm"><input name="urgente" type="checkbox"/> Urgente</label>
        <button className={boton}>Crear tarea</button>
      </form>
      <ul>{recordatorios.map(r=><li key={String(r.id)}>Recordatorio · {String(r.asunto)} · {String(r.fecha)}</li>)}</ul>
    </section>}
      {area === "notas" && <section className={seccion}>
      <h2 className="text-lg font-semibold">Notas y acuerdos</h2>
      <ul className="space-y-2">{notas.map(n=><li className="whitespace-pre-wrap" key={String(n.id)}>{String(n.texto)}</li>)}</ul>
      <form action={productividad} className="space-y-2">
        <input name="accion" type="hidden" value="nota"/>
        <input name="nonce" type="hidden" value={randomUUID()}/>
        <textarea name="texto" className={`${campo} w-full`} required maxLength={4000} aria-label="Nota o acuerdo"/>
        <label className="block text-sm">Conversación para vincular la nota
          <select className={`mt-1 block w-full ${campo}`} name="hilo">
            <option value="">Guardar como nota personal</option>
            {[...new Set(gestiones.map(g=>g.hilo))].map(hilo=><option key={hilo} value={hilo}>{gestiones.find(g=>g.hilo===hilo)?.cliente}</option>)}
          </select>
        </label>
        <button className={boton}>Guardar nota</button>
      </form>
    </section>}
    {area === "comunicaciones" && <section className={seccion}>
      <h2 className="text-lg font-semibold">Comunicación sobre una consulta</h2>
      <form action={comunicacion} className="space-y-2">
        <input name="nonce" type="hidden" value={randomUUID()}/>
        <select required name="consulta" aria-label="Consulta para el borrador" className={campo} defaultValue="">
          <option value="" disabled>Selecciona la consulta</option>
          {gestiones.filter(g=>g.tipo==="consulta").map(g=><option key={g.id} value={g.id}>{g.cliente} · {g.proyecto || g.id.slice(0,8)}</option>)}
        </select>
        <textarea name="texto" className={`${campo} w-full`} required maxLength={2000} aria-label="Texto para revisar"/>
        <button className={boton}>Guardar borrador</button>
      </form>
      <ul>{borradores.map(b=><li key={String(b.id)} className="border-t py-3">
        <p className="whitespace-pre-wrap">{String(b.texto)}</p>
        <p className="text-sm">{b.envio ? `${b.envio} · ${b.entrega}` : b.vigente ? (b.permitida ? "Requiere confirmar el envío" : "Entrega bloqueada por permiso, ventana o canal") : "Borrador vencido"}</p>
        {b.permitida && <form action={comunicacion}>
          <input name="accion" type="hidden" value="confirmar"/>
          <input name="id" type="hidden" value={String(b.id)}/>
          <button className={boton}>Enviar este borrador por WhatsApp</button>
        </form>}
      </li>)}</ul>
    </section>}
      {area === "avisos" && avisos && <section className={seccion}>
      <h2 className="text-lg font-semibold">Mis avisos administrativos</h2>
      <form action={preferencias} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="text-sm sm:col-span-2"><input name="activo" type="checkbox" defaultChecked={avisos.activo}/> Quiero recibir avisos en mi WhatsApp autorizado</label>
        <select name="prioridad" aria-label="Prioridad" className={campo} defaultValue={avisos.prioridad}>
          <option value="todas">Todas</option><option value="urgentes">Urgentes y críticos</option><option value="criticas">Solo críticos</option>
        </select>
        <label className="text-sm">Desde <input className={campo} name="inicio" type="number" min={0} max={23} defaultValue={avisos.inicio}/></label>
        <label className="text-sm">Hasta <input className={campo} name="fin" type="number" min={1} max={24} defaultValue={avisos.fin}/></label>
        <button className={boton}>Guardar preferencias</button>
      </form>
      <ul className="divide-y">{entregas.map(e=><li key={String(e.id)} className="py-2 text-sm">
        {String(e.hito).replaceAll("_"," ")} · {String(e.estado)} · {String(e.entrega)}
        {e.motivo ? ` · ${String(e.motivo)}` : ""}
      </li>)}</ul>
    </section>}
    </div>
  </div>;
}
