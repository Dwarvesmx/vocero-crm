const normalizar = (texto: string) => texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

/** Autoriza preparar una propuesta, sin otorgar permiso de aviso ni aceptar un cobro. */
export function confirmaPreparacion(texto: string, oferta: string): boolean {
  if (!/^(?:si{1,3}(?:[ ,]+por favor)?|claro(?:[ ,]+por favor)?|por favor|adelante)[.!¡! ]*$/u.test(normalizar(texto)))
    return false;
  const preguntas = [...normalizar(oferta).matchAll(/¿([^¿?]+)\?/gu)];
  if (preguntas.length !== 1 || (oferta.match(/\?/gu)?.length ?? 0) !== 1) return false;
  const pregunta = preguntas[0]![1]!;
  return /^(?:quieres|gustas|te gustaria|te parece bien) (?:que )?(?:te )?prepar(?:e|ar|emos) (?:una|la|tu) cotizacion(?: (?:para|de) [\p{L}\p{N} ,.-]{2,160})?$/u.test(pregunta) &&
    !/\b(?:o|aviso|avisar\w*|aproba\w*|acepta\w*|contrata\w*|pag\w*)\b/u.test(pregunta);
}
