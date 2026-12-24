import {MetaApiError} from "@/lib/meta/client";
import {authorizeDemoDelivery} from "@/server/demo-center/infra/delivery";
import { esReanudacionComercial } from "@/server/brains/commercial-resume";
import { and, eq, lte,notInArray,sql } from "drizzle-orm";
import { publish } from "@/server/events/bus";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { descifrar } from "./whatsapp-credenciales";
import { enviarNotaWhatsAppZernio, enviarTextoWhatsAppZernio } from "./whatsapp-envio";
import { urlNotaOgg } from "./whatsapp-nota";

/** El commit de iniciado es el límite conservador de cancelación.
 * Comparte los bloqueos de fila con UPDATE de pausa, perfil y credenciales.
 * No se mantiene ninguna transacción durante HTTP. Nunca se recupera
 * iniciado reenviando: si murió el proceso, su resultado es incierto.
 */
export async function autorizarSalidaZernio(id: string) {
  const [scope]=await getDb().select({kind:schema.message.scopeKind}).from(schema.zernioWhatsappOutbox).innerJoin(schema.message,eq(schema.message.id,schema.zernioWhatsappOutbox.messageId)).where(eq(schema.zernioWhatsappOutbox.id,id)).limit(1);
  if(scope?.kind==='demo')return authorizeDemoDelivery(id);
  if(scope?.kind && scope.kind!=='commercial')return null;
  if (process.env.ZERNIO_WHATSAPP_ENABLED !== "true" || process.env.ZERNIO_NEA_AUTO_ENABLED !== "true") return null;
  return getDb().transaction(async (tx) => {
    const [ref] = await tx.select().from(schema.zernioWhatsappOutbox).where(eq(schema.zernioWhatsappOutbox.id, id)).limit(1);
    if (!ref || ref.status !== "retenido") return null;
    // Orden de bloqueo constante. Los cambios de control usan UPDATE sobre
    // estas mismas filas y quedan serializados con esta autorización.
    const [conv] = await tx.select().from(schema.conversation).where(and(eq(schema.conversation.id, ref.conversationId), eq(schema.conversation.organizationId, ref.organizationId))).for("update");
    const [profile] = await tx.select().from(schema.agentProfile).where(eq(schema.agentProfile.organizationId, ref.organizationId)).for("update");
    const [cred] = await tx.select().from(schema.zernioWhatsappCredentials).where(eq(schema.zernioWhatsappCredentials.organizationId, ref.organizationId)).for("update");
    const [job] = await tx.select().from(schema.zernioWhatsappOutbox).where(eq(schema.zernioWhatsappOutbox.id, id)).for("update");
    if (!job || job.status !== "retenido") return null;
    const [msg] = await tx.select().from(schema.message).where(and(eq(schema.message.id, job.messageId), eq(schema.message.organizationId, job.organizationId))).limit(1);
    const resume = Boolean(job.sourceDispatchId && esReanudacionComercial(job.sourceDispatchId));
    // Solo la reanudación de esta sesión puede responder sin un entrante posterior al corte.
    const [restored] = resume ? await tx.execute(sql`select r.id from dispatch d
      join demo_session s on (s.organization_id,s.conversation_id)=(d.organization_id,d.conversation_id)
        and d.id='resume:'||s.id
      join demo_whatsapp_link l on (l.organization_id,l.external_session_id)=(s.organization_id,s.id)
      join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
      where d.organization_id=${job.organizationId} and d.conversation_id=${job.conversationId} and d.id=${job.sourceDispatchId}
        and d.scope_kind='commercial' and d.status in ('en_vuelo','entregado') and d.snapshot->>'type'='commercial.resume'
        and r.mode='commercial' and r.generation=d.commercial_trace_generation and r.generation=${job.commercialRouteGeneration}
        and r.generation=s.route_generation+2 and s.state in ('closed','expired')
        and l.account_ref=${job.accountRef} and l.thread_ref=${job.threadRef}
        and exists(select 1 from contact t where t.organization_id=d.organization_id and t.id=${conv?.contactId ?? null} and not t.ai_paused)
        and not exists(select 1 from message m where (m.organization_id,m.conversation_id)=(d.organization_id,d.conversation_id)
          and m.scope_kind='commercial' and m.created_at >= (r.blocked_since at time zone 'UTC')
          and ((m.direction='in' and jsonb_array_length(d.snapshot->'messages')=0)
            or (m.direction='out' and not exists(select 1 from zernio_whatsapp_outbox o
              where (o.organization_id,o.message_id)=(m.organization_id,m.id) and o.source_dispatch_id=d.id))))`) : [];
    const aislado = await tx.execute(sql`select 1 from demo_whatsapp_link l
      join demo_session s on (s.organization_id,s.id)=(l.organization_id,l.external_session_id)
      left join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
      where l.organization_id=${ref.organizationId} and s.conversation_id=${ref.conversationId}
      and (r.mode is distinct from 'commercial' or r.blocked_since is null
        or ${conv?.lastInboundAt?.toISOString() ?? null}::timestamptz is null
        or (${conv?.lastInboundAt?.toISOString() ?? null}::timestamptz<=r.blocked_since
          and r.id is distinct from ${restored?.id ?? null})) limit 1`);
    const trace = await tx.execute(sql`select 1 from dispatch d where d.organization_id=${ref.organizationId}
      and d.conversation_id=${ref.conversationId} and d.id=${job.sourceDispatchId}
      and d.scope_kind='commercial' and d.commercial_trace_generation=${job.commercialRouteGeneration}
      and ${job.commercialRouteGeneration} = coalesce((select r.generation from demo_whatsapp_link l
        join demo_session s on (s.organization_id,s.id)=(l.organization_id,l.external_session_id)
        join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
        where s.organization_id=${ref.organizationId} and s.conversation_id=${ref.conversationId}
        order by l.linked_at desc limit 1),0)`);
    const priorDemo = await tx.execute(sql`select 1 from demo_whatsapp_link l join demo_session s
      on (s.organization_id,s.id)=(l.organization_id,l.external_session_id)
      where s.organization_id=${ref.organizationId} and s.conversation_id=${ref.conversationId} limit 1`);
    const now = new Date();
    const valid = !aislado.length && (!resume || Boolean(restored)) && (job.sourceDispatchId ? trace.length > 0 : !priorDemo.length) && conv && profile?.enabled && conv.aiEnabled && !conv.handoffAt && !conv.isTest &&
      (job.handoffReason ? conv.handoffPendingMessageId === job.messageId : !conv.handoffPendingMessageId) && cred?.enabled && conv.channel === "whatsapp" && conv.channelThreadRef === job.threadRef && cred?.accountRef === job.accountRef &&
      msg?.aiGenerated && msg.origin === "ai" && msg.conversationId === conv.id && msg.text && job.requestKey.startsWith("nea:") &&
      conv.lastInboundAt && now.getTime() - conv.lastInboundAt.getTime() >= 0 &&
      now.getTime() - conv.lastInboundAt.getTime() < 86400000 && now.getTime() - job.createdAt.getTime() < 23 * 3600000;
    if (!valid) {
      await tx.update(schema.zernioWhatsappOutbox).set({ status: "cancelado", updatedAt: now }).where(eq(schema.zernioWhatsappOutbox.id, id));
      await tx.update(schema.message).set({ status: "failed", error: "Salida automática cancelada por autorización vigente." }).where(eq(schema.message.id, job.messageId));
      return null;
    }
    const credentials = descifrar(cred!);
    const [started] = await tx.update(schema.zernioWhatsappOutbox).set({ status: "iniciado", attempts: job.attempts + 1,
      leasedUntil: new Date(now.getTime() + 120000), updatedAt: now }).where(eq(schema.zernioWhatsappOutbox.id, id)).returning();
    const [adjunto] = msg?.type === "audio" && msg.mediaAssetId ? await tx.select({payload:schema.mediaAsset.payload})
      .from(schema.mediaAsset).where(and(eq(schema.mediaAsset.id,msg.mediaAssetId),
        eq(schema.mediaAsset.organizationId,job.organizationId))).limit(1) : [];
    const nota = adjunto?.payload as {notaZernio?:boolean;conTexto?:boolean} | undefined;
    return { job: started!, text: msg!.text!, credentials, nota: nota?.notaZernio ? nota : undefined };
  });
}

export async function liberarSalidaZernio(id: string) {
  const authorized = await autorizarSalidaZernio(id);
  if (!authorized) return;
  const { job, text, credentials } = authorized;
  const nota = "nota" in authorized ? authorized.nota : undefined;
  const jobNota = "nota" in authorized ? authorized.job : undefined;
  const destino = { token: credentials.token, cuentaAutorizada: job.accountRef, conversationId: job.threadRef };
  let wamid: string | undefined;
  let enviadoAudio = false;
  try {
    const url = nota && jobNota && process.env.ZERNIO_NEA_VOZ_SALIENTE === "true" ? urlNotaOgg(jobNota.messageId, jobNota.createdAt) : null;
    if (url) {
      try {
        wamid = await enviarNotaWhatsAppZernio({ ...destino, attachmentUrl: url, idempotencyKey: `${job.requestKey}:voz` });
        enviadoAudio = true;
      } catch (error) {
        if (!(error instanceof MetaApiError) || ![400, 413, 415, 422].includes(error.status)) throw error;
      }
    }
    wamid ??= await enviarTextoWhatsAppZernio({ ...destino, texto: text, idempotencyKey: job.requestKey });
  } catch(error) {
    if(('demo' in authorized && authorized.demo) && error instanceof MetaApiError && [400,401,403,404,422].includes(error.status)){
      await getDb().transaction(async tx=>{
        const [failed]=await tx.update(schema.zernioWhatsappOutbox).set({status:"fallido",leasedUntil:null,updatedAt:new Date()}).where(and(eq(schema.zernioWhatsappOutbox.id,job.id),eq(schema.zernioWhatsappOutbox.status,"iniciado"),eq(schema.zernioWhatsappOutbox.attempts,job.attempts))).returning();
        if(failed)await tx.update(schema.message).set({status:"failed",error:"Solicitud rechazada por el proveedor."}).where(eq(schema.message.id,job.messageId));
      });return;
    }
    await marcarIncierto(job.id, job.attempts);
    return;
  }
  const result = await getDb().transaction(async (tx) => {
    let paused = false;
    const [conv] = await tx.select().from(schema.conversation).where(eq(schema.conversation.id, job.conversationId)).for("update");
    const [done] = await tx.update(schema.zernioWhatsappOutbox).set({ status: "completado", leasedUntil: null, updatedAt: new Date() })
      .where(and(eq(schema.zernioWhatsappOutbox.id, job.id), eq(schema.zernioWhatsappOutbox.status, "iniciado"), eq(schema.zernioWhatsappOutbox.attempts, job.attempts))).returning();
    if (done && job.handoffReason && conv?.handoffPendingMessageId === job.messageId && conv.aiEnabled && !conv.handoffAt) {
      paused = true;
      await tx.update(schema.conversation).set({ aiEnabled: false, handoffAt: new Date(), handoffReason: job.handoffReason as typeof conv.handoffReason, handoffPendingMessageId: null, updatedAt: new Date() }).where(eq(schema.conversation.id, conv.id));
    }
    if (done) {
      await tx.update(schema.message).set({ status: "sent", waMessageId: wamid, error: null,
        ...(nota && !enviadoAudio ? {type:"text" as const,mediaAssetId:null} : {}) }).where(eq(schema.message.id, job.messageId));
      if (enviadoAudio && nota?.conTexto && jobNota) {
        const messageId = newId("message");
        await tx.insert(schema.message).values({ id:messageId, organizationId:job.organizationId,
          conversationId:job.conversationId, direction:"out", type:"text", text, status:"pending", origin:"ai", aiGenerated:true });
        await tx.insert(schema.zernioWhatsappOutbox).values({ id:newId("dispatch"), organizationId:job.organizationId,
          conversationId:job.conversationId, messageId, accountRef:job.accountRef, threadRef:job.threadRef,
          requestKey:`${job.requestKey}:texto`, sourceDispatchId:jobNota.sourceDispatchId,
          commercialRouteGeneration:jobNota.commercialRouteGeneration, status:"retenido" });
      }
    }
    return { paused, done: Boolean(done) };
  });
  if (!result.done || ('demo' in authorized && authorized.demo)) return;
  publish(job.organizationId, { type: "message.status", data: { conversationId: job.conversationId, messageId: job.messageId, status: "sent", error: null } });
  if (result.paused) publish(job.organizationId, { type: "conversation.updated", data: { conversation: { id: job.conversationId, aiEnabled: false, handoffReason: job.handoffReason } } });
}

async function marcarIncierto(id: string, attempts: number) {
  await getDb().transaction(async (tx) => {
    const [job] = await tx.update(schema.zernioWhatsappOutbox).set({ status: "incierto", leasedUntil: null, updatedAt: new Date() })
      .where(and(eq(schema.zernioWhatsappOutbox.id, id), eq(schema.zernioWhatsappOutbox.status, "iniciado"), eq(schema.zernioWhatsappOutbox.attempts, attempts))).returning();
    if (job) await tx.update(schema.message).set({ status: "failed", error: "Resultado externo incierto; conciliar antes de reenviar." }).where(and(eq(schema.message.id, job.messageId),notInArray(schema.message.status,["delivered","read"])));
  });
}

export async function recuperarSalidasInciertasZernio(organizationId?:string) {
  const rows = await getDb().select().from(schema.zernioWhatsappOutbox).where(and(eq(schema.zernioWhatsappOutbox.status, "iniciado"), lte(schema.zernioWhatsappOutbox.leasedUntil, new Date()),organizationId?eq(schema.zernioWhatsappOutbox.organizationId,organizationId):undefined));
  for (const row of rows) await marcarIncierto(row.id, row.attempts);
}
