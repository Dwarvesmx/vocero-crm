import { z } from "zod";
import { MetaApiError } from "@/lib/meta/client";
import { zernioFetch } from "@/server/zernio";

const respuesta = z.object({
  success: z.literal(true),
  data: z.object({ messageId: z.string().min(1) }),
});

const plantillas = z.object({ templates: z.array(z.object({
  name: z.string(), language: z.string(), status: z.string(), category: z.string(),
  components: z.array(z.object({ type: z.string(), text: z.string().optional(), buttons: z.array(z.unknown()).optional() })).optional(),
})) });

function parametrosCompatibles(componentes: z.infer<typeof plantillas>["templates"][number]["components"], cantidad: number) {
  if (!componentes) return false;
  const cuerpos = componentes.filter(c => c.type === "BODY");
  if (cuerpos.length !== 1 || componentes.some(c => c.type !== "BODY" && (
      !["HEADER", "FOOTER", "BUTTONS"].includes(c.type) ||
      (c.text ?? "").includes("{{") || JSON.stringify(c.buttons ?? []).includes("{{")))) return false;
  const variables = [...(cuerpos[0]?.text ?? "").matchAll(/\{\{([^{}]*)\}\}/g)].map(v => v[1]);
  return variables.length === cantidad && variables.every((valor, posicion) => valor === String(posicion + 1));
}

/** Una solicitud: solo el llamador puede decidir reintentar con la misma clave. */
type DestinoWhatsAppZernio = {
  token: string;
  cuentaAutorizada: string;
  conversationId: string;
  idempotencyKey: string;
};

export async function enviarTextoWhatsAppZernio(input: DestinoWhatsAppZernio & {
  texto: string; plantilla?: { nombre: string; idioma: string; parametros: string[] };
}): Promise<string> {
  return enviarWhatsAppZernio(input);
}

/** Adaptador de laboratorio. El worker comercial todavía solo entrega texto. */
export async function enviarNotaWhatsAppZernioDev(input: DestinoWhatsAppZernio & {
  attachmentUrl: string;
}): Promise<string> {
  if (process.env.NODE_ENV === "production" || process.env.ZERNIO_DEV_VOICE_OUTBOUND !== "true")
    throw new Error("Voz saliente disponible solo en laboratorio");
  return enviarNotaWhatsAppZernio(input);
}

export async function enviarNotaWhatsAppZernio(input: DestinoWhatsAppZernio & { attachmentUrl: string }): Promise<string> {
  const url = new URL(input.attachmentUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || !/\.ogg$/i.test(url.pathname))
    throw new Error("URL de nota de voz inválida");
  return enviarWhatsAppZernio({ ...input, texto: "", nota: url.href });
}

async function enviarWhatsAppZernio(input: DestinoWhatsAppZernio & {
  texto: string; plantilla?: { nombre: string; idioma: string; parametros: string[] }; nota?: string;
}): Promise<string> {
  if (!input.token || !input.cuentaAutorizada || !input.conversationId ||
      !(input.texto || input.nota) || !input.idempotencyKey) {
    throw new Error("Faltan datos obligatorios para enviar por Zernio");
  }
  let data: unknown;
  try {
    if (input.plantilla) {
      const query = new URLSearchParams({ accountId: input.cuentaAutorizada, status: "APPROVED",
        name: input.plantilla.nombre, language: input.plantilla.idioma });
      const lista = plantillas
        .safeParse(await zernioFetch(`/whatsapp/templates?${query}`, { token: input.token, method: "GET", timeoutMs: 8000 }));
      if (!lista.success || !lista.data.templates.some(t => t.name === input.plantilla!.nombre && t.language === input.plantilla!.idioma &&
          t.status === "APPROVED" && t.category === "UTILITY" && parametrosCompatibles(t.components, input.plantilla!.parametros.length)))
        throw new MetaApiError("Plantilla no disponible", { status: 422, type: "plantilla_pago_no_disponible" });
    }
    data = await zernioFetch(
      `/inbox/conversations/${encodeURIComponent(input.conversationId)}/messages`,
      { method: "POST", token: input.token, timeoutMs: 15000,
        headers: { "Idempotency-Key": input.idempotencyKey },
        body: { accountId: input.cuentaAutorizada, ...(input.plantilla ? {
          templateName: input.plantilla.nombre, templateLanguage: input.plantilla.idioma, templateParams: input.plantilla.parametros,
        } : input.nota ? { attachmentType: "audio", attachmentUrl: input.nota, voiceNote: true }
          : { message: input.texto }) } }
    );
  } catch (error) {
    const status = error instanceof MetaApiError ? error.status : 0;
    // El cuerpo de error del proveedor puede incluir datos de conversación.
    throw new MetaApiError("No se pudo enviar por Zernio", { status,
      type: error instanceof MetaApiError && error.type === "plantilla_pago_no_disponible" ? error.type : null });
  }
  const parsed = respuesta.safeParse(data);
  if (!parsed.success) throw new Error("Zernio no confirmó el identificador del mensaje");
  return parsed.data.data.messageId;
}

type HiloZernio = { organizationId: string; accountRef: string; threadRef: string };
const estadoConfirmacion = z.enum(["sent", "delivered", "read", "failed"]);
type EstadoConfirmacion = z.infer<typeof estadoConfirmacion>;
const paginaMensajes = z.object({
  messages: z.array(z.object({
    id: z.string(), accountId: z.string(), conversationId: z.string(), platform: z.string(),
    direction: z.string(), deliveryStatus: z.string().nullish(),
  })),
  pagination: z.object({ hasMore: z.boolean().optional(), nextCursor: z.string().nullish() }).optional(),
});

/** Una búsqueda por hilo para todos los IDs del lote. No asocia mensajes por texto. */
export async function consultarConfirmacionesZernio(hilo: HiloZernio, ids: string[], timeoutMs = 2500) {
  const pendientes = new Set(ids);
  const confirmaciones = new Map<string, EstadoConfirmacion>();
  if (!pendientes.size) return confirmaciones;

  const { obtenerZernioWhatsAppPorOrg } = await import("./whatsapp-credenciales");
  const cred = await obtenerZernioWhatsAppPorOrg(hilo.organizationId);
  if (!cred || cred.accountRef !== hilo.accountRef) return confirmaciones;

  const cursores = new Set<string>();
  let cursor: string | undefined;
  for (let pagina = 0; pagina < 3 && pendientes.size; pagina++) {
    const query = new URLSearchParams({ accountId: hilo.accountRef, sortOrder: "desc", limit: "100" });
    if (cursor) query.set("cursor", cursor);
    let respuesta: unknown;
    try {
      respuesta = await zernioFetch(`/inbox/conversations/${encodeURIComponent(hilo.threadRef)}/messages?${query}`,
        { token: cred.token, method: "GET", timeoutMs });
    } catch (error) {
      console.warn("No se pudo consultar el historial de Zernio", {
        pagina: pagina + 1, status: error instanceof MetaApiError ? error.status : undefined,
      });
      break;
    }
    const datos = paginaMensajes.safeParse(respuesta);
    if (!datos.success) {
      console.warn("Respuesta de historial de Zernio inválida", { pagina: pagina + 1 });
      break;
    }
    for (const id of pendientes) {
      const exactos = datos.data.messages.filter(m => m.id === id && m.accountId === hilo.accountRef &&
        m.conversationId === hilo.threadRef && m.platform === "whatsapp" && m.direction === "outgoing");
      if (!exactos.length) continue;
      pendientes.delete(id);
      if (exactos.length !== 1) continue;
      const estado = estadoConfirmacion.safeParse(exactos[0]?.deliveryStatus);
      if (estado.success) confirmaciones.set(id, estado.data);
    }
    const siguiente = datos.data.pagination?.nextCursor;
    if (!datos.data.pagination?.hasMore || !siguiente || cursores.has(siguiente)) break;
    cursores.add(siguiente);
    cursor = siguiente;
  }
  return confirmaciones;
}

export async function consultarConfirmacionDemoZernio(input: HiloZernio & { requestKey: string; messageId: string | null }) {
  if (!input.messageId) return null;
  const confirmaciones = await consultarConfirmacionesZernio(input, [input.messageId], 15000);
  const status = confirmaciones.get(input.messageId);
  return status ? { messageId: input.messageId, status } : null;
}
