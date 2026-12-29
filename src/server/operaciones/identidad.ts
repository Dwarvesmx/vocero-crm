import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const identidad = "svc-vocero-codex-v1";
const huella = z.string().regex(/^[a-f0-9]{64}$/);
const politica = z.object({
  token: huella, permisos: z.array(z.string()),
  org: z.string().min(1).optional(),
}).strict();

export function resumen(valor: unknown): string {
  const json = JSON.stringify(valor, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  return createHash("sha256").update(json).digest("hex");
}

export function autenticar(req: Request) {
  const key = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const config = process.env.VOCERO_CODEX_V1;
  if (!key || !config) return null;
  try {
    const p = politica.parse(JSON.parse(Buffer.from(config, "base64url").toString()));
    const organizationId = p.org ?? process.env.COMERCIAL_BOT_ORG_ID;
    if (!organizationId || !timingSafeEqual(Buffer.from(p.token, "hex"), createHash("sha256").update(key).digest())) return null;
    return { organizationId, userId: identidad, permisos:p.permisos };
  } catch { return null; }
}
