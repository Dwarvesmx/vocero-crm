import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireSession } from "@/lib/auth/session";
import { getSql } from "@/lib/db";
import { facultadAdminConsultiva } from "@/server/comercial/admin-consulta";
import { buscarProyectosAdmin, historialEjecutivo, resumenEjecutivo } from "@/server/comercial/ejecutivo-admin";
import { leerNotasPersonales } from "@/server/comercial/productividad-admin";
import { preferenciasAlertas, estadosAlertasPropias } from "@/server/comercial/notificacion-admin";
import { borradoresPropios } from "@/server/comercial/comunicacion-admin";
import { conversar, productividad, preferencias, comunicacion } from "./acciones";

export const dynamic="force-dynamic";
const campo="rounded-md border bg-background px-3 py-2";
const boton="rounded-md border px-3 py-2 text-sm font-medium";
const seccion="space-y-3 rounded-lg border p-5";

export default async function Administrador({searchParams}:{searchParams:Promise<{buscar?:string;contacto?:string}>}) {
  const session=await requireSession();
  if (!facultadAdminConsultiva(session)) notFound();
  const params=await searchParams;
  const contacto=params.contacto?.slice(0,128);
  const sql=getSql();
  const [base,historial,notas,avisos,proyectos,equipo,recordatorios,entregas,borradores]=await Promise.all([
    resumenEjecutivo(session,contacto,true),
    historialEjecutivo(session),leerNotasPersonales(session),preferenciasAlertas(session),
    params.buscar ? buscarProyectosAdmin(session,params.buscar) : [],
    sql`select u.id,u.name from member m join "user" u on u.id=m.user_id
      where m.organization_id=${session.organizationId} and m.role in ('owner','admin') order by u.name,u.id`,
    sql`select a.id,t.data->>'asunto' asunto,a.data->>'fechaObjetivo' fecha
      from comercial_evento a join comercial_evento t on t.organization_id=a.organization_id
        and t.id=a.data->>'tarea' and t.action='admin_tarea'
      where a.organization_id=${session.organizationId} and a.action='admin_recordatorio'
        and a.data->>'usuario'=${session.userId} order by a.created_at desc limit 15`,
    estadosAlertasPropias(session),borradoresPropios(session),
  ]);
  if (!base) notFound();
  return <main className="mx-auto max-w-5xl space-y-6 p-6">
    <Link href="/comercial/pendientes" className="text-sm underline">Pendientes administrativos</Link>
    <h1 className="text-2xl font-semibold">Lukas Administrador</h1>
    <section className={seccion}>
      <h2 className="text-lg font-semibold">Resumen ejecutivo</h2>
      <p>{base.pendienteVisible} gestiones abiertas en la vista · {base.tareas.length} tareas en la muestra</p>
      <ul className="space-y-1">{base.gestiones.map(g=><li key={g.id}>
        {g.cliente} · {g.tipo} · {g.prioridad} · {g.antiguedadHoras} h
      </li>)}</ul>
      <ul className="space-y-1">{base.operacion.map(o=><li key={String(o.tipo)+String(o.id)}>{String(o.tipo).replaceAll("_"," ")} · {String(o.estado).replaceAll("_"," ")}</li>)}</ul>
      <form className="flex flex-wrap gap-2">
        <input name="buscar" aria-label="Buscar proyecto" placeholder="Buscar proyecto" className={campo} defaultValue={params.buscar} />
        <button className={boton}>Buscar</button>
      </form>
      {params.buscar && (proyectos.length ? <ul>{proyectos.map((p,i)=><li key={i}>
        <Link className="underline" href={`?contacto=${encodeURIComponent(String(p.contact_id))}`}>{String(p.proyecto)} · {String(p.cliente)}</Link>
      </li>)}</ul> : <p>Sin coincidencias.</p>)}
      {contacto && <Link href="/comercial/administrador" className="underline">Volver al resumen general</Link>}
    </section>
    <section className={seccion}>
      <h2 className="text-lg font-semibold">Conversación</h2>
      <ol className="space-y-3 text-sm">{[...historial].reverse().map(h=><li className="rounded-md bg-muted/40 p-3" key={String(h.id)}>
        <p className="whitespace-pre-wrap"><strong>Tú</strong> {String(h.data.pregunta)}</p>
        <p className="mt-2 whitespace-pre-wrap"><strong>Lukas</strong> {String(h.data.respuesta)}</p>
      </li>)}</ol>
      <form action={conversar} className="space-y-2">
        <input name="nonce" type="hidden" value={randomUUID()}/>
        <input name="contacto" type="hidden" value={contacto ?? ""}/>
        <textarea name="mensaje" className={`${campo} w-full`} required maxLength={4000}
          aria-label="Mensaje para Lukas Administrador" placeholder="¿Qué quieres revisar o preparar?"/>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm"><input name="personal" type="checkbox"/> Incluir mis notas y tareas personales</label>
          <button className={boton}>Consultar</button>
        </div>
      </form>
    </section>
    <section className={seccion}>
      <h2 className="text-lg font-semibold">Tareas y recordatorios</h2>
      {base.tareas.map(t=><details key={String(t.id)} className="rounded-md border p-3">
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
    </section>
    <section className={seccion}>
      <h2 className="text-lg font-semibold">Notas y acuerdos</h2>
      <ul className="space-y-2">{notas.map(n=><li className="whitespace-pre-wrap" key={String(n.id)}>{String(n.texto)}</li>)}</ul>
      <form action={productividad} className="space-y-2">
        <input name="accion" type="hidden" value="nota"/>
        <input name="nonce" type="hidden" value={randomUUID()}/>
        <textarea name="texto" className={`${campo} w-full`} required maxLength={4000} aria-label="Nota o acuerdo"/>
        <label className="block text-sm">Conversación para vincular la nota
          <select className={`ml-2 ${campo}`} name="hilo">
            <option value="">Guardar como nota personal</option>
            {[...new Set(base.gestiones.map(g=>g.hilo))].map(hilo=><option key={hilo} value={hilo}>{base.gestiones.find(g=>g.hilo===hilo)?.cliente}</option>)}
          </select>
        </label>
        <button className={boton}>Guardar nota</button>
      </form>
    </section>
    {process.env.LUKAS_ADMIN_COMUNICACION_ENABLED==="true" && <section className={seccion}>
      <h2 className="text-lg font-semibold">Comunicación sobre una consulta</h2>
      <form action={comunicacion} className="space-y-2">
        <input name="nonce" type="hidden" value={randomUUID()}/>
        <select required name="consulta" aria-label="Consulta para el borrador" className={campo} defaultValue="">
          <option value="" disabled>Selecciona la consulta</option>
          {base.gestiones.filter(g=>g.tipo==="consulta").map(g=><option key={g.id} value={g.id}>{g.cliente} · {g.proyecto || g.id.slice(0,8)}</option>)}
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
    <section className={seccion}>
      <h2 className="text-lg font-semibold">Mis avisos administrativos</h2>
      <form action={preferencias} className="flex flex-wrap items-center gap-3">
        <label className="text-sm"><input name="activo" type="checkbox" defaultChecked={avisos.activo}/> Quiero recibir avisos en mi WhatsApp autorizado</label>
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
    </section>
  </main>;
}
