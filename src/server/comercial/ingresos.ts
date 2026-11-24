import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { ComercialError } from "./contracts";
import { eventoPago } from "./notificaciones-pago";

/** El llamador mantiene bloqueado el pedido hasta confirmar esta transacción. */
export async function registrarIngreso(sql: TransactionSql, input: { org: string; pedido: string; cotizacion: string;
  proveedor: "clip" | "spei"; referencia: string; importe: number; total: number; estado: string;
  evidencia: Record<string, unknown>; actor: string }) {
  const [previo] = await sql`select pedido_id,importe from comercial_ingreso where organization_id=${input.org}
    and proveedor=${input.proveedor} and referencia=${input.referencia}`;
  if (previo) {
    if (previo.pedido_id !== input.pedido || previo.importe !== input.importe) throw new ComercialError("ingreso_referencia_en_conflicto");
    return { estado: input.estado, duplicado: true };
  }
  const [suma] = await sql`select coalesce(sum(aplicado),0)::int as aplicado from comercial_ingreso
    where organization_id=${input.org} and pedido_id=${input.pedido}`;
  const pendiente = ["pagado", "cancelado"].includes(input.estado) ? 0 : Math.max(0, input.total - Number(suma?.aplicado));
  const aplicado = Math.min(pendiente, input.importe);
  const id = randomUUID();
  const [insertado] = await sql`insert into comercial_ingreso(id,organization_id,pedido_id,proveedor,referencia,importe,aplicado,evidencia)
    values(${id},${input.org},${input.pedido},${input.proveedor},${input.referencia},${input.importe},${aplicado},${JSON.stringify(input.evidencia)}::jsonb)
    on conflict(organization_id,proveedor,referencia) do nothing returning id`;
  if (!insertado) throw new ComercialError("ingreso_referencia_en_conflicto");
  const liquidado = pendiente > 0 && aplicado === pendiente;
  if (liquidado) await sql`update comercial_pedido set estado='pagado',evidencia=${"Ingreso verificado · " + input.referencia}
    where organization_id=${input.org} and id=${input.pedido}`;
  if (liquidado) await eventoPago(sql, { ...input, tipo: "liquidado", ingreso: id, importe: input.total });
  if (aplicado < input.importe || !liquidado) await eventoPago(sql, { ...input, tipo: aplicado < input.importe ? "excedente" : "parcial",
    ingreso: id, importe: aplicado < input.importe ? input.importe - aplicado : input.importe });
  return { estado: liquidado ? "pagado" : input.estado, aplicado, excedente: input.importe - aplicado };
}
