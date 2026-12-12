import { isDeepStrictEqual } from "node:util";
import type { TransactionSql } from "postgres";
import { calcular, ComercialError, type Comando, type Producto, type Snapshot } from "./contracts";

type Continuidad = Extract<Comando, {action:"continuidad_propuesta"}>;

const palabras = (s:string):string[] => s.normalize("NFD").replace(/\p{M}/gu,"")
  .toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const literal = (s:string) => s.normalize("NFC").toLowerCase().replace(/\s+/gu," ").trim();

export async function verificarContinuidad(sql:TransactionSql, org:string, cmd:Continuidad) {
  const [origen] = await sql`select m.text,m.created_at from message m
    join comercial_version v on v.organization_id=m.organization_id and v.cotizacion_id=${cmd.cotizacionId}
      and v.version=${cmd.version}
    where m.organization_id=${org} and m.conversation_id=${cmd.conversationId} and m.id=${cmd.mensajeOrigenId}
      and m.direction='in' and m.scope_kind='commercial' and m.created_at>v.created_at and m.created_at<=clock_timestamp()`;
  if (!origen?.text || !literal(origen.text).includes(literal(cmd.evidencia)) ||
      palabras(cmd.evidencia).length<2) throw new ComercialError("decision_sin_evidencia",422);
  const [anterior] = await sql`select data,m.created_at as origen_at from comercial_evento e
    left join message m on m.organization_id=e.organization_id and m.id=e.data->>'mensajeOrigenId'
    where e.organization_id=${org} and e.cotizacion_id=${cmd.cotizacionId} and e.action='continuidad_propuesta'
    order by e.created_at desc,e.id desc limit 1`;
  if (anterior?.data.mensajeOrigenId===cmd.mensajeOrigenId && anterior.data.operacion===cmd.operacion) return false;
  if (anterior?.origen_at && origen.created_at<=anterior.origen_at)
    throw new ComercialError("decision_comercial_desactualizada",422);
  const opciones = await sql`select q.id, p.nombre from comercial_cotizacion q
    left join lateral (select data->>'proyecto' as nombre from comercial_evento e
      where e.organization_id=q.organization_id and e.cotizacion_id=q.id and e.action='preparar'
        and e.data->>'proyecto' is not null order by e.created_at desc,e.id desc limit 1) p on true
    where q.organization_id=${org} and q.conversation_id=${cmd.conversationId}
      and q.estado in ('pendiente','aprobada','pospuesta')`;
  if (opciones.length>1) {
    const entrada = palabras(origen.text);
    const nombradas = opciones.filter(q=>entrada.some(p=>p.length>=6 && String(q.id).startsWith(p)));
    const candidatas = nombradas.length ? nombradas : opciones.filter(q=>
      palabras(String(q.nombre??"")).some(p=>p.length>3 && entrada.includes(p)));
    if (candidatas.length!==1 || candidatas[0]?.id!==cmd.cotizacionId)
      throw new ComercialError("seleccionar_negociacion",422);
  }
  return true;
}

export function requiereVersionAlRetomar(anterior:Snapshot, productos:Producto[]) {
  try {
    const vigente = calcular({
      conceptos:anterior.conceptos.map(({producto:_producto,promocionCatalogo:_promo,...linea})=>linea),
      pendientes:anterior.pendientes, condiciones:anterior.condiciones,
      especial:anterior.especial??undefined, promocion:anterior.promocion??undefined,
    },productos);
    return !isDeepStrictEqual(vigente.conceptos,anterior.conceptos) ||
      vigente.unico!==anterior.unico || vigente.mensual!==anterior.mensual;
  } catch (error) {
    if (!(error instanceof ComercialError)) throw error;
    return true;
  }
}
