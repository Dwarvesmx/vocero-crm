const MIB = 1024 * 1024;

export const LIMITE_IMAGEN_WHATSAPP = 5 * MIB;
export const LIMITE_AUDIO_WHATSAPP = 16 * MIB;
export const LIMITE_DOCUMENTO_COMERCIAL = 100_000_000;

export function limiteAdjuntoComercial(tipo: string) {
  if (tipo === "image") return LIMITE_IMAGEN_WHATSAPP;
  if (tipo === "audio") return LIMITE_AUDIO_WHATSAPP;
  return LIMITE_DOCUMENTO_COMERCIAL;
}
