import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Producto } from "@/server/comercial/contracts";
import { ResumenFicha, nombresFamilia } from "./catalogo-editor";
import { EtiquetaEstado, textoBusqueda, type RevisionFicha } from "./catalogo-lista";

export function agruparRevisiones(productos: Producto[], revisiones: RevisionFicha[]) {
  const grupos = new Map<string, RevisionFicha[]>();
  for (const producto of productos) grupos.set(producto.id, []);
  for (const ficha of revisiones) {
    const lista = grupos.get(ficha.producto_id) ?? [];
    lista.push(ficha);
    grupos.set(ficha.producto_id, lista);
  }
  const vigentes = new Map(productos.map(p => [p.id, p]));
  return Array.from(grupos, ([id, historial]) => {
    historial.sort((a,b) => b.revision - a.revision);
    const ultima = historial[0];
    const producto = vigentes.get(id);
    const publicada = producto?.ficha?.version ?? historial.find(r => r.publicada_at)?.revision;
    const borrador = ultima && !ultima.publicada_at && ultima.revision > (publicada ?? 0) ? ultima : undefined;
    const datos = borrador?.data ?? producto ?? ultima!.data;
    const busqueda = textoBusqueda([id, producto?.nombre, ...historial.map(r => r.data.nombre),
      datos.ficha && nombresFamilia[datos.ficha.familia]].join(" "));
    return {id, datos, publicada, borrador, historial, busqueda, activo:producto?.activo};
  }).sort((a,b) => Number(!!b.borrador)-Number(!!a.borrador) || a.id.localeCompare(b.id,"es",{numeric:true}));
}

type Props = {
  productos: Producto[];
  revisiones: RevisionFicha[];
  busy: boolean;
  editar: (p:Producto)=>void;
  publicar: (r:RevisionFicha)=>Promise<boolean>;
};

export function Revisiones({productos,revisiones,busy,editar,publicar}:Props) {
  const grupos = useMemo(()=>agruparRevisiones(productos,revisiones),[productos,revisiones]);
  const [busqueda,setBusqueda] = useState("");
  const [filtro,setFiltro] = useState("Todos");
  const [confirmar,setConfirmar] = useState<RevisionFicha|null>(null);
  const termino = textoBusqueda(busqueda);
  const encontrados = grupos.filter(g=>g.busqueda.includes(termino));
  const opciones = [
    {nombre:"Todos", lista:encontrados},
    {nombre:"Pendientes", lista:encontrados.filter(g=>g.borrador)},
    {nombre:"Publicados", lista:encontrados.filter(g=>g.publicada)},
    {nombre:"Sin ficha", lista:encontrados.filter(g=>!g.publicada&&!g.borrador)},
  ];
  const visibles = opciones.find(o=>o.nombre===filtro)!.lista;
  return <section aria-label="Revisiones de fichas comerciales" className="space-y-2">
    <h2 className="font-semibold">Revisiones de fichas comerciales</h2>
    <Input type="search" className="h-11" aria-label="Buscar revisión" placeholder="Nombre, código o familia"
      value={busqueda} onChange={e=>{setBusqueda(e.target.value);setConfirmar(null);}}/>
    <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
      {opciones.map(o=><Button key={o.nombre} variant={filtro===o.nombre?"default":"outline"}
        aria-pressed={filtro===o.nombre} onClick={()=>{setFiltro(o.nombre);setConfirmar(null);}}>
        {o.nombre} · {o.lista.length}
      </Button>)}
    </div>
    {!visibles.length&&<p>{grupos.length?"Sin coincidencias.":"Sin conceptos ni revisiones."}</p>}
    <ul className="divide-y rounded-xl border bg-card px-3">
      {visibles.map(({id,datos,publicada,borrador,historial,activo})=>
        <li key={id} className="py-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 basis-full sm:flex-1">
              <h3 className="font-semibold">{datos.nombre}</h3>
              <p className="text-xs text-muted-foreground">{id} · {activo===undefined?"Solo revisión":activo?"Activo":"Inactivo"}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                <EtiquetaEstado tono={publicada?"verde":"neutro"}>{publicada?`Publicada v${publicada}`:"Sin publicar"}</EtiquetaEstado>
                {borrador&&<EtiquetaEstado tono="ambar">{`Borrador v${borrador.revision}`}</EtiquetaEstado>}
              </div>
            </div>
            <Button variant="outline" className="px-2 text-xs sm:text-sm" disabled={busy}
              onClick={()=>{setConfirmar(null);editar(datos);}}>
              {borrador?"Revisar ficha":publicada?"Editar ficha":"Preparar ficha"}
            </Button>
            {borrador&&<Button className="px-2 text-xs sm:text-sm" disabled={busy}
              onClick={()=>setConfirmar(borrador)}>Aprobar y publicar v{borrador.revision}</Button>}
          </div>
          {borrador&&confirmar===borrador&&<section aria-label="Confirmar publicación" className="mt-3 space-y-3 border-t py-3">
            <ResumenFicha producto={borrador.data}/>
            <p>Versión vigente: {publicada??"sin ficha publicada"}. Lukas usará la revisión v{borrador.revision} al publicarla.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={()=>setConfirmar(null)}>Cancelar</Button>
              <Button disabled={busy} onClick={async()=>{if(await publicar(borrador))setConfirmar(null);}}>Confirmar publicación</Button>
            </div>
          </section>}
          {!!historial.length&&<details>
            <summary className="min-h-11 text-muted-foreground">Historial ({historial.length})</summary>
            {historial.map(r=><details key={r.revision} className="border-l pl-3">
              <summary className="min-h-11">{r.data.nombre} · v{r.revision} · {r.publicada_at?"Publicada":r===borrador?"Borrador":"Borrador anterior"}</summary>
              <ResumenFicha producto={r.data}/>
              <p className="whitespace-pre-wrap py-2">{r.data.descripcion}</p>
              <p className="whitespace-pre-wrap">{r.data.condiciones}</p>
              {!r.publicada_at&&r!==borrador&&<Button variant="outline" disabled={busy}
                onClick={()=>{setConfirmar(null);editar(r.data);}}>Revisar versión anterior</Button>}
            </details>)}
          </details>}
        </li>)}
    </ul>
  </section>;
}
