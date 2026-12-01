"use client";

import { useState, type FormEvent } from "react";
import { Boxes, CheckCircle2, ClipboardList, Layers3, Percent, Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { centavosAMxn, mxnACentavos } from "@/lib/mxn";
import { familias, politicaRevisionDe, productoSchema, type Producto } from "@/server/comercial/contracts";

export const nombresFamilia: Record<string, string> = {
  presencia_digital: "Presencia digital", comercio: "Comercio electrónico", crm_ia: "CRM e inteligencia artificial",
  automatizacion: "Automatización", identidad: "Identidad comercial", contenido: "Contenido digital",
  software: "Software", integraciones: "Integraciones", consultoria: "Consultoría",
};
export const nombresTipo: Record<Producto["tipo"], string> = {
  producto: "Producto o servicio", extra: "Adicional", especializacion: "Especialización",
};
export const nombresPrecio: Record<Producto["precioEstado"], string> = {
  pendiente: "Precio pendiente", orientativo: "Precio orientativo", aprobado: "Precio autorizado",
};
const nombresRevision = {
  obligatoria: "Revisión obligatoria",
  alta_estandar_confirmada: "Alta estándar confirmada por administración",
};
const mxn = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", trailingZeroDisplay: "stripIfInteger" });
export const importeFicha = (valor: number | null) => valor === null ? "Pendiente" : `${mxn.format(valor / 100)} MXN`;
export type FichaEditable = Producto & { ficha: NonNullable<Producto["ficha"]> };
const campo = "mt-1 w-full min-w-0 rounded-md border bg-background p-2 text-sm";
const etiqueta = "block text-sm font-medium";
const secciones = [
  { nombre: "General", titulo: "Información general", icono: Boxes },
  { nombre: "Precios", titulo: "Precios y condiciones", icono: Tag },
  { nombre: "Alcance", titulo: "Alcance y límites", icono: ClipboardList },
  { nombre: "Adicionales", titulo: "Adicionales y combinaciones", icono: Layers3 },
  { nombre: "Promociones", titulo: "Promoción comercial", icono: Percent },
  { nombre: "Publicación", titulo: "Revisión y publicación", icono: CheckCircle2 },
];

function ListaVisual({ nombre, valores, cambiar }: { nombre: string; valores: string[]; cambiar: (v: string[]) => void }) {
  return <fieldset className="space-y-2">
    <legend className="font-medium">{nombre}</legend>
    {valores.map((valor, i) => <div className="flex items-center gap-2" key={i}>
      <Input aria-label={`${nombre} ${i + 1}`} value={valor}
        onChange={e => cambiar(valores.map((anterior, j) => j === i ? e.target.value : anterior))} />
      <Button variant="outline" type="button" className="min-h-11 shrink-0" aria-label={`Quitar ${nombre.toLowerCase()} ${i + 1}`}
        onClick={() => cambiar(valores.filter((_, j) => i !== j))}>Quitar</Button>
    </div>)}
    <Button type="button" variant="outline" className="min-h-11" onClick={() => cambiar([...valores, ""])}>Agregar elemento</Button>
  </fieldset>;
}

function Relaciones({ nombre, ayuda, valores, productos, cambiar }: {
  nombre: string; ayuda: string; valores: string[]; productos: Producto[]; cambiar: (v: string[]) => void;
}) {
  const [buscar, setBuscar] = useState("");
  const filtrar = buscar.trim().toLocaleLowerCase("es-MX");
  const opciones = productos.filter(p => `${p.nombre} ${p.id} ${p.ficha ? nombresFamilia[p.ficha.familia] : ""} ${nombresTipo[p.tipo]}`
    .toLocaleLowerCase("es-MX").includes(filtrar));
  const visibles = [...opciones, ...valores.filter(id => !productos.some(p => p.id === id)).map(id => ({ id, nombre: id, activo: false, unico: null }))];
  return <fieldset className="min-w-0 space-y-2 rounded-lg border p-3">
    <legend className="px-1 font-medium">{nombre}</legend>
    <p className="text-sm text-muted-foreground">{ayuda}</p>
    <label className={etiqueta}>Buscar en {nombre.toLowerCase()}<Input type="search" className="mt-1" value={buscar} onChange={e => setBuscar(e.target.value)} /></label>
    <p className="text-xs text-muted-foreground">{valores.length} seleccionados</p>
    <div className="max-h-64 space-y-1 overflow-y-auto">
      {visibles.map(p => <label key={p.id} className="flex min-h-11 items-center gap-3 rounded-md border px-2 py-1.5 text-sm">
        <input type="checkbox" checked={valores.includes(p.id)} disabled={!p.activo && !valores.includes(p.id)}
          onChange={e => cambiar(e.target.checked ? [...valores, p.id] : valores.filter(id => id !== p.id))} />
        <span className="min-w-0 flex-1 break-words">{p.nombre}<small className="block text-muted-foreground">{p.id} · {p.activo ? "Activo" : "No disponible"}</small></span>
        <span className="shrink-0 whitespace-nowrap text-xs">{importeFicha(p.unico)}</span>
      </label>)}
      {!visibles.length && <p className="text-sm text-muted-foreground">Sin conceptos para esta búsqueda.</p>}
    </div>
  </fieldset>;
}

export function ResumenFicha({ producto: p, incluidos = p.ficha?.incluyeIds.length ?? 0, promocion }: {
  producto: Producto; incluidos?: number; promocion?: string;
}) {
  const publicada = p.ficha?.promocion;
  const politica = politicaRevisionDe(p);
  return <dl className="grid gap-3 text-sm sm:grid-cols-2">
    <div><dt>Concepto</dt><dd className="font-medium">{p.nombre} <span className="text-muted-foreground">· {p.id}</span></dd></div>
    <div><dt>Precio inicial</dt><dd className="flex flex-wrap gap-x-2 font-medium"><span className="whitespace-nowrap">{importeFicha(p.unico)}</span><span>{nombresPrecio[p.precioEstado]}</span></dd></div>
    <div><dt>Mensualidad</dt><dd>{p.mensual === 0 ? "Sin mensualidad" : importeFicha(p.mensual)}</dd></div>
    <div><dt>Revisión comercial</dt><dd>{politica ? nombresRevision[politica] : "Reglas generales"}</dd></div>
    <div><dt>Alcance</dt><dd className="break-words">{Object.entries(p.limites).map(([k,v]) => `${k} ${v}`).join(" · ") || "Sin límites definidos"}<br />{p.caracteristicas.length} características · {p.exclusiones.length} exclusiones</dd></div>
    <div><dt>Relaciones</dt><dd>{p.compatibles.length} compatibles · {incluidos} incluidos</dd></div>
    <div><dt>Promoción</dt><dd className="break-words">{promocion ?? (publicada ? `${publicada.nombre} · Descuento de ${importeFicha(publicada.descuento)}` : "Sin promoción")}</dd>
      {publicada && promocion === undefined && <dd className="text-muted-foreground">{publicada.desde.slice(0,10)} a {publicada.hasta.slice(0,10)} UTC{publicada.condiciones && ` · ${publicada.condiciones}`}</dd>}</div>
    <div><dt>Al publicar</dt><dd>{p.activo ? "Activo" : "Inactivo"}</dd></div>
  </dl>;
}

export function CatalogoEditor({ producto: original, productos, codigos, versionVigente, revision, busy, cerrar, guardar, marcarSucio }: {
  producto: Producto; productos: Producto[]; codigos: string[]; versionVigente?: number; revision?: number;
  busy: boolean; cerrar: () => void; guardar: (p: FichaEditable) => Promise<void>; marcarSucio: () => void;
}) {
  const [producto, setProducto] = useState(original);
  const [seccion, setSeccion] = useState(0);
  const [familia, setFamilia] = useState<string>(original.ficha?.familia ?? "");
  const [incluidos, setIncluidos] = useState(original.ficha?.incluyeIds ?? []);
  const [politicaRevision, setPoliticaRevision] = useState(original.ficha?.politicaRevision ?? "");
  const [limites, setLimites] = useState(() => Object.entries(original.limites).map(([nombre, valor]) => ({ nombre, valor: String(valor) })));
  const [precios, setPrecios] = useState({
    unico: centavosAMxn(original.unico) ?? "", mensual: centavosAMxn(original.mensual) ?? "",
    independiente: centavosAMxn(original.ficha?.independiente?.unico ?? null) ?? "",
    periodico: centavosAMxn(original.ficha?.independiente?.mensual ?? null) ?? "",
  });
  const originalPromo = original.ficha?.promocion;
  const [usaPromo, setUsaPromo] = useState(Boolean(originalPromo));
  const [promocion, setPromocion] = useState({
    nombre: originalPromo?.nombre ?? "", descuento: centavosAMxn(originalPromo?.descuento ?? null) ?? "",
    desde: originalPromo?.desde.slice(0,16) ?? "", hasta: originalPromo?.hasta.slice(0,16) ?? "", condiciones: originalPromo?.condiciones ?? "",
  });
  const [error, setError] = useState("");
  const [sucio, setSucio] = useState(false);
  const catalogo = productos.filter(p => p.id !== producto.id);
  function cambiar<T>(actualizar: (valor: T) => void, valor: T) {
    actualizar(valor);
    setSucio(true);
    marcarSucio();
  }
  function editar<K extends keyof Producto>(key: K, value: Producto[K]) {
    cambiar(setProducto, { ...producto, [key]: value });
  }
  const centavos = (valor: string) => valor.trim() === "" ? null : mxnACentavos(valor);
  const fechaPromo = (valor: string, anterior?: string) => anterior?.slice(0,16) === valor ? anterior : new Date(`${valor}Z`).toISOString();
  const codigo = producto.id.trim() || producto.nombre.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120);
  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      if (!codigo || (!original.id && codigos.includes(codigo))) throw Error("Elige un código nuevo que no exista en el catálogo.");
      const claves = limites.map(r => r.nombre);
      if (claves.some(k => !k.trim()) || new Set(claves).size !== claves.length || limites.some(r => !/^\d+$/.test(r.valor.trim()))) {
        throw Error("En Alcance, cada límite necesita un nombre único y un número entero.");
      }
      const independiente = centavos(precios.independiente), mensualIndependiente = centavos(precios.periodico);
      if ((independiente === null) !== (mensualIndependiente === null)) throw Error("Completa ambos importes del precio independiente.");
      const descuento = centavos(promocion.descuento);
      if (usaPromo && (!descuento || !promocion.nombre.trim() || !promocion.desde || !promocion.hasta)) {
        throw Error("Completa los datos de la promoción.");
      }
      const ficha = productoSchema.required({ ficha: true }).safeParse({
        ...producto, id: codigo, nombre: producto.nombre.trim(), descripcion: producto.descripcion.trim(), condiciones: producto.condiciones.trim(),
        unico: centavos(precios.unico), mensual: centavos(precios.mensual),
        caracteristicas: producto.caracteristicas.map(s => s.trim()).filter(Boolean), exclusiones: producto.exclusiones.map(s => s.trim()).filter(Boolean),
        limites: Object.fromEntries(limites.map(r => [r.nombre, Number(r.valor)])),
        ficha: { familia, incluyeIds: incluidos, ...(original.ficha?.version && { version: original.ficha.version }),
          ...(politicaRevision && { politicaRevision }),
          ...(independiente !== null && { independiente: { unico: independiente, mensual: mensualIndependiente } }),
          ...(usaPromo && { promocion: { nombre: promocion.nombre.trim(), ...(promocion.condiciones.trim() && { condiciones: promocion.condiciones.trim() }), descuento,
            desde: fechaPromo(promocion.desde, originalPromo?.desde), hasta: fechaPromo(promocion.hasta, originalPromo?.hasta) } }),
        },
      });
      if (!ficha.success) throw Error(`Revisa ${ficha.error.issues[0]?.path.join(" · ") || "los datos de la ficha"}.`);
      setError("");
      await guardar(ficha.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo preparar el borrador.");
    }
  }
  const nueva = !original.id;
  const promoFinal = Number(precios.unico) - Number(promocion.descuento);
  return <form onSubmit={enviar} noValidate className="min-w-0 space-y-4">
    <header className="space-y-1"><h2 className="text-xl font-semibold">{nueva ? "Nuevo concepto" : "Editar concepto"}</h2>
      <p className="text-sm text-muted-foreground">{revision ? `Borrador v${revision}` : "Borrador sin guardar"} · {versionVigente ? `Publicada v${versionVigente}` : "Sin ficha publicada"}</p>
    </header>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
      <div className="min-w-0"><span className="break-all text-xs text-muted-foreground">{codigo}{familia && ` · ${nombresFamilia[familia]}`}</span><h3 className="break-words text-lg font-semibold">{producto.nombre || "Nombre del concepto"}</h3></div>
      <span className="text-sm font-medium">{nombresPrecio[producto.precioEstado]}</span>
    </div>
    <nav className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label="Apartados de la ficha">
      {secciones.map(({nombre,icono: Icono}, i) => <Button key={nombre} type="button" variant={i === seccion ? "default" : "outline"}
        className="min-h-11 w-full min-w-0 px-2" aria-current={i === seccion ? "step" : undefined} onClick={() => setSeccion(i)}>
        <Icono className="size-4" aria-hidden="true" />{nombre}</Button>)}
    </nav>
    <section className="space-y-4 rounded-xl border bg-card p-3 sm:p-5">
      <h3 className="text-base font-semibold">{secciones[seccion]?.titulo}</h3>
      {seccion === 0 && <div className="grid gap-4 sm:grid-cols-2">
        <label className={etiqueta}>Nombre comercial<Input className="mt-1" value={producto.nombre} onChange={e => editar("nombre", e.target.value)} /></label>
        <label className={etiqueta}>Código comercial<Input aria-label="Código comercial" className="mt-1" value={producto.id} readOnly={!nueva} placeholder={codigo}
          onChange={e => editar("id", e.target.value)} /><small className="text-muted-foreground">{nueva ? "Si lo dejas vacío se propone uno a partir del nombre." : "Identificador protegido."}</small></label>
        <label className={etiqueta}>Familia<select aria-label="Familia" className={campo} value={familia} onChange={e => cambiar(setFamilia, e.target.value)}><option value="">Seleccionar</option>
          {familias.map(f => <option key={f} value={f}>{nombresFamilia[f]}</option>)}</select></label>
        <label className={etiqueta}>Tipo<select className={campo} value={producto.tipo} onChange={e => editar("tipo", e.target.value as Producto["tipo"])}>
          {Object.entries(nombresTipo).map(([v, n]) => <option value={v} key={v}>{n}</option>)}</select></label>
        <label className={`${etiqueta} sm:col-span-2`}>Descripción comercial<textarea aria-label="Descripción comercial" className={campo} rows={4} value={producto.descripcion} onChange={e => editar("descripcion", e.target.value)} /></label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={producto.activo} onChange={e => editar("activo", e.target.checked)} /> Activo al publicar</label>
      </div>}
      {seccion === 1 && <div className="grid gap-4 sm:grid-cols-2">
        {([["unico", "Precio inicial o único MXN"], ["mensual", "Mensualidad MXN"], ...(producto.tipo === "extra" || precios.independiente || precios.periodico
          ? [["independiente", "Precio independiente MXN"], ["periodico", "Mensualidad independiente MXN"]] : [])] as [keyof typeof precios, string][]).map(([key, nombre]) =>
          <label className={etiqueta} key={key}>{nombre}<Input className="mt-1" type="number" min={0} step="0.01" value={precios[key]}
            onChange={e => cambiar(setPrecios, { ...precios, [key]: e.target.value })} /></label>)}
        <label className={etiqueta}>Autorización de precio<select aria-label="Autorización de precio" className={campo} value={producto.precioEstado} onChange={e => editar("precioEstado", e.target.value as Producto["precioEstado"])}>
          {Object.entries(nombresPrecio).map(([v, n]) => <option value={v} key={v}>{n}</option>)}</select></label>
        <p className="text-sm text-muted-foreground">Vacío significa pendiente. Cero en mensualidad indica que el concepto no tiene cargo recurrente.</p>
        <label className={etiqueta}>Política de revisión<select className={campo} value={politicaRevision}
          onChange={e => cambiar(setPoliticaRevision, e.target.value as typeof politicaRevision)}>
          <option value="">Política predeterminada del concepto</option>
          {Object.entries(nombresRevision).map(([id, nombre]) => <option value={id} key={id}>{nombre}</option>)}
        </select></label>
        <label className={`${etiqueta} sm:col-span-2`}>Condiciones comerciales<textarea aria-label="Condiciones comerciales" className={campo} rows={4} value={producto.condiciones} onChange={e => editar("condiciones", e.target.value)} /></label>
      </div>}
      {seccion === 2 && <div className="space-y-5">
        <fieldset className="space-y-2"><legend className="font-medium">Parámetros del alcance</legend>
          {limites.map((r, i) => <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_auto] items-end gap-2" key={i}>
            <label className={etiqueta}>Parámetro<Input className="mt-1" value={r.nombre} onChange={e => cambiar(setLimites, limites.map((a, j) => j === i ? { ...a, nombre: e.target.value } : a))} /></label>
            <label className={etiqueta}>Valor<Input className="mt-1" type="number" min={0} max={100000} step={1} value={r.valor} onChange={e => cambiar(setLimites, limites.map((a, j) => j === i ? { ...a, valor: e.target.value } : a))} /></label>
            <Button className="min-h-11" type="button" variant="outline" aria-label={`Quitar límite ${i + 1}`} onClick={() => cambiar(setLimites, limites.filter((_, j) => j !== i))}>Quitar</Button>
          </div>)}
          <Button type="button" variant="outline" className="min-h-11" onClick={() => cambiar(setLimites, [...limites, { nombre: "", valor: "" }])}>Agregar límite</Button>
        </fieldset>
        <ListaVisual nombre="Características incluidas" valores={producto.caracteristicas} cambiar={v => editar("caracteristicas", v)} />
        <ListaVisual nombre="Exclusiones" valores={producto.exclusiones} cambiar={v => editar("exclusiones", v)} />
      </div>}
      {seccion === 3 && <div className="grid gap-4 lg:grid-cols-2">
        <Relaciones nombre="Conceptos compatibles" ayuda="Pueden combinarse. Cada adicional conserva su precio." valores={producto.compatibles} productos={catalogo} cambiar={v => editar("compatibles", v)} />
        <Relaciones nombre="Conceptos incluidos" ayuda="Forman parte del alcance de la ficha publicada." valores={incluidos} productos={catalogo} cambiar={v => cambiar(setIncluidos, v)} />
      </div>}
      {seccion === 4 && <div className="space-y-4">
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={usaPromo} onChange={e => cambiar(setUsaPromo, e.target.checked)} /> Configurar promoción</label>
        {usaPromo && <div className="grid gap-4 sm:grid-cols-2">
          {([["nombre", "Nombre", "text"], ["descuento", "Descuento MXN", "number"], ["desde", "Inicio UTC", "datetime-local"], ["hasta", "Fin UTC", "datetime-local"], ["condiciones", "Condiciones", "text"]] as const)
            .map(([key,nombre,tipo]) => <label className={etiqueta} key={key}>{nombre}<Input className="mt-1" type={tipo} min={tipo === "number" ? "0.01" : undefined}
              step={tipo === "number" ? "0.01" : undefined} value={promocion[key]} onChange={e => cambiar(setPromocion, { ...promocion, [key]: e.target.value })} /></label>)}
          {precios.unico && promocion.descuento && promoFinal >= 0 && <p className="self-end text-sm">Precio promocional: <strong>{mxn.format(promoFinal)} MXN</strong></p>}
          <p className="text-sm text-muted-foreground sm:col-span-2">La promoción permanece en borrador hasta aprobar y publicar la ficha.</p>
        </div>}
      </div>}
      {seccion === 5 && <div className="space-y-3">
        <ResumenFicha incluidos={incluidos.length} promocion={usaPromo ? promocion.nombre || "Promoción por completar" : "Sin promoción"}
          producto={{ ...producto, id: codigo, unico: precios.unico ? Math.round(Number(precios.unico) * 100) : null,
          mensual: precios.mensual ? Math.round(Number(precios.mensual) * 100) : null,
          limites: Object.fromEntries(limites.map(r => [r.nombre, Number(r.valor)])) }} />
        <p className="text-sm text-muted-foreground">La ficha seguirá en revisión al guardar. La publicación se confirma desde Revisiones de fichas comerciales.</p>
      </div>}
    </section>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <footer className="flex flex-wrap gap-2 border-t py-3">
      <Button type="button" variant="outline" className="min-h-11" onClick={() => { if (!sucio || window.confirm("¿Cerrar y descartar los cambios de la ficha?")) cerrar(); }}>Cerrar</Button>
      <Button type="submit" disabled={busy} className="min-h-11">Guardar borrador</Button>
      {seccion < 5 && <Button type="button" variant="outline" className="ml-auto min-h-11" onClick={() => setSeccion(seccion + 1)}>Siguiente</Button>}
    </footer>
  </form>;
}
