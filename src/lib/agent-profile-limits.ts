import { z } from "zod";

// La API comparte la unidad UTF-16 del contador del editor.
export const MAX_INSTRUCCIONES_AGENTE = 24_000;
export const MAX_ESCALAMIENTO_AGENTE = 4_000;
export const camposTextoPerfilAgente = {
  instructions: z.string().refine(s=>s.length<=MAX_INSTRUCCIONES_AGENTE,"Las instrucciones superan 24,000 caracteres.").nullable().optional(),
  escalationRules: z.string().refine(s=>s.length<=MAX_ESCALAMIENTO_AGENTE,"Las reglas de escalamiento superan 4,000 caracteres.").nullable().optional(),
};
