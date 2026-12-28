"use client";

import { useState } from "react";
import { RESOLUCION_CONSULTA_MAX } from "@/lib/comercial-consultas";
import { urlDeConversacion } from "@/lib/avisos-sistema";
import { Button } from "@/components/ui/button";

import { Input } from "@/components/ui/input";
import { EtiquetaEstado, textoBusqueda } from "./catalogo-lista";
import { FilaComercial } from "./fila";

const estados = {
  pendiente:"Pendiente",en_revision:"En revisión",requiere_informacion:"Requiere información",
  resuelta:"Resolución emitida",comunicada:"Comunicada al cliente",
};
export type ConsultaComercial = {
  id:string;conversationId:string;cliente:string|null;proyecto:string;tipo:string;consulta:string;
  presupuesto:string|null;estado:keyof typeof estados;revision:number;responsable:string|null;
  creadaEn:string;actualizadaEn:string|null;respuesta:string|null;mensajeSalidaId:string|null;precioAutorizado:boolean;
  ampliaciones?:string[];seguimientoSolicitado?:boolean;seguimientoVigente?:boolean;estadoAviso?:string|null;motivoAviso?:string|null;
  informacionNueva?:boolean;materialesVinculados?:number;
};
export function requiereAccionConsulta(c:ConsultaComercial) {
  return c.estado==="pendiente" || c.estado==="en_revision" ||
    (Boolean(c.seguimientoSolicitado) && ["bloqueado","fallido","incierto","failed"].includes(c.estadoAviso??""));
}

const motivosAviso: Record<string,string> = {
  consentimiento_no_acreditado:"Falta autorización del cliente para el aviso",
  permiso_aviso_revocado:"El cliente retiró su autorización de aviso",
  ventana_cerrada_sin_plantilla:"Ventana de WhatsApp cerrada y sin plantilla de resolución autorizada",
  atencion_humana:"La conversación está en atención humana",
  canal_no_disponible:"Canal de WhatsApp no disponible",
  ambito_no_comercial:"Conversación fuera del ámbito comercial",
  resolucion_ya_comunicada:"La resolución ya se comunicó en el hilo",
};

const tipos: Record<string,string> = {
  disponibilidad:"Disponibilidad", precio:"Precio", alcance:"Alcance", alternativas:"Alternativas",
  facilidades:"Facilidades de pago", descuento:"Descuento", condiciones:"Condiciones especiales",
};

function Consulta({consulta:c,busy,enviar,timezone,respuesta,setRespuesta}:{
  respuesta:string;setRespuesta:(texto:string)=>void;
  consulta:ConsultaComercial;busy:boolean;timezone:string;enviar:(cmd:Record<string,unknown>)=>Promise<boolean>;
}) {
  const longitud=respuesta.trim().length;
  const excedida=longitud>RESOLUCION_CONSULTA_MAX;
  const fecha=(iso:string)=>new Date(iso).toLocaleString("es-MX",{dateStyle:"medium",timeStyle:"short",timeZone:timezone});
  const guardar=async(estado:"en_revision"|"requiere_informacion"|"resuelta") => {
    const guardada=await enviar({action:"consulta_resolver",conversationId:c.conversationId,consultaId:c.id,revision:c.revision,
      estado,...(estado!=="en_revision" && {respuesta:respuesta.trim()})});
    if(guardada && estado!=="en_revision") setRespuesta("");
  };
  return <article className="space-y-3 rounded-xl border bg-card p-4">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="font-semibold">{c.proyecto}</h2><p className="text-sm text-muted-foreground">{c.cliente||"Prospecto"} · {fecha(c.creadaEn)}</p></div>
      <span className="rounded-md border px-2 py-1 text-xs">{c.informacionNueva?"Información recibida · revisar":estados[c.estado]}</span>
    </header>
    <p className="text-xs text-muted-foreground">
      Folio <span className="break-all font-mono">{c.id}</span> · {tipos[c.tipo]??c.tipo}
    </p>
    <details open={!c.informacionNueva||!c.ampliaciones?.length}>
      <summary className="font-semibold">Solicitud principal</summary>
      <p className="whitespace-pre-wrap text-sm">{c.consulta}</p>
    </details>
    <a className="inline-block text-sm font-medium underline decoration-primary underline-offset-4" href={urlDeConversacion(c.conversationId)}>Abrir conversación</a>
    {!!c.ampliaciones?.length&&<section className="space-y-2 border-l-2 border-primary pl-3 text-sm">
      <p className="whitespace-pre-wrap">Ampliación · {c.ampliaciones.at(-1)}</p>
      {c.ampliaciones.length>1&&<details>
        <summary>Ampliaciones anteriores ({c.ampliaciones.length-1})</summary>
        {c.ampliaciones.slice(0,-1).map((texto,i)=><p className="whitespace-pre-wrap py-1" key={i}>{texto}</p>)}
      </details>}
    </section>}
    {!!c.materialesVinculados&&<a className="text-sm font-medium underline decoration-primary underline-offset-4" href={urlDeConversacion(c.conversationId)}>Ver material en la conversación ({c.materialesVinculados})</a>}
    <h3 className="border-t pt-3 font-semibold">Comunicación y referencias</h3>
    <p className="text-sm text-muted-foreground">{c.seguimientoSolicitado
      ? c.seguimientoVigente===false ? "No hay permiso vigente para un aviso nuevo."
        : "Solicitud de aviso registrada. El permiso se vuelve a comprobar al despachar."
      : "Sin solicitud de aviso registrada."}</p>
    {c.presupuesto&&<p className="text-sm">Presupuesto declarado · {c.presupuesto}</p>}
    {c.precioAutorizado&&<p className="text-sm font-medium">Precio autorizado en la cotización vinculada</p>}
    {c.responsable&&<p className="text-sm text-muted-foreground">Responsable · {c.responsable}{c.actualizadaEn&&` · ${fecha(c.actualizadaEn)}`}</p>}
    {c.respuesta&&<p className="whitespace-pre-wrap border-t pt-2 text-sm">{c.informacionNueva&&<strong className="block">Respuesta anterior</strong>}{c.respuesta}</p>}
    {c.estadoAviso&&<p className="text-sm text-muted-foreground">
      {c.estadoAviso==="delivered"||c.estadoAviso==="read" ? (c.informacionNueva?"Aviso anterior entregado":"Aviso entregado") :
       c.estadoAviso==="sent" ? "Aviso enviado, entrega pendiente" :
       c.estadoAviso==="incierto" ? "Envío incierto. Confirma en el canal antes de reenviar." :
       c.motivoAviso ? (motivosAviso[c.motivoAviso]??"No se pudo confirmar el aviso") :
       "Aviso pendiente de confirmación"}
      {c.motivoAviso&&c.estado!=="comunicada"&&" · Revisa el hilo en la bandeja para continuar."}
    </p>}
    {c.estado!=="resuelta"&&c.estado!=="comunicada"&&<div className="space-y-2">
      <label className="block text-sm font-medium" htmlFor={`consulta-${c.id}`}>Respuesta para el prospecto</label>
      <textarea id={`consulta-${c.id}`} className="min-h-32 w-full resize-y rounded-md border bg-background p-2 text-sm" rows={5}
        value={respuesta} aria-invalid={excedida} aria-describedby={`consulta-limite-${c.id}`} disabled={busy} onChange={e=>setRespuesta(e.target.value)}
        placeholder="Indica la resolución o el dato que falta. Las tarifas se autorizan desde la cotización."/>
      <p id={`consulta-limite-${c.id}`} className={excedida?"text-sm text-destructive":"text-sm text-muted-foreground"}>
        {longitud.toLocaleString("es-MX")} / {RESOLUCION_CONSULTA_MAX.toLocaleString("es-MX")} caracteres.
        {excedida&&" Acorta el texto para poder guardarlo. El contenido pegado se conserva."}
      </p>
      <div className="flex flex-wrap gap-2">
        {c.estado!=="en_revision"&&<Button variant="outline" disabled={busy} onClick={()=>void guardar("en_revision")}>Tomar en revisión</Button>}
        <Button variant="outline" disabled={busy||longitud<3||excedida} onClick={()=>void guardar("requiere_informacion")}>Pedir información</Button>
        <Button disabled={busy||longitud<3||excedida} onClick={()=>void guardar("resuelta")}>Guardar resolución</Button>
      </div>
      <p className="text-xs text-muted-foreground">«Pedir información» registra los datos que faltan en la bandeja. «Guardar resolución» comprueba si se puede avisar al cliente por WhatsApp.</p>
    </div>}
  </article>;
}

export function ConsultasComerciales({consultas,busy,enviar,timezone,seleccion,abrir}:{
  seleccion:string|null; abrir:(id:string|null)=>void;
  consultas:ConsultaComercial[];busy:boolean;timezone:string;enviar:(cmd:Record<string,unknown>)=>Promise<boolean>;
}) {
  const [soloPendientes,setSoloPendientes]=useState(true);
  const [busqueda,setBusqueda]=useState("");
  const [borradores,setBorradores]=useState<Record<string,string>>({});
  const actual=consultas.find(c=>c.id===seleccion);
  if (seleccion) return <section className="space-y-3">
    <Button variant="outline" onClick={()=>abrir(null)}>Volver a consultas</Button>
    {actual ? <Consulta key={actual.id} consulta={actual} busy={busy} enviar={enviar} timezone={timezone}
      respuesta={borradores[actual.id]??""}
      setRespuesta={texto=>setBorradores(prev=>({...prev,[actual.id]:texto}))}/>
      : <p>La consulta ya no está disponible en esta bandeja.</p>}
  </section>;

  const pendientes=consultas.filter(requiereAccionConsulta);
  const termino=textoBusqueda(busqueda);
  const visibles=(soloPendientes?pendientes:consultas).filter(c=>
    textoBusqueda([c.id,c.cliente,c.proyecto,c.consulta,tipos[c.tipo]??c.tipo,estados[c.estado],
      c.presupuesto,c.respuesta,...(c.ampliaciones??[])].join(" ")).includes(termino));
  return <section aria-label="Consultas internas" className="space-y-3">
    <div className="grid items-center gap-2 sm:grid-cols-2">
      <Input className="h-11" type="search" aria-label="Buscar consulta" placeholder="Cliente, proyecto, folio o contenido"
        value={busqueda} onChange={e=>setBusqueda(e.target.value)}/>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="size-5" checked={soloPendientes} onChange={e=>setSoloPendientes(e.target.checked)} />
        Solo consultas que requieren acción ({pendientes.length})
      </label>
    </div>
    {visibles.length ? <div className="divide-y rounded-xl border bg-card">
      {visibles.map(c=><FilaComercial key={c.id} titulo={c.proyecto||tipos[c.tipo]||c.tipo}
        cliente={c.cliente||"Prospecto"} accion="Abrir consulta" abrir={()=>abrir(c.id)}
        referencia={new Date(c.actualizadaEn??c.creadaEn).toLocaleString("es-MX",{dateStyle:"short",timeStyle:"short",timeZone:timezone})}
        estado={<>
          <EtiquetaEstado tono={requiereAccionConsulta(c)?"ambar":"neutro"}>{estados[c.estado]}</EtiquetaEstado>
          {c.informacionNueva&&<EtiquetaEstado tono="azul">Información nueva</EtiquetaEstado>}
          {c.seguimientoSolicitado&&["bloqueado","fallido","incierto","failed"].includes(c.estadoAviso??"")&&
            <EtiquetaEstado tono="ambar">Revisar aviso</EtiquetaEstado>}
        </>}>
        <span className="line-clamp-2"><strong>{tipos[c.tipo]??c.tipo}</strong> · {c.ampliaciones?.at(-1)??c.consulta}</span>
      </FilaComercial>)}
    </div> : <p className="text-sm text-muted-foreground">{termino?"Sin coincidencias.":soloPendientes?
      "Aún no hay consultas que requieran acción.":"Aún no hay consultas internas."}</p>}
  </section>;
}
