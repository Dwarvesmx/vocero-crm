import { decidirDemoWhatsApp } from "@/server/demo-center/infra/whatsapp-selector";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { ofrecerDemoWhatsApp } from "@/server/demo-center/infra/whatsapp-offer";
import { SimulatorError } from "@/server/demo-center/infra/simulator";

const request = z.object({
  contractVersion: z.literal(1), conversationId: z.string().min(1).max(128),
  dispatchId: z.string().min(1).max(128), sector: z.string().trim().min(1).max(128).optional(),
  channel: z.enum(["whatsapp","web"]).optional(),
  decision: z.enum(["accept","decline"]).optional(),
}).strict().refine(v => !v.decision || (!v.sector && !v.channel));

export async function POST(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;
  const body = await parseBody(req, request);
  if (!body.ok) return body.response;
  const org = await resolveInstanceOrg();
  if (!org) return apiError(404, "not_found", "No disponible.");
  const web = body.data.channel === "web";
  if (web && process.env.DEMO_WEB_ENABLED !== "true") return apiError(503, "web_unavailable", "No se pudo ofrecer la demo.");
  try {
    if (body.data.decision) return Response.json(await decidirDemoWhatsApp(org, body.data.conversationId, body.data.dispatchId, body.data.decision), { headers: { "Cache-Control": "no-store" } });
    return Response.json(await ofrecerDemoWhatsApp(org, body.data.conversationId, body.data.dispatchId, body.data.sector, web ? getEnv().APP_BASE_URL : undefined),
      { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return e instanceof SimulatorError ? apiError(e.status, e.code, "No se pudo ofrecer la demo.") :
      apiError(503, "offer_unavailable", "No se pudo ofrecer la demo.");
  }
}
