/** La selección de una herramienta no sustituye la intención del mensaje. */
import { mxnACentavos } from "@/lib/mxn";

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function interpretarAceptacion(texto: string, alcances: string[]): "explicita" | "breve" | null {
  const mensaje = normalizar(texto);
  if (/^(?:si(?:[,\s]+acepto)?|acepto|de acuerdo|claro|va|esta bien)[.!]*$/u.test(mensaje)) return "breve";
  // Se admite lenguaje natural siempre que se exprese una decisión y su objeto.
  if (/[?¿]/u.test(mensaje) || /\b(?:no|nunca|pero|siempre que|solo si|si me|si el|si la|si se|si puedes|a menos|aviso|avises|avisarme|notifiques|notificarme|autorizo|diferente|otra|anterior)\b/u.test(mensaje)) return null;
  const frase = mensaje.replace(/^si[,\s]+/u, "").replace(/[.!]+$/u, "")
    .replace(/\s+y\s+quiero\s+contratarla$/u, "");
  // Mantener condiciones nuevas fuera de la aceptación. El precio y el alcance
  // ya están fijados por la versión que el servidor valida.
  if (/\b(?:si|con tal|salvo|excepto|cuando|descuento|pesos|mxn|mensual|y|o)\b|[$\d]/u.test(frase)) return null;
  const aceptacion = frase.match(/^(?:acepto(?: expresamente| explicitamente)?|confirmo que acepto|estoy de acuerdo con|quiero contratar|confirmo la contratacion de)\s+(?:la|esta|mi)\s+(?:cotizacion|propuesta)(?:\s+aprobada)?(?:\s+de\s+(?:(?:mi|la|el)\s+)?([\p{L}\s]+))?$/u);
  if (!aceptacion) return null;
  const alcance = aceptacion[1]?.trim();
  if (alcance && !alcances.some(s => (" " + normalizar(s).replace(/[^\p{L}\d]+/gu, " ") + " ").includes(" " + alcance + " "))) return null;
  return "explicita";
}

export function coincideAceptacionComercial(texto: string, propuesta: {
  id: string; version: number; importe: number | null; alcances: string[];
}): "explicita" | "breve" | null {
  let frase = normalizar(texto).replace(/[.!]+$/u, "");
  if (/[?¿]/u.test(frase)) return null;
  const referencias = /\s+(?:(?:de|por)\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?:\s+mxn)?|(?:de\s+)?(?:la\s+)?version\s+(\d+)|(?:(?:con|el)\s+)?folio\s+([a-z0-9-]+))$/u;
  let tieneReferencia = false;
  for (let referencia = frase.match(referencias); referencia; referencia = frase.match(referencias)) {
    const [, importe, version, folio] = referencia;
    if (importe) {
      try { if (mxnACentavos(importe.replaceAll(",", "")) !== propuesta.importe) return null; } catch { return null; }
    }
    if (version && Number(version) !== propuesta.version) return null;
    if (folio && folio !== propuesta.id.toLowerCase() && !([6, 8].includes(folio.length) && propuesta.id.toLowerCase().startsWith(folio))) return null;
    tieneReferencia = true;
    frase = frase.slice(0, referencia.index).trim();
  }
  frase = frase.replace(/^(quiero contratar) (?:el|la|mi) (?!cotizacion\b|propuesta\b)/u, "$1 la propuesta de ");
  const intencion = interpretarAceptacion(frase, propuesta.alcances);
  return tieneReferencia && intencion === "breve" && /\bacepto\b/u.test(frase) ? "explicita" : intencion;
}

export function mencionaPedido(texto: string, referencias: (string | null | undefined)[]) {
  const palabras = (valor: string) => " " + normalizar(valor).replace(/[^\p{L}\d]+/gu, " ").trim() + " ";
  const mensaje = palabras(texto);
  return referencias.some(ref => ref && ref.trim().length >= 3 && mensaje.includes(palabras(ref)));
}
