import { LEASE_MS } from "@/server/webhooks/eventos";
import {getSql} from "@/lib/db";
import {applyStatusUpdate} from "@/server/inbox/status";
import { ingestInboundMessage } from "@/server/inbox/ingest";
import { obtenerZernioWhatsAppPorCuenta } from "@/server/zernio/whatsapp-credenciales";
import { normalizarEntranteWhatsAppZernio, permiteDespachoWhatsAppZernio, type EventoWhatsAppZernio } from "@/server/zernio/whatsapp-evento";
import { procesarSalienteWhatsAppZernio } from "@/server/zernio/whatsapp-saliente";
import { resolverIngresoComercialWhatsApp } from "@/server/demo-center/infra/whatsapp-selector";
import { ZERNIO_BASE } from "@/server/zernio";
import { MAX_COMPROBANTE, mimeComprobante } from "@/server/comercial/spei";
import { alcanceCobro, cobrosGenerales, organizacionMetodosPago } from "@/server/comercial/metodos-pago";
import { validarDocumento } from "@/server/kb/extract";
import { limiteAdjuntoComercial, LIMITE_DOCUMENTO_COMERCIAL } from "./whatsapp-limites";


async function descargarAdjunto(token: string, cuenta: string, mediaId: string, limite: number) {
  const query = new URLSearchParams({ accountId: cuenta });
  // La transferencia de documentos puede continuar mientras reciba datos.
  // Conserva un margen dentro del lease para persistir y cerrar el evento.
  const silencio = 8000;
  const control = new AbortController();
  let idle = setTimeout(() => control.abort(), silencio);
  const renovar = () => { clearTimeout(idle); idle = setTimeout(() => control.abort(), silencio); };
  const total = setTimeout(() => control.abort(), LEASE_MS - silencio);
  try {
    const r = await fetch(`${ZERNIO_BASE}/whatsapp/media/${encodeURIComponent(mediaId)}?${query}`, {
      headers: { Authorization: "Bearer " + token }, redirect: "error", signal: control.signal, cache: "no-store",
    });
    if (r.status === 429 || r.status >= 500) throw new Error("Descarga de Zernio temporalmente no disponible");
    if (!r.ok || !r.body) return null;
    if (Number(r.headers.get("Content-Length")) > limite) {
      await r.body.cancel();
      return "tamano" as const;
    }
    const reader = r.body.getReader();
    const partes: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        renovar();
        bytes += value.length;
        if (bytes > limite) { await reader.cancel(); return "tamano" as const; }
        partes.push(value);
      }
    } finally { reader.releaseLock(); }
    return { archivo: Buffer.concat(partes, bytes), mime: r.headers.get("Content-Type")?.split(";")[0]?.trim() ?? "" };
  } finally {
    clearTimeout(idle);
    clearTimeout(total);
  }
}

const ADJUNTO_NO_DISPONIBLE = "[Adjunto no disponible]";

function identificarAdjunto(archivo: Buffer, mime: string, tipo: string, nombre: string | null) {
  if (!archivo.length) return null;
  const firma = mimeComprobante(archivo);
  if (tipo === "image" && (firma === "image/jpeg" || firma === "image/png"))
    return { kind: "image" as const, mimeType: firma };
  if (tipo === "audio") {
    const cabecera = archivo.subarray(0, 12);
    const ogg = cabecera.toString("ascii", 0, 4) === "OggS" && archivo.subarray(0, 64).includes("OpusHead");
    const mp3 = mime === "audio/mpeg" && (cabecera.toString("ascii", 0, 3) === "ID3" ||
      (cabecera[0] === 0xff && ((cabecera[1] ?? 0) & 0xe0) === 0xe0));
    const mp4 = mime === "audio/mp4" && cabecera.toString("ascii", 4, 8) === "ftyp";
    const aac = mime === "audio/aac" && cabecera[0] === 0xff && ((cabecera[1] ?? 0) & 0xf6) === 0xf0;
    const amr = mime === "audio/amr" && cabecera.toString("ascii").startsWith("#!AMR");
    if (ogg || mp3 || mp4 || aac || amr)
      return { kind: "audio" as const, mimeType: ogg ? "audio/ogg" : mime };
    return null;
  }
  if (tipo !== "document" && tipo !== "file") return null;
  if (firma === "image/jpeg" || firma === "image/png") return { kind: "document" as const, mimeType: firma };
  if (firma === "application/pdf") return { kind: "document" as const, mimeType: firma };
  const ext = nombre?.split(".").pop()?.toLowerCase();
  try {
    if (ext === "docx") {
      const validado = validarDocumento(nombre!, mime, archivo, LIMITE_DOCUMENTO_COMERCIAL);
      return { kind: "document" as const, mimeType: validado.mime };
    }
    if (ext === "xlsx" && archivo.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4])))
      return { kind: "document" as const, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    if (ext === "txt" || ext === "csv") {
      const texto = new TextDecoder("utf-8", { fatal: true }).decode(archivo);
      if (!texto.trim() || texto.includes("\0")) return null;
      return { kind: "document" as const, mimeType: ext === "csv" ? "text/csv" : "text/plain" };
    }
  } catch {
    return null;
  }
  return null;
}

/** El worker solo recibe eventos autenticados y guardados por la ruta. */
export async function procesarEntranteWhatsAppZernio(payload: unknown): Promise<void> {
  const evento = payload as EventoWhatsAppZernio;
  const accountRef = evento.account.accountId ?? evento.account.id;
  if (!accountRef) throw new Error("Falta la cuenta de Zernio");
  const cred = await obtenerZernioWhatsAppPorCuenta(accountRef);
  if (!cred) throw new Error("Conexión de WhatsApp no disponible");
  if(['message.delivered','message.read','message.failed'].includes(evento.event)){
    const [known]=await getSql()`select m.id from message m join conversation c on c.id=m.conversation_id and c.organization_id=m.organization_id
     where m.organization_id=${cred.organizationId} and m.wa_message_id=${evento.message.platformMessageId} and m.direction='out' and c.channel_thread_ref=${evento.conversation.id}`;
    if(!known)throw new Error('Confirmación aún no correlacionada');
    await applyStatusUpdate(cred.organizationId,{id:evento.message.platformMessageId,status:evento.event.split('.')[1] as 'delivered'|'read'|'failed',timestamp:String(Math.floor(Date.parse(evento.statusAt!)/1000))});
    return;
  }
  if (evento.event === "message.sent") {
    if (evento.message.source === "whatsapp_business_app" &&
        (await resolverIngresoComercialWhatsApp(cred.organizationId, accountRef, evento)).blocked) return;
    await procesarSalienteWhatsAppZernio(cred.organizationId, evento);
    return;
  }
  const entrada = normalizarEntranteWhatsAppZernio(evento);
  if (!entrada) throw new Error("Mensaje de WhatsApp no soportado");
  const comercial = await resolverIngresoComercialWhatsApp(cred.organizationId, accountRef, evento);
  if (comercial.blocked) return;
  const multimedia = process.env.ZERNIO_NEA_MEDIA_ENABLED === "true";
  const candidato = evento.message.attachments?.find(a =>
    a.type === "image" || a.type === "document" || (multimedia && (a.type === "file" || a.type === "audio")));
  const mediaId = candidato?.payload?.id;
  const compatibleRecibo = candidato?.type === "image" || candidato?.type === "document" || candidato?.type === "file";
  const hilos = compatibleRecibo && organizacionMetodosPago() === cred.organizationId ? await getSql()`
    select c.id from conversation c where c.organization_id=${cred.organizationId}
      and c.channel='whatsapp' and c.channel_thread_ref=${entrada.threadRef} and not c.is_test
      and (not ${cobrosGenerales(cred.organizationId)} or exists(select 1 from comercial_cotizacion q
        join comercial_pedido p on p.organization_id=q.organization_id and p.cotizacion_id=q.id
        join comercial_cobro_spei s on s.organization_id=p.organization_id and s.pedido_id=p.id
        where q.organization_id=c.organization_id and q.conversation_id=c.id and q.contact_id=c.contact_id))
    limit 2` : [];
  const hiloAutorizado = hilos.length === 1 && alcanceCobro(cred.organizationId, hilos[0]!.id);
  const nombre = multimedia ? candidato?.payload?.filename?.replace(/[\\/\x00-\x1f]/g, "_") ?? null : null;
  const limite = multimedia && candidato?.type ? limiteAdjuntoComercial(candidato.type) : 0;
  const resultado = (multimedia || hiloAutorizado) && mediaId && /^[A-Za-z0-9_-]+$/.test(mediaId)
    ? await descargarAdjunto(cred.token, accountRef, mediaId, Math.max(limite, hiloAutorizado ? MAX_COMPROBANTE : 0)) : null;
  const archivo = resultado === "tamano" ? null : resultado;
  const mimeRecibo = hiloAutorizado && archivo && archivo.archivo.length <= MAX_COMPROBANTE
    ? mimeComprobante(archivo.archivo) : null;
  const limiteReal = limite;
  const excedido = resultado === "tamano" || Boolean(archivo && archivo.archivo.length > limiteReal);
  const formato = mimeRecibo
    ? { kind: mimeRecibo === "application/pdf" ? "document" as const : "image" as const, mimeType: mimeRecibo }
    : multimedia && archivo && !excedido && candidato?.type
      ? identificarAdjunto(archivo.archivo, archivo.mime, candidato.type, nombre) : null;
  const adjunto = archivo && formato ? { archivo: archivo.archivo, ...formato } : null;
  const texto = multimedia && entrada.text?.trim().toLowerCase() === "[unsupported message]" ? null : entrada.text;
  const caption = (multimedia ? candidato?.payload?.caption : null) ?? texto;
  const rechazo = hiloAutorizado && !multimedia ? ADJUNTO_NO_DISPONIBLE :
    excedido ? `[Adjunto supera el límite de ${(limiteReal || MAX_COMPROBANTE) / 1_000_000} MB]` :
    archivo ? "[Formato de adjunto no admitido]" : ADJUNTO_NO_DISPONIBLE;
  if (!entrada.text && !hiloAutorizado && !multimedia) throw new Error("Mensaje de WhatsApp no soportado");
  await ingestInboundMessage({
    organizationId: cred.organizationId, identity: comercial.phone
      ? { ...entrada.identity, identity: comercial.phone, phone: comercial.phone, waUserId: null }
      : entrada.identity,
    waMessageId: entrada.waMessageId, type: adjunto?.kind ?? "text",
    text: !adjunto && (candidato || !caption) ? (caption ? `${rechazo}\n${caption}` : rechazo) : caption,
    ...(adjunto && { media: { ...adjunto, waMediaId: null, fileName: nombre, caption,
      payload: mimeRecibo ? { comprobanteZernio: true } : { multimediaZernio: true },
      fetchStatus: "available" as const } }),
    timestamp: entrada.timestamp, threadRef: entrada.threadRef,
    // Esta etapa solo habilita atención manual; Nea se integra después.
    omitirDespacho: true, conservarOrden: true,
    despachoTransaccional: process.env.ZERNIO_NEA_DISPATCH_ENABLED === "true" && permiteDespachoWhatsAppZernio(evento),
  });
}
