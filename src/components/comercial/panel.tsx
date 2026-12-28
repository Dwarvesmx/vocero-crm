"use client";
import Link from "next/link";
import { FilaComercial } from "./fila";
import { useLayoutEffect, useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {navegarComercial,navegacionInicial} from './navegacion-comercial';
import { previsualizarCatalogo } from "@/server/comercial/catalogo-preview";
import { PropuestaEditor } from './propuesta-editor';
import {mxnACentavos} from '@/lib/mxn';
import { urlDeConversacion } from "@/lib/avisos-sistema";
import type { Comando, Producto, Propuesta, Snapshot } from "@/server/comercial/contracts";
import { CatalogoEditor, ResumenFicha, importeFicha } from "./catalogo-editor";
import { CatalogoLista, EtiquetaEstado, textoBusqueda, type RevisionFicha } from "./catalogo-lista";
import { ConsultasComerciales, requiereAccionConsulta, type ConsultaComercial } from "./consultas";

type Cotizacion = { proyecto?: string | null; id: string; folio?: string; conversation_id: string; contact_id: string; version: number; estado: string; created_at?: string; createdAtUtc?: string; snapshot: Snapshot; consentimiento?: {registrado:boolean}; aviso?: {estado:string} | null };
type CobroClip = {
  clip_id: string | null; importe: number; moneda: string; estado: string; url: string | null;
  metodo: string | null; metodo_solicitado?: "tarjeta" | "oxxo" | null; recibo: string | null; incidencia: string | null; envio: string | null;
  expires_at: string | null; verified_at: string | null;
};
const estadoClip: Record<string, string> = {
  creando: "Creación en curso", incierto: "Creación por verificar", creacion_rechazada: "Creación rechazada",
  generado: "Enlace generado", en_verificacion: "Pago en verificación", pagado: "Pago confirmado",
  vencido: "Enlace vencido", cancelado: "Enlace cancelado",
};
const envioClip: Record<string, string> = {
  pendiente: "En cola", procesando: "En proceso", completado: "Enviado", fallido: "Falló", cancelado: "Bloqueado", incierto: "Por conciliar",
};
const incidenciaClip: Record<string, string> = { reembolsado: "Reembolso confirmado", reembolso_parcial: "Reembolso parcial", disputa: "Disputa confirmada" };
const fechaClip = (value: string) => new Intl.DateTimeFormat("es-MX", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
type CobroSpei = { importe: number; referencia: string; comprobante_id: string | null; adjunto_id: string | null;
  rastreo: string | null; verificado_por: string | null; conciliado_at: string | null; instrucciones: string | null; envio: string | null };
type Ingreso = { proveedor: string; referencia: string; importe: number; aplicado: number; created_at: string;
  evidencia: { usuario?: string; rol?: string; evidencia?: string } };
type AvisoPago = { evento_id: string; tipo: string; estado: string; motivo?: string | null; entrega?: string | null; error?: string | null };
type Comprobante = { id: string; pedido_id: string; asset_id: string; estado: string; importe_declarado: number | null;
  created_at: string; importe: number; referencia: string; cotizacion_id: string; conversation_id: string; version: number; cliente: string | null };
type Pedido = { clip?: CobroClip | null; spei?: CobroSpei | null; id: string; cotizacion_id: string; version: number; estado: string; enlace: string | null; evidencia: string | null;
  importeCobro?: number | null; ingresos?: Ingreso[]; avisosPago?: AvisoPago[] };
type Evento = {id:string;cotizacion_id:string;action:string;actor:string;created_at?:string;
  data?:{version?:number;mensajeAvisoId?:string;motivo?:string;estado?:string};
  estado_outbox?:string;estado_mensaje?:string;referencia_proveedor?:string;error_envio?:string};
type Datos = { clipDisponible?: boolean; productos: Producto[]; cotizaciones: Cotizacion[]; pedidos: Pedido[]; eventos: Evento[];
  fichas?: RevisionFicha[]; consultas?: ConsultaComercial[];
  seguimientos?: {id:string;conversationId:string;gestionId?:string;proyecto?:string;cotizacionId?:string;franja:number;status:string;resultado?:string;motivo?:string;
    programadoEn:string;despacho?:string;entrega?:string}[];
  verificacion?: Comprobante[]; versiones: {version:number;snapshot:Snapshot}[] };
const dinero = (n: number | null) => n === null ? "Pendiente" : new Intl.NumberFormat("es-MX",{style:"currency",currency:"MXN"}).format(n/100);
const field = "w-full rounded-md border bg-background p-2 text-sm";
export function ComercialPanel({pedidoInicial,timezone}: {pedidoInicial?: string; timezone:string}) {
  const [datos,setDatos] = useState<Datos>({productos:[],cotizaciones:[],pedidos:[],eventos:[],versiones:[]});
  const [vista,setVista] = useState(pedidoInicial ? "Contrataciones y pagos" : "Cotizaciones y aprobaciones");
  const [navegacion,navegar] = useReducer(navegarComercial,navegacionInicial);
  const [editor,setEditor] = useState<Producto | null>(null);
  const [recibido,setRecibido]=useState(false);
  const [carga,setCarga]=useState<"cargando"|"error"|"lista">("cargando");
  const [consulta,setConsulta]=useState<string|null>(null);
  const [pedido,setPedido]=useState<string|null>(pedidoInicial??null);
  const [catalogo,setCatalogo]=useState("Servicios");
  const [buscarRevision,setBuscarRevision]=useState("");
  const panel=useRef<HTMLElement>(null);
  const posiciones=useRef(new Map<string,number>());
  const pantalla = vista==="Cotizaciones y aprobaciones" ? navegacion.panel :
    vista==="Consultas internas" ? consulta : vista==="Contrataciones y pagos" ? pedido : editor ? "editor" : catalogo;
  const ubicacion=vista+"/"+(pantalla??"lista");
  useLayoutEffect(()=>{
    const el=panel.current;
    if (!el) return;
    el.scrollTop=(pantalla==="lista"||!pantalla||pantalla===catalogo) ? posiciones.current.get(ubicacion)??0 : 0;
    const guardar=()=>posiciones.current.set(ubicacion,el.scrollTop);
    el.addEventListener("scroll",guardar);
    return ()=>el.removeEventListener("scroll",guardar);
  },[ubicacion,pantalla,catalogo]);
  useEffect(()=>{
    setPedidoDirecto(pedidoInicial);
    setPedido(pedidoInicial??null);
    if (pedidoInicial) setVista("Contrataciones y pagos");
  },[pedidoInicial]);
  useEffect(()=>{
    const viewport=window.visualViewport;
    if(!viewport) return;
    const ajustar=()=>{
      const el=panel.current;
      if(!el) return;
      const teclado=viewport.scale===1 ? Math.max(0,window.innerHeight-viewport.height) : 0;
      el.style.paddingBottom=`calc(1.5rem + env(safe-area-inset-bottom) + ${teclado}px)`;
      if(teclado && document.activeElement instanceof HTMLElement && el.contains(document.activeElement))
        el.scrollTop+=Math.max(0,document.activeElement.getBoundingClientRect().bottom-viewport.offsetTop-viewport.height+16);
    };
    ajustar();
    viewport.addEventListener("resize",ajustar);
    return ()=>viewport.removeEventListener("resize",ajustar);
  },[]);
  const [mensaje,setMensaje] = useState(""); const [busy,setBusy] = useState(false);
  const [previaCatalogo,setPreviaCatalogo] = useState<Producto[] | null>(null);
  const [confirmarCatalogo,setConfirmarCatalogo] = useState(false);
  const [publicarFicha,setPublicarFicha] = useState<RevisionFicha | null>(null);
  const [historialActual,setDetalle] = useState<Datos | null>(null);
  const detalle=historialActual?.cotizaciones.some(q=>q.id===navegacion.seleccion)?historialActual:null;
  const [contactos,setContactos] = useState<Record<string,string>>({});
  const [creacionVersion,setCreacionVersion] = useState(0);
  const [busqueda,setBusqueda] = useState('');
  const [estadoCotizacion,setEstadoCotizacion] = useState('');
  const [buscarPago,setBuscarPago] = useState('');
  const [estadoPago,setEstadoPago] = useState('');
  const [sucios,setSucios] = useState<Set<string>>(()=>new Set());
  const salidaConfirmada=useRef(false);
  const borradoresActuales=useRef(navegacion.borradores);
  borradoresActuales.current=navegacion.borradores;
  const marcarSucio=(id:string)=>{salidaConfirmada.current=false;setSucios(prev=>prev.has(id)?prev:new Set([...prev,id]));};
  const limpiarSucio=(id:string)=>setSucios(prev=>{const siguiente=new Set(prev);siguiente.delete(id);return siguiente;});
  const reintentos = useRef(new Map<string,string>());
  // El enlace desde Pendientes trae una sola contratación. Al salir se recupera la bandeja general.
  const [pedidoDirecto,setPedidoDirecto]=useState(pedidoInicial);
  const lectura=useRef(0);
  const cargar = useCallback(async () => {
    const turno=++lectura.current;
    const r = await fetch(pedidoDirecto ? `/api/comercial?pedidoId=${encodeURIComponent(pedidoDirecto)}` : "/api/comercial"); const d = await r.json();
    if (turno!==lectura.current) return;
    if (!r.ok) throw Error(d.error?.message ?? "Error de consulta");
    setRecibido(true);
    setCarga("lista");
    setDatos(prev=>({...d,cotizaciones:[...d.cotizaciones,...prev.cotizaciones.filter(q=>borradoresActuales.current[q.id]&&!d.cotizaciones.some((actual:Cotizacion)=>actual.id===q.id))]}));
  },[pedidoDirecto]);
  const iniciar=useCallback(()=>{
    setCarga("cargando");
    const solicitud=cargar();
    const turno=lectura.current;
    void solicitud.catch(()=>{
      if(turno===lectura.current) setCarga("error");
    });
  },[cargar]);
  useEffect(iniciar,[iniciar]);
  useEffect(() => {
    if(carga!=="lista") return;
    const eventos = new EventSource("/api/events");
    eventos.addEventListener("comercial.consulta",() => {
      void cargar().then(()=>setMensaje("Se actualizó la bandeja de consultas comerciales.")).catch(()=>{});
    });
    return () => eventos.close();
  },[cargar,carga]);
  useEffect(()=>{let activo=true;fetch('/api/contacts?archived=true').then(r=>r.ok?r.json():null).then(d=>{if(activo&&Array.isArray(d?.contacts))setContactos(Object.fromEntries(d.contacts.filter((c:{id?:unknown;name?:unknown;phone?:unknown})=>typeof c.id==='string'&&((typeof c.name==='string'&&c.name.trim())||(typeof c.phone==='string'&&c.phone.trim()))).map((c:{id:string;name?:string;phone?:string})=>[c.id,c.name?.trim()||c.phone?.trim()||c.id])));}).catch(()=>{});return ()=>{activo=false;};},[]);
  useEffect(()=>{if(!sucios.size)return;const avisar=(e:BeforeUnloadEvent)=>{if(!salidaConfirmada.current){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',avisar);return ()=>window.removeEventListener('beforeunload',avisar);},[sucios]);
  useEffect(()=>{if(!sucios.size)return;const salir=(e:MouseEvent)=>{const origen=e.target instanceof Element?e.target.closest('a[href]'):null;if(!origen||!(origen instanceof HTMLAnchorElement)||origen.target==='_blank'||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;const destino=new URL(origen.href,window.location.href);if(destino.href===window.location.href)return;if(window.confirm('Hay borradores sin guardar. ¿Salir de Comercial?'))salidaConfirmada.current=true;else{e.preventDefault();e.stopPropagation();}};document.addEventListener('click',salir,true);return ()=>document.removeEventListener('click',salir,true);},[sucios]);
  async function ejecutar(cmd: Omit<Comando,"requestKey">) {
    setBusy(true);setMensaje("");
    const payload = JSON.stringify(cmd);
    const requestKey = reintentos.current.get(payload) ?? crypto.randomUUID();
    reintentos.current.set(payload,requestKey);
    try {
      const r = await fetch("/api/comercial",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...cmd,requestKey})});
      const d = await r.json(); if (!r.ok) throw Error(d.error?.code === 'catalogo_modificado' ? 'El catálogo cambió. Actualiza y revisa una nueva vista previa antes de aplicar.' : d.error?.message ?? "No se pudo guardar");
      await cargar();reintentos.current.delete(payload);setMensaje(cmd.action === 'conciliar_catalogo' && Array.isArray(d.cambios) ? `Conciliación completada: ${d.cambios.length} conceptos actualizados. Los conflictos se conservaron.` : "Guardado");return true;
    } catch(e) { setMensaje(e instanceof Error ? e.message : "Error"); return false; }
    finally {setBusy(false);}
  }
  const enviar = (cmd: Record<string,unknown>) => ejecutar(cmd as Omit<Comando,"requestKey">);
  const revisiones = datos.fichas ?? [];
  const estadosCotizacion: Record<string,string> = { pendiente: "Pendiente de aprobación", aprobada: "Aprobada", aceptada: "Aceptada", rechazada: "Rechazada", pospuesta: "Pospuesta por el cliente" };
  const estadosPago: Record<string,string> = { pendiente: "Pendiente de pago", en_verificacion: "Pago en verificación", pagado: "Pago confirmado", cancelado: "Cancelado" };
  const consultasPorAtender = (datos.consultas??[]).filter(requiereAccionConsulta).length;
  const fechaCotizacion = new Intl.DateTimeFormat("es-MX", { dateStyle: "short", timeStyle: "short", timeZone:timezone });
  const proyecto = (q: Cotizacion) => q.proyecto?.trim() || q.snapshot.conceptos.map(c => c.producto.nombre).join(" · ") || q.snapshot.especial || "Propuesta comercial";
  const coincideCotizacion = (q: Cotizacion) => (!estadoCotizacion || q.estado === estadoCotizacion) &&
    textoBusqueda([q.id, q.folio, contactos[q.contact_id], proyecto(q), q.snapshot.especial, ...q.snapshot.conceptos.map(c=>c.producto.nombre)].join(" ")).includes(textoBusqueda(busqueda));
  const pagos = datos.pedidos.filter(p => {
    const q = datos.cotizaciones.find(q => q.id === p.cotizacion_id);
    return (!estadoPago || p.estado === estadoPago) &&
      textoBusqueda([p.id, p.cotizacion_id, p.spei?.referencia, q?.folio, q && contactos[q.contact_id], q && proyecto(q), q?.snapshot.especial].join(" ")).includes(textoBusqueda(buscarPago));
  });
  const revisionesVisibles=revisiones.filter(f=>textoBusqueda(f.producto_id+" "+f.data.nombre).includes(textoBusqueda(buscarRevision)));
  const cerrarEditor = () => { setEditor(null); limpiarSucio('ficha'); };
  const volverAPagos=()=>{
    setPedido(null);
    setPedidoDirecto(undefined);
    if (pedidoInicial) window.history.replaceState(window.history.state,"","/comercial");
  };
  const cambiarVista = (v: string) => {
    if (v !== vista && editor && sucios.has('ficha') && !window.confirm('¿Salir de la ficha y descartar sus cambios?')) return;
    if (v !== vista && editor) cerrarEditor();
    if (pedidoDirecto && v!==vista) volverAPagos();
    setVista(v);
  };
  return <section aria-label="Panel comercial" className="mx-auto h-full min-w-0 w-full max-w-6xl space-y-3 overflow-y-auto p-3 sm:p-5 [overflow-wrap:anywhere] [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_select]:max-w-full [&_summary]:cursor-pointer [&_summary]:py-2" ref={panel}>
    <header className="flex items-center justify-between gap-2">
      <h1 className="text-xl font-semibold">Comercial</h1>
      <Link href="/comercial/pendientes" className="py-3 text-sm font-medium underline decoration-primary underline-offset-4">Pendientes administrativos</Link>
    </header>
    <nav className="grid grid-cols-2 gap-1 rounded-xl border bg-card p-1 sm:flex sm:flex-wrap sm:gap-2" aria-label="Vistas comerciales">{["Catálogo y extras","Cotizaciones y aprobaciones","Contrataciones y pagos","Consultas internas"].map(v => <Button key={v} variant={vista===v?"default":"outline"} disabled={busy} className="min-h-11 h-auto min-w-0 whitespace-normal px-1 py-2 text-xs sm:px-4 sm:text-sm" aria-current={vista===v?"page":undefined} onClick={()=>cambiarVista(v)}>{v}{v==="Consultas internas" && consultasPorAtender > 0 && <span className="ml-1">{consultasPorAtender}</span>}</Button>)}</nav>
    <p role="status" className={mensaje ? "text-sm" : "sr-only"}>{mensaje}</p>
    {carga==="cargando" && <p role="status">Cargando información comercial…</p>}
    {carga==="error" && <div role="alert" className="space-y-3">
        <p>No se pudo recuperar la información comercial.</p>
        <Button onClick={iniciar}>Reintentar</Button>
      </div>}
    {recibido && <div hidden={carga!=="lista"} className="space-y-3">
    <div hidden={vista!=="Consultas internas"}><ConsultasComerciales seleccion={consulta} abrir={setConsulta} timezone={timezone} consultas={datos.consultas??[]} busy={busy} enviar={enviar}/></div>
    <div hidden={vista!=="Catálogo y extras"} className="space-y-3">
      {!editor && <nav aria-label="Administrar catálogo" className="flex flex-wrap gap-1 border-b">
        {["Servicios","Revisiones","Mantenimiento"].map(item=>
          <Button key={item} variant="ghost" aria-pressed={catalogo===item}
            className="flex-1 rounded-none border-b-2 border-transparent px-1 text-xs aria-pressed:border-primary aria-pressed:font-bold sm:flex-none sm:px-4 sm:text-sm"
            onClick={()=>{setCatalogo(item);setPublicarFicha(null);}}>{item}</Button>)}
      </nav>}
      <div hidden={!!editor||catalogo!=="Servicios"}><CatalogoLista productos={datos.productos} revisiones={revisiones} busy={busy} editar={setEditor}
        nuevo={()=>setEditor({id:"",nombre:"",descripcion:"",tipo:"producto",caracteristicas:[],exclusiones:[],unico:null,mensual:null,precioEstado:"pendiente",limites:{},compatibles:[],activo:true,condiciones:""})} /></div>
      {!editor && catalogo==="Mantenimiento" && <section className="space-y-2 rounded-md border p-3">
        <h2 className="font-semibold">Herramientas de mantenimiento del catálogo</h2>
        <Button variant="outline" className="min-h-11" disabled={busy} onClick={()=>{if(window.confirm("¿Cargar los conceptos iniciales del catálogo?")) enviar({action:"sembrar"});}}>Cargar catálogo V3</Button>
        <Button variant="outline" disabled={busy} onClick={()=>{setPreviaCatalogo(structuredClone(datos.productos));setConfirmarCatalogo(false);}}>Revisar actualización del catálogo</Button>
        {previaCatalogo && <div className="space-y-3">
          <p>Vista previa: se aplican solo fichas sin conflictos. Si un campo fue editado, se conserva la ficha completa.</p>
          <Button variant="outline" onClick={()=>{const blob=new Blob([JSON.stringify(previaCatalogo,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='catalogo-antes.json';a.click();URL.revokeObjectURL(url);}}>Descargar valores anteriores</Button>
          {previsualizarCatalogo(previaCatalogo).map(item=><details key={item.id} className="rounded border p-2"><summary className="cursor-pointer font-medium">{previaCatalogo.find(p=>p.id===item.id)?.nombre ?? ("despues" in item && item.despues ? item.despues.nombre : item.id)} · {item.id} · {({nuevo:"Nuevo",propuesto:"Cambios propuestos",aplicado:"Sin cambios",conflicto:"Revisar conflicto",ausente:"No existe"} as Record<string,string>)[item.estado]}</summary>
            {"campos" in item && item.campos?.map(c=><div key={c.campo} className="space-y-1 border-t py-2"><strong>{c.campo} · {c.estado}</strong><p>Actual: {typeof c.actual==='string'?c.actual:JSON.stringify(c.actual)}</p><p>Propuesto: {typeof c.despues==='string'?c.despues:JSON.stringify(c.despues)}</p>{c.estado==='conflicto'&&<p>Este campo fue editado; la ficha completa no se modificará.</p>}</div>)}
            {"despues" in item && item.despues && <div className="space-y-1 border-t py-2"><p>{item.despues.descripcion}</p><p>Precio único: {dinero(item.despues.unico)} · Mensual: {dinero(item.despues.mensual)} · {item.despues.precioEstado}</p><p>{item.despues.condiciones}</p>{item.estado==='conflicto'&&<p>Ya existe un concepto diferente con este identificador; no se modificará.</p>}</div>}
          </details>)}
          <label className="flex gap-2"><input type="checkbox" checked={confirmarCatalogo} onChange={e=>setConfirmarCatalogo(e.target.checked)}/>Confirmo aplicar los cambios propuestos después de revisar la vista previa.</label>
          <Button disabled={busy||!confirmarCatalogo} onClick={async()=>{if(await enviar({action:'conciliar_catalogo',esperado:previaCatalogo,confirmar:true})){setPreviaCatalogo(null);setConfirmarCatalogo(false);}}}>Aplicar cambios revisados</Button>
        </div>}
      </section>}
      {!editor && catalogo==="Revisiones" && <section className="divide-y rounded-xl border bg-card p-3">
        <h2 className="pb-2 font-semibold">Revisiones de fichas comerciales</h2>
        <Input type="search" aria-label="Buscar revisión" placeholder="Nombre o código" value={buscarRevision}
          onChange={e=>{setBuscarRevision(e.target.value);setPublicarFicha(null);}}/>
        {!revisionesVisibles.length&&<p className="py-3">{revisiones.length?"Sin coincidencias.":"Sin revisiones."}</p>}
        {revisionesVisibles.map(f => <div key={`${f.producto_id}:${f.revision}`} className="space-y-3 py-3">
          <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 basis-full break-words text-sm sm:flex-1">{f.producto_id} · {f.data.nombre} · v{f.revision} · {f.publicada_at ? "Publicada" : "Borrador"}</span>
          {!f.publicada_at && <><Button variant="outline" className="min-h-11 px-2 text-xs sm:text-sm" onClick={()=>{setPublicarFicha(null);setEditor(f.data);}}>Revisar ficha</Button>
            {!revisiones.some(r => r.producto_id === f.producto_id && r.revision > f.revision) &&
              <Button className="min-h-11 px-2 text-xs sm:text-sm" disabled={busy} onClick={()=>setPublicarFicha(f)}>Aprobar y publicar v{f.revision}</Button>}</>}
          </div>
          {publicarFicha?.producto_id === f.producto_id && publicarFicha.revision === f.revision && <section className="space-y-3 border-t pt-3" aria-label="Confirmar publicación">
            <ResumenFicha producto={f.data}/>
            <p className="text-sm text-muted-foreground">Versión vigente: {datos.productos.find(p => p.id === f.producto_id)?.ficha?.version ?? "sin ficha publicada"}. Lukas usará la revisión v{f.revision} al publicarla.</p>
            <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>setPublicarFicha(null)}>Cancelar</Button>
              <Button disabled={busy} onClick={async()=>{if(await enviar({action:"ficha_publicar",productoId:f.producto_id,revision:f.revision}))setPublicarFicha(null);}}>Confirmar publicación</Button></div>
          </section>}
        </div>)}
      </section>}
      {editor && <CatalogoEditor key={editor.id || "nueva"} producto={editor} productos={datos.productos}
        codigos={[...datos.productos.map(p => p.id), ...revisiones.map(r => r.producto_id)]}
        revision={revisiones.find(r=>r.producto_id===editor.id && r.data===editor && !r.publicada_at)?.revision}
        versionVigente={datos.productos.find(p=>p.id===editor.id)?.ficha?.version}
        busy={busy} cerrar={cerrarEditor} marcarSucio={()=>marcarSucio('ficha')}
        guardar={async producto=>{if(await enviar({action:"ficha_borrador",producto}))cerrarEditor();}} />}
    </div>
    <section hidden={vista !== "Cotizaciones y aprobaciones"} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Cotizaciones</h2>
        {navegacion.panel==='lista' ? <Button type="button" className="min-h-11" disabled={busy} onClick={()=>navegar({tipo:'nueva'})}>Nueva cotización</Button> : <Button type="button" className="min-h-11" variant="outline" disabled={busy} onClick={()=>navegar({tipo:'lista'})}>Volver a cotizaciones</Button>}
      </div>
      <p hidden={!sucios.size} className="text-sm text-muted-foreground">Los borradores se conservan mientras permanezcas en Comercial. Guarda la revisión antes de salir.</p>
      <div hidden={navegacion.panel!=='nueva'} className="min-w-0" onChangeCapture={()=>marcarSucio('nueva')} onClickCapture={e=>{if(e.target instanceof Element&&e.target.closest('button[type="button"]'))marcarSucio('nueva');}}><Preparar key={creacionVersion} productos={datos.productos} busy={busy} resultado={mensaje} guardar={async p=>{if(await enviar({action:"preparar",...p})){setCreacionVersion(v=>v+1);limpiarSucio('nueva');navegar({tipo:'lista'});}}} /></div>
      {navegacion.panel==='lista' && <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm"><span className="sr-only">Buscar por folio, cliente o proyecto</span><Input className="mt-1 h-11" type="search" value={busqueda} onChange={e=>setBusqueda(e.target.value)} placeholder="Folio, cliente, proyecto o servicio"/></label>
        <label className="block text-sm"><span className="sr-only">Estado de la cotización</span><select className={`${field} mt-1 h-11`} value={estadoCotizacion} onChange={e=>setEstadoCotizacion(e.target.value)}>
          <option value="">Todos los estados</option>{Object.entries(estadosCotizacion).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
      </div>}
      {navegacion.panel==="lista" && datos.seguimientos?.some(s=>s.gestionId) && <details className="rounded-lg border px-3 text-sm">
        <summary>Seguimientos de oportunidades</summary>
        <ul className="space-y-2">
          {datos.seguimientos.filter(s=>s.gestionId).map(s=><li key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
            <a className="underline" href={urlDeConversacion(s.conversationId)}>{s.proyecto??"Gestión comercial"}</a>
            <span>{fechaCotizacion.format(new Date(s.programadoEn))}</span>
            <span>{s.entrega==="delivered"||s.entrega==="read" ? "Entrega confirmada" : s.despacho??s.resultado??s.status}</span>
            {s.motivo && <span>{s.motivo}</span>}
            {["pendiente","en_vuelo","entregado"].includes(s.status) && !["completado","iniciado","incierto","cancelado","fallido"].includes(s.despacho??"") &&
              s.resultado!=="seguimiento_omitido" && <Button type="button" variant="outline" disabled={busy}
                onClick={()=>enviar({action:"suspender_seguimiento",gestionId:s.gestionId,conversationId:s.conversationId})}>
                Suspender pendientes
              </Button>}
          </li>)}
        </ul>
      </details>}
      {datos.cotizaciones.length>0 && navegacion.panel==='lista' && !datos.cotizaciones.some(coincideCotizacion) && <p>No hay cotizaciones que coincidan.</p>}
      {datos.cotizaciones.length===0 && navegacion.panel!=='nueva' && <p>No hay cotizaciones todavía.</p>}
      {navegacion.panel==="lista" && <div className="divide-y rounded-xl border bg-card">
        {datos.cotizaciones.filter(coincideCotizacion).map(q=>{
          const folio=q.folio??q.id.slice(0,8);
          const fecha=q.createdAtUtc??q.created_at;
          return <FilaComercial key={q.id} titulo={proyecto(q)} cliente={contactos[q.contact_id]??"Contacto registrado"}
            referencia={`Folio ${folio} · v${q.version}${fecha?" · "+fechaCotizacion.format(new Date(fecha)):""}`}
            accion={`Abrir cotización ${folio}`} abrir={()=>{setDetalle(null);navegar({tipo:"ver",id:q.id});}}
            estado={<>
              <EtiquetaEstado tono={q.estado==="pendiente"?"ambar":"neutro"}>{estadosCotizacion[q.estado]??q.estado}</EtiquetaEstado>
              {sucios.has(q.id)&&<EtiquetaEstado tono="azul">Borrador</EtiquetaEstado>}
            </>}>
            <ResumenCotizacion snapshot={q.snapshot} estado={q.estado}/>
          </FilaComercial>;
        })}
      </div>}
      {datos.cotizaciones.filter(q=>navegacion.seleccion===q.id||navegacion.borradores[q.id]).map(q=>
        <article hidden={navegacion.seleccion!==q.id} className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4" key={q.id}>
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Folio {q.folio??q.id.slice(0,8)} · v{q.version}</p>
            <h3 className="line-clamp-2 break-words font-semibold">{proyecto(q)}</h3>
            <p className="break-words text-sm text-muted-foreground">{contactos[q.contact_id]??"Contacto registrado"}</p>
            <div className="flex flex-wrap items-center gap-2">
              {q.createdAtUtc && <span className="text-xs text-muted-foreground">{fechaCotizacion.format(new Date(q.createdAtUtc))}</span>}
              <EtiquetaEstado tono={q.estado==='pendiente'?'ambar':['rechazada','pospuesta'].includes(q.estado)?'neutro':'verde'}>{estadosCotizacion[q.estado]??q.estado}</EtiquetaEstado>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">{navegacion.panel==="editar"&&<Button variant="outline" onClick={()=>navegar({tipo:"ver",id:q.id})}>Ver expediente</Button>}{navegacion.panel==="detalle"&&(q.estado!=='aceptada'||navegacion.borradores[q.id])&&<Button type="button" className="min-h-11" disabled={busy} aria-label={`Modificar cotización ${q.folio??q.id.slice(0,8)}`} onClick={()=>navegar({tipo:'editar',id:q.id,version:q.version,snapshot:q.snapshot})}>{q.estado==='aceptada'?'Ver borrador':'Modificar propuesta'}</Button>}</div>
        </div>
        <ResumenCotizacion snapshot={q.snapshot} estado={q.estado}/>
        <div hidden={!(navegacion.seleccion===q.id&&(navegacion.panel==='detalle'||navegacion.panel==='editar'))} className="min-w-0 space-y-3 break-words [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:h-auto [&_button]:max-w-full [&_button]:whitespace-normal [&_input]:min-w-0 [&_select]:min-w-0 [&_textarea]:min-w-0">
        <div hidden={navegacion.panel==='editar'} className="space-y-3">
        <a className="underline" href={urlDeConversacion(q.conversation_id)}>Abrir conversación</a>
        <details><summary>Descripción completa</summary>
          <p className="whitespace-pre-wrap">{proyecto(q)}</p>
          {q.snapshot.especial&&proyecto(q)!==q.snapshot.especial&&<p className="whitespace-pre-wrap">{q.snapshot.especial}</p>}
        </details>
        <DesgloseCotizacion snapshot={q.snapshot} estado={q.estado}/>
        <h3 className="font-semibold">Acciones de la versión</h3>
        <p>Aviso por WhatsApp {q.consentimiento?.registrado ? 'autorizado por el cliente' : 'sin consentimiento ordinario confirmado'}.</p>
        {q.aviso && <p>Estado del aviso: {q.aviso.estado}.</p>}
        {datos.seguimientos?.some(s=>s.cotizacionId===q.id) && <section className="space-y-2">
          <h4 className="font-medium">Seguimiento comercial</h4>
          <ul className="space-y-1 text-sm">
            {datos.seguimientos.filter(s=>s.cotizacionId===q.id).map(s=><li key={s.programadoEn+':'+s.franja}>
              {s.franja===1 ? "Primer seguimiento" : "Último seguimiento"} · {fechaCotizacion.format(new Date(s.programadoEn))}
              {" · "}{s.despacho==='completado' ? (s.entrega==='delivered'||s.entrega==='read' ? "Entrega confirmada" : "Aceptado por el proveedor") : s.despacho??s.resultado??s.status}
              {s.motivo && " · "+s.motivo}
            </li>)}
          </ul>
          {datos.seguimientos.some(s=>s.cotizacionId===q.id && !["completado","incierto","cancelado","fallido"].includes(s.despacho??"") &&
            !["descartado","caducado"].includes(s.status) && s.resultado!=="seguimiento_omitido") &&
            <Button type="button" variant="outline" disabled={busy} onClick={()=>enviar({
              action:"suspender_seguimiento",cotizacionId:q.id,conversationId:q.conversation_id,
            })}>Suspender seguimientos pendientes</Button>}
        </section>}
        {detalle?.eventos.filter(e=>e.cotizacion_id===q.id && e.action==='aviso_aprobacion' && e.data?.version===q.version)
          .map(e=><p key={e.id}>Evento {e.id} · {e.estado_outbox ?? 'sin trabajo de salida'}{e.estado_mensaje && ' · ' + e.estado_mensaje}
            {e.referencia_proveedor && ' · referencia Zernio ' + e.referencia_proveedor}
            {(e.error_envio || e.data?.motivo) && ' · ' + (e.error_envio || e.data?.motivo)}</p>)}
        {q.estado==='pendiente' && !q.consentimiento?.registrado && detalle?.eventos.filter(e=>
          e.action==='diagnostico_consentimiento_inc01' && e.cotizacion_id===q.id && e.data?.version===q.version && e.data.mensajeAvisoId
        ).map(e=><Button key={e.id} type="button" variant="outline" disabled={busy} onClick={()=>enviar({
          action:'solicitar_aprobacion',cotizacionId:q.id,conversationId:q.conversation_id,version:q.version,
          mensajeAvisoId:e.data?.mensajeAvisoId,eventoDiagnosticoId:e.id,
        })}>Revalidar autorización del evento {e.id.slice(0,8)}</Button>)}
        {q.estado === "pendiente" && <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);enviar({action:"decidir",cotizacionId:q.id,conversationId:q.conversation_id,version:q.version,decision:f.get("decision"),motivo:f.get("motivo")});}}><Input name="motivo" placeholder="Motivo de decisión" aria-label={`Motivo ${q.id}`} required /><select name="decision" className={field}><option value="aprobar">Aprobar versión</option><option value="rechazar">Rechazar versión</option></select><Button disabled={busy}>Registrar decisión</Button></form>}
        </div>
        {navegacion.borradores[q.id] && <section hidden={navegacion.panel!=='editar'||navegacion.seleccion!==q.id} aria-label={`Editor de cotización ${q.folio??q.id.slice(0,8)}`} onChangeCapture={()=>marcarSucio(q.id)} onClickCapture={e=>{if(e.target instanceof Element&&e.target.closest('button[type="button"]')&&!e.target.closest('[data-descartar]'))marcarSucio(q.id);}} className="min-w-0 space-y-3 rounded-lg border p-3"><h3 className="font-semibold">Modificar cotización {q.folio??q.id.slice(0,8)} · versión {navegacion.borradores[q.id]!.version}</h3>{(navegacion.borradores[q.id]!.version!==q.version||q.estado==='aceptada')&&<p role="alert">La cotización cambió o fue aceptada. Tu borrador se conserva; revisa la versión antes de descartarlo y volver a editar.</p>}
          <PropuestaEditor snapshot={navegacion.borradores[q.id]!.snapshot} productos={datos.productos} busy={busy||['aceptada','pospuesta'].includes(q.estado)} resultado={mensaje} guardar={async propuesta=>{const ok=await enviar({action:"revisar",conversationId:q.conversation_id,cotizacionId:q.id,version:navegacion.borradores[q.id]!.version,propuesta});if(ok){limpiarSucio(q.id);navegar({tipo:'guardado',id:q.id});}}}/>
          <Button type="button" data-descartar variant="outline" disabled={busy} onClick={()=>{if(window.confirm('¿Descartar el borrador de esta cotización?')){limpiarSucio(q.id);navegar({tipo:'descartar',id:q.id});}}}>Descartar borrador</Button></section>}
        <div hidden={navegacion.panel==='editar'} className="space-y-3">
        {q.estado === "aprobada" && <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();enviar({action:"aceptar",conversationId:q.conversation_id,cotizacionId:q.id,version:q.version,mensajeId:new FormData(e.currentTarget).get("mensajeId")});}}><Input name="mensajeId" required placeholder="ID del mensaje de aceptación" aria-label="Mensaje de aceptación"/><Button disabled={busy}>Registrar aceptación</Button></form>}
        {q.estado === "aceptada" && <Button disabled={busy} onClick={()=>enviar({action:"contratar",conversationId:q.conversation_id,cotizacionId:q.id,version:q.version})}>Crear contratación</Button>}
        <Button variant="outline" onClick={async()=>{const r=await fetch(`/api/comercial?cotizacionId=${q.id}`);if(r.ok){const historial=await r.json();setDetalle(historial);await cargar();}}}>Ver historial {q.folio??q.id.slice(0,8)}</Button>
        </div>
        </div>
      </article>)}
      {detalle && navegacion.panel==='detalle' && <details className="min-w-0 break-words [overflow-wrap:anywhere] rounded-lg border p-3 sm:p-4" open><summary>Historial de versiones y decisiones</summary>{detalle.versiones.map(v=><div className="border-b py-2" key={v.version}><p>v{v.version}: {dinero(v.snapshot.unico)} + {dinero(v.snapshot.mensual)} mensual · {v.snapshot.condiciones}</p><ul>{v.snapshot.conceptos.map((c,i)=><li key={i}>{c.cantidad} × {c.producto.nombre} · {dinero(c.producto.unico)} · {c.producto.condiciones}</li>)}{(v.snapshot.pendientes??[]).map((p,i)=><li key={i}>{p.descripcion} · {p.solicitud} · {p.estado} · {dinero(p.unico)} · {p.condiciones}</li>)}</ul>{v.snapshot.promocion&&<p>Promoción de esta versión: {v.snapshot.promocion.nombre} −{dinero(v.snapshot.promocion.descuento)} · {v.snapshot.promocion.condiciones}</p>}</div>)}{detalle.eventos.map(e=><div key={e.id}><strong>{e.action} · {e.actor}</strong><p>{e.data && typeof e.data==='object' && 'motivo' in e.data ? String(e.data.motivo) : ''}</p></div>)}</details>}
    </section>
    {vista === "Contrataciones y pagos" && pedido && <Button variant="outline" onClick={volverAPagos}>Volver a pagos</Button>}
    {vista === "Contrataciones y pagos" && !pedido && <div className="grid gap-2 sm:grid-cols-2">
      <label className="block text-sm"><span className="sr-only">Buscar contratación o pago</span><Input className="mt-1 h-11" type="search" value={buscarPago} onChange={e=>setBuscarPago(e.target.value)} placeholder="Folio, cliente o proyecto"/></label>
      <label className="block text-sm"><span className="sr-only">Estado del pago</span><select className={`${field} mt-1 h-11`} value={estadoPago} onChange={e=>setEstadoPago(e.target.value)}>
        <option value="">Todos los estados</option>{Object.entries(estadosPago).map(([v,n])=><option value={v} key={v}>{n}</option>)}</select></label>
    </div>}
    {vista === "Contrataciones y pagos" && <BandejaPago abrir={id=>{
      if(!datos.pedidos.some(p=>p.id===id)) setPedidoDirecto(id);
      setPedido(id);
    }} pedido={pedido} comprobantes={datos.verificacion ?? []} busy={busy} enviar={enviar} />}
    {vista === "Contrataciones y pagos" && !pedido && !pagos.length && <p>No hay contrataciones que coincidan.</p>}
    {vista === "Contrataciones y pagos" && !pedido && <div className="divide-y rounded-xl border bg-card">
      {pagos.map(p=>{
        const q=datos.cotizaciones.find(q=>q.id===p.cotizacion_id);
        const folio=q?.folio??p.cotizacion_id.slice(0,8);
        const pendientes=datos.verificacion?.filter(c=>c.pedido_id===p.id&&c.estado!=="conciliado").length;
        return <FilaComercial key={p.id} titulo={q?proyecto(q):"Contratación registrada"}
          cliente={(q&&contactos[q.contact_id])||"Contacto registrado"}
          referencia={`Folio ${folio} · v${p.version} · ${metodoPago(p)}`}
          accion={`Abrir contratación ${folio}`} abrir={()=>setPedido(p.id)}
          estado={<>
            <EtiquetaEstado tono={p.estado==="pagado"?"verde":p.estado==="cancelado"?"neutro":"ambar"}>{estadosPago[p.estado]??p.estado}</EtiquetaEstado>
            {!!pendientes&&<EtiquetaEstado tono="azul">{`Por revisar: ${pendientes}`}</EtiquetaEstado>}
          </>}>
          <strong>{importeFicha(p.importeCobro??q?.snapshot.unico??null)}</strong> · Saldo {dinero(saldoPedido(p))}
        </FilaComercial>;
      })}
    </div>}
    {vista==="Contrataciones y pagos" && pedido && !datos.pedidos.some(p=>p.id===pedido)&&<p>Contratación fuera de esta vista.</p>}
    {vista==="Contrataciones y pagos" && pedido && datos.pedidos.filter(p=>p.id===pedido).map(p=>{
      const q=datos.cotizaciones.find(q=>q.id===p.cotizacion_id);
      return <article key={p.id} id={`pedido-${p.id}`} className="min-w-0 space-y-3 break-words [overflow-wrap:anywhere] rounded-xl border bg-card p-3 sm:p-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Folio {q?.folio??p.cotizacion_id.slice(0,8)} · v{p.version}</p>
          <h2 className="font-semibold">{q ? proyecto(q) : "Contratación registrada"}</h2>
          {q && <p className="text-sm text-muted-foreground">{contactos[q.contact_id]??"Contacto registrado"}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <span className="whitespace-nowrap font-semibold tabular-nums">{importeFicha(p.importeCobro ?? q?.snapshot.unico ?? null)}</span>
            {p.estado!=="cancelado" && <EtiquetaEstado>Contratada</EtiquetaEstado>}
            <EtiquetaEstado tono={p.estado==="pagado"?"verde":p.estado==="cancelado"?"neutro":"ambar"}>{estadosPago[p.estado]??p.estado}</EtiquetaEstado>
            <span className="text-xs text-muted-foreground">{metodoPago(p)}</span>
          </div>
        </div>
        {p.importeCobro != null && <p>Saldo pendiente · {dinero(saldoPedido(p))}</p>}
        {!!p.ingresos?.length && <details><summary>Ingresos y excedentes</summary><ul>{p.ingresos.map(i => <li key={`${i.proveedor}:${i.referencia}`}>
          {i.proveedor.toUpperCase()} · {dinero(i.importe)} recibido · {dinero(i.aplicado)} aplicado · {dinero(i.importe-i.aplicado)} excedente · {i.referencia} · {fechaClip(i.created_at)}
          {i.evidencia.usuario && <span> · {i.evidencia.usuario} ({i.evidencia.rol}) · {i.evidencia.evidencia}</span>}
        </li>)}</ul></details>}
        {!!p.avisosPago?.length && <details><summary>Avisos de pago</summary><ul>{p.avisosPago.map((a,n) => <li key={`${a.evento_id}:${n}`}>
          {a.tipo} · {a.entrega === 'delivered' || a.entrega === 'read' ? 'Entregado' : envioClip[a.estado] ?? a.estado}
          {(a.motivo || a.error) && ` · ${a.motivo ?? a.error}`}
        </li>)}</ul></details>}
        {p.enlace && <a className="underline" href={p.enlace} rel="noreferrer" target="_blank">Enlace de cobro autorizado</a>}
        {p.evidencia && <p>Evidencia: {p.evidencia}</p>}
        {p.clip && <div className="space-y-1 rounded-md border px-3 py-2 text-sm">
          <p className="font-medium">Clip · {estadoClip[p.clip.estado]} · {dinero(p.clip.importe)} {p.clip.moneda}</p>
          {p.clip.metodo_solicitado && <p>Método elegido · {p.clip.metodo_solicitado === "oxxo" ? "Efectivo en OXXO" : "Tarjeta"}</p>}
          {p.clip.incidencia && <p>{incidenciaClip[p.clip.incidencia]}</p>}
          {p.clip.envio && <p>WhatsApp · {envioClip[p.clip.envio]}</p>}
          {p.clip.metodo && <p>Medio de pago · {p.clip.metodo === "CASH" ? "Efectivo" : "Tarjeta"}</p>}
          {p.clip.recibo && <p>Recibo Clip · {p.clip.recibo}</p>}
          {p.clip.expires_at && <p>Vigencia del enlace · {fechaClip(p.clip.expires_at)}</p>}
          {p.clip.verified_at && <p>Última consulta a Clip · {fechaClip(p.clip.verified_at)}</p>}
          {p.clip.url && <a className="block underline" href={p.clip.url} target="_blank" rel="noreferrer">Abrir enlace de Clip</a>}
          {q && datos.clipDisponible && <Button variant="outline" disabled={busy} onClick={() => enviar({
            action: "clip_estado", conversationId: q.conversation_id, cotizacionId: q.id,
          })}>Actualizar estado de Clip</Button>}
          <details><summary>Historial de Clip</summary><ul>{datos.eventos.filter(evento =>
            evento.cotizacion_id === p.cotizacion_id && evento.action.startsWith("clip_")).map(evento => <li key={evento.id}>
              {({clip_reserva:"Cobro reservado",clip_creacion:"Resultado de creación",clip_envio:"Envío registrado",
                clip_verificacion:"Verificación de Clip",clip_diferencia:"Diferencia por revisar"} as Record<string,string>)[evento.action] ?? "Evento de Clip"}
              {evento.data?.motivo && ` · ${evento.data.motivo.replaceAll("_", " ")}`}
              {evento.created_at && ` · ${fechaClip(evento.created_at)}`}
            </li>)}</ul></details>
        </div>}
        {q && p.spei && <DetalleSpei pedido={p} cotizacion={q} busy={busy} enviar={enviar}
          comprobantes={(datos.verificacion ?? []).filter(r => r.pedido_id === p.id)}
          historial={datos.eventos.filter(evento => evento.cotizacion_id === q.id && evento.action.startsWith("spei_"))}/>}
        {q && !p.spei && (!p.clip || p.clip.estado === "creacion_rechazada") && !["pagado","cancelado"].includes(p.estado) && <form className="space-y-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);enviar({action:"pago",conversationId:q.conversation_id,cotizacionId:q.id,version:q.version,estado:f.get("estado"),...(f.get("enlace")?{enlace:f.get("enlace")} : {}),...(f.get("evidencia")?{evidencia:f.get("evidencia")} : {})});}}>
          <label className="block">Estado de pago<select name="estado" defaultValue={p.estado} className={field}><option value="pendiente">Pendiente de pago</option><option value="en_verificacion">Pago en verificación</option><option value="pagado">Pagado</option><option value="cancelado">Cancelado</option></select></label>
          <label className="block">Enlace HTTPS aprobado<Input name="enlace" type="url" defaultValue={p.enlace??""}/></label><label className="block">Evidencia revisada (referencia)<Input name="evidencia" defaultValue={p.evidencia??""}/></label><Button disabled={busy}>Guardar cobro</Button>
        </form>}
      </article>;
    })}
    </div>}
  </section>;
}
function metodoPago(p:Pedido) {
  const canal=p.clip && p.spei ? "Clip y SPEI" : p.clip ? "Clip" : p.spei ? "SPEI" : "Método sin registrar";
  const medio=p.clip?.metodo??p.clip?.metodo_solicitado;
  if (!medio) return canal;
  const nombres:Record<string,string>={CARD:"Tarjeta",CASH:"Efectivo",tarjeta:"Tarjeta",oxxo:"OXXO"};
  return canal+" · "+(nombres[medio]??medio);
}
function saldoPedido(p:Pedido) {
  if (["pagado","cancelado"].includes(p.estado)) return 0;
  return p.importeCobro==null ? null : p.importeCobro-(p.ingresos??[]).reduce((s,i)=>s+i.aplicado,0);
}

function BandejaPago({ comprobantes, busy, enviar, abrir, pedido }: { abrir:(id:string)=>void; pedido:string|null; comprobantes: Comprobante[]; busy: boolean;
  enviar: (cmd: Record<string, unknown>) => Promise<boolean> }) {
  const pendientes = comprobantes.filter(c => c.estado !== 'conciliado' && (!pedido||c.pedido_id===pedido));
  const estado: Record<string,string> = { recibido: 'Comprobante recibido', en_revision: 'En verificación', incidencia: 'Incidencia' };
  if (!pendientes.length && pedido) return null;
  return <details key={pedido??"lista"} open={!!pedido} className="space-y-2 rounded-lg border px-3 text-sm">
    <summary className="font-semibold">Pagos por verificar ({pendientes.length})</summary>
    {!pendientes.length && <p>Sin comprobantes pendientes en esta vista.</p>}
    {pendientes.map(c => <article key={c.id} className="space-y-1 break-words rounded-md border p-3 text-sm">
      <p className="font-medium">{c.cliente ?? 'Cliente'} · SPEI BBVA · {c.referencia}</p>
      <p>{fechaClip(c.created_at)} · {estado[c.estado]}</p>
      <p>Esperado {dinero(c.importe)} · Declarado {c.importe_declarado === null ? 'Sin importe identificado' : dinero(c.importe_declarado)}</p>
      <div className="flex flex-wrap items-center gap-3">
        <a className="underline" href={`/api/media/${encodeURIComponent(c.asset_id)}`} target="_blank" rel="noreferrer">Revisar documento</a>
        {!pedido&&<Button variant="outline" onClick={()=>abrir(c.pedido_id)}>Abrir expediente</Button>}
        {c.estado !== 'en_revision' && <Button variant="outline" disabled={busy} onClick={() => enviar({ action: 'spei_revision',
          conversationId: c.conversation_id, cotizacionId: c.cotizacion_id, version: c.version, comprobanteId: c.id })}>Marcar en revisión</Button>}
      </div>
    </article>)}
  </details>;
}

function DetalleSpei({ pedido, cotizacion, busy, enviar, historial, comprobantes }: { pedido: Pedido; cotizacion: Cotizacion;
  busy: boolean; enviar: (cmd: Record<string, unknown>) => Promise<boolean>; historial: Evento[]; comprobantes: Comprobante[] }) {
  const spei = pedido.spei!;
  const referencia = { conversationId: cotizacion.conversation_id, cotizacionId: cotizacion.id, version: pedido.version };
  return <div className="space-y-2 rounded-md border p-3 text-sm">
    <p className="font-medium">SPEI · BBVA México · {dinero(spei.importe)}</p>
    <p>Concepto {spei.referencia} · {spei.conciliado_at ? "Depósito conciliado" : "Conciliación pendiente"}</p>
    {spei.envio && <p>WhatsApp · {envioClip[spei.envio]}</p>}
    {spei.instrucciones && <details><summary>Instrucciones de transferencia</summary><p className="whitespace-pre-wrap">{spei.instrucciones}</p></details>}
    {spei.adjunto_id && <a href={`/api/media/${encodeURIComponent(spei.adjunto_id)}`} className="underline" target="_blank" rel="noreferrer">Comprobante recibido</a>}
    {spei.conciliado_at && <p>Verificado por {spei.verificado_por} · {fechaClip(spei.conciliado_at)} · Rastreo {spei.rastreo}</p>}
    <details><summary>Historial de transferencia</summary><ul>{historial.map(evento => <li key={evento.id}>
      {evento.action === "spei_instrucciones" ? "Instrucciones registradas" : evento.action === "spei_confirmar" ? "Depósito verificado" :
        evento.action === "spei_comprobante" ? "Comprobante asociado" : `Incidencia · ${evento.data?.motivo?.replaceAll("_", " ")}`}
      {evento.action !== "spei_instrucciones" && ` · ${evento.actor}`}
      {evento.created_at && ` · ${fechaClip(evento.created_at)}`}
    </li>)}</ul></details>
    <form className="space-y-2" onSubmit={e => {
      e.preventDefault(); const datos = new FormData(e.currentTarget);
      void enviar({ action: "spei_comprobante", ...referencia, mensajeId: datos.get("mensajeId") });
    }}>
      <label className="block">ID del mensaje con el comprobante<Input name="mensajeId" required /></label>
      <Button disabled={busy} variant="outline">Asociar comprobante</Button>
    </form>
    {pedido.estado !== "cancelado" && <form className="space-y-2" onSubmit={e => {
      e.preventDefault(); const datos = new FormData(e.currentTarget);
      void enviar({ action: "spei_confirmar", ...referencia, ...(datos.get("rastreo") && { rastreo: datos.get("rastreo") }),
        operacionBanco: datos.get("operacionBanco"),
        importe: mxnACentavos(String(datos.get("importe"))), verificadoEnBBVA: datos.get("verificado") === "on",
        evidenciaBanco: datos.get("evidenciaBanco"), ...(datos.get("comprobanteId") && { comprobanteId: datos.get("comprobanteId") }) });
    }}>
      <label className="block">Clave de rastreo del depósito<Input name="rastreo" pattern="[A-Za-z0-9\-]{6,40}" /></label>
      <label className="block">ID de operación BBVA<Input name="operacionBanco" required pattern="[A-Za-z0-9\-]{6,40}" /></label>
      <label className="block">Importe abonado en MXN<Input name="importe" type="number" step="0.01" min="0.01" max="1000000" required /></label>
      <label className="block">Referencia de verificación bancaria<Input name="evidenciaBanco" required minLength={5} maxLength={300} /></label>
      <label className="block">Comprobante relacionado<select name="comprobanteId" className={field}><option value="">Sin comprobante relacionado</option>
        {comprobantes.map(c => <option key={c.id} value={c.id}>{fechaClip(c.created_at)} · {c.estado}</option>)}</select></label>
      <label className="block"><input type="checkbox" name="verificado" required /> Verifiqué el abono en BBVA</label>
      <Button disabled={busy}>Confirmar depósito</Button>
    </form>}
    <form className="space-y-2" onSubmit={e => {
      e.preventDefault(); const datos = new FormData(e.currentTarget);
      const importe = String(datos.get("importe")); const rastreo = datos.get("rastreo");
      void enviar({ action: "spei_incidencia", ...referencia, motivo: datos.get("motivo"),
        ...(importe && { importe: mxnACentavos(importe) }), ...(rastreo && { rastreo }),
        ...(datos.get("comprobanteId") && { comprobanteId: datos.get("comprobanteId") }) });
    }}>
      <label className="block">Incidencia<select name="motivo" className={field}>
        <option value="importe_incorrecto">Importe incorrecto</option><option value="pago_duplicado">Pago duplicado</option>
        <option value="conciliacion_pendiente">Conciliación pendiente</option><option value="comprobante_insuficiente">Comprobante insuficiente</option>
      </select></label>
      <label className="block">Importe en MXN<Input name="importe" type="number" step="0.01" min="0" max="1000000" /></label>
      <label className="block">Clave de rastreo asociada<Input name="rastreo" pattern="[A-Za-z0-9\-]{6,40}" /></label>
      <label className="block">Comprobante relacionado<select name="comprobanteId" className={field}><option value="">Sin comprobante relacionado</option>
        {comprobantes.map(c => <option key={c.id} value={c.id}>{fechaClip(c.created_at)} · {c.estado}</option>)}</select></label>
      <Button disabled={busy} variant="outline">Registrar incidencia</Button>
    </form>
  </div>;
}
function Preparar({productos,busy,resultado,guardar}:{productos:Producto[];busy:boolean;resultado:string;guardar:(p:{conversationId:string;propuesta:Propuesta})=>void}){
 const [conversationId,setConversationId]=useState('');
 return <section className="min-w-0 space-y-2 rounded-lg border p-3 sm:p-4 [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:h-auto [&_button]:max-w-full [&_button]:whitespace-normal [&_input]:min-w-0 [&_select]:min-w-0 [&_textarea]:min-w-0"><h2>Nueva cotización</h2><label>Conversación<Input value={conversationId} onChange={e=>setConversationId(e.target.value)} required/></label><PropuestaEditor productos={productos} busy={busy||!conversationId.trim()} resultado={resultado} guardar={propuesta=>guardar({conversationId,propuesta})}/></section>;
}

export function ResumenCotizacion({snapshot:s,estado}:{snapshot:Snapshot;estado:string}){
 const aprobada=['aprobada','aceptada'].includes(estado);
 const pendientes=(s.pendientes??[]).filter(p=>p.estado==='pendiente').length;
 const subtotal=s.conocidoDespuesDescuento??s.subtotalUnico??s.unico;
 const sinPrecio=s.unico==null && !subtotal;
 return <span className="text-sm">
   <strong>{sinPrecio?"Precio pendiente":(aprobada?"Total aprobado: ":"Subtotal conocido: ")+dinero(aprobada?s.unico:subtotal)}</strong>
   {s.mensual!==0&&` · Mensual ${dinero(s.mensual)}`}
   {pendientes>0&&` · Por cotizar: ${pendientes}`}
   {!sinPrecio&&s.unico==null&&" · Total pendiente"}
 </span>;
}
export function DesgloseCotizacion({snapshot:s,estado}:{snapshot:Snapshot;estado:string}){
 return <div className="space-y-3">
 <details open><summary>Conceptos e importes</summary>
 {(['producto','extra'] as const).map(tipo=><section key={tipo}><h4 className="font-semibold">{tipo==='producto'?'Productos base':'Extras del catálogo'}</h4><ul>{s.conceptos.filter(c=>(c.producto.tipo==='extra')===(tipo==='extra')).map((c,i)=><li className="border-b py-2" key={i}><strong>{c.producto.nombre}</strong><p>{c.cantidad} × {dinero(c.producto.unico)} · Importe {dinero(c.producto.unico===null?null:c.producto.unico*c.cantidad)} · Mensual {dinero(c.producto.mensual)}</p><details><summary>Descripción y condiciones</summary><p>{c.producto.descripcion}</p><p>{c.producto.condiciones}</p><p>Precio: {c.producto.precioEstado}</p></details></li>)}</ul></section>)}
 <section><h4 className="font-semibold">Conceptos especiales resueltos</h4><ul>{(s.pendientes??[]).filter(p=>p.estado!=='pendiente').map((p,i)=><li className="border-b py-2" key={i}><strong>{p.descripcion}</strong><p>{p.estado} · {p.estado==='incluido'?'Sin cargo adicional':p.estado==='rechazado'?'No se contrata':dinero(p.unico)}</p><details><summary>Solicitud y resolución</summary><p>{p.solicitud}</p><p>{p.condiciones}</p>{p.estado==='cotizado'&&<p>Mensual: {dinero(p.mensual)}</p>}</details></li>)}</ul></section>
 </details>
 {!!(s.pendientes??[]).some(p=>p.estado==='pendiente')&&<details open><summary>Pendientes de cotizar</summary>{s.pendientes.filter(p=>p.estado==='pendiente').map((p,i)=><div key={i}><strong>{p.descripcion} · POR COTIZAR</strong><p>{p.solicitud}</p><p>{p.condiciones}</p></div>)}</details>}
 <section aria-label="Desglose de importes"><h4 className="font-semibold">Importes de esta versión</h4><p>Subtotal antes de descuentos: {dinero(s.subtotalUnico??s.unico)}</p>
 {s.promocion&&<div><p>{['aprobada','aceptada'].includes(estado)?'Promoción autorizada':'Promoción en revisión'}: {s.promocion.nombre} · −{dinero(s.promocion.descuento)}</p><p>{s.promocion.condiciones}</p></div>}
 {!!s.ajusteUnico&&<p>Ajuste administrativo único: {dinero(s.ajusteUnico)}</p>}{!!s.ajusteMensual&&<p>Ajuste administrativo mensual: {dinero(s.ajusteMensual)}</p>}
 <p><strong>{['aprobada','aceptada'].includes(estado)?'Total aprobado':'Total final'}: {dinero(s.unico)}</strong> · Mensual {dinero(s.mensual)}</p></section>
 <details><summary>Condiciones y alcance</summary><p className="whitespace-pre-wrap">{s.condiciones}</p><p className="whitespace-pre-wrap">{s.especial}</p></details>
 </div>;
}
