import Link from "next/link";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { canConfigure } from "@/lib/auth/roles";
import { getSql } from "@/lib/db";
import { businessTimezone } from "@/server/analytics/period";
import { leerPendientesAdministrativos, configuracionAlertas } from "@/server/comercial/pendientes-admin";
import { crearTarea, resolverTarea } from "./acciones";
import { leerTareasAdministrativas } from "@/server/comercial/tareas-admin";
import { consultaAdministrativa, facultadAdminConsultiva } from "@/server/comercial/admin-consulta";
import { antiguedadLegible, prioridades, ventanaLegible } from "../presentacion-admin";

export const dynamic = "force-dynamic";
const ruta = "/comercial/pendientes";
const campo = "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-base sm:text-sm";
const boton = "inline-flex min-h-10 items-center justify-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-accent";
const panel = "min-w-0 space-y-3 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]";
const tipos: Record<string,string> = {
  consulta:"Consulta", cotizacion:"Cotización", pago:"Pago", comprobante:"Comprobante",
  cita:"Cita", seguimiento:"Seguimiento", incidencia_despacho:"Incidencia de atención",
  incidencia_envio:"Incidencia de envío", contratacion:"Contratación", sin_respuesta:"Sin respuesta",
  integracion:"Integración", tarea:"Tarea", entrega:"Entrega por evaluar",
};
const fases: Record<string,string> = {
  alta:"Nueva gestión", intermedia:"Recordatorio", urgencia:"Urgencia", critica:"Crítica", ventana_vencida:"Ventana vencida",
};
const estados: Record<string,string> = { pendiente:"Pendiente", en_revision:"En revisión", requiere_informacion:"Requiere información" };
const opcionesGrupo: [string,string][] = [
  ["cliente","Cliente"],["proyecto","Proyecto"],["tipo","Tipo"],["prioridad","Prioridad"],
  ["estado","Estado"],["responsable","Responsable de tarea"],["edad","Antigüedad"],["ventana","Ventana de WhatsApp"],
];
function agruparPor<T>(items:T[], obtenerGrupo:(item:T)=>string) {
  const grupos=new Map<string,T[]>();
  for (const item of items) {
    const grupo=obtenerGrupo(item);
    const lista=grupos.get(grupo);
    if (lista) lista.push(item);
    else grupos.set(grupo,[item]);
  }
  return grupos;
}

const estadosTexto = (value: string) => estados[value] ?? value.replaceAll("_", " ");
const normalizar = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const coincide = (value: string, consulta: string) => normalizar(value).includes(normalizar(consulta));
type Parametros = Record<string, string | string[] | undefined>;

function SelectFiltro({ nombre, etiqueta, valor, opciones }: {
  nombre: string; etiqueta: string; valor: string; opciones: [string,string][];
}) {
  return <div className="space-y-1 text-sm">
    <label htmlFor={`filtro-${nombre}`}>{etiqueta}</label>
    <select id={`filtro-${nombre}`} className={campo} name={nombre} defaultValue={valor}>
      <option value="">Cualquiera</option>
      {opciones.map(([id,texto])=><option key={id} value={id}>{texto}</option>)}
    </select>
  </div>;
}

export default async function Pendientes({ searchParams }: { searchParams: Promise<Parametros> }) {
  const session = await requireSession();
  if (!canConfigure(session.role)) notFound();
  const admin = facultadAdminConsultiva(session);
  const params = await searchParams;
  const valor = (key: string) => typeof params[key] === "string" ? params[key].trim().slice(0,128) : "";
  const contacto = valor("contacto") || undefined;
  const cliente = valor("cliente"), proyecto = valor("proyecto"), tipo = valor("tipo"), prioridad = valor("prioridad"),
    estado = valor("estado"), responsable = valor("responsable"), edad = valor("edad"), ventana = valor("ventana");
  const grupo = opcionesGrupo.find(([key])=>key===valor("grupo"))?.[0] ?? "";
  const sintetizar = new URLSearchParams();
  for (const key of ["contacto","cliente","proyecto","tipo","prioridad","estado","responsable","edad","ventana","grupo"]) {
    if (valor(key)) sintetizar.set(key,valor(key));
  }
  const hrefPagina = (pagina: number) => `${ruta}?${new URLSearchParams([...sintetizar,["pagina",String(pagina)]])}#gestiones`;
  const org = session.organizationId;
  if (contacto) {
    const [pertenece] = await getSql()`select id from contact where organization_id=${org} and id=${contacto}`;
    if (!pertenece) notFound();
  }
  const consultada = admin ? await consultaAdministrativa(session,contacto) : null;
  if (consultada && "noEncontrado" in consultada) notFound();
  const [base,tareas,timezone,equipo] = await Promise.all([
    consultada && "gestiones" in consultada && consultada.gestiones
      ? { gestiones:consultada.gestiones, operacion:consultada.operacion ?? [], alertas:consultada.alertas ?? [] }
      : leerPendientesAdministrativos(org,new Date(),contacto),
    contacto ? [] : leerTareasAdministrativas(org),
    businessTimezone(org),
    contacto ? [] : getSql()`select u.id,u.name from member m join "user" u on u.id=m.user_id
      where m.organization_id=${org} and m.role in ('owner','admin') order by u.name,u.id`,
  ]);
  const gestiones = base.gestiones.filter(g =>
    coincide(g.cliente,cliente) && coincide(g.proyecto ?? "",proyecto) && (!tipo || g.tipo===tipo) &&
    (!estado || g.estado===estado) &&
    (!prioridad || (prioridad==="alta" ? ["critica","urgente"].includes(g.prioridad) : g.prioridad===prioridad)) &&
    (!edad || (edad==="reciente" ? g.antiguedadHoras<24 : g.antiguedadHoras>=Number(edad))) &&
    (!ventana || (ventana==="vencida" ? g.prioridad==="vencida" : ventana==="vigente"
      ? g.restanteMinutos !== null && g.prioridad !== "vencida" : g.restanteMinutos===null)));
  const maxPagina = Math.max(1, Math.ceil(gestiones.length/15));
  const pagina = Math.min(maxPagina, Math.max(1, Number.parseInt(valor("pagina"),10) || 1));
  const nombresGrupo = (g: (typeof gestiones)[number]) => ({
    cliente:g.cliente || "Cliente",
    proyecto:g.proyecto || "Sin proyecto",
    tipo:tipos[g.tipo],
    prioridad:prioridades[g.prioridad],
    estado:estadosTexto(g.estado),
    edad:g.antiguedadHoras<24 ? "Menos de un día" : g.antiguedadHoras<72 ? "De uno a tres días" : "Desde tres días",
    ventana:g.prioridad==="vencida" ? "Ventana de WhatsApp vencida" :
      g.restanteMinutos===null ? "Sin ventana registrada" : "Ventana de WhatsApp vigente",
  }[grupo] ?? "");
  const gestionesOrdenadas=[...agruparPor(gestiones,nombresGrupo).values()].flat();
  const gruposPagina=agruparPor(gestionesOrdenadas.slice((pagina-1)*15,pagina*15),nombresGrupo);
  const nombreResponsable = (id: string | null) => String(equipo.find(m=>m.id===id)?.name ?? "Sin asignar");
  const operacion = base.operacion.filter(o => valor("incidencias")==="1"
    ? String(o.tipo).startsWith("incidencia") || o.tipo==="integracion"
    : valor("comunicaciones")==="1" ? o.tipo==="entrega" : true);
  const tareasFiltradas = tareas.filter(t => !responsable || (responsable==="sin_asignar" ? !t.responsable : t.responsable===responsable));
  const fecha = (value: unknown) => new Intl.DateTimeFormat("es-MX", { dateStyle:"short",timeStyle:"short",timeZone:timezone })
    .format(new Date(String(value)));
  const config = configuracionAlertas();

  return <div role="region" aria-label="Centro de pendientes" data-admin-scroll tabIndex={0}
    className="h-full min-w-0 overflow-y-auto overscroll-contain">
    <div className="mx-auto max-w-6xl space-y-4 px-3 py-4 sm:px-6">
      <header className="space-y-2">
        <div className="flex flex-wrap gap-4 text-sm">
          <Link href="/comercial" className="underline">Comercial</Link>
          {admin && <Link href="/comercial/administrador?area=resumen" className="underline">Lukas Administrador</Link>}
        </div>
        <h1 className="text-xl font-semibold sm:text-2xl">Pendientes administrativos</h1>
        <p className="text-sm text-muted-foreground">
          Recordatorio a las {config.intermedia} h desde el registro. Urgencia y alerta crítica a las {config.urgente} y {config.critica} h del último mensaje entrante por WhatsApp.
        </p>
      </header>
      <form className={panel}>
        <h2 className="font-semibold">Filtros</h2>
        {contacto && <input type="hidden" name="contacto" value={contacto}/>}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <label className="space-y-1 text-sm">Cliente<input name="cliente" className={campo} defaultValue={cliente}/></label>
          <label className="space-y-1 text-sm">Proyecto<input name="proyecto" className={campo} defaultValue={proyecto}/></label>
          <SelectFiltro nombre="tipo" etiqueta="Tipo de gestión" valor={tipo} opciones={Object.entries({consulta:"Consulta",cotizacion:"Cotización"})}/>
          <SelectFiltro nombre="prioridad" etiqueta="Prioridad" valor={prioridad} opciones={[["alta","Urgente o crítica"],...Object.entries(prioridades)]}/>
          <SelectFiltro nombre="estado" etiqueta="Estado" valor={estado} opciones={Object.entries(estados)}/>
          <SelectFiltro nombre="edad" etiqueta="Antigüedad" valor={edad} opciones={[["reciente","Menos de un día"],["24","Desde un día"],["72","Desde tres días"]]}/>
          <SelectFiltro nombre="ventana" etiqueta="Ventana de WhatsApp" valor={ventana} opciones={[["vigente","Vigente"],["vencida","Vencida"],["sin_ventana","Sin registro"]]}/>
          {!contacto && <SelectFiltro nombre="responsable" etiqueta="Responsable de tarea" valor={responsable}
            opciones={[["sin_asignar","Sin asignar"],...equipo.map((m):[string,string]=>[String(m.id),String(m.name)])]}/>}
          <SelectFiltro nombre="grupo" etiqueta="Agrupar por" valor={grupo} opciones={opcionesGrupo}/>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button className={boton}>Aplicar filtros</button><Link href={ruta} className="text-sm underline">Limpiar filtros</Link>
        </div>
        <p className="text-xs text-muted-foreground">La vista incluye hasta 100 gestiones abiertas. El responsable se aplica a las tareas.</p>
      </form>
      <section id="gestiones" className={panel}>
        <h2 className="font-semibold">Consultas y cotizaciones <span className="text-sm font-normal text-muted-foreground">· {gestiones.length} en la vista</span></h2>
        {!gestiones.length && <p className="text-sm text-muted-foreground">Sin gestiones que coincidan.</p>}
        {[...gruposPagina].map(([nombre,items])=><div key={nombre}>
          {nombre && <h3 className="rounded-md bg-muted/50 px-2 py-1.5 text-sm font-semibold">{nombre}</h3>}
          <ul className="divide-y">{items.map(g=><li key={g.tipo+g.id} className="space-y-1 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <strong>{tipos[g.tipo]} · {g.cliente || "Cliente"}{g.proyecto && ` · ${g.proyecto}`}</strong>
            <Link href={`/inbox?conversation=${encodeURIComponent(g.hilo)}`} className="text-sm underline">Abrir conversación</Link>
          </div>
          <p className="text-sm text-muted-foreground">{estadosTexto(g.estado)} · {antiguedadLegible(g.antiguedadHoras)} de antigüedad · {prioridades[g.prioridad]}</p>
          <p className="text-sm">{g.restanteMinutos===0 && g.prioridad!=="vencida" ? "Menos de 1 min de ventana de WhatsApp" : ventanaLegible(g.restanteMinutos)}</p>
        </li>)}</ul></div>)}
        {maxPagina>1 && <nav aria-label="Páginas de gestiones" className="flex flex-wrap items-center gap-3 text-sm">
          {pagina>1 && <Link className={boton} href={hrefPagina(pagina-1)}>Anterior</Link>}
          <span>Página {pagina} de {maxPagina}</span>
          {pagina<maxPagina && <Link className={boton} href={hrefPagina(pagina+1)}>Siguiente</Link>}
        </nav>}
      </section>
      <details id="operacion" open={valor("seccion")==="operacion"} className={panel}>
        <summary className="cursor-pointer font-semibold">Operación · {operacion.length} en la vista</summary>
        <ul className="divide-y">{operacion.map(o=><li key={String(o.tipo)+String(o.id)} className="py-2 text-sm">
          {tipos[String(o.tipo)]} · {estadosTexto(String(o.estado))} · {fecha(o.fecha)}
          {o.hilo && <Link href={`/inbox?conversation=${encodeURIComponent(String(o.hilo))}`} className="ml-2 underline">Abrir conversación</Link>}
        </li>)}</ul>
      </details>
      {!contacto && <section className={panel}>
        <h2 className="font-semibold">Tareas del equipo</h2>
        <form action={crearTarea} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="nonce" value={randomUUID()}/>
          <input name="asunto" required maxLength={240} aria-label="Asunto de la tarea" placeholder="Asunto de la tarea" className={`${campo} sm:w-auto sm:flex-1`}/>
          <label className="text-sm"><input type="checkbox" name="urgente"/> Urgente</label>
          <button className={boton}>Registrar</button>
        </form>
        {[...agruparPor(tareasFiltradas,t=>grupo==="responsable" ? nombreResponsable(t.responsable) : "")].map(([nombre,items])=><div key={nombre}>
          {nombre && <h3 className="rounded-md bg-muted/50 px-2 py-1.5 text-sm font-semibold">{nombre}</h3>}
          <ul className="divide-y">{items.map(t=><li key={String(t.id)} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span>{String(t.asunto)} · {nombreResponsable(t.responsable)} · {t.resuelta ? `Resuelta el ${fecha(t.resuelta)}` : String(t.prioridad)}</span>
          {!t.resuelta && <form action={resolverTarea}><input type="hidden" name="id" value={String(t.id)}/><button className={boton}>Resolver</button></form>}
        </li>)}</ul></div>)}
      </section>}
      <details className={panel}>
        <summary className="cursor-pointer font-semibold">Historial de alertas · {base.alertas.length} en la vista</summary>
        <ul className="divide-y">{base.alertas.map(a=><li key={String(a.id)} className="py-2 text-sm">
          {fecha(a.created_at)} · {tipos[String(a.data.tipo)]} · {fases[String(a.data.hito)]}
          {a.data.motivo ? ` · ${estadosTexto(String(a.data.motivo))}` : ""}
        </li>)}</ul>
      </details>
    </div>
  </div>;
}
