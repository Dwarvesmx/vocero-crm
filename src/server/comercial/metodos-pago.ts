import { configClip, pilotoClip } from "./clip/cliente";
import type { MetodoCobro, Snapshot } from "./contracts";
import type { TransactionSql } from "postgres";
import { mencionaPedido } from "./aceptacion";

export function organizacionMetodosPago() {
  return process.env.COMERCIAL_V1_ENABLED === "true" && process.env.COMERCIAL_METODOS_PAGO_ENABLED === "true"
    ? process.env.CLIP_CHECKOUT_ORG_ID || null : null;
}

export function cobrosGenerales(org: string) {
  return process.env.COMERCIAL_COBROS_ALCANCE === "organizacion" &&
    process.env.CLIP_CHECKOUT_ORG_ID === org && process.env.COMERCIAL_BOT_ORG_ID === org;
}

export function alcanceCobro(org: string, conversacion: string, pedido?: string) {
  if (cobrosGenerales(org)) return true;
  if (process.env.COMERCIAL_COBROS_ALCANCE === "organizacion") return false;
  const piloto = pilotoClip();
  return piloto?.conversacion === conversacion && (pedido === undefined || piloto.pedido === pedido);
}

export async function identificaPedido(sql: TransactionSql, org: string, conversacion: string, pedido: string, texto: string, soloSpei = false) {
  const propuestas = await sql<{ id: string | null; cotizacion_id: string; referencia: string | null; snapshot: Snapshot }[]>`
    select p.id,q.id as cotizacion_id,s.referencia,v.snapshot from comercial_cotizacion q
    left join comercial_pedido p on q.organization_id=p.organization_id and q.id=p.cotizacion_id
    join comercial_version v on v.organization_id=q.organization_id and v.cotizacion_id=q.id and v.version=coalesce(p.version,q.version)
    left join comercial_cobro_spei s on s.organization_id=p.organization_id and s.pedido_id=p.id
    where q.organization_id=${org} and q.conversation_id=${conversacion}`;
  const folioCitado = texto.match(/\bfolio\s+([a-f0-9]{6}(?:[a-f0-9]{2})?)\b/i)?.[1]?.toLowerCase();
  const folios = propuestas.filter(p => mencionaPedido(texto, [p.referencia, p.cotizacion_id]) ||
    (folioCitado && p.cotizacion_id.toLowerCase().startsWith(folioCitado)));
  if (folios.length || folioCitado || /\b(?:MN[a-f0-9]{16}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\b/i.test(texto))
    return folios.length === 1 && folios[0]?.id === pedido && (!soloSpei || Boolean(folios[0].referencia));
  const mencionados = propuestas.filter(p => mencionaPedido(texto, [
    p.snapshot.especial, ...p.snapshot.conceptos.map(c => c.producto.nombre),
  ]));
  const seleccion = mencionados.length ? mencionados : propuestas.filter(p => p.id);
  return seleccion.length === 1 && seleccion[0]?.id === pedido && (!soloSpei || Boolean(seleccion[0].referencia));
}

export function metodosPagoAutorizados(org: string, conversacion: string, pedido: string) {
  return organizacionMetodosPago() === org && alcanceCobro(org, conversacion, pedido);
}

export function cuentaSpei() {
  if (process.env.COMERCIAL_SPEI_BBVA_ENABLED !== "true") return null;
  const beneficiario = process.env.COMERCIAL_SPEI_BBVA_BENEFICIARIO?.trim();
  const clabe = process.env.COMERCIAL_SPEI_BBVA_CLABE?.trim();
  const instrucciones = process.env.COMERCIAL_SPEI_BBVA_INSTRUCCIONES?.trim();
  if (!beneficiario || beneficiario.length > 150 || /[\r\n]/.test(beneficiario) ||
      !instrucciones || instrucciones.length > 600 || !clabe || !/^012\d{15}$/.test(clabe)) return null;
  const suma = [...clabe.slice(0, -1)].reduce((total, digito, indice) =>
    total + Number(digito) * [3, 7, 1][indice % 3]! % 10, 0);
  if ((10 - suma % 10) % 10 !== Number(clabe.at(-1))) return null;
  return { beneficiario, clabe, instrucciones };
}

export function importeDefinitivo(snapshot: Partial<Snapshot> | null): number | null {
  const importe = snapshot?.unico;
  return snapshot?.moneda === "MXN" && typeof importe === "number" && Number.isSafeInteger(importe) &&
    importe >= 100 && importe <= 100_000_000 && typeof snapshot.condiciones === "string" &&
    snapshot.condiciones.trim() && !snapshot.pendientes?.some(p => p.estado === "pendiente") ? importe : null;
}

export function metodosPagoDisponibles(): MetodoCobro[] {
  const disponibles: MetodoCobro[] = [];
  if (process.env.ZERNIO_WHATSAPP_ENABLED !== "true") return disponibles;
  try {
    const { metodos } = configClip();
    if (metodos.includes("credit") || metodos.includes("debit")) disponibles.push("tarjeta");
    if (metodos.includes("cash")) disponibles.push("oxxo");
  } catch { /* Una cuenta Clip incompleta no autoriza ofertas. */ }
  if (cuentaSpei()) disponibles.push("spei");
  return disponibles;
}

// Debe coincidir con Nea. Esta comprobación se hace sobre el mensaje persistido.
const textoNormal = (texto: string | null) => (texto ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const opcionesReconocidas: Record<MetodoCobro, string> = {
  tarjeta: "tarjeta(?: de (?:debito|credito))?|debito|credito",
  oxxo: "efectivo(?: en oxxo)?|oxxo",
  spei: "transferencia(?: bancaria| spei)?|spei",
};
const eleccion = "(?:prefiero|elijo|quiero pagar|pago|pagare|voy a pagar)\\s+(?:(?:con|en|por|mediante)\\s+)?";

export function preferenciaPago(texto: string | null, exacta = false): MetodoCobro | null {
  const normal = textoNormal(texto);
  if (/[?¿]|\b(?:no|o|sin|quizas?|puedo|pueden)\b/.test(normal)) return null;
  const metodos = Object.entries(opcionesReconocidas) as [MetodoCobro, string][];
  const candidatos = metodos.filter(([, patron]) => new RegExp(`\\b(?:${patron})\\b`).test(normal));
  if (candidatos.length !== 1) return null;
  const [metodo, patron] = candidatos[0]!;
  const verbo = `${eleccion}(?:${patron})`;
  const accion = exacta ? `^${verbo}[.!]?$` : `\\b${verbo}\\b`;
  return new RegExp(`^(?:(?:con|en|por) )?(?:${patron})[.!]?$|${accion}`).test(normal) ? metodo : null;
}

export function aceptacionConPreferencia(texto: string): string {
  const normal = textoNormal(texto);
  const partes = normal.match(new RegExp(`^(.+?)(?:\\s+y\\s+|[,;]\\s*)${eleccion}(?:${Object.values(opcionesReconocidas).join("|")})[.!]?$`));
  return partes && preferenciaPago(normal) ? partes[1]! : texto;
}
