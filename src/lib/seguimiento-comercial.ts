import { z } from "zod";

export const seguimientoConfig = z.object({
  habilitado:z.boolean(), primero:z.number().positive().lt(24), segundo:z.number().positive().lt(24),
  maximo:z.number().int().min(1).max(2), soloPiloto:z.boolean().optional(),
}).strict().refine(p=>p.primero<p.segundo,"El segundo seguimiento debe ser posterior al primero.");
export type SeguimientoConfig=z.infer<typeof seguimientoConfig>;
export const seguimientoInicial:SeguimientoConfig={habilitado:false,primero:2,segundo:18,maximo:2};
export const HORA_SEGUIMIENTO_MS=3_600_000;

export function franjaSeguimiento(ahora:Date,ultimo:Date,config:SeguimientoConfig) {
  const edad=(ahora.getTime()-ultimo.getTime())/HORA_SEGUIMIENTO_MS;
  if(!config.habilitado || edad<config.primero || edad>=24) return null;
  return config.maximo===2 && edad>=config.segundo ? 2 : 1;
}
