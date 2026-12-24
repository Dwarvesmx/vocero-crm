import { z } from "zod";
import { cerrarPorCuotaDemo } from "./whatsapp-lifecycle";
import {createHash} from "node:crypto";
import {getSql} from "@/lib/db";
import {demoKnowledge} from "./knowledge";
import {buildSimulatorMessages} from "../domain/simulator";
import {settleDemoOperation} from "./finance";
import { verificarContextoDemo } from "./context-window";
import {SimulatorError} from "./simulator";
import type {DemoProvider,Quote} from "./openrouter";
import {canalDemoWhatsApp} from "./whatsapp-link";
const respuestaDemo = z.object({
  accion: z.enum(["responder", "finalizar", "otra_demo", "despedir"]),
  respuesta: z.string().trim().max(2500),
}).strict();

function leerRespuesta(text: string | null) {
  const body = text?.trim() ?? "";
  const structured = body.startsWith("```") ? body.slice(body.indexOf("\n") + 1, body.lastIndexOf("```")).trim() : body;
  if (!structured.startsWith("{")) return { texto: text, fin: false, otraDemo: false, omitirRetorno: false };
  try {
    const parsed = respuestaDemo.safeParse(JSON.parse(structured));
    if (parsed.success) return { texto: parsed.data.respuesta || null, fin: parsed.data.accion !== "responder",
      otraDemo: parsed.data.accion === "otra_demo", omitirRetorno: parsed.data.accion === "despedir" };
  } catch { /* Una salida incompleta no autoriza un cambio de ámbito. */ }
  return { texto: null, fin: false, otraDemo: false, omitirRetorno: false };
}

export async function generateExternal(org:string,space:string,session:string,key:string,text:string,provider:DemoProvider){
 const db=getSql(),digest=createHash('sha256').update(text).digest('hex');
 const prepared=await db.begin(async sql=>{
  await sql`select id from organization where id=${org} for update`;
  const [s]=await sql`select s.*,a.created_by,p.commercial_name from demo_session s join demo_authorization a on (a.organization_id,a.space_id,a.id)=(s.organization_id,s.space_id,s.authorization_id)
    join demo_space p on (p.organization_id,p.id)=(s.organization_id,s.space_id)
    join demo_commercial_access access on (access.organization_id,access.space_id)=(p.organization_id,p.id)
    join demo_identity_route r on r.organization_id=s.organization_id and r.session_id=s.id and r.mode='demo' and r.generation=s.route_generation
    where s.organization_id=${org} and s.space_id=${space} and s.id=${session} and s.kind='external' and s.state='active'
    and (${canalDemoWhatsApp()} or not exists(select 1 from demo_whatsapp_link l where l.organization_id=s.organization_id and l.external_session_id=s.id))
    and not exists(select 1 from demo_whatsapp_link l
      join conversation c on (c.organization_id,c.id)=(s.organization_id,s.conversation_id)
      join contact t on (t.organization_id,t.id)=(c.organization_id,c.contact_id)
      where l.organization_id=s.organization_id and l.external_session_id=s.id
      and (t.ai_paused or not c.ai_enabled or c.handoff_at is not null or c.handoff_pending_message_id is not null
        or (access.policy='disabled' and exists(
          select 1 from demo_session_event e where (e.organization_id,e.space_id,e.session_id)=(l.organization_id,l.space_id,l.web_session_id)
          and e.type='whatsapp_demo_offered'))))
    and (not s.commercial_access or access.policy='automatic_commercial')
    and (least(s.expires_at,s.idle_deadline)>clock_timestamp()) is not false and a.state='active' and p.status='active' and (a.expires_at is null or a.expires_at>clock_timestamp())
    and exists(select 1 from demo_identity_binding b where b.organization_id=s.organization_id and b.authorization_id=a.id and b.identity_lookup=r.identity_lookup and b.state='verified' and (b.expires_at is null or b.expires_at>clock_timestamp())) for update of s,a,p,r`;
  if(!s)throw new SimulatorError('authorization_unavailable',403);
  const [op]=await sql`select * from demo_usage_operation where organization_id=${org} and space_id=${space} and session_id=${session} and operation_key=${key} for update`;
  if(!op)throw new SimulatorError('reservation_required',409);
  if(op.input_hash!==createHash('sha256').update(digest).digest('hex'))throw new SimulatorError('request_conflict');
  if(op.status!=='reserved'||op.attempted_at)return {op,execute:false,actor:String(s.created_by),messages:[],quote:null};
  const quote=op.evidence?.quote as Quote|undefined;
  if(!quote||quote.model!==op.model||quote.reserve!==String(op.reserved_amount))throw new SimulatorError('quote_unverifiable');
  const policies=await sql`select id,version,space_id,operational from demo_limits_effective where organization_id=${org} and (space_id is null or (not ${Boolean(s.commercial_access)} and space_id=${space}))`;
  const saved=op.evidence?.policies as Array<{id:string;version:number}>|undefined;
  if(!policies.some(p=>p.space_id==null)||policies.some(p=>!p.operational)||saved?.length!==policies.length||!saved.every(p=>policies.some(c=>c.id===p.id&&c.version===p.version)))throw new SimulatorError('policy_required');
  const [profile]=await sql`select * from demo_profile_version where organization_id=${org} and space_id=${space} and id=${s.profile_version_id}`;
  if(!profile)throw new SimulatorError('profile_missing');
  const history=await sql`select user_text,assistant_text from demo_simulation_turn where organization_id=${org} and space_id=${space} and session_id=${session} order by created_at,id`;
  const knowledge=await demoKnowledge({organizationId:org,userId:String(s.created_by)},space,text);
  const messages=buildSimulatorMessages({profile:{name:profile.name,role:profile.role,tone:profile.tone,instructions:profile.instructions,greeting:profile.greeting,escalationRules:profile.escalation_rules},knowledge:knowledge?.fragments.map(f=>f.text??'')??[],history:[...history.flatMap(t=>[{role:'user' as const,content:String(t.user_text)},{role:'assistant' as const,content:String(t.assistant_text)}]),{role:'user',content:text}]});
  const [whatsapp]=await sql`select 1 from demo_whatsapp_link where organization_id=${org} and external_session_id=${session}`;
  if (whatsapp) messages.unshift({role:"system",content:
    'Entrega solo un objeto JSON con las claves accion y respuesta. Clasifica el último mensaje según su intención. ' +
    'Nombre comercial de referencia: ' + JSON.stringify(s.commercial_name) + '. ' +
    'Usa accion="finalizar" únicamente si el cliente pide inequívocamente terminar esta experiencia, o volver a Lukas. Usa accion="otra_demo" únicamente si pide probar otra demostración. ' +
    'Usa accion="despedir" si se despide explícitamente de toda la conversación o pide no continuar con la atención. ' +
    'No cierres por cancelar un pedido simulado, dar las gracias, preguntar o expresar una intención ambigua. ' +
    'En los demás casos usa accion="responder" y escribe la respuesta natural en respuesta, sin tablas ni encabezados Markdown. ' +
    'Usa el nombre comercial del negocio cuando esté disponible. Aclara el carácter simulado al confirmar una operación, sin repetirlo en cada turno.'});
  verificarContextoDemo(messages, quote, Boolean(s.commercial_access), whatsapp ? 3 : 2);
  const idle=s.commercial_access ? null : Math.min(...(s.limits_snapshot as Array<Record<string,unknown>>).map(p=>Number(p.max_idle_seconds)));
  await sql`update demo_session set last_activity_at=clock_timestamp(),idle_deadline=case when not commercial_access then least(expires_at,clock_timestamp()+${idle}::integer*interval '1 second') end where id=${session}`;
  await sql`update demo_usage_operation set status='uncertain',attempted_at=clock_timestamp(),user_text=${text} where id=${op.id}`;
  return {op,execute:true,actor:String(s.created_by),messages,quote,whatsapp:!!whatsapp};
 });
 if(prepared.execute){
  try{
   const result=await provider.execute(prepared.messages,prepared.quote!);
   const parsed = prepared.whatsapp ? leerRespuesta(result.text) : {texto:result.text,fin:false,otraDemo:false,omitirRetorno:false};
   await db`update demo_usage_operation set provider_request_id=${result.id},response_text=${parsed.fin ? null : parsed.texto},evidence=jsonb_set(evidence,'{provider}',${db.typed(JSON.stringify({usage:result.usage,model:result.model,fin:parsed.fin,otraDemo:parsed.otraDemo,omitirRetorno:parsed.omitirRetorno}),25)}::jsonb) where id=${prepared.op.id}`;
   if(result.cost!==null&&result.model===prepared.quote!.model)await settleDemoOperation({organizationId:org,userId:prepared.actor},space,prepared.op.id,result.cost,result.usage,true);
  }catch{ /* nexo externo incierto: nunca repetir generación */ }
 }
 const [allowed]=await db`select s.id from demo_session s join demo_authorization a on a.id=s.authorization_id and a.organization_id=s.organization_id
  join demo_space p on p.organization_id=s.organization_id and p.id=s.space_id and p.status='active'
  join demo_identity_route r on r.session_id=s.id and r.organization_id=s.organization_id and r.mode='demo' and r.generation=s.route_generation
  where s.id=${session} and s.organization_id=${org} and exists(select 1 from demo_identity_binding b where b.organization_id=s.organization_id and b.space_id=s.space_id and b.authorization_id=a.id and b.identity_lookup=r.identity_lookup and b.state='verified' and (b.expires_at is null or b.expires_at>clock_timestamp())) and s.state='active' and (least(s.expires_at,s.idle_deadline)>clock_timestamp()) is not false and a.state='active' and (a.expires_at is null or a.expires_at>clock_timestamp())`;
 const [result]=await db`select id,status,response_text,provider_request_id,actual_amount::text,evidence->'provider'->>'fin' as finish from demo_usage_operation where id=${prepared.op.id}`;
 if (allowed && result?.status === 'settled' && result.finish === 'true') {
  await cerrarPorCuotaDemo(org,space,session,key,digest,true);
 }
 return {contractVersion:1,operationId:result!.id,status:result!.status,text:allowed&&result!.status==='settled'?result!.response_text:null,generationId:result!.provider_request_id,actualMicroUsd:result!.actual_amount};
}
