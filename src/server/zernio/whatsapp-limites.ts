const MIB = 1024 * 1024;

export const LIMITE_IMAGEN_WHATSAPP = 5 * MIB;
export const LIMITE_AUDIO_WHATSAPP = 16 * MIB;
export const LIMITE_PDF_COMERCIAL = 20 * MIB;
export const LIMITE_DOCUMENTO_COMERCIAL = 10 * MIB;

export function limiteAdjuntoComercial(tipo: string, nombre?: string | null) {
  if (tipo === "image") return LIMITE_IMAGEN_WHATSAPP;
  if (tipo === "audio") return LIMITE_AUDIO_WHATSAPP;
  if (nombre && !nombre.toLowerCase().endsWith(".pdf")) return LIMITE_DOCUMENTO_COMERCIAL;
  return LIMITE_PDF_COMERCIAL;
}
