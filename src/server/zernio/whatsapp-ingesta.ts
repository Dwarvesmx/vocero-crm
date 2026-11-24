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


async function descargarComprobante(token: string, cuenta: string, mediaId: string) {
  const query = new URLSearchParams({ accountId: cuenta });
  const r = await fetch(`${ZERNIO_BASE}/whatsapp/media/${encodeURIComponent(mediaId)}?${query}`, {
    headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(8000), cache: "no-store",
  });
  if (r.status === 429 || r.status >= 500) throw new Error("Descarga de Zernio temporalmente no disponible");
  if (!r.ok || !r.body) return null;
  const reader = r.body.getReader();
  const partes: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_COMPROBANTE) { await reader.cancel(); return null; }
      partes.push(value);
    }
  } finally { reader.releaseLock(); }
  const archivo = Buffer.concat(partes);
  const mimeType = mimeComprobante(archivo);
  return mimeType ? { archivo, mimeType } : null;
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
  const candidato = evento.message.attachments?.find(a => a.type === "image" || a.type === "document");
  const mediaId = candidato?.payload?.id;
  const hilos = candidato && organizacionMetodosPago() === cred.organizationId ? await getSql()`
    select c.id from conversation c where c.organization_id=${cred.organizationId}
      and c.channel='whatsapp' and c.channel_thread_ref=${entrada.threadRef} and not c.is_test
      and (not ${cobrosGenerales(cred.organizationId)} or exists(select 1 from comercial_cotizacion q
        join comercial_pedido p on p.organization_id=q.organization_id and p.cotizacion_id=q.id
        join comercial_cobro_spei s on s.organization_id=p.organization_id and s.pedido_id=p.id
        where q.organization_id=c.organization_id and q.conversation_id=c.id and q.contact_id=c.contact_id))
    limit 2` : [];
  const hiloAutorizado = hilos.length === 1 && alcanceCobro(cred.organizationId, hilos[0]!.id);
  const adjunto = hiloAutorizado && mediaId && /^[A-Za-z0-9_-]+$/.test(mediaId)
    ? await descargarComprobante(cred.token, accountRef, mediaId) : null;
  if (!entrada.text && !hiloAutorizado) throw new Error("Mensaje de WhatsApp no soportado");
  const kind = adjunto?.mimeType === "application/pdf" ? "document" : "image";
  await ingestInboundMessage({
    organizationId: cred.organizationId, identity: comercial.phone
      ? { ...entrada.identity, identity: comercial.phone, phone: comercial.phone, waUserId: null }
      : entrada.identity,
    waMessageId: entrada.waMessageId, type: adjunto ? kind : "text",
    text: entrada.text ?? (!adjunto ? "[Adjunto no disponible]" : null),
    ...(adjunto && { media: { kind, ...adjunto, waMediaId: null, fileName: null, caption: entrada.text,
      payload: { comprobanteZernio: true }, fetchStatus: "available" as const } }),
    timestamp: entrada.timestamp, threadRef: entrada.threadRef,
    // Esta etapa solo habilita atención manual; Nea se integra después.
    omitirDespacho: true, conservarOrden: true,
    despachoTransaccional: process.env.ZERNIO_NEA_DISPATCH_ENABLED === "true" && permiteDespachoWhatsAppZernio(evento),
  });
}
