import type { Sql, TransactionSql } from "postgres";
import { getSql } from "@/lib/db";
import { proyectoCotizacion } from "./seguimiento";

type Db = Sql | TransactionSql;
const HORA = 3_600_000;
const VENTANA = 24 * HORA;

function horaConfig(value: string | undefined, defecto: number, limite: number) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n < limite ? n : defecto;
}

export function configuracionAlertas(env: NodeJS.ProcessEnv = process.env) {
  const urgente = horaConfig(env.ADMIN_ALERTA_HORA_URGENCIA, 20, 24);
  const critica = horaConfig(env.ADMIN_ALERTA_HORA_CRITICA, 22, 24);
  const orden = urgente < critica ? { urgente, critica } : { urgente: 20, critica: 22 };
  return { intermedia: horaConfig(env.ADMIN_ALERTA_HORAS_INTERMEDIA, 12, 24 * 365),
    ...orden, ventana: 24 };
}

/** Fuente común del tablero y del barrido. No usa texto del cliente para inferir estados. */
export function gestiones(sql: Db, org: string | null) {
  return sql`
    select e.organization_id, 'consulta'::text tipo, e.id, c.id hilo, c.contact_id,
      e.created_at origen, c.channel, c.last_inbound_at entrada,e.data->>'proyecto' proyecto,
      case when a.fecha>r.created_at then 'en_revision' else coalesce(r.estado,'pendiente') end estado
    from comercial_evento e
    join conversation c on c.organization_id=e.organization_id and c.id=e.data->>'conversationId'
      and c.contact_id=e.data->>'contactoId' and not c.is_test
    left join lateral (
      select coalesce(data->>'estado','resuelta') estado,created_at
      from comercial_evento r where r.organization_id=e.organization_id and r.action='consulta_resolver'
        and r.data->>'consultaId'=e.id and r.data->>'conversationId'=c.id
      order by created_at desc,id desc limit 1
    ) r on true
    left join lateral (
      select max(created_at) fecha from comercial_evento a where a.organization_id=e.organization_id
        and a.action='consulta_contexto' and a.data->>'reanuda'='true'
        and a.data->>'consultaId'=e.id and a.data->>'conversationId'=c.id
    ) a on true
    where e.action='consulta_interna' and (${org}::text is null or e.organization_id=${org})
    union all
    select q.organization_id,'cotizacion',q.id,c.id,c.contact_id,q.created_at,c.channel,c.last_inbound_at,${proyectoCotizacion(sql,sql`q.organization_id`,sql`q.id`)},q.estado
    from comercial_cotizacion q
    join conversation c on c.organization_id=q.organization_id and c.id=q.conversation_id
      and c.contact_id=q.contact_id and not c.is_test
    where (${org}::text is null or q.organization_id=${org})
  `;
}

function estadoAbierto(sql: Db) {
  return sql`estado in ('pendiente','en_revision','requiere_informacion')`;
}

/** Identidad de alerta por gestión (antigüedad) o por entrante (ventana). */
function claveAlerta(sql: Db) {
  return sql`'admin-alerta:'||md5(jsonb_build_array(organization_id,tipo,id,hito,coalesce(episodio,''))::text)`;
}

export async function registrarAltaAdministrativa(sql: TransactionSql, org: string, tipo: "consulta" | "cotizacion",
  id: string, hilo: string) {
  if (process.env.ADMIN_ALERTAS_ENABLED !== "true") return;
  await sql`insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
    select ${claveAlerta(sql)},organization_id,case when tipo='cotizacion' then id end,
      'sistema:pendientes','admin_alerta',
      jsonb_build_object('tipo',tipo,'gestionId',id,'hilo',hilo,'hito',hito,'estado','activa',
        'destinatario','owner_admin','fechaObjetivo',clock_timestamp())
    from (select ${org}::text organization_id,${tipo}::text tipo,${id}::text id,${hilo}::text hilo,
      'alta'::text hito,null::text episodio) fila
    where exists(select 1 from conversation c where c.organization_id=fila.organization_id
      and c.id=fila.hilo and not c.is_test)
    on conflict(id) do nothing`;
}

/** Recupera hitos vencidos tras reinicios. Solo produce eventos internos. */
export async function prepararAlertasAdministrativas(ahora = new Date(), org: string | null = null) {
  if (process.env.ADMIN_ALERTAS_ENABLED !== "true") return;
  const config = configuracionAlertas();
  const instante = ahora.toISOString();
  await getSql().begin(async sql => {
    const [lock] = await sql`select pg_try_advisory_xact_lock(hashtext('vocero:admin-alertas')) adquirido`;
    if (!lock?.adquirido) return;
    await sql`with gestiones as materialized (${gestiones(sql,org)}),
      objetivos as (
        select g.*, fases.hito, fases.fecha, fases.episodio, ${claveAlerta(sql)} alerta
        from gestiones g
        cross join lateral (values
          ('alta', origen, null::text),
          ('intermedia', origen+${config.intermedia}*interval '1 hour', null::text),
          ('urgencia', entrada+${config.urgente}*interval '1 hour', entrada::text),
          ('critica', entrada+${config.critica}*interval '1 hour', entrada::text),
          ('ventana_vencida', entrada+interval '24 hours', entrada::text)
        ) fases(hito,fecha,episodio)
        where ${estadoAbierto(sql)} and fases.fecha<=${instante}::timestamptz at time zone 'UTC'
          and (fases.episodio is null or channel='whatsapp')
      )
      insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
      select alerta,organization_id,case when tipo='cotizacion' then id end,'sistema:pendientes','admin_alerta',
        jsonb_build_object('tipo',tipo,'gestionId',id,'hilo',hilo,'hito',hito,'estado','activa',
          'destinatario','owner_admin','fechaObjetivo',fecha,'episodio',episodio,
          'evaluacionEntrega',case when hito in ('urgencia','critica') then 'sin_resolucion_aprobada_de_gestion_abierta'
            when hito='ventana_vencida' then 'texto_libre_no_disponible' end)
      from objetivos where not exists(select 1 from comercial_evento e where e.id=objetivos.alerta)
      order by fecha,alerta limit 300
      on conflict(id) do nothing`;
    await sql`with gestiones as materialized (${gestiones(sql,org)}),
      cierre as (
        select e.id,e.organization_id,e.cotizacion_id,e.data,
          case when g.estado in ('pospuesta','rechazada') then g.estado
            when g.id is null or g.estado not in ('pendiente','en_revision','requiere_informacion') then 'gestion_cerrada'
            else 'ventana_actualizada' end motivo
        from comercial_evento e left join gestiones g on g.organization_id=e.organization_id
          and g.id=e.data->>'gestionId' and g.tipo=e.data->>'tipo'
        where e.action='admin_alerta' and (${org}::text is null or e.organization_id=${org})
          and not exists(select 1 from comercial_evento cierre where cierre.id=e.id||':cierre')
          and (g.id is null or g.estado not in ('pendiente','en_revision','requiere_informacion')
            or (e.data->>'episodio' is not null and g.entrada::text is distinct from e.data->>'episodio'))
      )
      insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
      select id||':cierre',organization_id,cotizacion_id,'sistema:pendientes','admin_alerta_cierre',
        data||jsonb_build_object('estado','cerrada','motivo',motivo,'alertaId',id)
      from cierre order by id limit 300 on conflict(id) do nothing`;
  });
}

export function prioridadGestion(origen: Date, entrada: Date | null, ahora: Date,
  config = configuracionAlertas()) {
  const edad = Math.max(0, ahora.getTime() - origen.getTime());
  const desdeEntrada = entrada ? ahora.getTime() - entrada.getTime() : -1;
  const restante = desdeEntrada >= 0 ? Math.max(0, VENTANA - desdeEntrada) : null;
  const prioridad = restante === 0 ? "vencida" : desdeEntrada >= config.critica*HORA ? "critica"
    : desdeEntrada >= config.urgente*HORA ? "urgente" : edad >= config.intermedia*HORA ? "intermedia" : "nueva";
  return { prioridad, antiguedadHoras: Math.floor(edad / HORA), restanteMinutos: restante === null ? null : Math.floor(restante / 60_000) };
}

export async function leerPendientesAdministrativos(org: string, ahora = new Date(), contacto?: string) {
  const sql = getSql();
  const antes = ahora.toISOString();
  const filtro = contacto ?? null;
  const [gestionesVivas, operacion, alertas] = await Promise.all([
    sql`select g.*, p.name cliente from (${gestiones(sql,org)}) g
      join contact p on p.organization_id=g.organization_id and p.id=g.contact_id
      where ${estadoAbierto(sql)} and (${filtro}::text is null or p.id=${filtro})
      order by g.entrada asc nulls last,g.origen asc,g.id limit 100`,
    sql`with hilos as (select * from conversation where organization_id=${org}
        and not is_test and (${filtro}::text is null or contact_id=${filtro})),
      operaciones as (
      select 'contratacion' tipo,
        e.id,c.id hilo,'pendiente' estado,e.created_at fecha
      from comercial_evento e join hilos c on c.organization_id=e.organization_id and c.id=e.data->>'conversationId'
      where (e.action='aceptar' and exists(select 1 from comercial_cotizacion q where q.organization_id=${org}
          and q.id=e.cotizacion_id and q.estado='aceptada' and q.conversation_id=c.id)
        and not exists(select 1 from comercial_pedido p where p.organization_id=${org} and p.cotizacion_id=e.cotizacion_id))
      union all
      select 'pago',p.id,c.id,p.estado,p.created_at from comercial_pedido p
      join comercial_cotizacion q on q.organization_id=p.organization_id and q.id=p.cotizacion_id
      join hilos c on c.organization_id=q.organization_id and c.id=q.conversation_id
      where p.estado in ('pendiente','en_verificacion')
      union all
      select 'comprobante',a.id,c.id,a.estado,a.created_at from comercial_comprobante a
      join comercial_pedido p on p.organization_id=a.organization_id and p.id=a.pedido_id
      join comercial_cotizacion q on q.organization_id=p.organization_id and q.id=p.cotizacion_id
      join hilos c on c.organization_id=q.organization_id and c.id=q.conversation_id
      where a.estado<>'conciliado'
      union all
      select 'cita',b.id,b.conversation_id,case when b.link_pending then 'enlace_pendiente' else b.status end,b.scheduled_at
      from booking b where b.organization_id=${org} and not b.is_test and b.kind='session' and b.status='agendada'
        and (${filtro}::text is null or b.contact_id=${filtro})
      union all
      select case when d.scope_kind='commercial_followup' then 'seguimiento' else 'incidencia_despacho' end,
        d.id,c.id,d.status,d.not_before from dispatch d
      join hilos c on c.organization_id=d.organization_id and c.id=d.conversation_id
      where (d.scope_kind='commercial_followup' and d.status in ('pendiente','en_vuelo'))
        or (d.scope_kind='commercial' and d.status='caducado_a_humano')
      union all
      select 'entrega',e.id,c.id,coalesce(e.data->>'motivoAviso',e.data->>'motivo','pendiente'),e.created_at
      from comercial_evento e join hilos c on c.organization_id=e.organization_id and c.id=e.data->>'conversationId'
      where ((e.action='consulta_resolver' and e.data->>'estadoAviso' in ('bloqueado','pendiente'))
          or (e.action='aviso_aprobacion' and e.data->>'estado' in ('bloqueado','pendiente')))
        and not exists(select 1 from comercial_evento posterior where posterior.organization_id=e.organization_id
          and posterior.action=e.action and (posterior.created_at,posterior.id)>(e.created_at,e.id)
          and (case when e.action='consulta_resolver' then posterior.data->>'consultaId'=e.data->>'consultaId'
            else posterior.cotizacion_id=e.cotizacion_id end))
      union all
      select 'incidencia_envio',w.id,c.id,w.status,w.updated_at from zernio_whatsapp_outbox w
      join hilos c on c.organization_id=w.organization_id and c.id=w.conversation_id
      where w.status in ('fallido','incierto')
      union all
      select 'sin_respuesta',c.id,c.id,'pendiente',c.last_inbound_at from hilos c
      where c.last_inbound_at is not null and exists(select 1 from message m where m.organization_id=c.organization_id
        and m.conversation_id=c.id and m.direction='in' and m.scope_kind='commercial')
        and not exists(select 1 from message m where m.organization_id=c.organization_id and m.conversation_id=c.id
          and m.direction='out' and m.scope_kind='commercial' and m.created_at>=c.last_inbound_at
          and m.status in ('sent','delivered','read'))
      union all
      select 'integracion',w.id,null,w.status,w.created_at from webhook_event w
      where w.organization_id=${org} and w.status='agotado' and ${filtro}::text is null
      ) select * from operaciones order by (fecha<=${antes}::timestamptz at time zone 'UTC') desc,fecha,id limit 100`,
    sql`select e.id,e.created_at,e.data from comercial_evento e
      left join conversation c on c.organization_id=e.organization_id and c.id=e.data->>'hilo'
      where e.organization_id=${org} and e.action in ('admin_alerta','admin_alerta_cierre')
      and (${filtro}::text is null or c.contact_id=${filtro})
      order by e.created_at desc,e.id desc limit 60`,
  ]);
  return { gestiones: gestionesVivas.map(g => ({
    id: String(g.id), tipo: String(g.tipo), hilo: String(g.hilo), cliente: String(g.cliente ?? ""),
    estado: String(g.estado), proyecto:g.proyecto ? String(g.proyecto) : null, origen: new Date(g.origen).toISOString(),
    ...prioridadGestion(new Date(g.origen), g.channel === "whatsapp" && g.entrada ? new Date(g.entrada) : null, ahora),
  })), operacion, alertas, consultaSinEscrituras: true };
}

export async function contarGestionesAbiertas(org: string, contacto?: string) {
  const sql = getSql();
  const [fila] = await sql`select count(*)::int abiertas,
      count(*) filter (where g.tipo='cotizacion' and g.estado='pendiente')::int cotizaciones
    from (${gestiones(sql,org)}) g where ${estadoAbierto(sql)}
    and (${contacto ?? null}::text is null or g.contact_id=${contacto ?? null})`;
  return { abiertas: Number(fila?.abiertas ?? 0), cotizaciones: Number(fila?.cotizaciones ?? 0) };
}
