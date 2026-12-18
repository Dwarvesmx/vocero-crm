import { createHash } from "node:crypto";
import type { TransactionSql } from "postgres";
import { leerConfigDespacho } from "@/server/brains/config";

type Aviso = {org:string;hilo:string;jobId:string;proyecto:string|null;tipo:"aprobacion"|"pago"};

// La salida acreditada ya existe en el outbox. Solo se difiere mientras Nea
// redacta; si el cerebro no está disponible, la salida factual sigue su curso.
export async function programarNarrativaAviso(sql:TransactionSql,aviso:Aviso) {
  if(!leerConfigDespacho().active) return;
  const [c]=await sql`select last_inbound_at,clock_timestamp()+interval '2 minutes' as vence from conversation
    where organization_id=${aviso.org} and id=${aviso.hilo}
      and last_inbound_at>clock_timestamp()-interval '24 hours'+interval '2 minutes'
      and last_inbound_at<=clock_timestamp()`;
  if(!c) return;
  const id="aviso_"+createHash("sha256").update(aviso.jobId).digest("hex");
  const [insertado]=await sql`insert into dispatch(id,organization_id,conversation_id,scope_kind,snapshot,
    first_message_at,last_message_at,message_ids)
    values(${id},${aviso.org},${aviso.hilo},'commercial_followup',
      ${JSON.stringify({aviso:{jobId:aviso.jobId,proyecto:aviso.proyecto,tipo:aviso.tipo}})}::jsonb,
      ${c.last_inbound_at},${c.last_inbound_at},'[]'::jsonb)
    on conflict(id) do nothing returning id`;
  if(insertado) await sql`update zernio_whatsapp_outbox set not_before=${c.vence}
    where organization_id=${aviso.org} and id=${aviso.jobId} and status='pendiente'`;
}

export async function contextoNarrativaAviso(sql:TransactionSql,org:string,hilo:string,id:string) {
  const [r]=await sql`select d.snapshot,j.id as "jobId",j.request_key as "requestKey",j.account_ref as cuenta,
    j.thread_ref as destino,m.text as hechos,to_char(j.not_before at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as vence
    from dispatch d join zernio_whatsapp_outbox j on j.organization_id=d.organization_id and j.conversation_id=d.conversation_id
      and j.id=d.snapshot->'aviso'->>'jobId'
    join message m on m.organization_id=j.organization_id and m.conversation_id=j.conversation_id and m.id=j.message_id
    where d.organization_id=${org} and d.conversation_id=${hilo} and d.id=${id}
      and d.scope_kind='commercial_followup' and d.status in ('en_vuelo','entregado')
      and not (d.snapshot ? 'resultado') and j.status='pendiente' and j.not_before>clock_timestamp()
      and m.type='text'
      and (j.request_key like 'comercial-aviso:%' or j.request_key like 'comercial-pago:%')`;
  return r;
}

/** El trabajador de salida mantiene la autoridad y gana si ya reclamó el aviso. */
export async function guardarNarrativaAviso(sql:TransactionSql,org:string,hilo:string,id:string,texto?:string) {
  const [fila]=await sql`select snapshot from dispatch where organization_id=${org} and conversation_id=${hilo}
    and id=${id} and scope_kind='commercial_followup' for update`;
  if(!fila?.snapshot.aviso) return null;
  if(fila.snapshot.resultado) return {resultadoNegocio:fila.snapshot.resultado};
  const [job]=await sql`update zernio_whatsapp_outbox set not_before=least(not_before,clock_timestamp())
    where id=${String(fila.snapshot.aviso.jobId)} and organization_id=${org} and conversation_id=${hilo}
      and status='pendiente' and not_before>clock_timestamp() returning message_id,request_key`;
  const complemento=texto?.trim();
  let resultado="aviso_factual_conservado";
  if(job && complemento && !job.request_key.startsWith("comercial-resolucion:")) {
    const [mensaje]=await sql`update message set text=text||E'\n\n'||${complemento}
      where id=${String(job.message_id)} and organization_id=${org} and conversation_id=${hilo}
        and status='pending' and char_length(text||E'\n\n'||${complemento})<=4096 returning id`;
    if(mensaje) resultado="aviso_contextual_preparado";
  }
  await sql`update dispatch set snapshot=snapshot||${JSON.stringify({resultado})}::jsonb where id=${id} and organization_id=${org}`;
  return {resultadoNegocio:resultado};
}
