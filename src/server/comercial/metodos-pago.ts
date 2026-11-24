import { configClip, pilotoClip } from "./clip/cliente";
import type { MetodoCobro, Snapshot } from "./contracts";

export function organizacionMetodosPago() {
  return process.env.COMERCIAL_V1_ENABLED === "true" && process.env.COMERCIAL_METODOS_PAGO_ENABLED === "true"
    ? process.env.CLIP_CHECKOUT_ORG_ID || null : null;
}

export function pilotoMetodosPago(org: string, conversacion: string, pedido: string) {
  const piloto = pilotoClip();
  return organizacionMetodosPago() === org && piloto?.conversacion === conversacion && piloto.pedido === pedido;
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
