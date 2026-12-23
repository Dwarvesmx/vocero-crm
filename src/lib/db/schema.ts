import {
  bigint,
  type PgTableExtraConfigValue,
  foreignKey,
  unique,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Comercial V1: aditivo; importes enteros en centavos MXN y snapshots inmutables.
const comercialOrg = () => text("organization_id").notNull().references(() => organization.id, { onDelete: "restrict" });
export const comercialCatalogo = pgTable("comercial_catalogo", {
  id: text("id").notNull(), organizationId: comercialOrg(), data: jsonb("data").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => [unique().on(t.organizationId, t.id)]);
export const comercialCotizacion = pgTable("comercial_cotizacion", {
  id: text("id").primaryKey(), organizationId: comercialOrg(),
  conversationId: text("conversation_id").notNull().references(() => conversation.id, { onDelete: "restrict" }),
  contactId: text("contact_id").notNull().references(() => contact.id, { onDelete: "restrict" }),
  version: integer("version").notNull(), estado: text("estado").notNull(),
  aprobadaVersion: integer("aprobada_version"), acceptedMessageId: text("accepted_message_id").references(() => message.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [unique().on(t.organizationId,t.id), index("comercial_cotizacion_org_idx").on(t.organizationId,t.conversationId),
  check("comercial_cotizacion_estado_ck",sql`${t.estado} in ('pendiente','aprobada','rechazada','aceptada','pospuesta')`)]);
export const comercialVersion = pgTable("comercial_version", {
  id: text("id").primaryKey(), organizationId: comercialOrg(), cotizacionId: text("cotizacion_id").notNull(),
  version: integer("version").notNull(), snapshot: jsonb("snapshot").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [unique().on(t.organizationId,t.cotizacionId,t.version), foreignKey({columns:[t.organizationId,t.cotizacionId],foreignColumns:[comercialCotizacion.organizationId,comercialCotizacion.id]}).onDelete("restrict")]);
export const comercialPedido = pgTable("comercial_pedido", {
  id: text("id").primaryKey(), organizationId: comercialOrg(), cotizacionId: text("cotizacion_id").notNull(),
  version: integer("version").notNull(), estado: text("estado").notNull().default("pendiente"),
  enlace: text("enlace"), evidencia: text("evidencia"), createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [unique().on(t.organizationId,t.cotizacionId), foreignKey({columns:[t.organizationId,t.cotizacionId],foreignColumns:[comercialCotizacion.organizationId,comercialCotizacion.id]}).onDelete("restrict"),
  check("comercial_pago_estado_ck",sql`${t.estado} in ('pendiente','en_verificacion','pagado','cancelado')`),
  check("comercial_pago_evidencia_ck",sql`${t.estado} <> 'pagado' or (${t.evidencia} is not null and length(trim(${t.evidencia})) > 0)`)]);
export const comercialCobroClip = pgTable("comercial_cobro_clip", {
  pedidoId: text("pedido_id").primaryKey().references(() => comercialPedido.id, { onDelete: "restrict" }),
  organizationId: comercialOrg(),
  intentoId: uuid("intento_id").notNull().unique(),
  clipId: uuid("clip_id").unique(),
  url: text("url"),
  importe: integer("importe").notNull(),
  moneda: text("moneda").notNull().default("MXN"),
  estado: text("estado").notNull(),
  metodo: text("metodo"),
  metodoSolicitado: text("metodo_solicitado"),
  recibo: text("recibo"),
  transaccionId: uuid("transaccion_id"),
  incidencia: text("incidencia"),
  incidenciaId: uuid("incidencia_id"),
  jobId: text("job_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  providerUpdatedAt: timestamp("provider_updated_at"),
  expiresAt: timestamp("expires_at"),
  verifiedAt: timestamp("verified_at"),
  confirmedAt: timestamp("confirmed_at"),
}, t => [
  check("comercial_cobro_clip_importe_check", sql`${t.importe} >= 100`),
  check("comercial_cobro_clip_moneda_check", sql`${t.moneda} = 'MXN'`),
  check("comercial_cobro_clip_estado_check", sql`${t.estado} IN ('creando','incierto','creacion_rechazada','generado','en_verificacion','pagado','vencido','cancelado')`),
  check("comercial_clip_metodo_solicitado_ck", sql`${t.metodoSolicitado} in ('tarjeta','oxxo')`),
]);
export const comercialCobroSpei = pgTable("comercial_cobro_spei", {
  pedidoId: text("pedido_id").primaryKey().references(() => comercialPedido.id, { onDelete: "restrict" }),
  organizationId: comercialOrg(),
  importe: integer("importe").notNull(),
  referencia: text("referencia").unique().notNull(),
  jobId: text("job_id").unique(),
  mensajeId: text("mensaje_id"),
  comprobanteId: text("comprobante_id"),
  rastreo: text("rastreo"),
  verificadoPor: text("verificado_por"),
  conciliadoAt: timestamp("conciliado_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [unique().on(t.organizationId, t.rastreo), check("comercial_spei_importe_ck", sql`${t.importe} >= 100`)]);
export const comercialOfertaPago = pgTable("comercial_oferta_pago", {
  pedidoId: text("pedido_id").primaryKey().references(() => comercialPedido.id), organizationId: comercialOrg(),
  importe: integer("importe").notNull(), jobId: text("job_id").unique(),
  incluyeClip: boolean("incluye_clip").notNull().default(false), incluyeSpei: boolean("incluye_spei").notNull().default(false),
});
export const comercialIngreso = pgTable("comercial_ingreso", {
  id: text("id").primaryKey(), organizationId: comercialOrg(), pedidoId: text("pedido_id").notNull().references(() => comercialPedido.id),
  proveedor: text("proveedor").notNull(), referencia: text("referencia").notNull(), importe: integer("importe").notNull(),
  aplicado: integer("aplicado").notNull(), evidencia: jsonb("evidencia").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [unique().on(t.organizationId,t.proveedor,t.referencia), index("comercial_ingreso_pedido_idx").on(t.pedidoId),
  check("comercial_ingreso_importe_ck", sql`${t.importe}>0 and ${t.aplicado} between 0 and ${t.importe}`)]);
export const comercialComprobante = pgTable("comercial_comprobante", {
  id: text("id").primaryKey(), organizationId: comercialOrg(), pedidoId: text("pedido_id").notNull().references(() => comercialPedido.id),
  mensajeId: text("mensaje_id").notNull(), assetId: text("asset_id").notNull(), huella: text("huella").notNull(),
  importeDeclarado: integer("importe_declarado"), estado: text("estado").notNull().default("recibido"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [unique().on(t.organizationId,t.pedidoId,t.huella), index("comercial_comprobante_pedido_idx").on(t.pedidoId),
  check("comercial_comprobante_estado_ck", sql`${t.estado} in ('recibido','en_revision','conciliado','incidencia')`)]);
export const comercialAvisoPago = pgTable("comercial_aviso_pago", {
  id: text("id").primaryKey(), organizationId: comercialOrg(), pedidoId: text("pedido_id").notNull().references(() => comercialPedido.id),
  eventoId: text("evento_id").notNull(), tipo: text("tipo").notNull(), conversacionId: text("conversacion_id").notNull(),
  administrador: text("administrador"), texto: text("texto").notNull(), parametros: jsonb("parametros").$type<string[]>().notNull(),
  jobId: text("job_id").unique(), motivo: text("motivo"), createdAt: timestamp("created_at").notNull().defaultNow(),
  revisarAt: timestamp("revisar_at").notNull().defaultNow(),
}, t => [unique().on(t.organizationId,t.eventoId,t.conversacionId), index("comercial_aviso_pago_pedido_idx").on(t.pedidoId)]);
export const comercialEvento = pgTable("comercial_evento", {
  id: text("id").primaryKey(), organizationId: comercialOrg(), cotizacionId: text("cotizacion_id"),
  actor: text("actor").notNull(), action: text("action").notNull(), data: jsonb("data").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [index("comercial_evento_org_idx").on(t.organizationId,t.cotizacionId)]);
export const comercialReintento = pgTable("comercial_reintento", {
  organizationId: comercialOrg(), actor: text("actor").notNull(), key: text("key").notNull(),
  hash: text("hash").notNull(), result: jsonb("result").notNull(),
}, t => [unique().on(t.organizationId,t.actor,t.key)]);

/**
 * Tiempo: todas las columnas son `timestamp without time zone` y el marco es
 * UTC. Drizzle lo respeta en ambas direcciones; `now()` de los `defaultNow()`
 * solo lo respeta porque la conexión fija `TimeZone: "UTC"`
 * (ver src/lib/db/index.ts). No cambies una columna a `timestamptz` de forma
 * aislada: al leerla Drizzle seguiría añadiéndole "+0000" salvo que también
 * lleve `{ withTimezone: true }`.
 */

/* ============================================================
 * Auth (Better Auth + plugin organization)
 * ============================================================ */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  activeOrganizationId: text("active_organization_id"),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const organization = pgTable("organization", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").unique(),
  logo: text("logo"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  metadata: text("metadata"),
});

export const member = pgTable("member", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("member"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const invitation = pgTable("invitation", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role"),
  status: text("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at").notNull(),
  inviterId: text("inviter_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

/* ============================================================
 * Dominio (toda tabla lleva organization_id NOT NULL + índice org-first)
 * ============================================================ */

export const contact = pgTable(
  "contact",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /**
     * Llave de resolución WhatsApp (003): teléfono normalizado (521→52) o
     * `bsuid:<id>` cuando Meta no manda wa_id. Estable de por vida.
     */
    /**
     * 014: canal por el que vive este contacto. Aditivo y con default: toda
     * fila existente sigue significando exactamente lo mismo.
     */
    channel: text("channel", { enum: ["whatsapp", "instagram", "messenger", "tiktok"] })
      .notNull()
      .default("whatsapp"),
    /**
     * Llave de resolucion. WhatsApp: telefono normalizado (521 a 52) o
     * `bsuid:<id>`. Instagram (014): `ig:<IGSID>`. Estable de por vida.
     * El nombre `wa_identity` se conserva porque es contrato publicado:
     * `/api/bot/context?waIdentity=...` lo recibe y lo devuelve, y hay
     * cerebros externos que dependen de el.
     */
    waIdentity: text("wa_identity").notNull(),
    /** Teléfono como ATRIBUTO opcional (003): falta en contactos BSUID. */
    phone: text("phone"),
    /** Business-Scoped User ID si se conoce (003). */
    waUserId: text("wa_user_id"),
    name: text("name").notNull(),
    /**
     * Quién puso este nombre.
     *
     * `perfil` = lo trajo WhatsApp y puede seguir actualizandose solo;
     * `manual` = lo escribio una persona en el CRM y NADIE lo pisa.
     *
     * Existe porque las dos cosas se necesitan a la vez: un contacto que
     * cambia su nombre de WhatsApp tiene que reflejarse (#51), y el operador
     * que renombro a alguien como "Juan - obra Polanco" no puede perder ese
     * trabajo con el siguiente mensaje.
     */
    nameSource: text("name_source", { enum: ["perfil", "manual"] })
      .notNull()
      .default("perfil"),
    notes: text("notes"),
    /**
     * Ficha de calificación que levanta un cerebro externo por
     * `PUT /api/bot/ficha`. Es un objeto libre a propósito: los datos que
     * importan de un lead los define cada negocio (una clínica querrá
     * "tratamiento", una constructora "metros"), y cablearlos como columnas
     * obligaría a migrar el CRM cada vez que alguien cambia su cuestionario.
     * Merge campo a campo; `null` explícito borra la clave.
     */
    ficha: jsonb("ficha").$type<Record<string, unknown>>(),
    /**
     * De dónde salió el prospecto. NULL = nadie la capturó, y entonces la API
     * la deduce. Así no hace falta backfill ni marcar en falso los contactos
     * que ya existían.
     */
    source: text("source", {
      enum: ["anuncio", "organico", "referido", "conocido", "otro"],
    }),
    /**
     * 027 — El agente no le responde a esta persona: clientes, miembros,
     * proveedores — gente a la que el dueño quiere atender él mismo.
     *
     * Vive en el CONTACTO y no solo en la conversación porque un contacto
     * importado todavía no tiene conversación (no se crean hilos vacíos), y
     * porque al eliminar una conversación (026) la siguiente nacería con el
     * agente encendido. La conversación lo hereda al crearse
     * (`getOrCreateConversation`); después manda el interruptor de la Bandeja.
     */
    aiPaused: boolean("ai_paused").notNull().default(false),
    archivedAt: timestamp("archived_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 014: el canal entra en la llave. Sin el, un IGSID que coincidiera con
    // un telefono normalizado mezclaria dos personas en silencio.
    uniqueIndex("contact_org_channel_identity_uq").on(
      t.organizationId,
      t.channel,
      t.waIdentity
    ),
    index("contact_org_wa_user_id_idx").on(t.organizationId, t.waUserId),
    index("contact_org_name_idx").on(t.organizationId, t.name),
  ]
);

export const pipelineStage = pgTable(
  "pipeline_stage",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    /** open = etapa normal · won / lost = anclas no borrables */
    kind: text("kind", { enum: ["open", "won", "lost"] })
      .notNull()
      .default("open"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("stage_org_pos_idx").on(t.organizationId, t.position)]
);

export const lead = pgTable(
  "lead",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    stageId: text("stage_id")
      .notNull()
      .references(() => pipelineStage.id),
    position: integer("position").notNull().default(0),
    /**
     * Monto de la negociación en CENTAVOS ENTEROS. NULL = nadie lo capturó, que
     * no es lo mismo que cero: un trato sin monto no vale $0, simplemente no se
     * sabe, y el tablero lo dice con palabras en vez de sumar un cero.
     */
    amountCents: integer("amount_cents"),
    /** Moneda del monto; la del negocio al capturarlo (Ajustes → Marca). */
    currency: text("currency"),
    /**
     * Prioridad de cierre. NULL = nadie la ha decidido, que NO es lo mismo que
     * "media": nada la escribe automáticamente, así que el dueño puede confiar
     * en que lo que ve es lo que él puso.
     */
    priority: text("priority", { enum: ["alta", "media", "baja"] }),
    priorityUpdatedAt: timestamp("priority_updated_at"),
    lastActivityAt: timestamp("last_activity_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("lead_contact_uq").on(t.contactId),
    index("lead_org_stage_idx").on(t.organizationId, t.stageId, t.position),
  ]
);

/**
 * Bitácora de movimientos de etapa: append-only. Nada se actualiza ni se borra;
 * corregir un dato es agregar un movimiento nuevo.
 *
 * Es el cimiento de todo lo histórico: sin ella el CRM solo sabe dónde está
 * cada lead HOY, y "¿cuánto cerré en julio?" no tiene respuesta.
 *
 * Regla dura: la ÚNICA puerta que escribe aquí —y que escribe `lead.stage_id`—
 * es `src/server/leads/stage-history.ts`. Un unit test de vigilancia falla si
 * aparece otra escritura, porque un camino que mueva el lead sin registrar el
 * evento no truena: solo hace que las gráficas mientan meses después.
 */
export const leadStageEvent = pgTable(
  "lead_stage_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    leadId: text("lead_id")
      .notNull()
      .references(() => lead.id, { onDelete: "cascade" }),
    /** Denormalizado a propósito: casi toda agregación cruza con el contacto,
     *  y el join extra se pagaría en cada consulta. */
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    /** NULL = el lead nació en `toStage` (evento de creación). */
    fromStageId: text("from_stage_id").references(() => pipelineStage.id, {
      onDelete: "set null",
    }),
    fromStageName: text("from_stage_name"),
    toStageId: text("to_stage_id").references(() => pipelineStage.id, {
      onDelete: "set null",
    }),
    /** Snapshots: sobreviven al renombre y al borrado de la etapa, para que
     *  reorganizar el tablero de hoy no reescriba el embudo del pasado. */
    toStageName: text("to_stage_name").notNull(),
    toStageKind: text("to_stage_kind", { enum: ["open", "won", "lost"] })
      .notNull()
      .default("open"),
    /** Cuándo PASÓ (no cuándo se registró). */
    occurredAt: timestamp("occurred_at").notNull().defaultNow(),
    /** NULL = no lo movió una persona (bot, sistema, migración). */
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    source: text("source", {
      enum: ["dueno", "bot", "sistema", "migracion"],
    })
      .notNull()
      .default("dueno"),
    /** true = fecha SEMBRADA en la migración, no observada. Cuenta para los
     *  totales pero jamás para promedios de tiempo. */
    approximate: boolean("approximate").notNull().default(false),
    lossReason: text("loss_reason", {
      enum: [
        "precio",
        "no_es_perfil",
        "sin_presupuesto",
        "eligio_otro",
        "nunca_contesto",
        "otro",
      ],
    }),
    lossNote: text("loss_note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("lse_org_occurred_idx").on(t.organizationId, t.occurredAt),
    index("lse_lead_occurred_idx").on(t.leadId, t.occurredAt),
    index("lse_org_kind_occurred_idx").on(
      t.organizationId,
      t.toStageKind,
      t.occurredAt
    ),
    // Perder un trato sin motivo es imposible a nivel de BASE, no por
    // disciplina de cada ruta. La excepción es la siembra de la migración: no
    // puede inventar un motivo que nadie capturó.
    check(
      "lse_loss_reason_ck",
      sql`${t.toStageKind} <> 'lost' OR ${t.approximate} = true OR ${t.lossReason} IS NOT NULL`
    ),
  ]
);

export const conversation = pgTable(
  "conversation",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    /** Conversación del Laboratorio: jamás toca la API de WhatsApp. */
    isTest: boolean("is_test").notNull().default(false),
    /**
     * 014: canal de la conversacion. Denormalizado del contacto a proposito:
     * el ruteo de salida y el filtro de la bandeja lo leen en cada mensaje.
     */
    channel: text("channel", { enum: ["whatsapp", "instagram", "messenger", "tiktok"] })
      .notNull()
      .default("whatsapp"),
    /**
     * 014: identificador del hilo en la plataforma de origen. Zernio entrega
     * un conversationId opaco ("no asumas su formato") que hace falta para
     * responder; WhatsApp no lo necesita y queda null.
     */
    channelThreadRef: text("channel_thread_ref"),
    aiEnabled: boolean("ai_enabled").notNull().default(true),
    handoffAt: timestamp("handoff_at"),
    handoffPendingMessageId: text("handoff_pending_message_id"),
    handoffReason: text("handoff_reason", {
      // 008: manual_reply = el dueño respondió desde la app del teléfono.
      // hostilidad = el lead se puso agresivo y el agente se retiró.
      enum: [
        "cliente",
        "modelo",
        "error",
        "ventana",
        "hostilidad",
        "manual_reply",
      ],
    }),
    lastInboundAt: timestamp("last_inbound_at"),
    lastMessageAt: timestamp("last_message_at"),
    unreadCount: integer("unread_count").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // Una conversación real por contacto; las de prueba no compiten.
    uniqueIndex("conversation_org_contact_real_uq")
      .on(t.organizationId, t.contactId)
      .where(sql`${t.isTest} = false`),
    unique("conversation_org_id_uq").on(t.organizationId,t.id),
    index("conversation_org_last_idx").on(t.organizationId, t.lastMessageAt),
  ]
);

export const message = pgTable(
  "message",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    scopeKind: text("scope_kind").notNull().default("commercial"),
    demoSessionId: text("demo_session_id"),
    routeGeneration: integer("route_generation"),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    /** ID de WhatsApp — UNIQUE (idempotencia). Nullable en salientes de prueba. */
    waMessageId: text("wa_message_id").unique(),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    type: text("type").notNull().default("text"),
    text: text("text"),
    status: text("status", {
      enum: ["pending", "sent", "delivered", "read", "failed"],
    })
      .notNull()
      .default("pending"),
    error: text("error"),
    aiGenerated: boolean("ai_generated").notNull().default(false),
    /**
     * 008 — Origen del saliente: IA (bot), operador del CRM, manual desde la
     * app de WhatsApp Business del teléfono (echo), o plantilla. En entrantes
     * queda el default y la UI lo ignora.
     */
    origin: text("origin", {
      enum: ["ai", "operator", "manual", "template"],
    })
      .notNull()
      .default("operator"),
    /** 008 — Adjunto del mensaje (imagen, doc, ubicación…), si lo hay. */
    mediaAssetId: text("media_asset_id").references(() => mediaAsset.id, {
      onDelete: "set null",
    }),
    /**
     * 039 — `wamid` del mensaje al que responde (cita). Sin FK: el citado
     * puede no estar en el CRM; se resuelve al leer (`inbox/quotes.ts`).
     */
    replyToWaMessageId: text("reply_to_wa_message_id"),
    waTimestamp: timestamp("wa_timestamp"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "message_demo_session_fk", columns: [t.organizationId,t.conversationId,t.demoSessionId],
      foreignColumns: [demoSession.organizationId,demoSession.conversationId,demoSession.id] }).onDelete("restrict"),
    check("message_demo_scope_ck", sql`(${t.scopeKind} = 'demo' and ${t.demoSessionId} is not null and ${t.routeGeneration} > 0)
      or (${t.scopeKind} in ('commercial','blocked') and ${t.demoSessionId} is null)
      or (${t.scopeKind} = 'admin' and ${t.direction} = 'out' and ${t.demoSessionId} is null)`),
    index("message_org_conv_idx").on(
      t.organizationId,
      t.conversationId,
      t.createdAt
    ),
  ]
);

/**
 * 008 — Adjuntos: archivo (imagen/video/audio/documento/sticker) copiado al
 * volumen local (`MEDIA_DIR`) o contenido estructurado (location/contacts) en
 * `payload`. Meta expira sus archivos (~30 días): el disco propio es la
 * fuente durable (constitución II: sin S3/R2).
 */
export const mediaAsset = pgTable(
  "media_asset",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: [
        "image",
        "video",
        "audio",
        "document",
        "sticker",
        "location",
        "contacts",
      ],
    }).notNull(),
    /** media id de Graph (entrantes/salientes subidos); NULL en location/contacts. */
    waMediaId: text("wa_media_id"),
    mimeType: text("mime_type"),
    fileName: text("file_name"),
    fileSize: integer("file_size"),
    caption: text("caption"),
    /** location {latitude, longitude, name?, address?} o contacts (subset). */
    payload: jsonb("payload"),
    /** Ruta relativa dentro de MEDIA_DIR; NULL si aún no descargado o no aplica. */
    storagePath: text("storage_path"),
    fetchStatus: text("fetch_status", {
      enum: ["available", "pending", "failed"],
    })
      .notNull()
      .default("pending"),
    fetchError: text("fetch_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("media_asset_org_idx").on(t.organizationId, t.createdAt),
    index("media_asset_wa_media_idx").on(t.waMediaId),
  ]
);

export const metaCredentials = pgTable(
  "meta_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    wabaId: text("waba_id").notNull(),
    /**
     * 065 — La Cuenta de mensajes del split de 2026: donde viven las
     * plantillas y el método de pago. `waba_id` sigue siendo la Cuenta de
     * WhatsApp (la del número). Nula = instancia de una sola ID, como antes.
     */
    messagingAccountId: text("messaging_account_id"),
    phoneNumberId: text("phone_number_id").notNull(),
    displayPhoneNumber: text("display_phone_number"),
    verifiedName: text("verified_name"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("meta_credentials_org_uq").on(t.organizationId),
    // El webhook enruta por phone_number_id: debe ser único en la instancia.
    uniqueIndex("meta_credentials_phone_uq").on(t.phoneNumberId),
  ]
);

/** Credenciales opcionales de WhatsApp vía Zernio; independientes de Meta. */
export const zernioWhatsappCredentials = pgTable(
  "zernio_whatsapp_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    accountRef: text("account_ref").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    webhookPending: boolean("webhook_pending").notNull().default(false),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    secretCipher: text("secret_cipher").notNull(),
    secretIv: text("secret_iv").notNull(),
    secretTag: text("secret_tag").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("zernio_wa_org_uq").on(t.organizationId),
    uniqueIndex("zernio_wa_account_uq").on(t.accountRef),
  ]
);

/** Cola durable de envíos manuales; una clave por intención del operador. */
export const zernioWhatsappOutbox = pgTable("zernio_whatsapp_outbox", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  conversationId: text("conversation_id").notNull().references(() => conversation.id, { onDelete: "cascade" }),
  messageId: text("message_id").notNull().references(() => message.id, { onDelete: "cascade" }),
  accountRef: text("account_ref").notNull(),
  threadRef: text("thread_ref").notNull(),
  requestKey: text("request_key").notNull(),
  sourceDispatchId: text("source_dispatch_id"),
  commercialRouteGeneration: integer("commercial_route_generation"),
  handoffReason: text("handoff_reason"),
  status: text("status", { enum: ["pendiente", "procesando", "completado", "fallido", "retenido", "iniciado", "cancelado", "incierto"] }).notNull().default("pendiente"),
  attempts: integer("attempts").notNull().default(0),
  notBefore: timestamp("not_before").notNull().defaultNow(),
  leasedUntil: timestamp("leased_until"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("zernio_wa_outbox_request_uq").on(t.organizationId, t.requestKey),
  index("zernio_wa_outbox_work_idx").on(t.status, t.notBefore)]);

/**
 * 014 - Credenciales del canal de Instagram. Tabla explicita (no un jsonb
 * generico) porque unas credenciales tienen forma fija y conocida: asi
 * conservan tipado e indices. El token se cifra con los mismos helpers que el
 * de WhatsApp; un segundo mecanismo de cifrado seria un segundo mecanismo que
 * auditar.
 */
export const instagramCredentials = pgTable(
  "instagram_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** De donde vienen los mensajes: API unificada o app propia de Meta. */
    source: text("source", { enum: ["zernio", "meta"] }).notNull(),
    /** IG_ID del perfil profesional: por el enruta el webhook. */
    igUserId: text("ig_user_id").notNull(),
    /** Zernio: accountId de la cuenta conectada. Meta directo: null. */
    accountRef: text("account_ref"),
    username: text("username"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * 030 — Obsoleta: el secreto iba en claro. Nada la escribe; el arranque
     * la cifra en las columnas de abajo y la deja en nulo. Se quita en una
     * versión mayor (spec 030, D6).
     */
    webhookSecret: text("webhook_secret"),
    /** 030 — Secreto HMAC de las entregas de Zernio, cifrado como el token. */
    webhookSecretCipher: text("webhook_secret_cipher"),
    webhookSecretIv: text("webhook_secret_iv"),
    webhookSecretTag: text("webhook_secret_tag"),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("instagram_credentials_org_uq").on(t.organizationId),
    uniqueIndex("instagram_credentials_ig_user_uq").on(t.igUserId),
    index("instagram_credentials_account_ref_idx").on(t.accountRef),
  ]
);

/**
 * 017 — Credenciales del canal de Messenger: la página de Facebook y su token
 * de acceso, cifrado con el mismo AES-256-GCM que los demás. Tabla propia y
 * explícita, como la de Instagram: unas credenciales tienen forma fija y
 * conocida, y esconderlas en un jsonb perdería el tipado y los índices.
 */
export const messengerCredentials = pgTable(
  "messenger_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** De donde vienen los mensajes: API unificada o app propia de Meta. */
    source: text("source", { enum: ["zernio", "meta"] })
      .notNull()
      .default("meta"),
    /**
     * ID de la página de Facebook: por él enruta el webhook de Meta
     * (`entry[].id`). En modo Zernio puede no conocerse — ahí enruta
     * `account_ref` — así que es opcional.
     */
    pageId: text("page_id"),
    pageName: text("page_name"),
    /** Zernio: accountId de la cuenta conectada. Meta directo: null. */
    accountRef: text("account_ref"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * 030 — Obsoleta: el secreto iba en claro. Nada la escribe; el arranque
     * la cifra en las columnas de abajo y la deja en nulo. Se quita en una
     * versión mayor (spec 030, D6).
     */
    webhookSecret: text("webhook_secret"),
    /** 030 — Secreto HMAC de las entregas de Zernio, cifrado como el token. */
    webhookSecretCipher: text("webhook_secret_cipher"),
    webhookSecretIv: text("webhook_secret_iv"),
    webhookSecretTag: text("webhook_secret_tag"),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("messenger_credentials_org_uq").on(t.organizationId),
    uniqueIndex("messenger_credentials_page_uq").on(t.pageId),
    index("messenger_credentials_account_ref_idx").on(t.accountRef),
  ]
);

/**
 * 022 — Credenciales del canal de TikTok.
 *
 * TikTok no abre su API de mensajes a una app propia como hace Meta: llega por
 * la API unificada de Zernio. `source` existe, con un solo valor, para que una
 * fuente futura no pida otra migración (mismo patrón que
 * `messenger_credentials`).
 */
export const tiktokCredentials = pgTable(
  "tiktok_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    source: text("source", { enum: ["zernio"] }).notNull().default("zernio"),
    /** `accountId` de la cuenta en Zernio: por él enruta el webhook. */
    accountRef: text("account_ref").notNull(),
    /** Usuario de TikTok, solo para enseñarlo en Ajustes. */
    username: text("username"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * 030 — Obsoleta: el secreto iba en claro. Nada la escribe; el arranque
     * la cifra en las columnas de abajo y la deja en nulo. Se quita en una
     * versión mayor (spec 030, D6).
     */
    webhookSecret: text("webhook_secret"),
    /** 030 — Secreto HMAC de las entregas de Zernio, cifrado como el token. */
    webhookSecretCipher: text("webhook_secret_cipher"),
    webhookSecretIv: text("webhook_secret_iv"),
    webhookSecretTag: text("webhook_secret_tag"),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tiktok_credentials_org_uq").on(t.organizationId),
    uniqueIndex("tiktok_credentials_account_ref_uq").on(t.accountRef),
  ]
);

export const agentProfile = pgTable(
  "agent_profile",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    name: text("name").notNull().default("Asistente"),
    tone: text("tone"),
    instructions: text("instructions"),
    commercialFollowup: jsonb("commercial_followup"),
    escalationRules: text("escalation_rules"),
    greeting: text("greeting"),
    /** 034 — El rol del agente (`src/lib/agent-roles.ts`). */
    role: text("role").notNull().default("calificador"),
    /**
     * 034 — Las herramientas encendidas, por clave del catálogo. `null` =
     * todas: lo que tiene una instalación que actualiza.
     */
    tools: jsonb("tools").$type<string[]>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("agent_profile_org_uq").on(t.organizationId)]
);

/** Originales persistentes y estado recuperable del procesamiento documental. */
export const kbDocument = pgTable("kb_document", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, {onDelete:"cascade"}),
  demoSpaceId: text("demo_space_id"),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  sha256: text("sha256").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  status: text("status", {enum:["processing","ready","error","deleting"]}).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  error: text("error"),
  leasedUntil: timestamp("leased_until"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("kb_document_org_sha_uq").on(t.organizationId,t.sha256).where(sql`${t.demoSpaceId} is null`),
  uniqueIndex("kb_document_demo_sha_uq").on(t.organizationId,t.demoSpaceId,t.sha256).where(sql`${t.demoSpaceId} is not null`),
  index("kb_document_demo_scope_idx").on(t.organizationId,t.demoSpaceId,t.status,t.enabled),
  foreignKey({ columns: [t.organizationId,t.demoSpaceId], foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
]);

export const kbEntry = pgTable(
  "kb_entry",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    demoSpaceId: text("demo_space_id"),
    kind: text("kind", { enum: ["qa", "block"] }).notNull(),
    documentId: text("document_id").references(() => kbDocument.id, {onDelete:"cascade"}),
    question: text("question"),
    answer: text("answer"),
    content: text("content"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.organizationId,t.demoSpaceId], foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
    index("kb_demo_scope_idx").on(t.organizationId,t.demoSpaceId,t.documentId),
    index("kb_org_idx").on(t.organizationId),
    index("kb_document_chunks_idx").on(t.documentId),
    index("kb_content_search_idx").using("gin", sql`to_tsvector('spanish', coalesce(${t.content}, ''))`),
  ]
);

export const template = pgTable(
  "template",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    language: text("language").notNull(),
    category: text("category").notNull(),
    body: text("body").notNull(),
    status: text("status", {
      enum: ["draft", "pending", "approved", "rejected"],
    })
      .notNull()
      .default("draft"),
    rejectionReason: text("rejection_reason"),
    waTemplateId: text("wa_template_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("template_org_name_lang_uq").on(
      t.organizationId,
      t.name,
      t.language
    ),
  ]
);

export const agentTestRun = pgTable(
  "agent_test_run",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["running", "done", "failed"] })
      .notNull()
      .default("running"),
    score: integer("score"),
    error: text("error"),
    startedAt: timestamp("started_at").notNull().defaultNow(),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [
    // Lock de concurrencia en BD: máximo 1 corrida activa por organización.
    uniqueIndex("test_run_org_running_uq")
      .on(t.organizationId)
      .where(sql`${t.status} = 'running'`),
    index("test_run_org_idx").on(t.organizationId, t.startedAt),
  ]
);

/* ============================================================
 * 015 — Motor de agenda (detrás de la bandera AGENDA)
 *
 * Las tablas se crean SIEMPRE, encendida o apagada la bandera: una tabla
 * vacía es inerte, y a cambio todas las instancias del mundo comparten la
 * misma estructura y la misma cadena de migraciones (ADR-001).
 * ============================================================ */

/** Configuración de la agenda del negocio: una fila por organización. */
export const calendarSettings = pgTable(
  "calendar_settings",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** `{"mon":[{"start":"09:00","end":"18:00"}]}` — hora de PARED, no UTC. */
    weeklyHours: jsonb("weekly_hours").notNull(),
    slotMinutes: integer("slot_minutes").notNull().default(30),
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    minNoticeHours: integer("min_notice_hours").notNull().default(2),
    maxDaysAhead: integer("max_days_ahead").notNull().default(7),
    timezone: text("timezone").notNull().default("America/Mexico_City"),
    /**
     * Cómo se entrega la reunión. `enlace-fijo` no habla con nadie: es el
     * default y la razón de que encender la agenda no exija terceros.
     * Un fork agrega el suyo al catálogo del código sin tocar esta columna.
     */
    connector: text("connector").notNull().default("enlace-fijo"),
    /** Sala fija del conector `enlace-fijo`; null ⇒ citas sin link. */
    meetingLink: text("meeting_link"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("calendar_settings_org_uq").on(t.organizationId)]
);

/**
 * La cita. Una sola tabla para sesiones y bloqueos manuales: un bloqueo es
 * una cita sin contacto que ocupa agenda igual.
 */
export const booking = pgTable(
  "booking",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["session", "block"] })
      .notNull()
      .default("session"),
    status: text("status", {
      enum: ["agendada", "realizada", "no_show", "cancelada"],
    })
      .notNull()
      .default("agendada"),
    source: text("source", { enum: ["manual", "ai"] })
      .notNull()
      .default("manual"),
    contactId: text("contact_id").references(() => contact.id, {
      onDelete: "cascade",
    }),
    conversationId: text("conversation_id").references(() => conversation.id, {
      onDelete: "set null",
    }),
    leadId: text("lead_id").references(() => lead.id, { onDelete: "set null" }),
    /** Instante UTC. El horario semanal es de pared; esto ya está resuelto. */
    scheduledAt: timestamp("scheduled_at").notNull(),
    /** Capturada al crear: cambiar la configuración no reescribe el pasado. */
    durationMinutes: integer("duration_minutes").notNull(),
    /**
     * Con qué conector nació la ENTREGA. Reprogramar y cancelar hablan con
     * ESTE, no con el activo: si el negocio cambia de proveedor, las citas ya
     * confirmadas siguen viviendo donde se crearon.
     */
    connector: text("connector"),
    /** Id de la reunión/evento en el proveedor; null en `enlace-fijo`. */
    externalRef: text("external_ref"),
    /**
     * El link que se le dio al cliente. Se COPIA, no se lee de la
     * configuración: la cita es un hecho histórico, no una vista del presente.
     */
    meetingLink: text("meeting_link"),
    /**
     * El proveedor falló al crear la reunión. La cita existe igual —un tercero
     * caído no cuesta la conversión— y el operador reintenta desde "Citas".
     */
    linkPending: boolean("link_pending").notNull().default(false),
    /** Conversación del Laboratorio: jamás llama a un conector real. */
    isTest: boolean("is_test").notNull().default(false),
    notes: text("notes"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("booking_org_when_idx").on(t.organizationId, t.scheduledAt),
    index("booking_org_status_idx").on(t.organizationId, t.status),
    /**
     * Anti doble-booking ATÓMICO. La re-validación al confirmar deja una
     * ventana entre leer y escribir; esto la cierra en la BASE: dos
     * confirmaciones simultáneas del mismo instante no pueden ganar las dos, y
     * la perdedora recibe un 23505 que el servicio traduce a `slot_taken` con
     * alternativas frescas. Las citas de prueba quedan fuera: no consumen la
     * agenda real.
     */
    uniqueIndex("booking_org_active_slot_uq")
      .on(t.organizationId, t.scheduledAt)
      .where(
        sql`${t.status} in ('agendada','realizada') and ${t.isTest} = false`
      ),
  ]
);

/**
 * La memoria de lo ofrecido. Es lo que hace verificable el requisito
 * innegociable: sin fila aquí, no hay reserva.
 *
 * Vive en el CRM y no en quien conduce la conversación porque Vocero promete
 * "conecta TU propio cerebro": con la garantía del lado del cliente, cualquier
 * cerebro podría reservar un instante que jamás se ofreció y el CRM lo
 * aceptaría.
 */
export const offeredSlot = pgTable(
  "offered_slot",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    startUtc: timestamp("start_utc").notNull(),
    /** La etiqueta EXACTA que se le mostró al cliente. */
    label: text("label").notNull(),
    offeredAt: timestamp("offered_at").notNull().defaultNow(),
  },
  (t) => [index("offered_slot_conv_idx").on(t.conversationId, t.startUtc)]
);

/**
 * Credenciales del conector Zoom (app Server-to-Server del propio negocio).
 * Tabla explícita como las de WhatsApp e Instagram: unas credenciales tienen
 * forma fija y conocida, y así conservan tipado e índices. El secreto se cifra
 * con los mismos helpers; un segundo mecanismo sería otro que auditar.
 */
export const zoomCredentials = pgTable(
  "zoom_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    clientId: text("client_id").notNull(),
    secretCipher: text("secret_cipher").notNull(),
    secretIv: text("secret_iv").notNull(),
    secretTag: text("secret_tag").notNull(),
    /** `error` SE ESCRIBE cuando el proveedor rechaza la autenticación. */
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("zoom_credentials_org_uq").on(t.organizationId)]
);

/**
 * Credenciales del conector Google (Calendar + Meet), de la app de Google
 * Cloud del propio negocio. DOS secretos cifrados: el client secret y el
 * refresh token pegado una sola vez.
 */
export const googleCredentials = pgTable(
  "google_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    clientSecretCipher: text("client_secret_cipher").notNull(),
    clientSecretIv: text("client_secret_iv").notNull(),
    clientSecretTag: text("client_secret_tag").notNull(),
    refreshTokenCipher: text("refresh_token_cipher").notNull(),
    refreshTokenIv: text("refresh_token_iv").notNull(),
    refreshTokenTag: text("refresh_token_tag").notNull(),
    calendarId: text("calendar_id").notNull().default("primary"),
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("google_credentials_org_uq").on(t.organizationId)]
);

export const agentTestCase = pgTable(
  "agent_test_case",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    runId: text("run_id")
      .notNull()
      .references(() => agentTestRun.id, { onDelete: "cascade" }),
    persona: text("persona").notNull(),
    conversationId: text("conversation_id").references(() => conversation.id, {
      onDelete: "set null",
    }),
    transcript: jsonb("transcript"),
    veredicto: text("veredicto", { enum: ["verde", "amarillo", "rojo"] }),
    hallazgos: jsonb("hallazgos"),
    status: text("status", {
      enum: ["pending", "running", "done", "judge_failed", "agent_failed"],
    })
      .notNull()
      .default("pending"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("test_case_run_idx").on(t.runId)]
);

/* ============================================================
 * 016 — Atribución de anuncios y Conversions API
 * (detrás de la bandera ATRIBUCION)
 * ============================================================ */

/**
 * De qué anuncio vino una conversación. El primer referral gana: el UNIQUE de
 * abajo es lo que vuelve idempotente la captura ante los reintentos de Meta,
 * en vez de un "consulta y luego inserta" que dos webhooks simultáneos
 * ganarían los dos.
 */
export const adAttribution = pgTable(
  "ad_attribution",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    /**
     * El identificador del clic en el anuncio. Es la llave de TODO: sin él no
     * hay nada que reportarle a Meta. Nullable porque hay referrals sin clid,
     * y porque sin la bandera ATRIBUCION no se guarda (018): el origen del
     * anuncio se ve siempre, el identificador de clic solo si se atribuye.
     */
    ctwaClid: text("ctwa_clid"),
    sourceId: text("source_id"),
    sourceType: text("source_type"),
    sourceUrl: text("source_url"),
    headline: text("headline"),
    body: text("body"),
    mediaType: text("media_type"),
    /**
     * 018 — La imagen del creativo, copiada del CDN de Meta (su URL caduca en
     * días). Compartida por todas las conversaciones del mismo `source_id`: se
     * descarga una vez por anuncio. Borrar el adjunto deja la fila sin imagen,
     * no apuntando a nada.
     */
    imageAssetId: text("image_asset_id").references(() => mediaAsset.id, {
      onDelete: "set null",
    }),
    /**
     * El referral recortado a sus claves conocidas (018: con cotas de tamaño,
     * y sin `ctwa_clid` si la bandera estaba apagada). Es la póliza contra
     * "Meta agregó un campo", y de aquí se vuelve a leer la URL de la imagen
     * cuando hay que reparar la copia.
     */
    raw: jsonb("raw").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ad_attribution_org_conversation_uq").on(
      t.organizationId,
      t.conversationId
    ),
    index("ad_attribution_org_contact_idx").on(t.organizationId, t.contactId),
    // 018 — la imagen ya guardada de un anuncio, y a qué filas asignarla.
    index("ad_attribution_org_source_idx").on(t.organizationId, t.sourceId),
  ]
);

/**
 * Cada intento de reportarle un desenlace a Meta. Las filas `skipped` no son
 * basura: son la respuesta a "¿por qué este lead no aparece en Meta?", que sin
 * ellas se contesta adivinando.
 */
export const conversionEvent = pgTable(
  "conversion_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    attributionId: text("attribution_id").references(() => adAttribution.id, {
      onDelete: "set null",
    }),
    /** Nombre del catálogo de Meta tal cual (`QualifiedLead`, `Purchase`). */
    eventName: text("event_name").notNull(),
    status: text("status", { enum: ["pending", "sent", "failed", "skipped"] })
      .notNull()
      .default("pending"),
    /** Motivo legible: por qué se omitió, o qué contestó Meta. */
    error: text("error"),
    /**
     * Acuse del envío. Es la única referencia que Meta pide para rastrear un
     * evento de su lado; sin persistirla, un `sent` no se puede reclamar.
     */
    fbTraceId: text("fb_trace_id"),
    sentAt: timestamp("sent_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // El dedup ES este índice: la fila se inserta ANTES de hablar con Meta y
    // con ON CONFLICT DO NOTHING. Dos movimientos simultáneos del mismo lead
    // no pueden mandar dos compras.
    uniqueIndex("conversion_event_org_conv_name_uq").on(
      t.organizationId,
      t.conversationId,
      t.eventName
    ),
    index("conversion_event_org_created_idx").on(
      t.organizationId,
      t.createdAt
    ),
  ]
);

/** Conexión del negocio con su dataset de Meta (token cifrado en reposo). */
export const capiSettings = pgTable(
  "capi_settings",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    datasetId: text("dataset_id").notNull(),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * Qué etapa significa "lead calificado" PARA ESTE NEGOCIO. Las etapas
     * sembradas de Vocero no incluyen ninguna con ese nombre y cada quien
     * renombra las suyas, así que se elige en vez de adivinarse. NULL = ese
     * evento no se emite. `set null` a propósito: borrar la etapa apaga el
     * evento, no rompe la configuración.
     */
    qualifiedStageId: text("qualified_stage_id").references(
      () => pipelineStage.id,
      { onDelete: "set null" }
    ),
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("capi_settings_org_uq").on(t.organizationId)]
);

/* ============================================================
 * Proveedor de IA (Ajustes → IA)
 * ============================================================ */

/**
 * Credencial del proveedor de IA de la organización (puerto de `ai_credentials`
 * de Vocero Cloud, issue #85). Una fila por organización: proveedor (su
 * `base_url` OpenAI-compatible), modelo y token cifrado con los mismos helpers
 * que el de WhatsApp; hacia fuera solo `token_last4`.
 *
 * `status` lo escribe el adaptador según lo que respondió QUIEN COBRA: 401 →
 * `paused_invalid_token`, 402 → `paused_no_credit`. Un 429 o un 500 no pausan
 * (ver `server/ai/credentials.ts`). Guardar un token nuevo vuelve a `active`.
 *
 * Sin fila, el adaptador cae a las variables `OPENROUTER_*` del entorno
 * (respaldo para instalaciones automatizadas); con fila, la fila manda.
 */
export const aiCredentials = pgTable(
  "ai_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Preset de la UI; `base_url` es lo que de verdad identifica al proveedor. */
    provider: text("provider", { enum: ["openrouter", "openai_compatible"] })
      .notNull()
      .default("openrouter"),
    baseUrl: text("base_url").notNull(),
    model: text("model").notNull(),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /** Lo ÚNICO del token que puede salir hacia el cliente. */
    tokenLast4: text("token_last4").notNull(),
    status: text("status", {
      enum: ["active", "paused_invalid_token", "paused_no_credit"],
    })
      .notNull()
      .default("active"),
    statusReason: text("status_reason"),
    statusChangedAt: timestamp("status_changed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_credentials_org_uq").on(t.organizationId)]
);

/* ============================================================
 * 021 — Despacho al cerebro
 * ============================================================ */

/**
 * El outbox del despachador (spec 021): los turnos que el CRM le empuja a un
 * cerebro externo. El mensaje ya está en `message` antes de que exista una
 * fila aquí: bandeja primero, cerebro después.
 *
 * Misma tabla, columnas y estados que `dispatch` de Vocero Cloud, sin lo que
 * allá es de la plataforma (`brain_generation`, `expires_at`, `brain_kind`,
 * `responded_message_id`).
 */
export const dispatch = pgTable(
  "dispatch",
  {
    /** Es el `dispatchId` que viaja al cerebro: la clave de idempotencia. */
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contractVersion: integer("contract_version"),
    profileVersionId: text("profile_version_id"),
    snapshot: jsonb("snapshot"),
    payloadHash: text("payload_hash"),
    scopeKind: text("scope_kind").notNull().default("commercial"),
    demoSessionId: text("demo_session_id"),
    routeGeneration: integer("route_generation"),
    commercialTraceGeneration: integer("commercial_trace_generation"),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: [
        "pendiente",
        "en_vuelo",
        "entregado",
        "caducado_a_humano",
        "descartado",
      ],
    })
      .notNull()
      .default("pendiente"),
    /** Sube al tomar la fila: distingue a dos dueños de un mismo lease. */
    attempts: integer("attempts").notNull().default(0),
    /**
     * La ventana de agrupado: cada mensaje nuevo de la conversación la empuja
     * hacia adelante. El worker solo toma filas cuyo `not_before` ya venció,
     * así que una ráfaga se junta sola.
     */
    notBefore: timestamp("not_before").notNull().defaultNow(),
    firstMessageAt: timestamp("first_message_at").notNull(),
    lastMessageAt: timestamp("last_message_at").notNull(),
    leasedUntil: timestamp("leased_until"),
    /**
     * 025 — Los entrantes que este despacho le DEBE al cerebro: los que lo
     * encolaron o lo extendieron.
     *
     * La ráfaga se delimita por el último saliente, y eso confunde «sin
     * responder» con «sin entregar»: lo que el cliente escribe mientras el
     * cerebro piensa queda DETRÁS de su respuesta. Con los ids anotados, ese
     * mensaje viaja aunque ya haya una respuesta después de él. Nulo en filas
     * anteriores a esta columna, que se comportan como antes.
     */
    messageIds: jsonb("message_ids").$type<string[]>(),
    /** Motivo del último fallo. Nunca el cuerpo firmado ni la llave. */
    lastError: text("last_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "dispatch_demo_session_fk", columns: [t.organizationId,t.conversationId,t.demoSessionId],
      foreignColumns: [demoSession.organizationId,demoSession.conversationId,demoSession.id] }).onDelete("restrict"),
    check("dispatch_demo_scope_ck", sql`(${t.scopeKind} = 'demo' and ${t.demoSessionId} is not null and ${t.routeGeneration} > 0)
      or (${t.scopeKind} in ('commercial','commercial_followup') and ${t.demoSessionId} is null)`),
    /**
     * La pieza central de esta tabla: como máximo UN despacho vivo por
     * conversación. De aquí salen el agrupado de ráfagas y el orden, y
     * sobreviven a que alguien reescriba el worker, porque la garantía la da
     * Postgres y no la lógica.
     */
    uniqueIndex("dispatch_conversation_vivo_uq")
      .on(t.conversationId)
      .where(sql`${t.scopeKind} = 'commercial' and ${t.status} in ('pendiente', 'en_vuelo')`),
    index("dispatch_demo_queue_idx").on(t.demoSessionId, t.createdAt, t.id)
      .where(sql`${t.scopeKind} = 'demo' and ${t.status} in ('pendiente', 'en_vuelo')`),
    /**
     * La tarjeta «Quién responde» pregunta por el último entregado y el último
     * fallido. Con `updated_at` en el índice esa pregunta cuesta lo mismo con
     * cien filas que con un millón; sin él, cada refresco ordenaba todo el
     * histórico. (En Vocero Cloud es `dispatch_org_status_idx`, sin la tercera
     * columna: este es su superconjunto.)
     */
    index("dispatch_org_status_updated_idx").on(
      t.organizationId,
      t.status,
      t.updatedAt
    ),
    // La consulta del worker: pendientes cuya ventana ya venció.
    index("dispatch_status_notbefore_idx").on(t.status, t.notBefore),
  ]
);

/* ============================================================
 * 047 — Eventos de webhook guardados antes de procesarse
 * ============================================================ */

/**
 * El cuerpo de cada entrega de Meta o Zernio, tal como llegó, guardado ANTES
 * de acusar recibo. Si procesarlo falla, el barrido lo reintenta con espera
 * creciente (`src/server/webhooks/`); si no se pudo ni guardar, la ruta
 * responde 503 y reintenta quien lo mandó.
 *
 * Trae datos del cliente: se borra a los 7 días de procesado y a los 30 de
 * agotado, y nunca sale a la API ni a los logs.
 */
export const webhookEvent = pgTable(
  "webhook_event",
  {
    id: text("id").primaryKey(),
    /** Resuelto al recibir, con las mismas credenciales que usa la ingesta. */
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Quién lo procesa: el adaptador del canal y la fuente. */
    fuente: text("fuente", {
      enum: ["whatsapp", "meta_instagram", "meta_messenger", "zernio", "zernio_whatsapp"],
    }).notNull(),
    payload: jsonb("payload").notNull(),
    /** SHA-256 del cuerpo crudo: la misma entrega dos veces es una fila. */
    huella: text("huella").notNull(),
    status: text("status", {
      enum: ["pendiente", "en_proceso", "procesado", "agotado"],
    })
      .notNull()
      .default("pendiente"),
    /** Sube al reclamar: distingue a dos dueños de una misma reserva. */
    attempts: integer("attempts").notNull().default(0),
    notBefore: timestamp("not_before").notNull().defaultNow(),
    leasedUntil: timestamp("leased_until"),
    /** El mensaje de la excepción, recortado. Nunca el cuerpo. */
    lastError: text("last_error"),
    processedAt: timestamp("processed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("webhook_event_huella_uq").on(t.huella),
    // El barrido solo lee lo vivo: con el índice parcial, una tabla llena de
    // procesados no lo hace más lento.
    index("webhook_event_barrido_idx")
      .on(t.status, t.notBefore)
      .where(sql`${t.status} in ('pendiente', 'en_proceso')`),
    // Los conteos de Ajustes → WhatsApp.
    index("webhook_event_org_status_idx").on(t.organizationId, t.status),
  ]
);

/* ============================================================
 * 049 — Respuestas rápidas («/atajo» en el compositor)
 * ============================================================ */

/**
 * Textos que el equipo inserta con `/atajo` en vez de teclearlos otra vez
 * (horario, pago, envío…). Compartidas por la organización: las administra
 * quien configura y las usa cualquiera. No son plantillas de Meta: solo sirven
 * con la ventana abierta.
 */
export const quickReply = pgTable(
  "quick_reply",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Normalizado: minúsculas, sin acentos, `[a-z0-9_-]{1,32}`. */
    atajo: text("atajo").notNull(),
    /** Hasta 4 096 caracteres (el tope de WhatsApp). Admite `{nombre}`. */
    texto: text("texto").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("quick_reply_org_atajo_uq").on(t.organizationId, t.atajo)]
);

/* ============================================================
 * 050 — Notas internas en el hilo
 * ============================================================ */

/**
 * Lo que el equipo se anota dentro de una conversación y el cliente nunca ve.
 *
 * Tabla propia A PROPÓSITO, no un tipo de `message`: el envío a Meta, el
 * despacho al cerebro, «sin responder», la ventana y las métricas leen
 * `message`, y así ninguno puede tocar una nota por descuido. Una prueba
 * vigila que esas rutas no la mencionen.
 */
export const conversationNote = pgTable(
  "conversation_note",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    /** Si se borra la cuenta, la nota queda («Alguien del equipo»). */
    authorUserId: text("author_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    texto: text("texto").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("conversation_note_conv_idx").on(t.organizationId, t.conversationId, t.createdAt),
  ]
);


// Demo Center: fundamentos administrativos. Las tablas de ejecución no tienen workers en Fase 1.
const demoOrg = () => text("organization_id").notNull().references(() => organization.id);
const demoTime = (name: string) => timestamp(name, { withTimezone: true });
const demoId = () => text("id").primaryKey();
const demoSpaceId = () => text("space_id").notNull();
const demoAmount = (name: string) => bigint(name, { mode: "bigint" });

export const demoSpace = pgTable("demo_space", {
  id: demoId(), organizationId: demoOrg(), name: text("name").notNull(),
  commercialName: text("commercial_name").notNull(), sector: text("sector").notNull(),
  description: text("description").notNull().default(""),
  visualIdentity: jsonb("visual_identity").notNull().default({}),
  status: text("status", { enum: ["draft", "active", "disabled"] }).notNull().default("draft"),
  generation: integer("generation").notNull().default(1),
  currentProfileVersionId: text("current_profile_version_id"),
  createdAt: demoTime("created_at").notNull().defaultNow(),
  updatedAt: demoTime("updated_at").notNull().defaultNow(),
}, (t): PgTableExtraConfigValue[] => [
  unique().on(t.organizationId, t.id), unique().on(t.organizationId, t.name),
  check("demo_space_status_ck", sql`${t.status} in ('draft','active','disabled') and ${t.generation} > 0`),
  foreignKey({ columns: [t.organizationId,t.id,t.currentProfileVersionId], foreignColumns: [
    demoProfileVersion.organizationId,demoProfileVersion.spaceId,demoProfileVersion.id
  ] }).onDelete("restrict"),
]);

export const demoProfileVersion = pgTable("demo_profile_version", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(),
  version: integer("version").notNull(), name: text("name").notNull(),
  tone: text("tone").notNull(), instructions: text("instructions").notNull(),
  escalationRules: text("escalation_rules").notNull(), greeting: text("greeting").notNull(),
  role: text("role").notNull(), tools: jsonb("tools").$type<string[]>().notNull().default([]),
  createdBy: text("created_by").notNull().references(() => user.id),
  createdAt: demoTime("created_at").notNull().defaultNow(),
}, t => [
  unique().on(t.organizationId,t.spaceId,t.id), unique().on(t.spaceId,t.version),
  foreignKey({ columns: [t.organizationId,t.spaceId], foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
  check("demo_profile_version_ck",sql`${t.version} > 0`),
]);

export const demoAuthorization = pgTable("demo_authorization", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(),
  channel: text("channel").notNull().default("whatsapp"), canonicalPhone: jsonb("canonical_phone").notNull(),
  phoneLookup: text("phone_lookup").notNull(), phoneSuffix: text("phone_suffix").notNull(),
  state: text("state", { enum: ["active","revoked"] }).notNull().default("active"),
  version: integer("version").notNull().default(1), expiresAt: demoTime("expires_at"),
  createdBy: text("created_by").notNull().references(() => user.id),
  createdAt: demoTime("created_at").notNull().defaultNow(),
}, t => [
  unique().on(t.organizationId,t.spaceId,t.id),
  foreignKey({ columns: [t.organizationId,t.spaceId], foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
  uniqueIndex("demo_authorization_active_uq").on(t.organizationId,t.spaceId,t.channel,t.phoneLookup).where(sql`${t.state} = 'active'`),
  check("demo_authorization_state_ck",sql`${t.state} in ('active','revoked') and ${t.version} > 0`),
]);

// Permiso persistente de piloto, separado de los permisos de cada sesión.
export const demoPilotParticipant = pgTable("demo_pilot_participant", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(),
  channel: text("channel").notNull().default("whatsapp"),
  phoneLookup: text("phone_lookup").notNull(), phoneSuffix: text("phone_suffix").notNull(),
  state: text("state", { enum: ["allowed", "blocked"] }).notNull(),
  expiresAt: demoTime("expires_at"),
  createdBy: text("created_by").notNull().references(() => user.id),
  updatedAt: demoTime("updated_at").notNull().defaultNow(),
}, t => [
  foreignKey({ columns: [t.organizationId,t.spaceId], foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
  unique().on(t.organizationId,t.spaceId,t.channel,t.phoneLookup),
  check("demo_pilot_participant_state_ck", sql`${t.channel} = 'whatsapp' and ${t.state} in ('allowed','blocked')`),
]);

export const demoLimits = pgTable("demo_limits", {
  id: demoId(), organizationId: demoOrg(), spaceId: text("space_id"),
  version: integer("version").notNull().default(1), enabled: boolean("enabled").notNull().default(true),
  maxDurationSeconds: integer("max_duration_seconds").notNull(),
  maxIdleSeconds: integer("max_idle_seconds").notNull(),
  maxConcurrentSessions: integer("max_concurrent_sessions").notNull(),
  maxSessionsStarted: integer("max_sessions_started").notNull(),
  maxInboundMessages: integer("max_inbound_messages").notNull(),
  maxAssistantResponses: integer("max_assistant_responses").notNull(),
  maxProviderCalls: integer("max_provider_calls").notNull(),
  budgetMicroUsd: demoAmount("budget_micro_usd").notNull(),
  sessionBudgetMicroUsd: demoAmount("session_budget_micro_usd"),
  windowStart: demoTime("window_start").notNull(), windowEnd: demoTime("window_end").notNull(),
  renewalPeriod: text("renewal_period"),
  visitorPeriod: text("visitor_period"),
  conversationalPolicy: text("conversational_policy"),
  visitorMaxSessions: integer("visitor_max_sessions"),
  visitorBudgetMicroUsd: bigint("visitor_budget_micro_usd", { mode: "bigint" }),
}, t => [
  foreignKey({ columns: [t.organizationId,t.spaceId], foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
  uniqueIndex("demo_limits_org_uq").on(t.organizationId).where(sql`${t.spaceId} is null`),
  uniqueIndex("demo_limits_space_uq").on(t.organizationId,t.spaceId).where(sql`${t.spaceId} is not null`),
  check("demo_limits_values_ck",sql`${t.version} > 0 and ${t.windowEnd} > ${t.windowStart}
    and least(${t.maxDurationSeconds}, ${t.maxIdleSeconds}, ${t.maxConcurrentSessions},
      ${t.maxSessionsStarted}, ${t.maxInboundMessages}, ${t.maxAssistantResponses},
      ${t.maxProviderCalls}, ${t.budgetMicroUsd}, ${t.sessionBudgetMicroUsd}) >= 0`),
  check("demo_limits_periods_ck", sql`(${t.renewalPeriod} is null or ${t.renewalPeriod} in ('day','week','month'))
    and (${t.visitorPeriod} is null or ${t.visitorPeriod} in ('day','week','month'))
    and (${t.visitorMaxSessions} is null or ${t.visitorMaxSessions} >= 0)
    and (${t.visitorBudgetMicroUsd} is null or ${t.visitorBudgetMicroUsd} >= 0)`),
]);

export const demoAdminAudit = pgTable("demo_admin_audit", {
  id: demoId(), organizationId: demoOrg(), spaceId: text("space_id"),
  actorUserId: text("actor_user_id").notNull().references(() => user.id),
  action: text("action").notNull(), targetId: text("target_id").notNull(),
  priorVersion: integer("prior_version"), newVersion: integer("new_version"),
  reasonCode: text("reason_code").notNull(), requestId: text("request_id").notNull(),
  result: text("result").notNull(), timestamp: demoTime("timestamp").notNull().defaultNow(),
}, t => [
  index("demo_admin_audit_scope_idx").on(t.organizationId,t.spaceId,t.timestamp),
  foreignKey({ columns: [t.organizationId,t.spaceId], foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
]);

export const demoSession = pgTable("demo_session", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(),
  kind: text("kind").notNull().default("external"),
  actorUserId: text("actor_user_id").references(() => user.id),
  requestKey: text("request_key"),
  webTokenHash: text("web_token_hash"),
  commercialAccess: boolean("commercial_access").notNull().default(false),
  invitationPending: boolean("invitation_pending").notNull().default(false),
  visitorLookup: text("visitor_lookup"),
  authorizationId: text("authorization_id"), conversationId: text("conversation_id"),
  profileVersionId: text("profile_version_id").notNull(), routeGeneration: integer("route_generation").notNull(),
  state: text("state").notNull(), startedAt: demoTime("started_at").notNull(),
  expiresAt: demoTime("expires_at"), lastActivityAt: demoTime("last_activity_at").notNull(),
  idleDeadline: demoTime("idle_deadline"), endedAt: demoTime("ended_at"),
  limitsSnapshot: jsonb("limits_snapshot").notNull(),
}, t => [
  unique().on(t.organizationId,t.spaceId,t.id), unique().on(t.organizationId,t.conversationId,t.id),
  unique().on(t.organizationId,t.id),
  foreignKey({ name: "demo_session_authorization_fk", columns: [t.organizationId,t.spaceId,t.authorizationId],
    foreignColumns: [demoAuthorization.organizationId,demoAuthorization.spaceId,demoAuthorization.id] }).onDelete("restrict"),
  foreignKey({ name: "demo_session_profile_fk", columns: [t.organizationId,t.spaceId,t.profileVersionId],
    foreignColumns: [demoProfileVersion.organizationId,demoProfileVersion.spaceId,demoProfileVersion.id] }).onDelete("restrict"),
  foreignKey({ name: "demo_session_conversation_fk", columns: [t.organizationId,t.conversationId],
    foreignColumns: [conversation.organizationId,conversation.id] }).onDelete("restrict"),
  unique().on(t.organizationId,t.actorUserId,t.requestKey),
  unique("demo_session_web_token_hash_unique").on(t.webTokenHash),
  check("demo_session_kind_ck", sql`(${t.kind} in ('internal','web') and ${t.actorUserId} is not null and ${t.requestKey} is not null and ${t.authorizationId} is null and ${t.conversationId} is null
    and ((${t.kind} = 'web' and ${t.webTokenHash} is not null) or (${t.kind} = 'internal' and ${t.webTokenHash} is null)))
    or (${t.kind} = 'external' and ${t.authorizationId} is not null and ${t.conversationId} is not null and ${t.webTokenHash} is null)`),
  index("demo_session_expiry_idx").on(t.organizationId,t.spaceId,t.state,t.expiresAt),
  check("demo_session_state_ck", sql`${t.state} in ('active','expired','revoked','superseded','closed')
    and ${t.routeGeneration} > 0 and ${t.expiresAt} > ${t.startedAt}`),
]);

export const demoIdentityRoute = pgTable("demo_identity_route", {
  id: demoId(), organizationId: demoOrg(), channel: text("channel").notNull(),
  identityLookup: text("identity_lookup").notNull(), mode: text("mode").notNull(),
  sessionId: text("session_id"), generation: integer("generation").notNull().default(1),
  lastEventSequence: demoAmount("last_event_sequence").notNull().default(sql`0`),
  blockedSince: demoTime("blocked_since"), blockedReason: text("blocked_reason"),
  reviewDueAt: demoTime("review_due_at"), lastReviewNotifiedAt: demoTime("last_review_notified_at"),
}, t => [
  unique().on(t.organizationId,t.channel,t.identityLookup),
  foreignKey({ name: "demo_route_session_fk", columns: [t.organizationId,t.sessionId],
    foreignColumns: [demoSession.organizationId,demoSession.id] }).onDelete("restrict"),
  check("demo_route_mode_ck", sql`${t.generation} > 0 and ((${t.mode} = 'demo' and ${t.sessionId} is not null)
    or (${t.mode} in ('commercial','blocked') and ${t.sessionId} is null))`),
]);

export const demoIdentityBinding = pgTable("demo_identity_binding", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(), channel: text("channel").notNull(),
  accountRef: text("account_ref").notNull(), identityKind: text("identity_kind").notNull(),
  identityLookup: text("identity_lookup").notNull(), authorizationId: text("authorization_id").notNull(),
  state: text("state").notNull(), evidenceType: text("evidence_type").notNull(), evidenceRef: text("evidence_ref").notNull(),
  verifiedBy: text("verified_by").notNull().references(() => user.id), verifiedAt: demoTime("verified_at").notNull(),
  expiresAt: demoTime("expires_at"), version: integer("version").notNull().default(1),
}, t => [
  foreignKey({ name: "demo_binding_authorization_fk", columns: [t.organizationId,t.spaceId,t.authorizationId],
    foreignColumns: [demoAuthorization.organizationId,demoAuthorization.spaceId,demoAuthorization.id] }).onDelete("restrict"),
  uniqueIndex("demo_binding_verified_uq").on(t.organizationId,t.channel,t.accountRef,t.identityKind,t.identityLookup)
    .where(sql`${t.state} = 'verified'`),
  check("demo_binding_state_ck", sql`${t.state} in ('verified','revoked') and ${t.identityKind} in ('phone','bsuid') and ${t.version} > 0`),
]);

export const demoWhatsAppLink = pgTable("demo_whatsapp_link", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(),
  webSessionId: text("web_session_id").notNull(), externalSessionId: text("external_session_id"),
  accountRef: text("account_ref").notNull(), phoneLookup: text("phone_lookup").notNull(),
  bsuidLookup: text("bsuid_lookup"), threadRef: text("thread_ref"),
  challengeHash: text("challenge_hash").notNull(), createdAt: demoTime("created_at").notNull().defaultNow(),
  expiresAt: demoTime("expires_at").notNull(), linkedAt: demoTime("linked_at"),
}, t => [
  unique().on(t.challengeHash),
  unique().on(t.webSessionId),
  unique().on(t.externalSessionId),
  foreignKey({ name: "demo_wa_link_web_fk", columns: [t.organizationId,t.spaceId,t.webSessionId],
    foreignColumns: [demoSession.organizationId,demoSession.spaceId,demoSession.id] }).onDelete("restrict"),
  foreignKey({ name: "demo_wa_link_external_fk", columns: [t.organizationId,t.spaceId,t.externalSessionId],
    foreignColumns: [demoSession.organizationId,demoSession.spaceId,demoSession.id] }).onDelete("restrict"),
  index("demo_wa_link_thread_idx").on(t.organizationId,t.accountRef,t.threadRef),
  index("demo_wa_link_phone_idx").on(t.organizationId,t.accountRef,t.phoneLookup),
  index("demo_wa_link_bsuid_idx").on(t.organizationId,t.accountRef,t.bsuidLookup),
  check("demo_wa_link_state_ck", sql`(${t.externalSessionId} is null and ${t.threadRef} is null and ${t.linkedAt} is null and ${t.bsuidLookup} is null)
    or (${t.externalSessionId} is not null and ${t.threadRef} is not null and ${t.linkedAt} is not null)`),
]);

export const demoSessionEvent = pgTable("demo_session_event", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(), sessionId: text("session_id").notNull(),
  type: text("type").notNull(), occurredAt: demoTime("occurred_at").notNull().defaultNow(),
  actor: text("actor").notNull(), reasonCode: text("reason_code").notNull(), metadata: jsonb("metadata"),
}, t => [
  foreignKey({ name: "demo_event_session_fk", columns: [t.organizationId,t.spaceId,t.sessionId],
    foreignColumns: [demoSession.organizationId,demoSession.spaceId,demoSession.id] }).onDelete("restrict"),
  index("demo_session_event_scope_idx").on(t.organizationId,t.spaceId,t.sessionId,t.occurredAt),
]);

export const demoUsageBucket = pgTable("demo_usage_bucket", {
  id: demoId(), organizationId: demoOrg(), scopeKind: text("scope_kind").notNull(), scopeId: text("scope_id").notNull(),
  windowStart: demoTime("window_start").notNull(), windowEnd: demoTime("window_end").notNull(),
  sessionsStarted: integer("sessions_started").notNull().default(0), inboundMessages: integer("inbound_messages").notNull().default(0),
  assistantResponses: integer("assistant_responses").notNull().default(0), providerCalls: integer("provider_calls").notNull().default(0),
  reservedMicroUsd: demoAmount("reserved_micro_usd").notNull().default(sql`0`), settledMicroUsd: demoAmount("settled_micro_usd").notNull().default(sql`0`),
}, t => [
  unique().on(t.organizationId,t.scopeKind,t.scopeId,t.windowStart),
  check("demo_usage_bucket_ck", sql`${t.scopeKind} in ('global','space','session') and ${t.windowEnd} > ${t.windowStart}
    and least(${t.sessionsStarted},${t.inboundMessages},${t.assistantResponses},${t.providerCalls},${t.reservedMicroUsd},${t.settledMicroUsd}) >= 0`),
]);

export const demoUsageOperation = pgTable("demo_usage_operation", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(), sessionId: text("session_id").notNull(),
  operationKey: text("operation_key").notNull(), kind: text("kind").notNull(), status: text("status").notNull(),
  reservedAmount: demoAmount("reserved_amount").notNull().default(sql`0`), actualAmount: demoAmount("actual_amount"),
  inputHash: text("input_hash"), model: text("model"), userText: text("user_text"),
  responseText: text("response_text"), evidence: jsonb("evidence"),
  attemptedAt: demoTime("attempted_at"),
  providerRequestId: text("provider_request_id"), createdAt: demoTime("created_at").notNull().defaultNow(),
}, t => [
  unique().on(t.organizationId,t.operationKey),
  uniqueIndex("demo_llm_session_pending_uq").on(t.sessionId).where(sql`${t.kind} = 'provider_call' and ${t.status} in ('reserved','uncertain')`),
  foreignKey({ name: "demo_operation_session_fk", columns: [t.organizationId,t.spaceId,t.sessionId],
    foreignColumns: [demoSession.organizationId,demoSession.spaceId,demoSession.id] }).onDelete("restrict"),
  check("demo_operation_ck", sql`${t.kind} in ('session_start','inbound','response','provider_call')
    and ${t.status} in ('reserved','settled','released','uncertain')
    and least(${t.reservedAmount},${t.actualAmount}) >= 0`),
]);

export const demoConcurrencyBucket = pgTable("demo_concurrency_bucket", {
  id: demoId(), organizationId: demoOrg(), spaceId: text("space_id"),
  activeSessions: integer("active_sessions").notNull().default(0),
}, t => [
  uniqueIndex("demo_concurrency_org_uq").on(t.organizationId).where(sql`${t.spaceId} is null`),
  uniqueIndex("demo_concurrency_space_uq").on(t.organizationId,t.spaceId).where(sql`${t.spaceId} is not null`),
  foreignKey({ name: "demo_concurrency_space_fk", columns: [t.organizationId,t.spaceId],
    foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
  check("demo_concurrency_active_ck", sql`${t.activeSessions} >= 0`),
]);

export const demoDispatchDebt = pgTable("demo_dispatch_debt", {
  id: demoId(), organizationId: demoOrg(), conversationId: text("conversation_id").notNull(),
  messageId: text("message_id").notNull().unique().references(() => message.id),
  scopeKind: text("scope_kind").notNull(), sessionId: text("session_id"), generation: integer("generation"),
  receivedAt: demoTime("received_at").notNull().defaultNow(), handledAt: demoTime("handled_at"),
}, t => [
  foreignKey({ name: "demo_debt_conversation_fk", columns: [t.organizationId,t.conversationId],
    foreignColumns: [conversation.organizationId,conversation.id] }).onDelete("restrict"),
  foreignKey({ name: "demo_debt_session_fk", columns: [t.organizationId,t.conversationId,t.sessionId],
    foreignColumns: [demoSession.organizationId,demoSession.conversationId,demoSession.id] }).onDelete("restrict"),
  index("demo_debt_pending_idx").on(t.organizationId,t.conversationId,t.receivedAt).where(sql`${t.handledAt} is null`),
]);

export const demoLimitException = pgTable("demo_limit_exception", {
  id: demoId(), organizationId: demoOrg(), spaceId: text("space_id"),
  extraBudgetMicroUsd: demoAmount("extra_budget_micro_usd").notNull(),
  reason: text("reason").notNull(), expiresAt: demoTime("expires_at").notNull(),
  createdAt: demoTime("created_at").notNull().defaultNow(),
  createdBy: text("created_by").notNull().references(() => user.id),
}, t => [
  foreignKey({ name: "demo_exception_space_fk", columns: [t.organizationId,t.spaceId],
    foreignColumns: [demoSpace.organizationId,demoSpace.id] }).onDelete("restrict"),
  index("demo_exception_scope_idx").on(t.organizationId,t.spaceId,t.expiresAt),
  check("demo_exception_values_ck", sql`${t.extraBudgetMicroUsd} > 0 and ${t.expiresAt} > ${t.createdAt}`),
]);

export const demoSimulationTurn = pgTable("demo_simulation_turn", {
  id: demoId(), organizationId: demoOrg(), spaceId: demoSpaceId(),
  sessionId: text("session_id").notNull(), requestKey: text("request_key").notNull(),
  userText: text("user_text").notNull(), assistantText: text("assistant_text").notNull(),
  createdAt: demoTime("created_at").notNull().defaultNow(),
}, t => [
  foreignKey({ name: "demo_sim_turn_session_fk", columns: [t.organizationId,t.spaceId,t.sessionId],
    foreignColumns: [demoSession.organizationId,demoSession.spaceId,demoSession.id] }).onDelete("restrict"),
  unique().on(t.sessionId,t.requestKey),
  index("demo_sim_turn_history_idx").on(t.organizationId,t.spaceId,t.sessionId,t.createdAt),
]);
