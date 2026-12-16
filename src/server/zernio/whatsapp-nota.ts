import { createHmac, timingSafeEqual } from "node:crypto";
import { LIMITE_AUDIO_WHATSAPP } from "./whatsapp-limites";

export const MAX_NOTA_BYTES = LIMITE_AUDIO_WHATSAPP;
export const NOTA_TTL_MS = 15 * 60_000;

export function notaOgg(valor?: string): Buffer | undefined {
  if (process.env.ZERNIO_NEA_VOZ_SALIENTE !== "true" || !valor ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(valor)) return;
  const data = Buffer.from(valor, "base64");
  const opus = data.indexOf("OpusHead");
  if (data.length <= MAX_NOTA_BYTES && data.subarray(0, 4).toString() === "OggS" &&
      opus >= 0 && opus < 64 && data[opus + 9] === 1) return data;
}

function firma(id: string, vence: number) {
  const key = process.env.BOT_API_KEY;
  return key ? createHmac("sha256", key).update(`zernio-voz:v1:${id}:${vence}`).digest("hex") : null;
}

export function urlNotaOgg(id: string, creado: Date): string | null {
  const vence = creado.getTime() + NOTA_TTL_MS;
  const token = firma(id, vence);
  if (!token || vence <= Date.now() || !process.env.APP_BASE_URL) return null;
  try {
    const url = new URL(`/api/zernio/voice/${id}.ogg`, process.env.APP_BASE_URL);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    url.searchParams.set("e", String(vence));
    url.searchParams.set("s", token);
    return url.href;
  } catch { return null; }
}

export function firmaNotaValida(id: string, query: URLSearchParams): boolean {
  const vence = Number(query.get("e"));
  const actual = query.get("s") ?? "";
  const ahora = Date.now();
  if (!/^msg_[a-z0-9_-]{1,64}$/.test(id) || !/^[a-f0-9]{64}$/.test(actual) ||
      !Number.isSafeInteger(vence) || vence <= ahora || vence > ahora + NOTA_TTL_MS) return false;
  const esperada = firma(id, vence);
  return Boolean(esperada && timingSafeEqual(Buffer.from(esperada, "hex"), Buffer.from(actual, "hex")));
}
