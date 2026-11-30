import { randomUUID } from "node:crypto";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey } from "@/server/bot/auth";
import { getSql } from "@/lib/db";
import { ComercialError, comandoSchema, type Actor } from "@/server/comercial/contracts";
import { comercialEjecutar, comercialEnabled, comercialLeer, comercialLeerVersionAprobada } from "@/server/comercial/service";
import { comercialError } from "@/server/comercial/http";
export const dynamic = "force-dynamic";
const camposDeTraza = new Set(["action", "requestKey", "conversationId", "cotizacionId", "version",
  "propuesta", "conceptos", "productoId", "cantidad", "baseId", "cobertura", "inicioMes", "pendientes",
  "descripcion", "solicitud", "mensajeOrigenId", "mensajeAvisoId", "mensajeId", "dispatchId",
  "nuevaNegociacion", "actualizarAlcance"]);
function trazarRechazo(respuesta: Response, codigo: string, etapa: string, campos?: string[]) {
  const id = randomUUID();
  respuesta.headers.set("X-Comercial-Trace-Id", id);
  console.info(JSON.stringify({ evento:"comercial_rechazo", id, http:422, codigo, etapa, campos }));
  return respuesta;
}
async function guard(req: Request, conversationId: string): Promise<Actor | Response> {
  if (!comercialEnabled() || process.env.COMERCIAL_BOT_ENABLED !== "true") return apiError(404,"not_found","No disponible");
  const key = requireBotKey(req); if (key) return key;
  const organizationId = process.env.COMERCIAL_BOT_ORG_ID;
  if (!organizationId) return apiError(403,"sin_ambito","Sin ámbito comercial autorizado");
  const [org] = await getSql()`select id from organization where id=${organizationId}`;
  if (!org) return apiError(403,"sin_ambito","Sin ámbito comercial autorizado");
  if (!conversationId) return apiError(422,"conversation_required","Indica la conversación");
  return { organizationId, role: "bot", conversationId };
}
export async function GET(req: Request) {
  const url = new URL(req.url); const conversationId = url.searchParams.get("conversationId") ?? "";
  const actor = await guard(req,conversationId); if (actor instanceof Response) return actor;
  // Ningún parámetro permite elegir otro espacio u organización.
  if ([...url.searchParams.keys()].some(k => !["conversationId","cotizacionId","version"].includes(k))) return apiError(422,"invalid_scope","Ámbito inválido");
  const version = url.searchParams.get("version");
  if (version !== null) {
    const cotizacionId = url.searchParams.get("cotizacionId");
    const numero = Number(version);
    if (!cotizacionId || !/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(numero) || numero > 2147483647) {
      return apiError(422,"invalid_reference","Referencia inválida");
    }
    try { return Response.json(await comercialLeerVersionAprobada(actor, conversationId, cotizacionId, numero)); }
    catch(e) { return comercialError(e); }
  }
  try { return Response.json(await comercialLeer(actor,conversationId,url.searchParams.get("cotizacionId") ?? undefined)); }
  catch(e) { return comercialError(e); }
}
export async function POST(req: Request) {
  // Autenticar antes de parsear o consultar recursos.
  const actor = await guard(req,"pending"); if (actor instanceof Response) return actor;
  const body = await parseBody(req,comandoSchema);
  if (!body.ok) {
    const campos = body.issues.slice(0, 12).map(issue => {
      const ruta = issue.path.map(p => typeof p === "number" ? "[]" :
        typeof p === "string" && camposDeTraza.has(p) ? p : "campo").join(".");
      return `${issue.code}:${ruta || "body"}`;
    });
    return trazarRechazo(body.response, "invalid_body", body.issues.length ? "contrato" : "json", campos);
  }
  if (!("conversationId" in body.data)) return apiError(403,"sin_permiso","Operación no permitida");
  actor.conversationId = body.data.conversationId;
  try { return Response.json(await comercialEjecutar(actor,body.data)); }
  catch(e) {
    const respuesta = comercialError(e);
    return e instanceof ComercialError && e.status === 422
      ? trazarRechazo(respuesta, e.code, "dominio")
      : respuesta;
  }
}
