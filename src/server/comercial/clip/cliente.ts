import { z } from "zod";
import { ComercialError, enlaceSeguro } from "../contracts";
import { centavosAMxn, mxnACentavos } from "@/lib/mxn";

export const clipUuid = z.string().uuid().transform(id => id.toLowerCase());
const fecha = z.string().datetime({ offset: true });
const recibo = z.string().regex(/^[a-z0-9_-]{1,64}$/i);
const monto = z.union([z.number(), z.string().max(20)]).transform((valor, ctx) => {
  try { return mxnACentavos(String(valor)); }
  catch { ctx.addIssue({ code: "custom", message: "Importe Clip inválido" }); return z.NEVER; }
});
const identificacion = z.object({
  payment_request_id: clipUuid,
  payment_request_url: z.string().max(2048),
  expires_at: fecha,
});
const consulta = identificacion.extend({
  amount: monto,
  currency: z.literal("MXN"),
  status: z.enum(["CHECKOUT_CREATED", "CHECKOUT_PENDING", "CHECKOUT_COMPLETED", "CHECKOUT_CANCELLED", "CHECKOUT_EXPIRED"]),
  metadata: z.object({ external_reference: z.string().max(36) }),
  webhook_url: z.string().optional(),
  modified_at: fecha,
  receipt_no: recibo.nullish(),
  transaction_id: clipUuid.nullish(),
  payment_type: z.enum(["CARD", "CASH"]).nullish().catch(null),
});
const pago = z.object({
  id: clipUuid, receipt_no: recibo, currency: z.literal("MXN"), amount: monto,
  payment_method: z.object({ type: z.string() }).nullish(),
  status: z.string(),
  status_detail: z.object({ code: z.string() }).nullish(),
});
const reembolso = z.object({
  id: clipUuid, status: z.enum(["approved", "declined"]),
  amount: monto, currency: z.literal("MXN"),
  reference: z.object({ type: z.enum(["payment", "receipt"]), id: z.string().max(64) }),
});
const avisoActual = z.object({
  id: clipUuid,
  api_version: z.literal("1.0"),
  payment_request_id: clipUuid,
  transaction_id: clipUuid.nullish(),
  attempts: z.number().int().positive(),
  sent_date: fecha,
}).and(z.discriminatedUnion("resource", [
  z.object({ resource: z.literal("CHECKOUT"), resource_status: z.enum(["CREATED", "CANCELED", "EXPIRED", "PENDING", "COMPLETED"]) }),
  z.object({ resource: z.literal("REFUND"), resource_status: z.enum(["CREATED", "APPROVED", "DECLINED"]) }),
]));
export const avisoClip = z.union([avisoActual, z.object({
  id: clipUuid, origin: z.literal("checkout-api"), event_type: z.enum(["INSERT", "UPDATE"]),
})]);

const metodo = z.enum(["debit", "credit", "cash"]);
export function metodosClipVerificados() {
  const metodos = z.array(metodo).nonempty().safeParse(process.env.CLIP_CHECKOUT_METODOS_VERIFICADOS?.split(",").map(m => m.trim()));
  return metodos.success ? [...new Set(metodos.data)] : [];
}
export function organizacionClip() {
  return process.env.COMERCIAL_V1_ENABLED === "true" && process.env.CLIP_CHECKOUT_ENABLED === "true"
    ? process.env.CLIP_CHECKOUT_ORG_ID || null : null;
}
export function pilotoClip() {
  const conversacion = process.env.CLIP_CHECKOUT_PILOT_CONVERSATION_ID?.trim();
  const pedido = clipUuid.safeParse(process.env.CLIP_CHECKOUT_PILOT_ORDER_ID?.trim());
  return conversacion && pedido.success ? { conversacion, pedido: pedido.data } : null;
}
export function configClip() {
  const org = organizacionClip();
  if (!org) throw new ComercialError("clip_no_disponible", 404);
  const key = process.env.CLIP_CHECKOUT_API_KEY?.trim();
  const secret = process.env.CLIP_CHECKOUT_SECRET_KEY?.trim();
  const metodos = metodosClipVerificados();
  let base: string | undefined;
  try { base = new URL(enlaceSeguro(process.env.APP_BASE_URL ?? "")).origin; } catch { /* configuración incompleta */ }
  if (!key || !secret || !metodos.length || !base) throw new ComercialError("clip_configuracion_incompleta", 503);
  return { org, base, metodos, authorization: "Basic " + Buffer.from(key + ":" + secret).toString("base64") };
}
type Config = ReturnType<typeof configClip>;
export type AvisoClip = z.infer<typeof avisoClip>;
export type ConsultaClip = z.infer<typeof consulta>;

export function webhookClip(config: Config, intento: string) {
  return config.base + "/api/webhooks/clip?intento=" + intento;
}

export function urlClip(url: string) {
  const segura = enlaceSeguro(url);
  const host = new URL(segura).hostname;
  if (!["pago.clip.mx", "pago.payclip.com", "dev-pago.payclip.com"].includes(host)) throw new ComercialError("clip_enlace_invalido", 503);
  return segura;
}

export function clienteClip(config: Config, enviar: typeof fetch = fetch) {
  async function pedir<T>(path: string, schema: z.ZodType<T>, body?: object) {
    try {
      const response = await enviar("https://api.payclip.com" + path, {
        method: body ? "POST" : "GET", cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: { Authorization: config.authorization, Accept: "application/json", ...(body && { "Content-Type": "application/json" }) },
        ...(body && { body: JSON.stringify(body) }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        const rechazo = body && [400, 401, 403, 412].includes(response.status);
        throw new ComercialError(rechazo ? "clip_creacion_rechazada" : "clip_consulta_no_disponible", 503);
      }
      const dato = schema.safeParse(await response.json());
      if (!dato.success) throw new ComercialError("clip_respuesta_invalida", 503);
      return dato.data;
    } catch (error) {
      if (error instanceof ComercialError) throw error;
      throw new ComercialError("clip_consulta_no_disponible", 503);
    }
  }
  return {
    crear(pedido: string, intento: string, importe: number) {
      const retorno = config.base + "/clip/retorno";
      return pedir("/v2/checkout", identificacion, {
        amount: Number(centavosAMxn(importe)), currency: "MXN",
        purchase_description: "Servicios ModoNext",
        metadata: { external_reference: pedido },
        redirection_url: { success: retorno, error: retorno, default: retorno },
        webhook_url: webhookClip(config, intento),
        override_settings: { tip_enabled: false },
        custom_payment_options: { payment_method_types: config.metodos },
      });
    },
    consultar(id: string) { return pedir("/v2/checkout/" + clipUuid.parse(id), consulta); },
    pago(id: string) { return pedir("/payments/" + clipUuid.parse(id), pago); },
    reembolso(id: string) { return pedir("/refunds/" + clipUuid.parse(id), reembolso); },
  };
}
