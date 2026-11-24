import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { getSql } from "@/lib/db";
import type { Actor, Comando } from "../contracts";
import { ComercialError } from "../contracts";
import { idPedidoPilotoClip } from "./pedido-piloto";
import { clienteClip, configClip, organizacionClip, pilotoClip, urlClip, webhookClip, type AvisoClip, type ConsultaClip } from "./cliente";
import { alcanceCobro, cobrosGenerales, cuentaSpei, identificaPedido, importeDefinitivo, organizacionMetodosPago, metodosPagoAutorizados } from "../metodos-pago";
import { instruccionesSpei } from "../spei";
import { centavosAMxn } from "@/lib/mxn";
import { registrarIngreso } from "../ingresos";

type Config = ReturnType<typeof configClip>;
type ClipComando = Extract<Comando, { action: "clip_enlace" | "clip_enlace_automatico" | "clip_estado" }>;
type Cobro = {
  organization_id: string; pedido_id: string; intento_id: string; clip_id: string | null;
  cotizacion_id: string; url: string | null; importe: number; estado: string;
  provider_updated_at: Date | null; expires_at: Date | null; job_id: string | null;
  recibo: string | null; transaccion_id: string | null; incidencia: string | null;
  metodo_solicitado: "tarjeta" | "oxxo" | null;
};
const estados = {
  CHECKOUT_CREATED: "generado",
  CHECKOUT_PENDING: "en_verificacion",
  CHECKOUT_COMPLETED: "pagado",
  CHECKOUT_CANCELLED: "cancelado",
  CHECKOUT_EXPIRED: "vencido",
} as const;

async function auditar(sql: TransactionSql, cobro: Cobro, actor: string, action: string, data: object) {
  await sql`insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
    values(${randomUUID()},${cobro.organization_id},${cobro.cotizacion_id},${actor},${action},${JSON.stringify(data)}::jsonb)`;
}

async function auditarDiferenciaClip(sql: TransactionSql, cobro: Cobro, motivo: string) {
  const [anterior] = await sql`select 1 from comercial_evento where organization_id=${cobro.organization_id}
    and cotizacion_id=${cobro.cotizacion_id} and action='clip_diferencia' and data->>'pedidoId'=${cobro.pedido_id}
    and data->>'motivo'=${motivo}`;
  if (!anterior) await auditar(sql, cobro, "clip", "clip_diferencia", { pedidoId: cobro.pedido_id, motivo });
}

function buscar(config: Config, intento: string | null, clipId: string | null) {
  return getSql()<Cobro[]>`select cc.*, p.cotizacion_id from comercial_cobro_clip cc
    join comercial_pedido p on p.id=cc.pedido_id and p.organization_id=cc.organization_id
    where cc.organization_id=${config.org} and
      (cc.intento_id=${intento}::uuid or (${intento}::uuid is null and cc.clip_id=${clipId}::uuid))`;
}

type Oferta = { pedido: string; importe: number; cuenta: string; hilo: string; dispatch: string };
type Reserva = { cobro: Cobro | null; nuevo: boolean; manual: string; oferta?: Oferta; speiJob?: string };

async function reservar(config: { org: string; clip: boolean }, cmd: ClipComando, bot: boolean): Promise<Reserva> {
  return getSql().begin(async sql => {
    const [pedido] = await sql`select p.*, v.snapshot, q.accepted_message_id from comercial_pedido p
      join comercial_cotizacion q on q.organization_id=p.organization_id and q.id=p.cotizacion_id
      join comercial_version v on v.organization_id=p.organization_id and v.cotizacion_id=q.id and v.version=p.version
      join conversation c on c.id=q.conversation_id and c.organization_id=q.organization_id and c.contact_id=q.contact_id
      where p.organization_id=${config.org} and q.id=${cmd.cotizacionId} and q.conversation_id=${cmd.conversationId}
        and q.estado='aceptada' and q.accepted_message_id is not null and q.aprobada_version=p.version and q.version=p.version
        and c.channel='whatsapp' and c.is_test=false
        and not exists(select 1 from demo_session s where s.organization_id=c.organization_id and s.conversation_id=c.id and s.kind='external' and s.state='active')
        and not exists(select 1 from demo_whatsapp_link l
          join demo_session s on s.organization_id=l.organization_id and s.id=l.external_session_id
          join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
          where s.organization_id=c.organization_id and s.conversation_id=c.id and r.mode<>'commercial')
      for update of p`;
    if (!pedido) throw new ComercialError("clip_pedido_no_disponible", 404);
    const general = cobrosGenerales(config.org);
    if (general && bot && cmd.action === "clip_estado") {
      const [origen] = await sql`select m.text from dispatch d
        join message m on m.organization_id=d.organization_id and m.conversation_id=d.conversation_id
        where d.organization_id=${config.org} and d.conversation_id=${cmd.conversationId}
          and d.id=${cmd.dispatchId ?? null} and m.id=${cmd.mensajeId ?? null} and d.message_ids ? m.id
          and d.scope_kind='commercial' and d.status in ('en_vuelo','entregado')
          and m.scope_kind='commercial' and m.direction='in'
          and m.created_at between clock_timestamp()-interval '24 hours' and clock_timestamp()`;
      if (!origen || !await identificaPedido(sql, config.org, cmd.conversationId, pedido.id, origen.text ?? ""))
        throw new ComercialError("seleccionar_pedido", 422);
    }
    let oferta: Oferta | undefined;
    if (cmd.action !== "clip_estado") {
      if (!alcanceCobro(config.org, cmd.conversationId, pedido.id)) throw new ComercialError("clip_piloto_no_autorizado", 403);
      const paralelo = metodosPagoAutorizados(config.org, cmd.conversationId, pedido.id);
      if (!paralelo && cmd.metodoPago) throw new ComercialError("metodo_no_disponible", 422);
      const automatico = cmd.action === "clip_enlace_automatico";
      if (automatico && ((!cobrosGenerales(config.org) && pedido.id !== idPedidoPilotoClip(config.org, cmd.conversationId, cmd.cotizacionId, pedido.version)) ||
          cmd.mensajeId !== pedido.accepted_message_id)) {
        throw new ComercialError("clip_aceptacion_no_autorizada", 403);
      }
      const [origen] = await sql`select m.text,z.account_ref,c.channel_thread_ref from dispatch d join message m
        on m.organization_id=d.organization_id and m.conversation_id=d.conversation_id and m.id=${cmd.mensajeId}
        join conversation c on c.organization_id=d.organization_id and c.id=d.conversation_id
        join zernio_whatsapp_credentials z on z.organization_id=c.organization_id and z.enabled
        where d.id=${cmd.dispatchId} and d.organization_id=${config.org} and d.conversation_id=${cmd.conversationId}
          and d.scope_kind='commercial' and d.status in ('en_vuelo','entregado')
          and m.direction='in' and m.scope_kind='commercial' and d.message_ids ? m.id and m.created_at<=clock_timestamp()
          and m.created_at>clock_timestamp()-interval '24 hours'
          and c.ai_enabled and c.handoff_at is null and c.handoff_pending_message_id is null
          and c.channel_thread_ref is not null
          and c.last_inbound_at between clock_timestamp()-interval '24 hours' and clock_timestamp()
          and exists(select 1 from agent_profile a where a.organization_id=c.organization_id and a.enabled)
          and not exists(select 1 from demo_whatsapp_link l
            join demo_session s on s.organization_id=l.organization_id and s.id=l.external_session_id
            join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
            where s.organization_id=c.organization_id and s.conversation_id=c.id
              and (r.mode<>'commercial' or d.first_message_at<=r.blocked_since))
          and (${automatico}::boolean or (m.text ~* '((quiero|deseo|necesito|voy a) +pagar|((m[aá]nda|env[ií]a|p[aá]sa|compart)[[:alpha:]]*|dame|quiero|necesito|p[áa]same)[^.!?]{0,45}(enlace|link)|^(el |un )?(enlace|link) (de|para) pagar?)'
          and m.text ~* '(pago|pagar|clip|cobro)'
          and m.text !~* '\\yno[[:space:]]+(quiero|deseo|voy|necesito|puedo|me[[:space:]]+mandes|envíes)')) `;
      if (!origen || process.env.ZERNIO_WHATSAPP_ENABLED !== "true") throw new ComercialError("clip_envio_no_autorizado", 422);
      if (general && !automatico && !await identificaPedido(sql, config.org, cmd.conversationId, pedido.id, origen.text ?? ""))
        throw new ComercialError("seleccionar_pedido", 422);
      if (general && importeDefinitivo(pedido.snapshot) === null)
        throw new ComercialError("clip_condiciones_no_definitivas", 422);
      if (paralelo) {
        if (pedido.estado === "pagado" || pedido.estado === "cancelado") return { cobro: null, nuevo: false, manual: pedido.estado };
        if (pedido.enlace || pedido.evidencia) throw new ComercialError("clip_pedido_con_otro_cobro");
        const importe = importeDefinitivo(pedido.snapshot);
        if (importe === null) throw new ComercialError("clip_condiciones_no_definitivas", 422);
        oferta = { pedido: pedido.id, importe, cuenta: origen.account_ref, hilo: origen.channel_thread_ref, dispatch: cmd.dispatchId };
        await sql`insert into comercial_oferta_pago(pedido_id,organization_id,importe) values(${pedido.id},${config.org},${importe}) on conflict do nothing`;
        if (cuentaSpei()) await sql`insert into comercial_cobro_spei(pedido_id,organization_id,importe,referencia)
          values(${pedido.id},${config.org},${importe},${"MN" + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}) on conflict(pedido_id) do nothing`;
      }
    }
    const [previo] = await sql<Cobro[]>`select cc.*, p.cotizacion_id from comercial_cobro_clip cc join comercial_pedido p on p.id=cc.pedido_id
      where cc.organization_id=${config.org} and cc.pedido_id=${pedido.id}`;
    const [spei] = await sql`select job_id from comercial_cobro_spei where organization_id=${config.org} and pedido_id=${pedido.id}`;
    if (cmd.action === "clip_estado") return { cobro: previo ?? null, nuevo: false, manual: pedido.estado, speiJob: spei?.job_id };
    if (spei && !oferta) throw new ComercialError("spei_requiere_conciliacion");
    if (previo || !config.clip) return { cobro: previo ?? null, nuevo: false, manual: pedido.estado, oferta };
    if (pedido.estado !== "pendiente" || pedido.enlace || pedido.evidencia) throw new ComercialError("clip_pedido_con_otro_cobro");
    // El pago único se toma de la versión aceptada. La mensualidad tiene su propio acuerdo.
    if (cmd.action === "clip_enlace_automatico" &&
        (typeof pedido.snapshot?.condiciones !== "string" || !pedido.snapshot.condiciones.trim() ||
          !Number.isSafeInteger(pedido.snapshot.mensual) || pedido.snapshot.mensual < 0 ||
          pedido.snapshot.pendientes?.some((p: { estado: string }) => p.estado === "pendiente"))) {
      throw new ComercialError("clip_condiciones_no_definitivas", 422);
    }
    const importe: unknown = pedido.snapshot?.unico;
    if (pedido.snapshot?.moneda !== "MXN" || typeof importe !== "number" || !Number.isSafeInteger(importe) ||
        importe < 100 || importe > 100_000_000) throw new ComercialError("clip_importe_no_disponible", 422);
    const [nuevo] = await sql<Cobro[]>`insert into comercial_cobro_clip(organization_id,pedido_id,intento_id,importe,estado)
      values(${config.org},${pedido.id},${randomUUID()},${importe},'creando') returning *, ${cmd.cotizacionId}::text as cotizacion_id`;
    await auditar(sql, nuevo!, `bot:${cmd.conversationId}`, "clip_reserva", { pedidoId: pedido.id, mensajeId: cmd.mensajeId });
    return { cobro: nuevo!, nuevo: true, manual: pedido.estado, oferta };
  });
}

async function crear(config: Config, cobro: Cobro) {
  let creado;
  let url;
  try {
    const metodos = cobro.metodo_solicitado === null ? config.metodos : config.metodos.filter(m =>
      cobro.metodo_solicitado === "oxxo" ? m === "cash" : m !== "cash");
    if (!metodos.length) throw new ComercialError("clip_creacion_rechazada", 503);
    creado = await clienteClip({ ...config, metodos }).crear(cobro.pedido_id, cobro.intento_id, cobro.importe);
    url = urlClip(creado.payment_request_url);
  } catch (error) {
    const estado = error instanceof ComercialError && error.code === "clip_creacion_rechazada" ? "creacion_rechazada" : "incierto";
    await getSql().begin(async sql => {
      const actualizados = await sql`update comercial_cobro_clip set estado=${estado}
        where organization_id=${config.org} and pedido_id=${cobro.pedido_id} and estado='creando' and clip_id is null returning pedido_id`;
      if (actualizados.length) await auditar(sql, cobro, "clip", "clip_creacion", { estado, pedidoId: cobro.pedido_id });
    });
    return;
  }
  await getSql()`update comercial_cobro_clip set clip_id=${creado.payment_request_id},url=${url},expires_at=${creado.expires_at}::timestamptz
    where organization_id=${config.org} and pedido_id=${cobro.pedido_id} and clip_id is null`;
}

function validar(config: Config, cobro: Cobro, id: string, confirmado: ConsultaClip) {
  if (confirmado.payment_request_id !== id || confirmado.metadata.external_reference !== cobro.pedido_id ||
      confirmado.amount !== cobro.importe || (cobro.clip_id ? cobro.clip_id !== id : confirmado.webhook_url !== webhookClip(config, cobro.intento_id)) ||
      (confirmado.status === "CHECKOUT_COMPLETED" && !confirmado.receipt_no)) {
    throw new ComercialError("clip_evidencia_no_coincide", 503);
  }
}

async function evidenciaAdicional(config: Config, checkout: ConsultaClip, cobro: Cobro, aviso?: AvisoClip) {
  const clip = clienteClip(config);
  let transaccion = checkout.status === "CHECKOUT_COMPLETED" ? checkout.transaction_id ?? null : null;
  let metodo: string | null = checkout.payment_type ?? null;
  let incidencia: string | null = null;
  let incidenciaId: string | null = null;
  if (checkout.status !== "CHECKOUT_COMPLETED" || !checkout.receipt_no) return { metodo, transaccion, incidencia, incidenciaId };

  const evento = aviso && "resource" in aviso ? aviso : null;
  const id = transaccion ?? cobro.transaccion_id ?? (evento?.resource === "CHECKOUT" ? evento.transaction_id : null);
  if (id) {
    // El identificador extraído del aviso solo se guarda si la API corrobora el recibo.
    const pago = await clip.pago(id).catch(() => null);
    if (pago?.id === id && pago.receipt_no === checkout.receipt_no && pago.amount === checkout.amount) {
      transaccion = id;
      if (pago.payment_method?.type === "cash") metodo = "CASH";
      if (["credit_card", "debit_card"].includes(pago.payment_method?.type ?? "")) metodo = "CARD";
      if (pago.status === "disputed") incidencia = "disputa";
      if (pago.status === "refunded") incidencia = "reembolsado";
      if (pago.status_detail?.code === "AP-REF01") incidencia = "reembolso_parcial";
    }
  }
  if (evento?.resource === "REFUND" && evento.resource_status === "APPROVED" && !evento.transaction_id) {
    throw new ComercialError("clip_evidencia_no_coincide", 503);
  }
  if (evento?.resource === "REFUND" && evento.resource_status === "APPROVED" && evento.transaction_id) {
    const reembolso = await clip.reembolso(evento.transaction_id);
    if (reembolso.id !== evento.transaction_id || reembolso.amount < 1 || reembolso.amount > checkout.amount ||
      (reembolso.reference.type === "receipt" ? reembolso.reference.id !== checkout.receipt_no : !transaccion || reembolso.reference.id !== transaccion)) {
      throw new ComercialError("clip_evidencia_no_coincide", 503);
    }
    if (reembolso.status === "approved") {
      incidenciaId = reembolso.id;
      incidencia = reembolso.amount === checkout.amount ? "reembolsado" : "reembolso_parcial";
    }
  }
  return { metodo, transaccion, incidencia, incidenciaId };
}

async function conciliar(config: Config, cobro: Cobro, id: string, aviso?: AvisoClip) {
  const resultado = await clienteClip(config).consultar(id);
  try {
    validar(config, cobro, id, resultado);
  } catch (error) {
    if (cobro.metodo_solicitado) await getSql().begin(async sql => {
      await sql`select pedido_id from comercial_cobro_clip where organization_id=${config.org} and pedido_id=${cobro.pedido_id} for update`;
      await auditarDiferenciaClip(sql, cobro, resultado.amount !== cobro.importe ? "importe_incorrecto" : "evidencia_no_coincide");
    });
    throw error;
  }
  const url = urlClip(resultado.payment_request_url);
  const estado = estados[resultado.status];
  const proveedor = new Date(resultado.modified_at);
  const { metodo, transaccion, incidencia, incidenciaId } = await evidenciaAdicional(config, resultado, cobro, aviso);
  await getSql().begin(async sql => {
    // El pedido se bloquea primero, también en la ruta administrativa.
    const [pedido] = await sql`select estado from comercial_pedido where organization_id=${config.org} and id=${cobro.pedido_id} for update`;
    const [actual] = await sql<Cobro[]>`select * from comercial_cobro_clip where organization_id=${config.org} and pedido_id=${cobro.pedido_id} for update`;
    if (!pedido || !actual) return;
    validar(config, actual, id, resultado);
    const [oferta] = await sql`select importe from comercial_oferta_pago where organization_id=${config.org} and pedido_id=${cobro.pedido_id}`;
    if (actual.estado === "pagado" && estado === "pagado" && actual.recibo !== resultado.receipt_no) {
      await auditarDiferenciaClip(sql, cobro, "recibo_distinto");
      if (oferta && resultado.receipt_no) await registrarIngreso(sql, { org: config.org, pedido: cobro.pedido_id, cotizacion: cobro.cotizacion_id,
        proveedor: "clip", referencia: resultado.receipt_no, importe: resultado.amount, total: oferta.importe,
        estado: pedido.estado, actor: "clip", evidencia: { checkout: id, transaccion, metodo } });
    }
    if ((actual.provider_updated_at && proveedor < actual.provider_updated_at) ||
      (actual.estado === "pagado" && (estado !== "pagado" || actual.recibo !== resultado.receipt_no)) ||
      (["vencido", "cancelado"].includes(actual.estado) && ["generado", "en_verificacion"].includes(estado)) ||
      (actual.estado === "en_verificacion" && estado === "generado")) return;
    const nuevoReembolso = actual.incidencia === "reembolsado" ? actual.incidencia : incidencia ?? actual.incidencia;
    await sql`update comercial_cobro_clip set clip_id=${id},url=${url},estado=${estado},provider_updated_at=${resultado.modified_at}::timestamptz,
      expires_at=${resultado.expires_at}::timestamptz,verified_at=clock_timestamp(),
      confirmed_at=case when ${estado}='pagado' then coalesce(confirmed_at,clock_timestamp()) else confirmed_at end,
      metodo=case when ${estado}='pagado' and estado<>'pagado' then ${metodo} else coalesce(${metodo},metodo) end,
      recibo=coalesce(${estado === "pagado" ? resultado.receipt_no ?? null : null},recibo),
      transaccion_id=coalesce(${transaccion},transaccion_id),incidencia=${nuevoReembolso},
      incidencia_id=case when ${nuevoReembolso}::text is distinct from incidencia then ${incidenciaId}::uuid
        else coalesce(${incidencia === nuevoReembolso ? incidenciaId : null},incidencia_id) end
      where organization_id=${config.org} and pedido_id=${cobro.pedido_id}`;
    if (estado === "pagado" && oferta && resultado.receipt_no) {
      await registrarIngreso(sql, { org: config.org, pedido: cobro.pedido_id, cotizacion: cobro.cotizacion_id,
        proveedor: "clip", referencia: resultado.receipt_no, importe: resultado.amount, total: oferta.importe,
        estado: pedido.estado, actor: "clip", evidencia: { checkout: id, transaccion, metodo } });
    } else if (estado === "pagado" && pedido.estado !== "pagado" && pedido.estado !== "cancelado") {
      await sql`update comercial_pedido set estado='pagado',evidencia=${"Clip Checkout · recibo " + resultado.receipt_no}
        where organization_id=${config.org} and id=${cobro.pedido_id}`;
    }
    if (estado === "pagado" && metodo && actual.metodo_solicitado &&
        (actual.metodo_solicitado === "oxxo" ? metodo !== "CASH" : metodo !== "CARD")) {
      await auditarDiferenciaClip(sql, cobro, "metodo_distinto");
    }
    if (estado !== actual.estado || nuevoReembolso !== actual.incidencia) {
      await auditar(sql, cobro, "clip", "clip_verificacion", {
        pedidoId: cobro.pedido_id, clipId: id, estado, incidencia: nuevoReembolso, recibo: resultado.receipt_no,
        evento: aviso && "resource" in aviso ? aviso.id : undefined,
      });
    }
  });
}

export async function recibirClip(config: Config, intento: string | null, aviso: AvisoClip) {
  const id = "payment_request_id" in aviso ? aviso.payment_request_id : aviso.id;
  const [cobro] = await buscar(config, intento, id);
  if (!cobro || cobro.estado === "creacion_rechazada" || (cobro.clip_id && cobro.clip_id !== id)) return;
  await conciliar(config, cobro, id, aviso);
}

export async function ejecutarClip(actor: Actor, cmd: ClipComando) {
  const org = organizacionClip() ?? organizacionMetodosPago();
  if (!org) throw new ComercialError("clip_no_disponible", 404);
  if (org !== actor.organizationId ||
      (actor.userId ? !["admin", "owner"].includes(actor.role) || cmd.action !== "clip_estado"
        : actor.role !== "bot" || cmd.conversationId !== actor.conversationId)) {
    throw new ComercialError("sin_permiso", 403);
  }
  if ((!actor.userId || cmd.action !== "clip_estado") && !alcanceCobro(org, cmd.conversationId)) {
    throw new ComercialError("clip_piloto_no_autorizado", 403);
  }
  const paralelo = organizacionMetodosPago() === org && alcanceCobro(org, cmd.conversationId);
  let config: Config | null = null;
  try { config = configClip(); } catch (error) { if (!paralelo) throw error; }
  const reserva = await reservar({ org, clip: Boolean(config) }, cmd, !actor.userId);
  if (reserva.oferta) {
    let clipUsable = false;
    if (config && reserva.cobro) {
      let cobro = reserva.cobro;
      if (reserva.nuevo) {
        await crear(config, cobro);
        const [guardado] = await buscar(config, cobro.intento_id, null);
        if (guardado) cobro = guardado;
      }
      if (cobro.clip_id) {
        try { await conciliar(config, cobro, cobro.clip_id); clipUsable = true; } catch { /* La transferencia sigue disponible. */ }
      }
    }
    const resultado = await encolarOferta(org, cmd, reserva.oferta, clipUsable);
    return { estado: resultado?.estado ?? "pendiente", estadoPedido: resultado?.estado ?? reserva.manual,
      envio: resultado?.envio ?? null, opcionesEnviadas: resultado?.opciones ?? [] };
  }
  if (reserva.speiJob && !reserva.cobro) {
    const [job] = await getSql()`select status from zernio_whatsapp_outbox where organization_id=${org} and id=${reserva.speiJob}`;
    return { estado: reserva.manual, estadoPedido: reserva.manual, metodoPago: "spei", envio: job?.status ?? null };
  }
  if (!reserva.cobro) return { estado: "pendiente", estadoPedido: reserva.manual };
  const cuenta = config ?? configClip();
  let cobro = reserva.cobro;
  if (reserva.nuevo) {
    await crear(cuenta, cobro);
    const [guardado] = await buscar(cuenta, cobro.intento_id, null);
    if (guardado) cobro = guardado;
  }
  if (cobro.clip_id) await conciliar(cuenta, cobro, cobro.clip_id);
  if (cmd.action !== "clip_estado") await encolarEnlace(cuenta, cobro, cmd);
  const [lectura] = await getSql()`select
    case when cc.estado='generado' and cc.expires_at<=clock_timestamp() then 'vencido'
         when cc.estado='creando' and cc.created_at<clock_timestamp()-interval '30 seconds' then 'incierto'
         else cc.estado end as estado,
    cc.incidencia,p.estado as estado_pedido,j.status as envio
    from comercial_cobro_clip cc join comercial_pedido p on p.id=cc.pedido_id and p.organization_id=cc.organization_id
    left join zernio_whatsapp_outbox j on j.id=cc.job_id and j.organization_id=cc.organization_id
    where cc.organization_id=${org} and cc.pedido_id=${cobro.pedido_id}`;
  return { estado: lectura!.estado, estadoPedido: lectura!.estado_pedido, incidencia: lectura!.incidencia, envio: lectura!.envio,
    ...(cobro.metodo_solicitado && { metodoPago: cobro.metodo_solicitado }) };
}

function textoOferta(importe: number, url: string | null, spei: string | null) {
  return ["Tu contratación con ModoNext quedó registrada.", `Total a pagar: $${centavosAMxn(importe)} MXN.`,
    url && `Pago con Clip\n${url}\nElige en el enlace cualquiera de los métodos disponibles.`, spei,
    url && spei && "Puedes utilizar cualquiera de las dos opciones. Solo necesitas pagar una vez.",
    spei && "Si realizas una transferencia, envíame tu comprobante por este chat para revisarlo."].filter(Boolean).join("\n\n");
}

async function encolarOferta(org: string, cmd: ClipComando, oferta: Oferta, clipUsable: boolean) {
  return getSql().begin(async sql => {
    await sql`select id from organization where id=${org} for update`;
    const [actual] = await sql`select o.*,p.estado,cc.url,cc.estado as clip_estado,cc.created_at as clip_creado,
      (cc.expires_at>clock_timestamp()) as vigente,s.referencia,j.status as envio
      from comercial_oferta_pago o join comercial_pedido p on p.id=o.pedido_id and p.organization_id=o.organization_id
      left join comercial_cobro_clip cc on cc.pedido_id=p.id and cc.organization_id=p.organization_id
      left join comercial_cobro_spei s on s.pedido_id=p.id and s.organization_id=p.organization_id
      left join zernio_whatsapp_outbox j on j.id=o.job_id and j.organization_id=o.organization_id
      where o.organization_id=${org} and o.pedido_id=${oferta.pedido} for update of p,o`;
    if (!actual) return null;
    if (actual.job_id || !["pendiente", "en_verificacion"].includes(actual.estado)) return { estado: actual.estado, envio: actual.envio,
      opciones: [actual.incluye_clip && "clip", actual.incluye_spei && "spei"].filter(Boolean) };
    if (actual.clip_estado === "creando" && Date.now() - new Date(actual.clip_creado).getTime() < 30_000) return null;
    const url = clipUsable && actual.vigente && ["generado", "en_verificacion"].includes(actual.clip_estado) ? actual.url as string : null;
    const banco = cuentaSpei();
    const spei = banco && actual.referencia ? instruccionesSpei(banco, oferta.importe, actual.referencia) : null;
    if (!url && !spei) return null;
    const mensaje = randomUUID(), job = randomUUID();
    await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,ai_generated)
      values(${mensaje},${org},${cmd.conversationId},'out','text',${textoOferta(oferta.importe,url,spei)},'pending','ai',true)`;
    await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status,source_dispatch_id)
      values(${job},${org},${cmd.conversationId},${mensaje},${oferta.cuenta},${oferta.hilo},${"comercial-opciones:" + oferta.pedido},'pendiente',${oferta.dispatch})`;
    await sql`update comercial_oferta_pago set job_id=${job},incluye_clip=${Boolean(url)},incluye_spei=${Boolean(spei)} where pedido_id=${oferta.pedido} and organization_id=${org}`;
    if (spei) await sql`update comercial_cobro_spei set mensaje_id=${mensaje} where pedido_id=${oferta.pedido} and organization_id=${org}`;
    return { estado: actual.estado, envio: "pendiente", opciones: [url && "clip", spei && "spei"].filter(Boolean) };
  });
}

async function encolarEnlace(config: Config, cobro: Cobro, cmd: Exclude<ClipComando, { action: "clip_estado" }>) {
  const conversacion = cmd.conversationId;
  await getSql().begin(async sql => {
    // El cambio de ruta del WhatsApp toma primero el candado de organización.
    await sql`select id from organization where id=${config.org} for update`;
    const [actual] = await sql`select cc.*,z.account_ref,c.channel_thread_ref from comercial_cobro_clip cc
      join comercial_pedido p on p.id=cc.pedido_id and p.organization_id=cc.organization_id
      join comercial_cotizacion q on q.id=p.cotizacion_id and q.organization_id=p.organization_id
      join conversation c on c.id=q.conversation_id and c.organization_id=q.organization_id
      join zernio_whatsapp_credentials z on z.organization_id=c.organization_id and z.enabled
      where cc.organization_id=${config.org} and cc.pedido_id=${cobro.pedido_id} and c.id=${conversacion}
        and cc.job_id is null and cc.estado in ('generado','en_verificacion') and cc.expires_at>clock_timestamp()
        and p.estado in ('pendiente','en_verificacion') and c.ai_enabled and c.handoff_at is null
        and c.handoff_pending_message_id is null and c.channel_thread_ref is not null
        and c.last_inbound_at between clock_timestamp()-interval '24 hours' and clock_timestamp()
        and exists(select 1 from dispatch d where d.organization_id=c.organization_id and d.conversation_id=c.id
          and d.id=${cmd.dispatchId} and d.scope_kind='commercial' and d.status in ('en_vuelo','entregado')
          and not exists(select 1 from demo_whatsapp_link l
            join demo_session s on s.organization_id=l.organization_id and s.id=l.external_session_id
            join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
            where s.organization_id=c.organization_id and s.conversation_id=c.id
              and (r.mode<>'commercial' or d.first_message_at<=r.blocked_since)))
      for update of cc`;
    if (!actual?.url) return;
    const message = randomUUID(), job = randomUUID();
    const text = "Aquí tienes tu enlace de pago de ModoNext con Clip:\n" + actual.url;
    await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,ai_generated)
      values(${message},${config.org},${conversacion},'out','text',${text},'pending','ai',true)`;
    await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status,source_dispatch_id)
      values(${job},${config.org},${conversacion},${message},${actual.account_ref},${actual.channel_thread_ref},${"comercial-clip:" + cobro.intento_id},'pendiente',${cmd.dispatchId})`;
    await sql`update comercial_cobro_clip set job_id=${job} where organization_id=${config.org} and pedido_id=${cobro.pedido_id}`;
    await auditar(sql, cobro, `bot:${conversacion}`, "clip_envio", { pedidoId: cobro.pedido_id, jobId: job, messageId: message });
  });
}

export async function motivoBloqueoCobro(job: { id: string; organizationId: string }, spei = false, combinado = false) {
  const general = cobrosGenerales(job.organizationId);
  const piloto = process.env.COMERCIAL_COBROS_ALCANCE === "organizacion" ? null : pilotoClip();
  if ((spei || combinado ? organizacionMetodosPago() : organizacionClip()) !== job.organizationId || (!piloto && !general) ||
      process.env.ZERNIO_WHATSAPP_ENABLED !== "true") return "clip_desactivado";
  const banco = spei || combinado ? cuentaSpei() : null;
  if (spei && !banco) return "spei_desactivado";
  const [permitido] = await getSql()`select coalesce(s.referencia,sp.referencia) as referencia,coalesce(s.importe,o.importe) as importe,m.text,
    o.incluye_spei,o.incluye_clip,cp.url,cp.estado,(cp.expires_at>clock_timestamp()) as vigente
    from zernio_whatsapp_outbox j
    left join comercial_cobro_clip cc on cc.organization_id=j.organization_id and cc.job_id=j.id and not ${spei}
    left join comercial_cobro_spei s on s.organization_id=j.organization_id and s.job_id=j.id and ${spei}
    left join comercial_oferta_pago o on o.organization_id=j.organization_id and o.job_id=j.id and ${combinado}
    left join comercial_cobro_clip cp on cp.organization_id=o.organization_id and cp.pedido_id=o.pedido_id
    left join comercial_cobro_spei sp on sp.organization_id=o.organization_id and sp.pedido_id=o.pedido_id
    join comercial_pedido p on p.id=coalesce(cc.pedido_id,s.pedido_id,o.pedido_id) and p.organization_id=j.organization_id
    join message m on m.organization_id=j.organization_id and m.id=j.message_id
    join comercial_cotizacion q on q.id=p.cotizacion_id and q.organization_id=p.organization_id
    join conversation c on c.id=j.conversation_id and c.organization_id=j.organization_id and c.id=q.conversation_id and c.contact_id=q.contact_id
    join dispatch d on d.id=j.source_dispatch_id and d.organization_id=j.organization_id and d.conversation_id=c.id
    where j.id=${job.id} and j.organization_id=${job.organizationId} and c.channel='whatsapp' and c.is_test=false
      and (${general} or (c.id=${piloto?.conversacion ?? null} and p.id=${piloto?.pedido ?? null}))
      and exists(select 1 from agent_profile a where a.organization_id=c.organization_id and a.enabled)
      and c.channel_thread_ref=j.thread_ref and c.ai_enabled and c.handoff_at is null and c.handoff_pending_message_id is null
      and c.last_inbound_at between clock_timestamp()-interval '24 hours' and clock_timestamp()
      and ((${combinado} and o.job_id=j.id)
        or (not ${spei} and not ${combinado} and cc.estado in ('generado','en_verificacion') and cc.expires_at>clock_timestamp())
        or (${spei} and s.mensaje_id=j.message_id and not exists(select 1 from comercial_cobro_clip activo
          where activo.pedido_id=p.id and activo.organization_id=p.organization_id)))
      and p.estado in ('pendiente','en_verificacion') and q.estado='aceptada' and q.aprobada_version=p.version and q.version=p.version
      and not exists(select 1 from demo_session s where s.organization_id=c.organization_id and s.conversation_id=c.id and s.kind='external' and s.state='active')
      and not exists(select 1 from demo_whatsapp_link l
        join demo_session s on s.organization_id=l.organization_id and s.id=l.external_session_id
        join demo_identity_route r on r.organization_id=l.organization_id and r.channel='whatsapp' and r.identity_lookup=l.phone_lookup
        where s.organization_id=c.organization_id and s.conversation_id=c.id and (r.mode<>'commercial' or d.first_message_at<=r.blocked_since))`;
  if (combinado && permitido) {
    if (permitido.incluye_clip && (organizacionClip() !== job.organizationId || !permitido.vigente ||
        !["generado", "en_verificacion"].includes(permitido.estado))) return "clip_enlace_no_vigente";
    const instrucciones = banco && permitido.incluye_spei ? instruccionesSpei(banco, permitido.importe, permitido.referencia) : null;
    if (permitido.text !== textoOferta(permitido.importe, permitido.incluye_clip ? permitido.url : null, instrucciones)) return "oferta_no_autorizada";
  }
  if (spei && banco && (!permitido || permitido.text !== instruccionesSpei(banco, permitido.importe, permitido.referencia))) return "spei_envio_no_autorizado";
  return permitido ? null : "clip_envio_no_autorizado";
}
