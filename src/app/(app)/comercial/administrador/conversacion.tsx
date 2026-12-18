"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { ArrowDown, LoaderCircle, Send } from "lucide-react";
import Link from "next/link";
import { conversar } from "./acciones";

export type TurnoVisible = { id: string; pregunta: string; respuesta: string; modo: string };

function TextoRespuesta({ texto }: { texto: string }) {
  return <div className="space-y-2 break-words [overflow-wrap:anywhere]">
    {texto.trim().split(/\n[ \t]*\n/u).map((bloque, i) => {
      const lineas = bloque.split("\n");
      const punto = /^\s*[-*•]\s+/u;
      const primero = lineas.findIndex(linea => punto.test(linea));
      if (primero<0 || !lineas.slice(primero).every(linea=>punto.test(linea))) {
        return <p key={i} className="whitespace-pre-wrap">{bloque}</p>;
      }
      return <div key={i} className="space-y-1">
        {primero>0 && <p className="whitespace-pre-wrap">{lineas.slice(0,primero).join("\n")}</p>}
        <ul className="list-disc space-y-0.5 pl-5">
          {lineas.slice(primero).map((linea,n)=><li key={n}>{linea.replace(punto,"")}</li>)}
        </ul>
      </div>;
    })}
  </div>;
}

export function ConversacionAdmin({ turnos, nonce, contacto, paginaAnterior, vistaReciente }: {
  turnos: TurnoVisible[]; nonce: string; contacto?: string; paginaAnterior?: string; vistaReciente?: string;
}) {
  const [estado, accion, pendiente] = useActionState(conversar, { error: "" });
  const lectura = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [mensaje,setMensaje] = useState("");
  const ultimo = turnos.at(-1)?.id;
  useEffect(() => {
    const panel = lectura.current;
    if (panel && !vistaReciente) {
      panel.scrollTop = panel.scrollHeight;
      setMensaje("");
    }
  }, [ultimo, vistaReciente]);
  useEffect(() => {
    const campo = editor.current;
    const contenedor = campo?.closest<HTMLElement>("[data-admin-scroll]");
    const visor = window.visualViewport;
    if (!campo || !contenedor || !visor) return;
    const ajustar = () => {
      const teclado = document.activeElement === campo && visor.scale === 1 && window.innerHeight - visor.height > 80;
      contenedor.style.maxHeight = teclado
        ? `${Math.max(0, visor.height + visor.offsetTop - contenedor.getBoundingClientRect().top)}px` : "";
      if (teclado) campo.scrollIntoView({ block: "nearest" });
    };
    visor.addEventListener("resize", ajustar);
    campo.addEventListener("blur", ajustar);
    return () => {
      visor.removeEventListener("resize", ajustar);
      campo.removeEventListener("blur", ajustar);
      contenedor.style.maxHeight = "";
    };
  }, []);
  return <section className="flex min-h-[19rem] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card" aria-labelledby="titulo-conversacion">
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
      <h2 id="titulo-conversacion" className="font-semibold">Conversación</h2>
      {vistaReciente ? <Link href={vistaReciente} className="text-sm underline">Volver a recientes</Link> :
        <button type="button" onClick={() => lectura.current?.scrollTo({ top: lectura.current.scrollHeight })}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowDown size={15} aria-hidden="true" /> Ir al final
        </button>}
    </header>
    <div ref={lectura} role="region" aria-label="Historial de conversación" tabIndex={0}
      className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5">
      {paginaAnterior && <Link href={paginaAnterior} className="block text-center text-sm underline">Ver turnos anteriores</Link>}
      {!turnos.length && <p className="mx-auto max-w-xl rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
        Pregunta qué requiere atención hoy o pide ayuda para preparar una respuesta.
      </p>}
      <ol className="mx-auto max-w-3xl space-y-4 text-sm">
        {turnos.map(t => <li key={t.id} className="space-y-2">
          <div className="ml-auto w-fit max-w-[90%] rounded-xl bg-accent px-3 py-2.5">
            <p className="mb-1 text-xs font-semibold">Tú</p><TextoRespuesta texto={t.pregunta} />
          </div>
          <div className="max-w-[96%] rounded-xl border bg-background px-3 py-3">
            <p className="mb-2 text-xs font-semibold">{t.modo === "modelo" ? "Lukas · respuesta del modelo" : "Resumen de Vocero · sin modelo"}</p>
            <TextoRespuesta texto={t.respuesta} />
          </div>
        </li>)}
      </ol>
    </div>
    {!vistaReciente && <form action={accion} className="shrink-0 space-y-2 border-t bg-background px-3 py-2 sm:px-4">
      <input name="nonce" type="hidden" value={nonce} />
      <input name="contacto" type="hidden" value={contacto ?? ""} />
      <textarea ref={editor} name="mensaje" value={mensaje} onChange={e=>setMensaje(e.target.value)} readOnly={pendiente} aria-label="Mensaje para Lukas Administrador" placeholder="¿Qué quieres revisar o preparar?"
        required maxLength={4000} rows={2} className="block min-h-12 w-full min-w-0 resize-y rounded-md border bg-background px-3 py-2 text-base" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-xs sm:text-sm">
          <input name="personal" type="checkbox" /> Incluir notas y tareas personales
        </label>
        <button type="submit" disabled={pendiente} className="inline-flex min-h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-60">
          {pendiente ? <LoaderCircle size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <Send size={15} aria-hidden="true" />}
          {pendiente ? "Procesando…" : "Consultar"}
        </button>
      </div>
      {pendiente && <p role="status" className="sr-only">Vocero está procesando tu consulta.</p>}
      {estado.error && <p role="alert" className="text-sm text-destructive">{estado.error}</p>}
    </form>}
  </section>;
}
