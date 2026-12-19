import { RESOLUCION_CONSULTA_MAX } from "@/lib/comercial-consultas";
import { z } from "zod";

const id = z.string().trim().min(1).max(120);
const texto = z.string().trim().min(1).max(6000);
const dinero = z.number().int().min(0).max(100_000_000);
export const metodoCobro = z.enum(["tarjeta", "oxxo", "spei"]);
export type MetodoCobro = z.infer<typeof metodoCobro>;
const referenciaBancaria = z.string().trim().regex(/^[A-Za-z0-9-]{6,40}$/).transform(value => value.toUpperCase());
export const familias = ["presencia_digital", "comercio", "crm_ia", "automatizacion", "identidad",
  "contenido", "software", "integraciones", "consultoria"] as const;
export const politicasRevision = ["obligatoria", "alta_estandar_confirmada"] as const;
export const modalidadesComerciales = ["alta_estandar", "renovacion", "dominio_propio", "dominio_especial", "especial"] as const;
const paquetesConModalidades = new Set(["web", "tarjeta", "menu", "catalogo", "citas"]);
const fichaSchema = z.object({
  familia: z.enum(familias),
  version: z.number().int().positive().optional(),
  incluyeIds: z.array(id).max(40),
  politicaRevision: z.enum(politicasRevision).optional(),
  independiente: z.object({ unico: dinero, mensual: dinero }).strict().optional(),
  promocion: z.object({ nombre: texto, descuento: dinero.positive(), desde: z.string().datetime(),
    hasta: z.string().datetime(), condiciones: texto }).strict().optional(),
}).strict();
export const productoSchema = z.object({
  id, nombre: texto, descripcion: texto, tipo: z.enum(["producto", "extra", "especializacion"]),
  caracteristicas: z.array(texto).max(40), exclusiones: z.array(texto).max(40),
  unico: dinero.nullable(), mensual: dinero.nullable(),
  precioEstado: z.enum(["aprobado", "orientativo", "pendiente"]),
  limites: z.record(z.string(), z.number().int().min(0).max(100000)),
  compatibles: z.array(id).max(50), activo: z.boolean(), condiciones: texto,
  ficha: fichaSchema.optional(),
}).strict();
export type Producto = z.infer<typeof productoSchema>;
export function politicaRevisionDe(producto: Producto) {
  return producto.ficha?.politicaRevision ??
    (producto.ficha && paquetesConModalidades.has(producto.id) ? "alta_estandar_confirmada" : undefined);
}
export const pendienteSchema = z.object({descripcion:texto,solicitud:texto,
  estado:z.enum(['pendiente','cotizado','incluido','rechazado']).default('pendiente'),
  unico:dinero.nullable().default(null),mensual:dinero.nullable().default(null),condiciones:texto.optional(),
}).strict().superRefine((p,ctx)=>{
  if(p.estado==='cotizado' && (p.unico===null || p.mensual===null || !p.condiciones)) ctx.addIssue({code:'custom',message:'Falta precio o condiciones del concepto'});
  if(p.estado!=='cotizado' && (p.unico!==null || p.mensual!==null)) ctx.addIssue({code:'custom',message:'Solo un concepto cotizado lleva precio'});
  if(['incluido','rechazado'].includes(p.estado) && !p.condiciones) ctx.addIssue({code:'custom',message:'Documenta la resolución'});
});
const lineaComercialSchema = z.object({ productoId: id, cantidad: z.number().int().min(1).max(1000),
  baseId: id.optional(), cobertura: z.enum(["adicional", "superior", "renovacion"]).optional(), inicioMes: z.number().int().min(1).max(1200).optional(),
  modalidad: z.enum(modalidadesComerciales).optional() }).strict();

export const propuestaSchema = z.object({
  conceptos: z.array(lineaComercialSchema).max(40),
  condiciones: texto.optional(), especial: texto.optional(),
  pendientes:z.array(pendienteSchema).max(40).optional(),
  promocion:z.object({nombre:texto,descuento:dinero,condiciones:texto.optional()}).strict().optional(),
  // Solo admin. Su presencia invalida la autorización automática.
  importeUnico: dinero.optional(), importeMensual: dinero.optional(),
}).strict().superRefine((p,ctx)=>{
  if (!p.conceptos.length && !(p.pendientes?.length)) ctx.addIssue({code:'custom',message:'Agrega un concepto o una solicitud pendiente'});
});
export type Propuesta = z.infer<typeof propuestaSchema>;
export const camposEcp = ["negocio","giro","caracteristicas","canales","necesidad","problema","objetivo","recursos",
  "presupuesto","flexibilidad","objecion","preferencia","interes","compromiso_cliente","siguiente_paso"] as const;
export const clasesEcp = ["hecho_cliente","interpretacion","intencion","por_confirmar"] as const;
const datoEcp = z.object({campo:z.enum(camposEcp),clase:z.enum(clasesEcp),
  valor:z.string().trim().min(2).max(160), evidencia:z.string().trim().min(2).max(200),
  proyecto:z.string().trim().min(3).max(80).optional()}).strict();
const evidenciaAvisoResolucionSchema=z.object({
  canal:z.literal("whatsapp"), asunto:z.string().trim().min(5).max(240),
  autorizacion:z.string().trim().min(8).max(240),
}).strict();
export const tiposConsulta = ["disponibilidad","precio","alcance","alternativas","descuento","facilidades","condiciones"] as const;
export const comandoSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sembrar"), requestKey: id }).strict(),
  z.object({ action: z.literal("conciliar_catalogo"), requestKey: id, esperado: z.array(productoSchema).max(1000), confirmar: z.literal(true) }).strict(),
  z.object({ action: z.literal("catalogo"), requestKey: id, producto: productoSchema }).strict(),
  z.object({ action: z.literal("ficha_borrador"), requestKey: id, producto: productoSchema.required({ficha:true}) }).strict(),
  z.object({ action: z.literal("ficha_publicar"), requestKey: id, productoId: id, revision: z.number().int().positive() }).strict(),
  z.object({action:z.literal("comparar_alternativas"),requestKey:id,conversationId:id,
    alternativas:z.array(z.object({conceptos:z.array(lineaComercialSchema).min(1).max(12)}).strict()).min(1).max(3)}).strict(),
  z.object({ action: z.literal("preparar"), requestKey: id, conversationId: id, propuesta: propuestaSchema, mensajeOrigenId: id.optional(), dispatchId:id.optional(), evidencia: z.string().trim().min(1).max(300).optional(), cotizacionId: id.optional(), consultaId:id.optional(), nuevaNegociacion: z.boolean().optional(), actualizarAlcance: z.boolean().optional(), version:z.number().int().positive().optional(), proyecto: z.string().trim().min(3).max(120).optional() }).strict(),
  z.object({ action: z.literal("memoria"), requestKey:id, conversationId:id, mensajeOrigenId:id,
    datos:z.array(datoEcp).min(1).max(8) }).strict(),
  z.object({ action: z.literal("consulta_interna"), consultaId: id.optional(),
    dispatchId:id.optional(),materiales:z.array(id).min(1).max(8).optional(),
    avisoResolucion: evidenciaAvisoResolucionSchema.optional(), alcanceContextual:z.literal(true).optional(), asuntoConsulta:z.string().trim().min(5).max(240).optional(), requestKey: id, conversationId: id, mensajeOrigenId: id, proyecto: z.string().trim().min(3).max(120), tipo: z.enum(tiposConsulta), consulta: z.string().trim().min(3).max(2400) }).strict(),
  z.object({ action: z.literal("consulta_seguimiento"), requestKey: id, conversationId: id, consultaId: id, mensajeOrigenId: id, avisoResolucion:evidenciaAvisoResolucionSchema.optional() }).strict(),
  z.object({ action:z.literal("decision_ofrecer"), requestKey:id, conversationId:id, dispatchId:id,
    consultaId:id.optional(),cotizacionId:id.optional(),version:z.number().int().positive().optional(),
    operacion:z.enum(["aviso_resolucion","aviso_aprobacion","posponer_propuesta","retomar_propuesta","seguimiento_gestion"]),
    proyecto:z.string().trim().min(3).max(120).optional(),
    seguimientoGestion:z.literal(true).optional(),
    pregunta:z.string().trim().min(1).max(600) }).strict(),
  z.object({ action:z.literal("decision_responder"), requestKey:id, conversationId:id, dispatchId:id,
    decisionId:id, mensajeOrigenId:id, decision:z.enum(["confirmar","declinar"]), evidencia:z.string().trim().min(1).max(300) }).strict(),
  z.object({ action:z.literal("decision_revocar_aviso"), requestKey:id, conversationId:id, dispatchId:id,
    consultaId:id.optional(), cotizacionId:id.optional(), version:z.number().int().positive().optional(),gestionId:id.optional(),
    mensajeOrigenId:id, evidencia:z.string().trim().min(1).max(300) }).strict(),
  z.object({ action:z.literal("decision_autorizar_aviso"), requestKey:id, conversationId:id, dispatchId:id,
    consultaId:id.optional(), cotizacionId:id.optional(), version:z.number().int().positive().optional(),
    seguimientoGestion:z.literal(true).optional(),
    mensajeOrigenId:id, evidencia:z.string().trim().min(1).max(300) }).strict(),
  z.object({ action:z.literal("decision_programar_seguimiento"),requestKey:id,conversationId:id,dispatchId:id,
    cotizacionId:id.optional(),version:z.number().int().positive().optional(),gestionId:id.optional(),
    mensajeOrigenId:id,evidencia:z.string().trim().min(1).max(300),
    contactarDesde:z.string().datetime({offset:true}).optional() }).strict()
    .refine(c=>c.gestionId ? !c.cotizacionId&&!c.version : Boolean(c.cotizacionId&&c.version)),
  z.object({ action:z.literal("seguimiento_resultado"),requestKey:id,conversationId:id,dispatchId:id,
    texto:z.string().trim().min(1).max(4096).optional(),
    omision:z.enum(["sin_valor_para_cliente","modelo_no_disponible","contexto_no_disponible","perfil_no_disponible","contacto_fuera_del_alcance","etapa_modificada","cuota_agotada","ventana_vencida"]).optional()
  }).strict().refine(c=>Boolean(c.texto)!==Boolean(c.omision)),
  z.object({ action:z.literal("seguimiento_reservar"),requestKey:id,conversationId:id,dispatchId:id }).strict(),
  z.object({ action:z.literal("suspender_seguimiento"),requestKey:id,conversationId:id,cotizacionId:id.optional(),gestionId:id.optional() })
    .strict().refine(c=>Boolean(c.gestionId)!==Boolean(c.cotizacionId)),
  z.object({ action: z.literal("consulta_resolver"), requestKey: id, conversationId: id, consultaId: id,
    estado:z.enum(["en_revision","requiere_informacion","resuelta"]).optional(),
    revision:z.number().int().nonnegative().optional(), respuesta: z.string().trim().min(3).max(RESOLUCION_CONSULTA_MAX).optional() }).strict(),
  z.object({ action: z.literal("revisar"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(), propuesta: propuestaSchema }).strict(),
  z.object({ action: z.literal("continuidad_propuesta"), operacion: z.enum(["posponer","retomar"]), requestKey: id,
    conversationId:id, cotizacionId:id, version:z.number().int().positive(),
    mensajeOrigenId:id, evidencia:z.string().trim().min(3).max(300) }).strict(),
  z.object({ action: z.literal("decidir"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(), decision: z.enum(["aprobar", "rechazar"]), motivo: texto }).strict(),
  z.object({ action: z.literal("solicitar_aprobacion"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(), mensajeAvisoId: id.optional(), eventoDiagnosticoId: id.optional() }).strict(),
  z.object({ action: z.literal("aceptar"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(),
    mensajeId: id, dispatchId: id.optional(), evidencia: z.string().trim().min(1).max(300).optional(),
    tipoAceptacion: z.enum(["explicita","respuesta"]).optional(), referenciaAceptacion: z.string().trim().min(1).max(180).optional(),
    importeAceptado: z.number().int().nonnegative().safe().optional(), versionAceptada: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal("contratar"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive() }).strict(),
  z.object({ action: z.literal("clip_enlace"), requestKey: id, conversationId: id, cotizacionId: id, mensajeId: id, dispatchId: id, metodoPago: metodoCobro.optional() }).strict(),
  z.object({ action: z.literal("clip_enlace_automatico"), requestKey: id, conversationId: id, cotizacionId: id, mensajeId: id, dispatchId: id, metodoPago: metodoCobro.optional() }).strict(),
  z.object({ action: z.literal("clip_estado"), requestKey: id, conversationId: id, cotizacionId: id, mensajeId: id.optional(), dispatchId: id.optional() }).strict(),
  z.object({ action: z.literal("pago"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(), estado: z.enum(["pendiente", "en_verificacion", "pagado", "cancelado"]), evidencia: texto.optional(), enlace: z.string().max(2048).optional() }).strict(),
  z.object({ action: z.literal("spei_comprobante"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(), mensajeId: id, dispatchId: id.optional() }).strict(),
  z.object({ action: z.literal("spei_revision"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(), comprobanteId: id }).strict(),
  z.object({ action: z.literal("spei_confirmar"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(), importe: dinero.min(1), rastreo: referenciaBancaria.optional(), operacionBanco: referenciaBancaria, verificadoEnBBVA: z.literal(true), evidenciaBanco: z.string().trim().min(5).max(300), comprobanteId: id.optional() }).strict(),
  z.object({ action: z.literal("spei_incidencia"), requestKey: id, conversationId: id, cotizacionId: id, version: z.number().int().positive(), motivo: z.enum(["importe_incorrecto", "pago_duplicado", "conciliacion_pendiente", "comprobante_insuficiente"]), rastreo: referenciaBancaria.optional(), importe: dinero.optional(), comprobanteId: id.optional() }).strict(),
]);
export type Comando = z.infer<typeof comandoSchema>;
export type Actor = { organizationId: string; userId?: string; role: string; conversationId?: string };
export class ComercialError extends Error {
  constructor(public code: string, public status = 409) { super(code); }
}
export function exigirAdmin(actor: Actor) {
  if (!actor.userId || !["owner", "admin"].includes(actor.role)) throw new ComercialError("sin_permiso", 403);
}
export function enlaceSeguro(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new ComercialError("enlace_invalido", 422); }
  const host = url.hostname.toLowerCase();
  // No SSRF: no se consulta la URL. Se impide compartir direcciones internas y credenciales.
  if (url.protocol !== "https:" || url.username || url.password || url.port || !host.includes(".") ||
      /[\[\]:]/.test(host) || /^\d/.test(host) || /(^|\.)(localhost|local|internal|invalid|test)$/.test(host)) {
    throw new ComercialError("enlace_invalido", 422);
  }
  return url.href;
}
export function calcular(propuesta: Propuesta, catalogo: Producto[], ahora = new Date(), confirmaAdmin = false) {
  const conceptos = propuesta.conceptos.map(linea => {
    let p = catalogo.find(p => p.id === linea.productoId && p.activo);
    if (!p) throw new ComercialError("producto_no_disponible", 422);
    if (p.ficha?.incluyeIds.some(id => propuesta.conceptos.some(c => c.productoId === id)))
      throw new ComercialError("prestacion_ya_incluida", 422);
    const paquetes = propuesta.conceptos.some(c=>["web","catalogo","citas"].includes(c.productoId));
    if (paquetes && (p.id !== "extra-13" || ["web","catalogo","citas"].includes(linea.baseId ?? "")) && ["dominio-com-independiente","hosting-basico-independiente","dominio-hosting-independiente","renovacion-dominio-independiente","renovacion-hosting-independiente","extra-13"].includes(p.id)) {
      const ampliacion = p.id === "dominio-com-independiente" ? linea.cobertura === "adicional" : p.id === "hosting-basico-independiente" ? linea.cobertura === "superior" : false;
      const renovacion = linea.cobertura === "renovacion" && (linea.inicioMes ?? 0) >= 13;
      if (!ampliacion && !renovacion) throw new ComercialError("alcance_o_periodo_no_acreditado",422);
    }
    if (p.id === "extra-12" && linea.baseId && ["web", "catalogo", "citas"].includes(linea.baseId)) throw new ComercialError("prestacion_ya_incluida", 422);
    if (!linea.baseId && p.tipo === "extra" && p.ficha?.independiente && p.precioEstado === "aprobado") {
      p = { ...p, ...p.ficha.independiente };
    } else if (p.tipo === "extra") {
      const base = propuesta.conceptos.find(c => c.productoId === linea.baseId);
      const productoBase = catalogo.find(p => p.id === base?.productoId);
      if (!base || !productoBase || productoBase.tipo === "extra" ||
          !p.compatibles.includes(productoBase.id)) throw new ComercialError("extra_incompatible", 422);
    }
    const promo = promocionVigente(p, ahora);
    const descuento = !propuesta.promocion && propuesta.importeUnico === undefined && promo && p.unico !== null
      ? Math.min(p.unico, promo.descuento) : 0;
    return { ...linea, producto: descuento && p.unico !== null ? { ...p, unico: p.unico - descuento } : p,
      ...(descuento && promo ? { promocionCatalogo: { ...promo, descuento } } : {}) };
  });
  const altaEstandar = (linea: typeof conceptos[number]) => linea.modalidad === "alta_estandar" &&
    linea.cantidad === 1 && !linea.cobertura && !linea.inicioMes;
  const modalidadSinImporte = conceptos.some(linea =>
    (linea.modalidad !== undefined && linea.modalidad !== "alta_estandar") ||
    (politicaRevisionDe(linea.producto) === "alta_estandar_confirmada" && !altaEstandar(linea)));
  const revisionPorPolitica = conceptos.some(linea => {
    const politica = politicaRevisionDe(linea.producto);
    const base = conceptos.find(concepto => concepto.productoId === linea.baseId);
    return politica === "obligatoria" ||
      (politica === "alta_estandar_confirmada" && (!confirmaAdmin || !altaEstandar(linea) || !!propuesta.condiciones)) ||
      (linea.producto.tipo === "extra" && !!base && !!politicaRevisionDe(base.producto));
  });
  const sumar = (campo: "unico" | "mensual") => conceptos.some(c => c.producto[campo] === null) ? null :
    conceptos.reduce((s,c) => s + c.producto[campo]! * c.cantidad, 0);
  const pendientes=propuesta.pendientes??[];
  const incompleta=pendientes.some(p=>p.estado==='pendiente');
  const subtotalUnico=conceptos.reduce((s,c)=>s+(c.producto.unico??0)*c.cantidad,0)+pendientes.reduce((s,p)=>s+(p.estado==='cotizado'?p.unico!:0),0);
  const subtotalMensual=conceptos.reduce((s,c)=>s+(c.producto.mensual??0)*c.cantidad,0)+pendientes.reduce((s,p)=>s+(p.estado==='cotizado'?p.mensual!:0),0);
  const descuento=propuesta.promocion?.descuento??0;
  if(descuento>subtotalUnico)throw new ComercialError('descuento_excesivo',422);
  const conocidoDespuesDescuento=subtotalUnico-descuento;
  if(propuesta.promocion && propuesta.importeUnico!==undefined && propuesta.importeUnico!==conocidoDespuesDescuento)
    throw new ComercialError('total_contradictorio',422);
  const unico = incompleta ? null : propuesta.importeUnico ?? (modalidadSinImporte || sumar('unico') === null ? null : conocidoDespuesDescuento);
  const mensual = incompleta ? null : propuesta.importeMensual ?? (modalidadSinImporte || sumar('mensual') === null ? null : subtotalMensual);
  if ((unico !== null && !Number.isSafeInteger(unico)) || (mensual !== null && !Number.isSafeInteger(mensual))) throw new ComercialError("importe_fuera_de_rango",422);
  return { moneda: "MXN" as const, conceptos, unico, mensual,pendientes,subtotalUnico,subtotalMensual,
    promocion:propuesta.promocion??null,conocidoDespuesDescuento,
    ajusteUnico:propuesta.importeUnico===undefined?0:propuesta.importeUnico-conocidoDespuesDescuento,
    ajusteMensual:propuesta.importeMensual===undefined?0:propuesta.importeMensual-subtotalMensual,
    condiciones: propuesta.condiciones ?? "Aplican las condiciones de cada concepto del catálogo adjunto.",
    especial: propuesta.especial ?? null,
    requiereAprobacion: revisionPorPolitica || modalidadSinImporte || !!propuesta.promocion || pendientes.length>0 || !!propuesta.especial || propuesta.importeUnico !== undefined || propuesta.importeMensual !== undefined ||
      unico === null || mensual === null || conceptos.some(c => !!c.cobertura || !!c.promocionCatalogo || c.producto.precioEstado !== "aprobado"),
  };
}
export function promocionVigente(p: Producto, ahora: Date) {
  const promo = p.ficha?.promocion;
  return p.precioEstado === "aprobado" && promo && ahora >= new Date(promo.desde) && ahora < new Date(promo.hasta)
    ? promo : undefined;
}
export type Snapshot = ReturnType<typeof calcular>;
