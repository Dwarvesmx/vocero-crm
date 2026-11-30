"use client";

import { useState } from "react";
import { Boxes, ChevronRight, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Producto } from "@/server/comercial/contracts";
import { importeFicha, nombresFamilia, nombresPrecio, nombresTipo } from "./catalogo-editor";

export type RevisionFicha = { producto_id: string; revision: number; data: Producto; publicada_at: string | null };
export const textoBusqueda = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").trim().toLocaleLowerCase("es-MX");
const columnas = "lg:grid-cols-[minmax(0,.7fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,.85fr)_minmax(0,.85fr)_minmax(0,1.05fr)_auto]";
const filtro = "h-11 min-w-0 w-full rounded-md border bg-background px-2 text-sm";

export function EtiquetaEstado({ children, tono = "neutro" }: { children: string; tono?: "neutro" | "azul" | "ambar" | "verde" }) {
  const variantes = { neutro: "border-border text-muted-foreground", azul: "border-blue-500/30 bg-blue-500/10 text-blue-700 [[data-theme=dark]_&]:text-blue-300",
    ambar: "border-amber-500/30 bg-amber-500/10 text-amber-800 [[data-theme=dark]_&]:text-amber-300",
    verde: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 [[data-theme=dark]_&]:text-emerald-300" };
  return <span className={`inline-flex w-fit rounded-full border px-2 py-0.5 text-xs font-medium ${variantes[tono]}`}>{children}</span>;
}

export function CatalogoLista({ productos, revisiones, busy, nuevo, editar }: {
  productos: Producto[]; revisiones: RevisionFicha[]; busy: boolean;
  nuevo: () => void; editar: (p: Producto) => void;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [familia, setFamilia] = useState("");
  const [tipo, setTipo] = useState("");
  const [operativo, setOperativo] = useState("");
  const [precio, setPrecio] = useState("");
  const termino = textoBusqueda(busqueda);
  const visibles = productos.filter(p => (!familia || (p.ficha?.familia ?? "sin_familia") === familia) &&
    (!tipo || p.tipo === tipo) && (!operativo || p.activo === (operativo === "activo")) && (!precio || p.precioEstado === precio) &&
    textoBusqueda(`${p.nombre} ${p.id} ${nombresTipo[p.tipo]} ${p.ficha ? nombresFamilia[p.ficha.familia] : ""}`).includes(termino));
  const contadores = [
    { nombre: "Activos", n: productos.filter(p => p.activo).length, color: "border-emerald-500/25 bg-emerald-500/5" },
    { nombre: "Orientativos", n: productos.filter(p => p.precioEstado === "orientativo").length, color: "border-blue-500/25 bg-blue-500/5" },
    { nombre: "Pendientes", n: productos.filter(p => p.precioEstado === "pendiente").length, color: "border-amber-500/25 bg-amber-500/5" },
  ];
  return <section className="min-w-0 space-y-4" aria-label="Catálogo comercial">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Catálogo y servicios</h2>
      <Button type="button" disabled={busy} className="min-h-11" onClick={nuevo}><Plus className="size-4" />Nuevo concepto</Button>
    </div>
    <dl className="grid grid-cols-3 gap-2 sm:gap-3">
      {contadores.map(c => <div key={c.nombre} className={`min-w-0 rounded-xl border p-2.5 sm:p-4 ${c.color}`}>
        <dt className="text-xs text-muted-foreground sm:text-sm">{c.nombre}</dt><dd className="text-xl font-semibold tabular-nums sm:text-2xl">{c.n}</dd>
      </div>)}
    </dl>
    <div className="grid grid-cols-2 gap-2 rounded-xl border bg-card p-3 lg:grid-cols-6">
      <label className="relative col-span-2 min-w-0"><span className="sr-only">Buscar concepto</span><Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground"/>
        <Input type="search" className="h-11 pl-9" placeholder="Buscar por nombre o código" value={busqueda} onChange={e => setBusqueda(e.target.value)} /></label>
      <select aria-label="Familia del catálogo" className={filtro} value={familia} onChange={e => setFamilia(e.target.value)}><option value="">Todas las familias</option><option value="sin_familia">Sin familia asignada</option>
        {Object.entries(nombresFamilia).map(([v,n]) => <option key={v} value={v}>{n}</option>)}</select>
      <select aria-label="Tipo de concepto" className={filtro} value={tipo} onChange={e => setTipo(e.target.value)}><option value="">Todos los tipos</option>
        {Object.entries(nombresTipo).map(([v,n]) => <option key={v} value={v}>{n}</option>)}</select>
      <select aria-label="Estado operativo" className={filtro} value={operativo} onChange={e => setOperativo(e.target.value)}><option value="">Estado operativo</option><option value="activo">Activo</option><option value="inactivo">Inactivo</option></select>
      <select aria-label="Autorización del precio" className={filtro} value={precio} onChange={e => setPrecio(e.target.value)}><option value="">Todos los precios</option>
        {Object.entries(nombresPrecio).map(([v,n]) => <option key={v} value={v}>{n}</option>)}</select>
    </div>
    <p className="text-xs text-muted-foreground" aria-live="polite">{visibles.length} de {productos.length} conceptos</p>
    {visibles.length > 0 ? <div className="space-y-2 lg:space-y-0 lg:rounded-xl lg:border lg:bg-card">
      <div aria-hidden="true" className={`hidden gap-3 bg-muted/40 px-4 py-3 text-xs font-medium text-muted-foreground lg:grid ${columnas}`}>
        <span>Código</span><span>Concepto</span><span>Familia</span><span>Precio inicial</span><span>Mensualidad</span><span>Estado</span><span>Acción</span>
      </div>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:block lg:divide-y">
        {visibles.map(p => {
          const ultima = revisiones.find(r => r.producto_id === p.id);
          return <li key={p.id} className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 rounded-xl border bg-card p-3 text-sm lg:rounded-none lg:border-0 lg:bg-transparent lg:px-4 ${columnas}`}>
            <span className="order-2 col-span-2 break-all font-mono text-xs text-muted-foreground lg:order-none lg:col-span-1">{p.id}</span>
            <div className="order-1 min-w-0 lg:order-none"><p className="flex min-w-0 items-center gap-2 font-medium"><Boxes className="size-4 shrink-0 text-primary lg:hidden"/><span className="min-w-0 break-words">{p.nombre}</span></p><p className="text-xs text-muted-foreground">{nombresTipo[p.tipo]}</p></div>
            <p className="order-3 text-xs text-muted-foreground lg:order-none">{p.ficha ? nombresFamilia[p.ficha.familia] : "Sin familia asignada"}</p>
            <p className="order-4 whitespace-nowrap text-right font-semibold tabular-nums lg:order-none lg:text-left">{importeFicha(p.unico)}</p>
            <p className="order-5 col-span-2 whitespace-nowrap text-xs tabular-nums text-muted-foreground lg:order-none lg:col-span-1">{p.mensual === 0 ? <span className="hidden lg:inline">Sin mensualidad</span> : <><span className="lg:hidden">Mensualidad · </span>{importeFicha(p.mensual)}</>}</p>
            <div className="order-6 flex flex-wrap gap-1 lg:order-none">
              <EtiquetaEstado tono={p.activo ? "verde" : "neutro"}>{p.activo ? "Activo" : "Inactivo"}</EtiquetaEstado>
              <EtiquetaEstado tono={p.precioEstado === "aprobado" ? "verde" : p.precioEstado === "orientativo" ? "azul" : "ambar"}>{nombresPrecio[p.precioEstado]}</EtiquetaEstado>
              {ultima && <EtiquetaEstado tono={ultima.publicada_at ? "neutro" : "ambar"}>{ultima.publicada_at ? `Publicada v${ultima.revision}` : `Borrador v${ultima.revision}`}</EtiquetaEstado>}
            </div>
            <Button type="button" className="order-7 min-h-11 px-2 lg:order-none" variant="outline" disabled={busy} aria-label={`Editar ${p.id}`} onClick={() => editar(ultima && !ultima.publicada_at ? ultima.data : p)}>Editar <ChevronRight className="size-4 lg:hidden" /></Button>
          </li>;
        })}
      </ul>
    </div> : <p className="rounded-xl border p-4 text-sm text-muted-foreground">No hay conceptos que coincidan.</p>}
  </section>;
}
