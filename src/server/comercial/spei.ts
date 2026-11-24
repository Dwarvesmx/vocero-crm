import { createHash, randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { centavosAMxn, mxnACentavos } from "@/lib/mxn";
import { readMediaFile } from "@/server/whatsapp/media";
import { ComercialError, exigirAdmin, type Actor, type Comando } from "./contracts";
import { cobrosGenerales, cuentaSpei, identificaPedido, metodosPagoAutorizados } from "./metodos-pago";
import { registrarIngreso } from "./ingresos";
import { eventoPago } from "./notificaciones-pago";

export const MAX_COMPROBANTE = 8 * 1024 * 1024;

export function mimeComprobante(data: Buffer) {
  if (data.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (data.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

export function instruccionesSpei(cuenta: NonNullable<ReturnType<typeof cuentaSpei>>, importe: number, referencia: string) {
  return `Transferencia a BBVA México\nBeneficiario: ${cuenta.beneficiario}\nCLABE: ${cuenta.clabe}\nImporte: $${centavosAMxn(importe)} MXN\nConcepto: ${referencia}\n${cuenta.instrucciones}`;
}

type Conciliacion = Extract<Comando, { action: "spei_comprobante" | "spei_revision" | "spei_confirmar" | "spei_incidencia" }>;

export async function conciliarSpei(sql: TransactionSql, actor: Actor, cmd: Conciliacion) {
  const org = actor.organizationId;
  const [cobro] = await sql`select s.*,p.estado from comercial_pedido p join comercial_cobro_spei s
    on s.organization_id=p.organization_id and s.pedido_id=p.id
    where p.organization_id=${org} and p.cotizacion_id=${cmd.cotizacionId} and p.version=${cmd.version} for update of p`;
  if (!cobro) throw new ComercialError("spei_no_disponible", 404);
  if (cmd.action === "spei_comprobante") {
    if (!actor.userId && (!cmd.dispatchId || !metodosPagoAutorizados(org, cmd.conversationId, cobro.pedido_id))) throw new ComercialError("sin_permiso", 403);
    const [adjunto] = await sql`select m.id,m.text,a.id as asset,a.mime_type from message m join media_asset a on a.id=m.media_asset_id
      and a.organization_id=m.organization_id where m.organization_id=${org} and m.conversation_id=${cmd.conversationId}
      and m.id=${cmd.mensajeId} and m.direction='in' and m.scope_kind='commercial' and m.created_at>=${cobro.created_at}
      and a.fetch_status='available' and a.file_size between 1 and ${MAX_COMPROBANTE}
      and (m.type='image' or (m.type='document' and a.mime_type='application/pdf'))
      and (${Boolean(actor.userId)}::boolean or exists(select 1 from dispatch d where d.organization_id=m.organization_id
        and d.conversation_id=m.conversation_id and d.id=${cmd.dispatchId ?? null} and d.scope_kind='commercial'
        and d.status in ('en_vuelo','entregado') and d.message_ids ? m.id))`;
    if (!adjunto) throw new ComercialError("spei_comprobante_no_acreditado", 422);
    if (!actor.userId && cobrosGenerales(org) &&
        !await identificaPedido(sql, org, cmd.conversationId, cobro.pedido_id, adjunto.text ?? "", true))
      throw new ComercialError("seleccionar_pedido", 422);
    const archivo = await readMediaFile(org, adjunto.asset).catch(() => null);
    if (!archivo || archivo.length > MAX_COMPROBANTE || !mimeComprobante(archivo) || mimeComprobante(archivo) !== adjunto.mime_type)
      throw new ComercialError("spei_comprobante_no_acreditado", 422);
    const huella = createHash("sha256").update(archivo).digest("hex");
    const importe = importeDeclarado(adjunto.text);
    const [registrado] = await sql`insert into comercial_comprobante(id,organization_id,pedido_id,mensaje_id,asset_id,huella,importe_declarado)
      values(${randomUUID()},${org},${cobro.pedido_id},${cmd.mensajeId},${adjunto.asset},${huella},${importe})
      on conflict(organization_id,pedido_id,huella) do nothing returning id`;
    if (!registrado) return { estado: cobro.estado, comprobanteRegistrado: true, duplicado: true };
    await sql`update comercial_cobro_spei set comprobante_id=${cmd.mensajeId} where organization_id=${org} and pedido_id=${cobro.pedido_id}`;
    await eventoPago(sql, { org, pedido: cobro.pedido_id, cotizacion: cmd.cotizacionId, actor: actor.userId ?? "bot",
      tipo: "comprobante", comprobante: registrado.id, importe });
    return { estado: cobro.estado, comprobanteRegistrado: true };
  }
  exigirAdmin(actor);
  const comprobante = cmd.comprobanteId;
  if (comprobante) {
    const [propio] = await sql`select 1 from comercial_comprobante where id=${comprobante} and organization_id=${org} and pedido_id=${cobro.pedido_id}`;
    if (!propio) throw new ComercialError("spei_comprobante_no_acreditado", 422);
  }
  if (cmd.action === "spei_revision" || cmd.action === "spei_incidencia") {
    if (comprobante) await sql`update comercial_comprobante set estado=${cmd.action === "spei_revision" ? "en_revision" : "incidencia"}
      where id=${comprobante} and estado<>'conciliado'`;
    return { estado: cobro.estado };
  }
  // Los abonos conciliados antes del libro conservan su referencia de origen.
  const referencia = cmd.operacionBanco;
  const [anterior] = await sql`select pedido_id from comercial_cobro_spei where organization_id=${org} and rastreo=${cmd.rastreo ?? referencia}`;
  if (cmd.rastreo) {
    const [otroIngreso] = await sql`select 1 from comercial_ingreso where organization_id=${org} and proveedor='spei'
      and referencia<>${referencia} and evidencia->>'rastreo'=${cmd.rastreo}`;
    if (otroIngreso) throw new ComercialError("ingreso_referencia_en_conflicto");
  }
  if (anterior && !await existeEnLibro(sql, org, referencia)) {
    if (anterior.pedido_id !== cobro.pedido_id) throw new ComercialError("ingreso_referencia_en_conflicto");
    return { estado: cobro.estado, duplicado: true };
  }
  const resultado = await registrarIngreso(sql, { org, pedido: cobro.pedido_id, cotizacion: cmd.cotizacionId, proveedor: "spei",
    referencia, importe: cmd.importe, total: cobro.importe, estado: cobro.estado, actor: actor.userId!,
    evidencia: { verificadoEnBBVA: true, evidencia: cmd.evidenciaBanco, rol: actor.role, usuario: actor.userId,
      comprobanteId: comprobante, rastreo: cmd.rastreo, operacionBanco: cmd.operacionBanco } });
  if (!resultado.duplicado) {
    await sql`update comercial_cobro_spei set rastreo=coalesce(rastreo,${cmd.rastreo ?? null}),verificado_por=${actor.userId!},conciliado_at=clock_timestamp()
      where organization_id=${org} and pedido_id=${cobro.pedido_id}`;
    if (comprobante) await sql`update comercial_comprobante set estado='conciliado' where id=${comprobante}`;
  }
  return resultado;
}

function importeDeclarado(texto: unknown) {
  if (typeof texto !== "string" || !/\b(?:transfer[ií]|pagu[eé]|importe declarado)\b/i.test(texto)) return null;
  const montos = [...texto.matchAll(/\$\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![\d.,])/g)];
  try { return montos.length === 1 ? mxnACentavos(montos[0]![1]!.replaceAll(",", "")) : null; } catch { return null; }
}

async function existeEnLibro(sql: TransactionSql, org: string, referencia: string) {
  const [ingreso] = await sql`select 1 from comercial_ingreso where organization_id=${org} and proveedor='spei' and referencia=${referencia}`;
  return Boolean(ingreso);
}
