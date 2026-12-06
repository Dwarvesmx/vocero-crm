"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

const estados = {
  pendiente:"Pendiente",en_revision:"En revisión",requiere_informacion:"Requiere información",
  resuelta:"Resolución emitida",comunicada:"Comunicada al cliente",
};
export type ConsultaComercial = {
  id:string;conversationId:string;cliente:string|null;proyecto:string;tipo:string;consulta:string;
  presupuesto:string|null;estado:keyof typeof estados;revision:number;responsable:string|null;
  creadaEn:string;actualizadaEn:string|null;respuesta:string|null;mensajeSalidaId:string|null;precioAutorizado:boolean;
  estadoAviso?:string|null;motivoAviso?:string|null;
};

const motivosAviso: Record<string,string> = {
  consentimiento_no_acreditado:"Falta autorización del cliente para el aviso",
  ventana_cerrada_sin_plantilla:"Ventana de WhatsApp cerrada y sin plantilla de resolución autorizada",
  atencion_humana:"La conversación está en atención humana",
  canal_no_disponible:"Canal de WhatsApp no disponible",
  ambito_no_comercial:"Conversación fuera del ámbito comercial",
  resolucion_ya_comunicada:"La resolución ya se comunicó en el hilo",
};

const fecha = (iso:string) => new Date(iso).toLocaleString("es-MX",{dateStyle:"medium",timeStyle:"short"});

function Consulta({consulta:c,busy,enviar}:{
  consulta:ConsultaComercial;busy:boolean;enviar:(cmd:Record<string,unknown>)=>Promise<boolean>;
}) {
  const [respuesta,setRespuesta]=useState("");
  const guardar=async(estado:"en_revision"|"requiere_informacion"|"resuelta") => {
    const guardada=await enviar({action:"consulta_resolver",conversationId:c.conversationId,consultaId:c.id,revision:c.revision,
      estado,...(estado!=="en_revision" && {respuesta:respuesta.trim()})});
    if(guardada && estado!=="en_revision") setRespuesta("");
  };
  return <article className="space-y-3 rounded-xl border bg-card p-4">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="font-semibold">{c.proyecto}</h2><p className="text-sm text-muted-foreground">{c.cliente||"Prospecto"} · {fecha(c.creadaEn)}</p></div>
      <span className="rounded-md border px-2 py-1 text-xs">{estados[c.estado]}</span>
    </header>
    <p className="text-sm">{c.consulta}</p>
    {c.presupuesto&&<p className="text-sm">Presupuesto declarado · {c.presupuesto}</p>}
    {c.precioAutorizado&&<p className="text-sm font-medium">Precio autorizado en la cotización vinculada</p>}
    {c.responsable&&<p className="text-sm text-muted-foreground">Responsable · {c.responsable}{c.actualizadaEn&&` · ${fecha(c.actualizadaEn)}`}</p>}
    {c.respuesta&&<p className="whitespace-pre-wrap border-t pt-2 text-sm">{c.respuesta}</p>}
    {c.estadoAviso&&<p className="text-sm text-muted-foreground">
      {c.estadoAviso==="delivered"||c.estadoAviso==="read" ? "Aviso entregado" :
       c.estadoAviso==="sent" ? "Aviso enviado, entrega pendiente" :
       c.estadoAviso==="incierto" ? "Envío incierto. Confirma en el canal antes de reenviar." :
       c.motivoAviso ? (motivosAviso[c.motivoAviso]??"No se pudo confirmar el aviso") :
       "Aviso pendiente de confirmación"}
      {c.motivoAviso&&c.estado!=="comunicada"&&" · Revisa el hilo en la bandeja para continuar."}
    </p>}
    {c.estado!=="resuelta"&&c.estado!=="comunicada"&&<div className="space-y-2">
      <label className="block text-sm font-medium" htmlFor={`consulta-${c.id}`}>Respuesta para el prospecto</label>
      <textarea id={`consulta-${c.id}`} className="w-full rounded-md border bg-background p-2 text-sm" rows={3}
        value={respuesta} maxLength={600} disabled={busy} onChange={e=>setRespuesta(e.target.value)}
        placeholder="Indica la resolución o el dato que falta. Las tarifas se autorizan desde la cotización."/>
      <div className="flex flex-wrap gap-2">
        {c.estado!=="en_revision"&&<Button variant="outline" disabled={busy} onClick={()=>void guardar("en_revision")}>Tomar en revisión</Button>}
        <Button variant="outline" disabled={busy||respuesta.trim().length<3} onClick={()=>void guardar("requiere_informacion")}>Pedir información</Button>
        <Button disabled={busy||respuesta.trim().length<3} onClick={()=>void guardar("resuelta")}>Guardar resolución</Button>
      </div>
    </div>}
  </article>;
}

export function ConsultasComerciales({consultas,busy,enviar}:{
  consultas:ConsultaComercial[];busy:boolean;enviar:(cmd:Record<string,unknown>)=>Promise<boolean>;
}) {
  return <section aria-label="Consultas internas" className="space-y-3">
    {consultas.length ? consultas.map(c=><Consulta key={c.id} consulta={c} busy={busy} enviar={enviar}/>) :
      <p className="text-sm text-muted-foreground">Aún no hay consultas internas.</p>}
  </section>;
}
