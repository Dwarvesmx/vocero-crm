import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { centavosAMxn } from "@/lib/mxn";
import { enlaceSeguro } from "./contracts";
import { programarNarrativaAviso } from "./narrativa-aviso";
import { entradaPendienteDeAviso, evidenciaGestion, proyectoCotizacion } from "./seguimiento";
import { cobrosGenerales } from "./metodos-pago";

const destino = z.object({ usuario: z.string().min(1).max(120), conversacion: z.string().min(1).max(120),
  telefono: z.string().regex(/^\+?[1-9]\d{6,14}$/) }).strict();
function destinatarios() {
  try {
    const r = z.array(destino).max(20).safeParse(JSON.parse(process.env.COMERCIAL_ADMIN_WHATSAPP_DESTINATARIOS ?? "[]"));
    return r.success ? r.data : [];
  } catch { return []; }
}

export type TipoAvisoPago = "comprobante" | "liquidado" | "parcial" | "excedente";
export function plantillaPago(tipo: TipoAvisoPago) {
  const nombre = process.env[tipo === "liquidado" ? "COMERCIAL_WHATSAPP_PLANTILLA_PAGO" : "COMERCIAL_WHATSAPP_PLANTILLA_ADMIN"];
  const idioma = process.env.COMERCIAL_WHATSAPP_PLANTILLA_IDIOMA;
  return nombre && /^[a-z0-9_]{1,100}$/.test(nombre) && idioma && /^[a-z]{2}(?:_[A-Z]{2})?$/.test(idioma) ? { nombre, idioma } : null;
}

export async function eventoPago(sql: TransactionSql, entrada: { org: string; pedido: string; cotizacion: string; actor: string;
  tipo: TipoAvisoPago; importe?: number | null; ingreso?: string; comprobante?: string; proveedor?: string }) {
  const evento = randomUUID();
  await sql`insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
    values(${evento},${entrada.org},${entrada.cotizacion},${entrada.actor},${"pago_" + entrada.tipo},
      ${JSON.stringify({ pedidoId: entrada.pedido, importe: entrada.importe ?? null, comprobanteId: entrada.comprobante, ingresoId: entrada.ingreso })}::jsonb)`;
  const [origen] = await sql`select q.conversation_id,s.referencia from comercial_cotizacion q
    left join comercial_cobro_spei s on s.organization_id=q.organization_id and s.pedido_id=${entrada.pedido}
    where q.organization_id=${entrada.org} and q.id=${entrada.cotizacion}`;
  if (!origen) return evento;
  let enlace: string | null = null;
  try { enlace = new URL(`/comercial?pedido=${encodeURIComponent(entrada.pedido)}`, enlaceSeguro(process.env.APP_BASE_URL ?? "")).href; } catch { /* Mantener la alerta interna. */ }
  const folio = origen.referencia ?? entrada.pedido;
  const monto = entrada.importe == null ? "Sin importe declarado" : `$${centavosAMxn(entrada.importe)} MXN`;
  const asunto = { comprobante: "Comprobante SPEI por verificar", parcial: "Pago parcial por conciliar",
    excedente: "Excedente por revisar", liquidado: "Pago confirmado" }[entrada.tipo];
  const cliente = entrada.tipo === "liquidado";
  const texto = cliente ? `ModoNext verificó el pago de tu contratación por ${monto}. Tu pedido quedó liquidado. ¡Muchas gracias por tu confianza!` :
    `ModoNext — ${asunto}\nPedido: ${folio}\n${entrada.tipo === "comprobante" && entrada.importe != null ? "Importe declarado: " : ""}${monto}\nRevisa el expediente de pago.\n${enlace ?? ""}`;
  const receptores = cliente ? [{ conversacion: origen.conversation_id, usuario: null }] :
    enlace ? destinatarios().filter(d => d.conversacion !== origen.conversation_id) : [];
  for (const receptor of receptores) await sql`insert into comercial_aviso_pago(id,organization_id,pedido_id,evento_id,tipo,conversacion_id,administrador,texto,parametros)
    values(${randomUUID()},${entrada.org},${entrada.pedido},${evento},${entrada.tipo},${receptor.conversacion},${receptor.usuario},${texto},
      ${JSON.stringify(cliente ? [monto] : [asunto, folio, monto, enlace])}::jsonb)
    on conflict(organization_id,evento_id,conversacion_id) do nothing`;
  return evento;
}

type Aviso = { id: string; organization_id: string; pedido_id:string; conversacion_id: string; administrador: string | null; tipo: TipoAvisoPago;
  texto: string; parametros: string[]; created_at: Date };
async function rutaAviso(sql: TransactionSql, aviso: Aviso) {
  const [ruta] = await sql`select z.account_ref,c.channel_thread_ref,t.phone,
    (c.last_inbound_at between clock_timestamp()-interval '24 hours' and clock_timestamp()) as abierta
    from conversation c join zernio_whatsapp_credentials z on z.organization_id=c.organization_id and z.enabled
    join contact t on t.organization_id=c.organization_id and t.id=c.contact_id
    where c.organization_id=${aviso.organization_id} and c.id=${aviso.conversacion_id} and c.channel='whatsapp'
      and not c.is_test and c.channel_thread_ref is not null
      and not exists(select 1 from demo_session d where d.organization_id=c.organization_id and d.conversation_id=c.id and d.kind='external' and d.state='active')
      and not exists(select 1 from demo_whatsapp_link l join demo_session d on (d.organization_id,d.id)=(l.organization_id,l.external_session_id)
        join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
        where d.organization_id=c.organization_id and d.conversation_id=c.id and r.mode<>'commercial')`;
  if (!ruta) return null;
  if (aviso.administrador) {
    const [miembro] = await sql`select 1 from member where organization_id=${aviso.organization_id} and user_id=${aviso.administrador} and role in ('owner','admin')`;
    if (!miembro || !destinatarios().some(d => d.usuario === aviso.administrador && d.conversacion === aviso.conversacion_id &&
      d.telefono.replace(/^\+/, "") === String(ruta.phone ?? "").replace(/^\+/, ""))) return null;
  }
  return ruta;
}

async function permisoCliente(sql: TransactionSql, aviso: Aviso) {
  if (aviso.administrador) return "autorizado";
  if (!cobrosGenerales(aviso.organization_id)) {
    return (process.env.COMERCIAL_WHATSAPP_CLIENTES_AUTORIZADOS ?? "").split(",")
      .some(id => id.trim() === aviso.conversacion_id) ? "autorizado" : "sin_evidencia";
  }
  const alcance = "avisos de pago por whatsapp";
  const [preferencia] = await sql`select lower(btrim(text, ' .!'))=${"autorizo a modonext a enviarme " + alcance} as autorizado
    from message where organization_id=${aviso.organization_id} and conversation_id=${aviso.conversacion_id}
      and direction='in' and scope_kind='commercial' and type='text' and wa_message_id is not null
      and created_at<=clock_timestamp()
      and lower(btrim(text, ' .!')) in (${"autorizo a modonext a enviarme " + alcance},${"no quiero recibir " + alcance})
    order by created_at desc,id desc limit 1`;
  if(preferencia) return preferencia.autorizado ? "autorizado" : "revocado";
  const alcanceGestion={proyecto:proyectoCotizacion(sql,sql`q.organization_id`,sql`q.id`),cotizacionId:sql`q.id`};
  const [gestion]=await sql`select g."gestionId", previo."gestionId" as anterior,
      ${entradaPendienteDeAviso(sql,sql`q.organization_id`,sql`q.conversation_id`,sql`g.evidencia_en`)} as entrada_pendiente
    from comercial_pedido p
    join comercial_cotizacion q on q.organization_id=p.organization_id and q.id=p.cotizacion_id
    left join lateral (${evidenciaGestion(sql,sql`q.organization_id`,sql`q.conversation_id`,sql`q.contact_id`,alcanceGestion)} limit 1) g on true
    left join lateral (${evidenciaGestion(sql,sql`q.organization_id`,sql`q.conversation_id`,sql`q.contact_id`,{...alcanceGestion,historico:true})} limit 1) previo on g."gestionId" is null
    where p.organization_id=${aviso.organization_id} and p.id=${aviso.pedido_id}
      and q.conversation_id=${aviso.conversacion_id}`;
  if(gestion?.gestionId) return gestion.entrada_pendiente ? "decision_entrante_pendiente" : "autorizado";
  return gestion?.anterior ? "revocado" : "sin_evidencia";
}

export async function prepararAvisosPago() {
  const pendientes = await getSql()<Aviso[]>`select * from comercial_aviso_pago where job_id is null and revisar_at<=clock_timestamp()
    order by revisar_at,id limit 30`;
  for (const fila of pendientes) await getSql().begin(async sql => {
    const [aviso] = await sql<Aviso[]>`select * from comercial_aviso_pago where id=${fila.id} and job_id is null
      and revisar_at<=clock_timestamp() for update skip locked`;
    if (!aviso) return;
    const ruta = await rutaAviso(sql, aviso);
    const permiso = ruta ? await permisoCliente(sql, aviso) : null;
    const plantilla = ruta && !ruta.abierta && permiso === "autorizado" ? plantillaPago(aviso.tipo) : null;
    const motivo = !ruta ? "destino_no_autorizado" : permiso === "revocado" ? "permiso_pago_revocado" :
      permiso === "decision_entrante_pendiente" ? permiso :
      !ruta.abierta && !plantilla ? "sin_plantilla_aprobada" : null;
    if (motivo || !ruta) {
      await sql`update comercial_aviso_pago set motivo=${motivo},revisar_at=clock_timestamp()+interval '5 minutes' where id=${aviso.id}`;
      return;
    }
    const job = randomUUID(), msg = randomUUID();
    await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin)
      values(${msg},${aviso.organization_id},${aviso.conversacion_id},'out',${plantilla ? "template" : "text"},${aviso.texto},'pending',${plantilla ? "template" : "operator"})`;
    await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status)
      values(${job},${aviso.organization_id},${aviso.conversacion_id},${msg},${ruta.account_ref},${ruta.channel_thread_ref},${"comercial-pago:" + aviso.id},'pendiente')`;
    await sql`update comercial_aviso_pago set job_id=${job},motivo=null,
      parametros=${JSON.stringify(plantilla ? [...aviso.parametros, plantilla.nombre, plantilla.idioma] : aviso.parametros)}::jsonb where id=${aviso.id}`;
    if(!aviso.administrador && !plantilla && permiso==="autorizado")
      await programarNarrativaAviso(sql,{org:aviso.organization_id,hilo:aviso.conversacion_id,jobId:job,proyecto:null,tipo:"pago"});
  });
}

export async function rutaAvisoPago(job: { id: string; organizationId: string; threadRef: string; accountRef: string }) {
  return getSql().begin(async sql => {
    const [aviso] = await sql<(Aviso & { clase: string })[]>`select a.*,m.type as clase from comercial_aviso_pago a
      join zernio_whatsapp_outbox j on j.organization_id=a.organization_id and j.id=a.job_id
      join message m on m.organization_id=j.organization_id and m.id=j.message_id
      where a.job_id=${job.id} and a.organization_id=${job.organizationId}`;
    if (!aviso) return { bloqueo: "aviso_no_disponible" };
    const ruta = await rutaAviso(sql, aviso);
    if (!ruta || ruta.account_ref !== job.accountRef || ruta.channel_thread_ref !== job.threadRef) return { bloqueo: "destino_no_autorizado" };
    const permiso = await permisoCliente(sql, aviso);
    if (permiso === "revocado") return { bloqueo: "permiso_pago_revocado" };
    if (permiso === "decision_entrante_pendiente") return { bloqueo: permiso };
    if (aviso.clase !== "template") return ruta.abierta ? {} : { bloqueo: "ventana_cerrada" };
    const plantilla = plantillaPago(aviso.tipo);
    if (!plantilla || permiso !== "autorizado" ||
      plantilla.nombre !== aviso.parametros.at(-2) || plantilla.idioma !== aviso.parametros.at(-1)) return { bloqueo: "sin_plantilla_aprobada" };
    return { plantilla: { ...plantilla, parametros: aviso.parametros.slice(0, -2) } };
  });
}
