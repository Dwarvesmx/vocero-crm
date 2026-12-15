import { randomUUID } from "node:crypto";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey } from "@/server/bot/auth";
import { getSql } from "@/lib/db";
import { ComercialError, comandoSchema, type Actor } from "@/server/comercial/contracts";
import { comercialEjecutar, comercialEnabled, comercialLeer, comercialLeerVersionAprobada } from "@/server/comercial/service";
import { comercialError } from "@/server/comercial/http";
import { contextoNarrativaAviso } from "@/server/comercial/narrativa-aviso";
import { rutaAvisoPago } from "@/server/comercial/notificaciones-pago";
import { motivoBloqueoAviso } from "@/server/comercial/avisos";
import { motivoBloqueoResolucion } from "@/server/comercial/consultas";
import { evaluarSeguimiento } from "@/server/comercial/seguimiento";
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
  if ([...url.searchParams.keys()].some(k => !["conversationId","cotizacionId","version","seguimientoId","historialLimite"].includes(k))) return apiError(422,"invalid_scope","Ámbito inválido");
  const seguimientoId=url.searchParams.get("seguimientoId");
  const historialSolicitado=url.searchParams.get("historialLimite");
  if(historialSolicitado!==null && (!seguimientoId || !/^[1-9]\d{0,2}$/.test(historialSolicitado) || Number(historialSolicitado)>200))
    return apiError(422,"invalid_scope","Historial fuera de la capacidad configurada");
  if(seguimientoId) {
    const historialLimite=Number(historialSolicitado??20);
    const validacion=await getSql().begin(async sql=>{
      const [fila]=await sql`select status,snapshot from dispatch where id=${seguimientoId}
        and organization_id=${actor.organizationId} and conversation_id=${conversationId}
        and scope_kind='commercial_followup'`;
      if(!fila || !["en_vuelo","entregado"].includes(fila.status)) return {activo:false};
      if(fila.snapshot.resultado) return {activo:false,resultado:fila.snapshot.resultado};
      const narrar=Boolean(fila.snapshot.aviso);
      const aviso=narrar ? await contextoNarrativaAviso(sql,actor.organizationId,conversationId,seguimientoId) : undefined;
      const x=narrar
        ? {motivo: !aviso ? "aviso_no_vigente" : aviso.snapshot.aviso.tipo==="aprobacion"
          ? await motivoBloqueoAviso(aviso.jobId)
          : aviso.snapshot.aviso.tipo==="pago"
          ? (await rutaAvisoPago({id:aviso.jobId,organizationId:actor.organizationId,accountRef:aviso.cuenta,threadRef:aviso.destino})).bloqueo??null
          : await motivoBloqueoResolucion({id:aviso.jobId,organizationId:actor.organizationId,conversationId,
            requestKey:aviso.requestKey,accountRef:aviso.cuenta,threadRef:aviso.destino})}
        : await evaluarSeguimiento(sql,seguimientoId);
      const historial=x.motivo ? [] : await sql`select direction as direccion,text as texto from
        (select direction,text,created_at,id from message where organization_id=${actor.organizationId}
          and conversation_id=${conversationId} and scope_kind='commercial' and text is not null
          and (direction='in' or status in ('sent','delivered','read'))
          order by created_at desc,id desc limit ${historialLimite}) ultimos order by created_at,id`;
      if(narrar) return {activo:!x.motivo,motivo:x.motivo,historial,
        aviso:!x.motivo && aviso ? {...aviso.snapshot.aviso,hechos:aviso.hechos} : undefined};
      if(!("objetivo" in x)) return {activo:false,motivo:x.motivo};
      const [anterior]=!x.motivo && fila.snapshot.slot===2 ? await sql`select coalesce(j.status,d.snapshot->>'resultado',d.status) as estado,
        m.status as entrega,case when j.status='completado' then m.text end as texto
        from dispatch d left join zernio_whatsapp_outbox j on j.organization_id=d.organization_id
          and j.source_dispatch_id=d.id and j.request_key='comercial-seguimiento:'||d.id
        left join message m on m.organization_id=j.organization_id and m.id=j.message_id
        where d.organization_id=${actor.organizationId} and d.conversation_id=${conversationId}
          and d.scope_kind='commercial_followup' and d.snapshot->>'mensajeId'=${String(fila.snapshot.mensajeId)}
          and d.snapshot->>'slot'='1'` : [];
      return {activo:x.motivo===null,motivo:x.motivo,cotizacionId:x.objetivo?.cotizacionId,gestionId:x.objetivo?.gestionId,
        proyecto:x.objetivo?.proyecto,etapa:x.objetivo?.etapa,version:x.objetivo?.version,soloPiloto:fila.snapshot.soloPiloto===true,historial,anterior};
    });
    return Response.json(validacion);
  }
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
