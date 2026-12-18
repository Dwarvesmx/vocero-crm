export function antiguedadLegible(horas: number) {
  const dias = Math.floor(horas / 24);
  const resto = horas % 24;
  if (dias === 0) return horas === 0 ? "Menos de 1 h" : `${horas} h`;
  return resto === 0 ? `${dias} d` : `${dias} d ${resto} h`;
}

export function ventanaLegible(minutos: number | null) {
  if (minutos === null) return "Sin ventana de WhatsApp registrada";
  if (minutos === 0) return "Ventana de WhatsApp vencida";
  if (minutos < 60) return `${minutos} min de ventana de WhatsApp`;
  const horas = Math.floor(minutos / 60), resto = minutos % 60;
  return `${horas} h${resto ? ` ${resto} min` : ""} de ventana de WhatsApp`;
}

export const prioridades: Record<string, string> = {
  critica: "Crítica", urgente: "Urgente", vencida: "Ventana vencida",
  intermedia: "Intermedia", nueva: "Nueva",
};
