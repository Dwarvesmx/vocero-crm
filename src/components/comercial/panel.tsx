"use client";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {navegarComercial,navegacionInicial} from './navegacion-comercial';
import { previsualizarCatalogo } from "@/server/comercial/catalogo-preview";
import { PropuestaEditor } from './propuesta-editor';
import {mxnACentavos,centavosAMxn} from '@/lib/mxn';
import { urlDeConversacion } from "@/lib/avisos-sistema";
import type { Comando, Producto, Propuesta, Snapshot } from "@/server/comercial/contracts";
import { familias } from "@/server/comercial/contracts";

type Cotizacion = { id: string; folio?: string; conversation_id: string; contact_id: string; version: number; estado: string; snapshot: Snapshot; consentimiento?: {registrado:boolean}; aviso?: {estado:string} | null };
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
  fichas?: {producto_id:string; revision:number; data:Producto; publicada_at:string|null}[];
  verificacion?: Comprobante[]; versiones: {version:number;snapshot:Snapshot}[] };
const dinero = (n: number | null) => n === null ? "Pendiente" : new Intl.NumberFormat("es-MX",{style:"currency",currency:"MXN"}).format(n/100);
const field = "w-full rounded-md border bg-background p-2 text-sm";
export function ComercialPanel({pedidoInicial}: {pedidoInicial?: string} = {}) {
  const [datos,setDatos] = useState<Datos>({productos:[],cotizaciones:[],pedidos:[],eventos:[],versiones:[]});
  const [vista,setVista] = useState(pedidoInicial ? "Contrataciones y pagos" : "Cotizaciones y aprobaciones");
  const [navegacion,navegar] = useReducer(navegarComercial,navegacionInicial);
  const [mensaje,setMensaje] = useState(""); const [busy,setBusy] = useState(false);
  const [editor,setEditor] = useState<Producto | null>(null);
  const [previaCatalogo,setPreviaCatalogo] = useState<Producto[] | null>(null);
  const [confirmarCatalogo,setConfirmarCatalogo] = useState(false);
  const [detalle,setDetalle] = useState<Datos | null>(null);
  const [contactos,setContactos] = useState<Record<string,string>>({});
  const [creacionVersion,setCreacionVersion] = useState(0);
  const [busqueda,setBusqueda] = useState('');
  const [sucios,setSucios] = useState<Set<string>>(()=>new Set());
  const salidaConfirmada=useRef(false);
  const borradoresActuales=useRef(navegacion.borradores);
  borradoresActuales.current=navegacion.borradores;
  const marcarSucio=(id:string)=>{salidaConfirmada.current=false;setSucios(prev=>prev.has(id)?prev:new Set([...prev,id]));};
  const limpiarSucio=(id:string)=>setSucios(prev=>{const siguiente=new Set(prev);siguiente.delete(id);return siguiente;});
  const reintentos = useRef(new Map<string,string>());
  const cargar = useCallback(async () => {
    const r = await fetch(pedidoInicial ? `/api/comercial?pedidoId=${encodeURIComponent(pedidoInicial)}` : "/api/comercial"); const d = await r.json();
    if (!r.ok) throw Error(d.error?.message ?? "Error de consulta");
    setDatos(prev=>({...d,cotizaciones:[...d.cotizaciones,...prev.cotizaciones.filter(q=>borradoresActuales.current[q.id]&&!d.cotizaciones.some((actual:Cotizacion)=>actual.id===q.id))]}));
  },[pedidoInicial]);
  useEffect(() => { cargar().catch(e => setMensaje(String(e.message))); },[cargar]);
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
  return <main className="mx-auto h-full min-w-0 w-full max-w-6xl space-y-4 overflow-y-auto p-3 sm:p-5 [overflow-wrap:anywhere]">
    <h1 className="text-2xl font-semibold">Comercial</h1>
    <p className="text-sm text-muted-foreground">Cotiza con alcance y condiciones autorizados. Aceptar una propuesta no confirma el pago.</p>
    <nav className="flex flex-wrap gap-2" aria-label="Vistas comerciales">{["Catálogo y extras","Cotizaciones y aprobaciones","Contrataciones y pagos"].map(v => <Button key={v} variant={vista===v?"default":"outline"} disabled={busy} className="min-h-11 h-auto max-w-full whitespace-normal px-4 py-2" onClick={()=>{setVista(v);setDetalle(null);}}>{v}</Button>)}</nav>
    <p role="status" className="text-sm">{mensaje}</p>
    {vista === "Catálogo y extras" && <>
      <div className="flex flex-wrap gap-2"><Button className="min-h-11" disabled={busy} onClick={()=>enviar({action:"sembrar"})}>Cargar catálogo V3</Button><Button variant="outline" onClick={()=>setEditor({id:"",nombre:"",descripcion:"",tipo:"producto",caracteristicas:[],exclusiones:[],unico:null,mensual:0,precioEstado:"pendiente",limites:{},compatibles:[],activo:true,condiciones:""})}>Nuevo concepto</Button></div>
      <div className="space-y-2 rounded-md border p-3">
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
      </div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Concepto</th><th>Único MXN</th><th>Mensual MXN</th><th>Precio</th><th>Estado</th><th>Acción</th></tr></thead><tbody>{datos.productos.map(p=><tr className="border-b" key={p.id}><td className="p-2">{p.nombre}<small className="block">{p.tipo}</small></td><td>{dinero(p.unico)}</td><td>{dinero(p.mensual)}</td><td>{p.precioEstado}</td><td>{p.activo?"Activo":"Inactivo"}</td><td><Button variant="outline" onClick={()=>setEditor(p)}>Editar {p.id}</Button></td></tr>)}</tbody></table></div>
      <details className="rounded-lg border p-3" open><summary>Revisiones de fichas comerciales</summary>
        {(datos.fichas ?? []).map(f => <div key={`${f.producto_id}:${f.revision}`} className="flex flex-wrap items-center gap-2 py-2">
          <span>{f.data.nombre} · v{f.revision} · {f.publicada_at ? "Publicada" : "Borrador"}</span>
          {!f.publicada_at && <><Button variant="outline" onClick={()=>setEditor(f.data)}>Revisar ficha</Button>
            {!(datos.fichas ?? []).some(r => r.producto_id === f.producto_id && r.revision > f.revision) &&
              <Button disabled={busy} onClick={()=>enviar({action:"ficha_publicar",productoId:f.producto_id,revision:f.revision})}>Aprobar y publicar v{f.revision}</Button>}</>}
        </div>)}
      </details>
      {editor && <CatalogoEditor key={JSON.stringify(editor)} producto={editor} busy={busy} cerrar={()=>setEditor(null)} guardar={async producto=>{if(await enviar({action:"ficha_borrador",producto}))setEditor(null);}} />}
    </>}
    <section hidden={vista !== "Cotizaciones y aprobaciones"} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Cotizaciones</h2>
        {navegacion.panel==='lista' ? <Button type="button" className="min-h-11" disabled={busy} onClick={()=>navegar({tipo:'nueva'})}>Nueva cotización</Button> : <Button type="button" className="min-h-11" variant="outline" disabled={busy} onClick={()=>navegar({tipo:'lista'})}>Volver a cotizaciones</Button>}
      </div>
      <p hidden={!sucios.size} className="text-sm text-muted-foreground">Los borradores se conservan mientras permanezcas en Comercial. Guarda la revisión antes de salir.</p>
      <div hidden={navegacion.panel!=='nueva'} className="min-w-0" onChangeCapture={()=>marcarSucio('nueva')} onClickCapture={e=>{if(e.target instanceof Element&&e.target.closest('button[type="button"]'))marcarSucio('nueva');}}><Preparar key={creacionVersion} productos={datos.productos} busy={busy} resultado={mensaje} guardar={async p=>{if(await enviar({action:"preparar",...p})){setCreacionVersion(v=>v+1);limpiarSucio('nueva');navegar({tipo:'lista'});}}} /></div>
      {navegacion.panel!=='nueva'&&navegacion.panel!=='editar'&&<label className="block">Buscar cotización o contacto<Input type="search" value={busqueda} onChange={e=>setBusqueda(e.target.value)} placeholder="Referencia o nombre"/></label>}
      {datos.cotizaciones.length===0 && navegacion.panel!=='nueva' && <p>No hay cotizaciones todavía.</p>}
      {datos.cotizaciones.map(q=><article hidden={navegacion.panel==='nueva'||(navegacion.panel==='editar'&&navegacion.seleccion!==q.id)||(navegacion.panel!=='editar'&&!!busqueda.trim()&&!`${q.id} ${q.contact_id} ${contactos[q.contact_id]??''}`.toLocaleLowerCase().includes(busqueda.trim().toLocaleLowerCase()))} className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4" key={q.id}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-all font-semibold">Cotización {q.folio??q.id.slice(0,8)} · v{q.version} · {q.estado}</h3><p className="break-all text-sm text-muted-foreground">Contacto: {contactos[q.contact_id]??q.contact_id}</p></div><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" className="min-h-11" disabled={busy} aria-label={`Abrir cotización ${q.folio??q.id.slice(0,8)}`} aria-expanded={navegacion.seleccion===q.id&&navegacion.panel==='detalle'} onClick={()=>{setDetalle(null);navegar({tipo:'ver',id:q.id});}}>Abrir</Button>{(q.estado!=='aceptada'||navegacion.borradores[q.id])&&<Button type="button" className="min-h-11" disabled={busy} aria-label={`Modificar cotización ${q.folio??q.id.slice(0,8)}`} aria-expanded={navegacion.seleccion===q.id&&navegacion.panel==='editar'} onClick={()=>navegar({tipo:'editar',id:q.id,version:q.version,snapshot:q.snapshot})}>{q.estado==='aceptada'?'Ver borrador':'Modificar propuesta'}</Button>}</div></div>
        <ResumenCotizacion snapshot={q.snapshot} estado={q.estado}/>
        <div hidden={!(navegacion.seleccion===q.id&&(navegacion.panel==='detalle'||navegacion.panel==='editar'))} className="min-w-0 space-y-3 break-words [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:h-auto [&_button]:max-w-full [&_button]:whitespace-normal [&_input]:min-w-0 [&_select]:min-w-0 [&_textarea]:min-w-0">
        <div hidden={navegacion.panel==='editar'} className="space-y-3">
        <a className="underline" href={urlDeConversacion(q.conversation_id)}>Abrir conversación</a>
        <DesgloseCotizacion snapshot={q.snapshot} estado={q.estado}/>
        <h3 className="font-semibold">Acciones de la versión</h3>
        <p>Aviso por WhatsApp {q.consentimiento?.registrado ? 'autorizado por el cliente' : 'sin consentimiento ordinario confirmado'}.</p>
        {q.aviso && <p>Estado del aviso: {q.aviso.estado}.</p>}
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
          <PropuestaEditor snapshot={navegacion.borradores[q.id]!.snapshot} productos={datos.productos} busy={busy||q.estado==='aceptada'} resultado={mensaje} guardar={async propuesta=>{const ok=await enviar({action:"revisar",conversationId:q.conversation_id,cotizacionId:q.id,version:navegacion.borradores[q.id]!.version,propuesta});if(ok){limpiarSucio(q.id);navegar({tipo:'guardado',id:q.id});}}}/>
          <Button type="button" data-descartar variant="outline" disabled={busy} onClick={()=>{if(window.confirm('¿Descartar el borrador de esta cotización?')){limpiarSucio(q.id);navegar({tipo:'descartar',id:q.id});}}}>Descartar borrador</Button></section>}
        <div hidden={navegacion.panel==='editar'} className="space-y-3">
        {q.estado === "aprobada" && <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();enviar({action:"aceptar",conversationId:q.conversation_id,cotizacionId:q.id,version:q.version,mensajeId:new FormData(e.currentTarget).get("mensajeId")});}}><Input name="mensajeId" required placeholder="ID del mensaje de aceptación" aria-label="Mensaje de aceptación"/><Button disabled={busy}>Registrar aceptación</Button></form>}
        {q.estado === "aceptada" && <Button disabled={busy} onClick={()=>enviar({action:"contratar",conversationId:q.conversation_id,cotizacionId:q.id,version:q.version})}>Crear contratación</Button>}
        <Button variant="outline" onClick={async()=>{const r=await fetch(`/api/comercial?cotizacionId=${q.id}`);if(r.ok){setDetalle(await r.json());await cargar();}}}>Ver historial {q.folio??q.id.slice(0,8)}</Button>
        </div>
        </div>
      </article>)}
      {detalle && navegacion.panel==='detalle' && <details className="min-w-0 break-words [overflow-wrap:anywhere] rounded-lg border p-3 sm:p-4" open><summary>Historial de versiones y decisiones</summary>{detalle.versiones.map(v=><div className="border-b py-2" key={v.version}><p>v{v.version}: {dinero(v.snapshot.unico)} + {dinero(v.snapshot.mensual)} mensual · {v.snapshot.condiciones}</p><ul>{v.snapshot.conceptos.map((c,i)=><li key={i}>{c.cantidad} × {c.producto.nombre} · {dinero(c.producto.unico)} · {c.producto.condiciones}</li>)}{(v.snapshot.pendientes??[]).map((p,i)=><li key={i}>{p.descripcion} · {p.solicitud} · {p.estado} · {dinero(p.unico)} · {p.condiciones}</li>)}</ul>{v.snapshot.promocion&&<p>Promoción de esta versión: {v.snapshot.promocion.nombre} −{dinero(v.snapshot.promocion.descuento)} · {v.snapshot.promocion.condiciones}</p>}</div>)}{detalle.eventos.map(e=><div key={e.id}><strong>{e.action} · {e.actor}</strong><p>{e.data && typeof e.data==='object' && 'motivo' in e.data ? String(e.data.motivo) : ''}</p></div>)}</details>}
    </section>
    {vista === "Contrataciones y pagos" && <BandejaPago comprobantes={datos.verificacion ?? []} busy={busy} enviar={enviar} />}
    {vista === "Contrataciones y pagos" && !datos.pedidos.length && <p>No hay contrataciones registradas en la consulta actual.</p>}
    {vista === "Contrataciones y pagos" && datos.pedidos.map(p=>{
      const q=datos.cotizaciones.find(q=>q.id===p.cotizacion_id);
      return <article key={p.id} id={`pedido-${p.id}`} className="min-w-0 space-y-3 break-words [overflow-wrap:anywhere] rounded-lg border p-3 sm:p-4"><h2 className="font-semibold">Pedido {p.spei?.referencia ?? p.id} · {p.estado}</h2><p>Cotización {p.cotizacion_id} · v{p.version}</p>
        {p.importeCobro != null && <p>Saldo pendiente · {dinero(['pagado','cancelado'].includes(p.estado) ? 0 : p.importeCobro - (p.ingresos ?? []).reduce((s, i) => s + i.aplicado, 0))}</p>}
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
  </main>;
}
function BandejaPago({ comprobantes, busy, enviar }: { comprobantes: Comprobante[]; busy: boolean;
  enviar: (cmd: Record<string, unknown>) => Promise<boolean> }) {
  const pendientes = comprobantes.filter(c => c.estado !== 'conciliado');
  const estado: Record<string,string> = { recibido: 'Comprobante recibido', en_revision: 'En verificación', incidencia: 'Incidencia' };
  return <section className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
    <h2 className="font-semibold">Pagos por verificar ({pendientes.length})</h2>
    {!pendientes.length && <p>Sin comprobantes pendientes en esta vista.</p>}
    {pendientes.map(c => <article key={c.id} className="space-y-1 break-words rounded-md border p-3 text-sm">
      <p className="font-medium">{c.cliente ?? 'Cliente'} · SPEI BBVA · {c.referencia}</p>
      <p>{fechaClip(c.created_at)} · {estado[c.estado]}</p>
      <p>Esperado {dinero(c.importe)} · Declarado {c.importe_declarado === null ? 'Sin importe identificado' : dinero(c.importe_declarado)}</p>
      <div className="flex flex-wrap items-center gap-3">
        <a className="underline" href={`/api/media/${encodeURIComponent(c.asset_id)}`} target="_blank" rel="noreferrer">Revisar documento</a>
        <a className="underline" href={`#pedido-${c.pedido_id}`}>Abrir expediente</a>
        {c.estado !== 'en_revision' && <Button variant="outline" disabled={busy} onClick={() => enviar({ action: 'spei_revision',
          conversationId: c.conversation_id, cotizacionId: c.cotizacion_id, version: c.version, comprobanteId: c.id })}>Marcar en revisión</Button>}
      </div>
    </article>)}
  </section>;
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
function CatalogoEditor({producto:p,busy,cerrar,guardar}:{producto:Producto;busy:boolean;cerrar:()=>void;guardar:(p:Producto & {ficha:NonNullable<Producto["ficha"]>})=>void}) {
  const [error,setError] = useState("");
  return <form className="space-y-3 rounded-lg border p-4" onSubmit={e=>{
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    const campo=(name:string)=>String(f.get(name) ?? "").trim();
    const lista=(name:string,sep:string)=>campo(name).split(sep).map(s=>s.trim()).filter(Boolean);
    const importe=(name:string)=>campo(name)===""?null:mxnACentavos(campo(name));
    try{
      const independiente = [importe("independiente"),importe("periodico")];
      const tieneIndependiente = independiente.some(i=>i!==null);
      if(tieneIndependiente && independiente.some(i=>i===null)) throw Error("Completa los dos importes independientes.");
      const descuento=importe("descuento");
      if([campo("promo"),campo("desde"),campo("hasta"),campo("condPromo")].some(Boolean) &&
        !(descuento && campo("promo") && campo("desde") && campo("hasta") && campo("condPromo"))) throw Error("Completa todos los datos de la promoción.");
      guardar({id:campo("id"),nombre:campo("nombre"),descripcion:campo("descripcion"),tipo:campo("tipo") as Producto["tipo"],
        caracteristicas:lista("caracteristicas","\n"),exclusiones:lista("exclusiones","\n"),condiciones:campo("condiciones"),
        unico:importe("unico"),mensual:importe("mensual"),precioEstado:campo("precioEstado") as Producto["precioEstado"],
        compatibles:lista("compatibles",","),limites:JSON.parse(campo("limites")),activo:f.get("activo")==="on",
        ficha:{familia:campo("familia") as typeof familias[number],incluyeIds:lista("incluye",","),
          ...(tieneIndependiente && { independiente: {unico:independiente[0]!,mensual:independiente[1]!} }),
          ...(descuento && { promocion:{nombre:campo("promo"),descuento,desde:new Date(campo("desde")+"Z").toISOString(),
            hasta:new Date(campo("hasta")+"Z").toISOString(),condiciones:campo("condPromo")} })}});
      setError("");
    }catch(e){setError(e instanceof Error ? e.message : "Revisa los datos de la ficha.");}
  }}>
    <h2 className="font-semibold">Editar concepto</h2>
    {([['id','Identificador'],['nombre','Nombre'],['descripcion','Descripción'],['caracteristicas','Características (una por línea)'],['exclusiones','Exclusiones (una por línea)'],['condiciones','Condiciones comerciales']] as const).map(([k,label])=><label className="block" key={k}>{label}<textarea required className={field} name={k} defaultValue={Array.isArray(p[k])?(p[k] as string[]).join("\n"):String(p[k])}/></label>)}
    <label className="block">Tipo<select name="tipo" defaultValue={p.tipo} className={field}>{["producto","extra","especializacion"].map(v=><option key={v}>{v}</option>)}</select></label>
    <label className="block">Precio único MXN (vacío: pendiente)<Input name="unico" type="number" min="0" step="0.01" defaultValue={centavosAMxn(p.unico)}/></label>
    <label className="block">Mensualidad MXN (0: sin mensualidad)<Input name="mensual" type="number" min="0" step="0.01" defaultValue={centavosAMxn(p.mensual)}/></label>
    <label className="block">Autorización de precio<select name="precioEstado" defaultValue={p.precioEstado} className={field}>{["pendiente","orientativo","aprobado"].map(v=><option key={v}>{v}</option>)}</select></label>
    <label className="block">Límites por concepto (JSON)<Input name="limites" defaultValue={JSON.stringify(p.limites)} required/></label>
    <label className="block">Compatible con identificadores (separados por coma)<Input name="compatibles" defaultValue={p.compatibles.join(",")}/></label>
    <label className="block" htmlFor="ficha-familia">Familia</label>
    <select id="ficha-familia" required name="familia" className={field} defaultValue={p.ficha?.familia ?? ""}>
      <option value="">Seleccionar</option>
      {familias.map(f=><option key={f} value={f}>{f.replaceAll("_"," ")}</option>)}
    </select>
    <label className="block">Servicios incluidos en la combinación (identificadores)<Input name="incluye" defaultValue={p.ficha?.incluyeIds.join(",")}/></label>
    <label className="block">Precio independiente MXN<Input type="number" name="independiente" min="0" step="0.01" defaultValue={centavosAMxn(p.ficha?.independiente?.unico ?? null)}/></label>
    <label className="block">Mensualidad independiente MXN<Input type="number" name="periodico" min="0" step="0.01" defaultValue={centavosAMxn(p.ficha?.independiente?.mensual ?? null)}/></label>
    <details open={Boolean(p.ficha?.promocion)}><summary>Promoción con vigencia</summary>
      <label className="block">Nombre<Input name="promo" defaultValue={p.ficha?.promocion?.nombre}/></label>
      <label className="block">Descuento MXN<Input type="number" name="descuento" min="0.01" step="0.01" defaultValue={centavosAMxn(p.ficha?.promocion?.descuento ?? null)}/></label>
      <label className="block">Inicio UTC<Input type="datetime-local" name="desde" defaultValue={p.ficha?.promocion?.desde.slice(0,16)}/></label>
      <label className="block">Fin UTC<Input type="datetime-local" name="hasta" defaultValue={p.ficha?.promocion?.hasta.slice(0,16)}/></label>
      <label className="block">Condiciones<Input name="condPromo" defaultValue={p.ficha?.promocion?.condiciones}/></label>
    </details>
    {error && <p role="alert">{error}</p>}
    <label className="block"><input name="activo" type="checkbox" defaultChecked={p.activo}/> Activo al publicar</label><Button disabled={busy}>Guardar borrador</Button><Button type="button" variant="outline" onClick={cerrar}>Cerrar</Button>
  </form>;
}
function Preparar({productos,busy,resultado,guardar}:{productos:Producto[];busy:boolean;resultado:string;guardar:(p:{conversationId:string;propuesta:Propuesta})=>void}){
 const [conversationId,setConversationId]=useState('');
 return <section className="min-w-0 space-y-2 rounded-lg border p-3 sm:p-4 [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:h-auto [&_button]:max-w-full [&_button]:whitespace-normal [&_input]:min-w-0 [&_select]:min-w-0 [&_textarea]:min-w-0"><h2>Nueva cotización</h2><label>Conversación<Input value={conversationId} onChange={e=>setConversationId(e.target.value)} required/></label><PropuestaEditor productos={productos} busy={busy||!conversationId.trim()} resultado={resultado} guardar={propuesta=>guardar({conversationId,propuesta})}/></section>;
}

export function ResumenCotizacion({snapshot:s,estado}:{snapshot:Snapshot;estado:string}){
 const aprobada=['aprobada','aceptada'].includes(estado);
 const pendientes=(s.pendientes??[]).filter(p=>p.estado==='pendiente').length;
 return <p className="text-sm"><strong>{aprobada?'Total aprobado':'Subtotal conocido'}: {dinero(aprobada?s.unico:(s.conocidoDespuesDescuento??s.subtotalUnico??s.unico))}</strong>{s.mensual!==0&&` · Mensual ${dinero(s.mensual)}`} · {pendientes} pendientes</p>;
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
