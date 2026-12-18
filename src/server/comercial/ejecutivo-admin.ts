import { createHmac } from "node:crypto";
import { z } from "zod";
import { getSql } from "@/lib/db";
import type { SessionContext } from "@/lib/auth/session";
import { leerConfigDespacho } from "@/server/brains/config";
import { consultaAdministrativa, facultadAdminConsultiva } from "./admin-consulta";
import { leerNotasPersonales } from "./productividad-admin";
import { leerTareasAdministrativas } from "./tareas-admin";

const uso = z.object({texto:z.string().min(1).max(20_000),modelo:z.string(),proveedor:z.enum(["openai","openrouter"]),
  entrada:z.number().int().nonnegative().nullable(),salida:z.number().int().nonnegative().nullable()});
const pregunta = z.object({id:z.string().uuid(),texto:z.string().trim().min(1).max(4000),
  contacto:z.string().max(128).optional(),personal:z.boolean()});

function configuracion() {
  const destino=leerConfigDespacho();
  const secreto=process.env.LUKAS_ADMIN_AI_SECRET ?? "";
  const presupuesto=Number(process.env.LUKAS_ADMIN_AI_PRESUPUESTO_DIARIO_USD);
  const tarifaEntrada=Number(process.env.LUKAS_ADMIN_AI_USD_MILLON_ENTRADA);
  const tarifaSalida=Number(process.env.LUKAS_ADMIN_AI_USD_MILLON_SALIDA);
  const cuota=Number(process.env.LUKAS_ADMIN_AI_TURNOS_DIARIOS);
  if (!destino.active || secreto.length<32 || secreto===destino.secret || !Number.isSafeInteger(cuota) || cuota<1 ||
      ![presupuesto,tarifaEntrada,tarifaSalida].every(n=>Number.isFinite(n) && n>0)) return null;
  return {url:new URL("/vocero/admin/interpretar",destino.url),secreto,presupuesto,tarifaEntrada,tarifaSalida,cuota};
}

export async function historialEjecutivo(session:SessionContext, antes?:string, limite=16) {
  if (!facultadAdminConsultiva(session)) return [];
  return getSql()`select id,created_at,data from comercial_evento
    where organization_id=${session.organizationId} and actor=${"admin:"+session.userId}
      and action='admin_turno_ejecutivo' and data->>'estado'<>'en_curso'
      and (${antes ?? null}::text is null or (created_at,id)<(select e.created_at,e.id from comercial_evento e
        where e.id=${antes ?? null} and e.organization_id=${session.organizationId}
        and e.actor=${"admin:"+session.userId} and e.action='admin_turno_ejecutivo'))
    order by created_at desc,id desc limit ${limite}`;
}

export async function buscarProyectosAdmin(session:SessionContext, texto:string) {
  if (!facultadAdminConsultiva(session) || !texto.trim() || texto.length>120) return [];
  return getSql()`select distinct q.data->>'proyecto' proyecto,c.contact_id,p.name cliente
    from comercial_evento q join conversation c on c.organization_id=q.organization_id
      and c.id=q.data->>'conversationId' and not c.is_test
    join contact p on p.organization_id=c.organization_id and p.id=c.contact_id
    where q.organization_id=${session.organizationId} and q.action in ('consulta_interna','preparar')
      and position(lower(${texto.trim()}) in lower(q.data->>'proyecto'))>0
    order by proyecto,cliente,c.contact_id limit 25`;
}

export async function resumenEjecutivo(session:SessionContext, contacto?:string, personal=false) {
  const base=await consultaAdministrativa(session,contacto);
  if (!base || !("gestiones" in base) || !base.gestiones || !base.operacion) return null;
  const tareas=await leerTareasAdministrativas(session.organizationId,personal ? session.userId:undefined);
  const contexto=contacto ? await getSql()`select c.id hilo,m.direction,left(m.text,600) texto,m.created_at
    from conversation c join message m on m.conversation_id=c.id and m.organization_id=c.organization_id
    where c.organization_id=${session.organizationId} and c.contact_id=${contacto} and not c.is_test
      and m.scope_kind='commercial' and m.type='text' order by m.created_at desc,m.id limit 10` : [];
  return {
    pendienteVisible:base.gestiones.length,
    gestiones:base.gestiones.slice(0,16),operacion:base.operacion.slice(0,20),
    tareas:tareas.filter(t=>!t.resuelta && (!contacto || t.destinatario==="personal")).slice(0,12),
    notas:personal ? (await leerNotasPersonales(session)).slice(0,4) : [], contexto,
  };
}

export async function turnoEjecutivo(session:SessionContext, entrada:unknown) {
  const parse=pregunta.safeParse(entrada);
  if (!parse.success || !facultadAdminConsultiva(session)) return false;
  const p=parse.data;
  const base=await resumenEjecutivo(session,p.contacto,p.personal);
  if (!base) return false;
  const org=session.organizationId, actor="admin:"+session.userId;
  const id="admin-turno:"+p.id;
  const config=configuracion();
  const historial=(await historialEjecutivo(session)).filter(h=>
    Boolean(h.data.privado)===p.personal && (h.data.contacto ?? null)===(p.contacto ?? null))
    .slice(0,4).reverse().map(h=>({pregunta:String(h.data.pregunta).slice(0,1200),respuesta:String(h.data.respuesta).slice(0,1600)}));
  const mensaje=JSON.stringify({...base,historial});
  const costo=config ? Math.ceil((Buffer.byteLength(mensaje+p.texto,"utf8")+1000)*config.tarifaEntrada*1000+
    1500*config.tarifaSalida*1000) : 0;
  const sql=getSql();
  const reserva=await sql.begin(async tx=>{
    await tx`select pg_advisory_xact_lock(hashtext('vocero:cuota-admin:'||${org}))`;
    const [s]=await tx`select count(*)::int turnos,coalesce(sum((data->>'reservadoNanoUsd')::bigint),0)::text monto
      from comercial_evento where organization_id=${org} and action='admin_turno_ejecutivo'
      and (data->>'reservadoNanoUsd')::bigint>0 and created_at>=date_trunc('day',clock_timestamp() at time zone 'UTC')`;
    const autorizado=Boolean(config && s && costo>0 && Number(s.turnos)<config.cuota &&
      Number(s.monto)+costo<=config.presupuesto*1e9 && mensaje.length<=36_000);
    const [creado]=await tx`insert into comercial_evento(id,organization_id,actor,action,data)
      values(${id},${org},${actor},'admin_turno_ejecutivo',
        ${JSON.stringify({estado:"en_curso",pregunta:p.texto,reservadoNanoUsd:autorizado?costo:0,privado:p.personal,contacto:p.contacto ?? null})}::jsonb)
      on conflict(id) do nothing returning id`;
    return creado ? {autorizado} : null;
  });
  if (!reserva) return false;
  const inicio=performance.now();
  let generado:z.infer<typeof uso>|undefined;
  if (config && reserva.autorizado) {
    const body=JSON.stringify({turno:p.id,emitido:Math.floor(Date.now()/1000),consulta:p.texto,contexto:mensaje});
    const firma="sha256="+createHmac("sha256",config.secreto).update(body).digest("hex");
    try {
      const res=await fetch(config.url,{method:"POST",headers:{"Content-Type":"application/json","X-Admin-Signature":firma},
        body,signal:AbortSignal.timeout(22000),redirect:"error",cache:"no-store"});
      if (res.ok) {
        const valid=uso.safeParse(await res.json());
        if (valid.success) generado=valid.data;
      }
    } catch {
      // La reserva queda contabilizada si el proveedor pudo procesar la entrada.
    }
  }
  const tablero=base.gestiones.filter(g=>["urgente","critica","vencida"].includes(g.prioridad)).length;
  const respuesta=generado?.texto ??
    `Resumen de Vocero: ${base.pendienteVisible} gestiones visibles, ${tablero} de prioridad alta en la muestra y ${base.tareas.length} tareas abiertas en esta vista. Puedes abrir cada gestión o registrar un acuerdo desde el panel. La interpretación del mensaje no está disponible en este turno.`;
  const data={estado:"respondido",latenciaMs:Math.round(performance.now()-inicio),
    contextoBytes:reserva.autorizado?Buffer.byteLength(mensaje,"utf8"):0,modo:generado ? "modelo" : "resumen_vocero",respuesta,uso:generado?
    {modelo:generado.modelo,proveedor:generado.proveedor,entrada:generado.entrada,salida:generado.salida}:null};
  await sql`update comercial_evento set data=data||${JSON.stringify(data)}::jsonb where id=${id}
    and organization_id=${org} and actor=${actor} and action='admin_turno_ejecutivo'`;
  return true;
}
