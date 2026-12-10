import type { TransactionSql } from "postgres";
import { ComercialError, type Actor, type Comando } from "./contracts";

type Memoria = Extract<Comando,{action:"memoria"}>;
type Dato = Memoria["datos"][number];
type DatoGuardado = Omit<Dato,"evidencia">;
const normal = (texto:string) => texto.normalize("NFC").toLocaleLowerCase("es-MX").replace(/\s+/gu," ").trim();
const clave = (d:DatoGuardado) => [normal(d.proyecto??""),d.campo,d.clase].join("\u001f");
const reservado = /https?:\/\/|[\w.+-]+@[\w.-]+\.\w+|(?:\d[\s.-]*){10,}|\b(?:contraseña|credencial|api[-_ ]?key|token secreto|clabe)\b/iu;

async function datosVigentes(sql:TransactionSql,org:string,contacto:string,hilo:string,priorizar=false) {
  return sql<{dato:DatoGuardado;origen:string}[]>`
    select dato,origen from (
      select distinct on (lower(coalesce(dato->>'proyecto','')),dato->>'campo',dato->>'clase')
        dato,m.created_at::text as origen,e.created_at,e.id
      from comercial_evento e
      join message m on m.organization_id=e.organization_id and m.conversation_id=${hilo}
        and m.id=e.data->>'mensajeOrigenId' and m.direction='in' and m.scope_kind='commercial'
      cross join lateral jsonb_array_elements(e.data->'datos') as lista(dato)
      where e.organization_id=${org} and e.action='memoria'
        and e.data->>'contactoId'=${contacto} and e.data->>'conversationId'=${hilo}
      order by lower(coalesce(dato->>'proyecto','')),dato->>'campo',dato->>'clase',m.created_at desc,e.created_at desc,e.id desc
    ) recientes order by
      case when ${priorizar}::boolean and dato->>'clase'='hecho_cliente'
        and dato->>'campo' in ('presupuesto','flexibilidad') then 0 else 1 end,
      origen desc,created_at desc,id desc limit 120`;
}

export async function guardarMemoria(sql:TransactionSql,actor:Actor,cmd:Memoria,contactoId:string) {
  const [origen] = await sql`select text,created_at::text as fecha from message
    where organization_id=${actor.organizationId} and conversation_id=${cmd.conversationId}
    and id=${cmd.mensajeOrigenId} and direction='in' and scope_kind='commercial' and created_at<=clock_timestamp()`;
  if(!origen) throw new ComercialError("mensaje_origen_invalido",422);
  const base=normal(String(origen.text));
  const vigentes = new Map((await datosVigentes(sql,actor.organizationId,contactoId,cmd.conversationId)).map(f=>[clave(f.dato),f]));
  const datos:DatoGuardado[]=[];
  const vistos=new Set<string>();
  let descartados=0;
  for(const d of cmd.datos) {
    const k=clave(d);
    if(vistos.has(k)) throw new ComercialError("memoria_ambigua",422);
    vistos.add(k);
    if(reservado.test([d.valor,d.evidencia,d.proyecto].join(" ")) || !base.includes(normal(d.evidencia)) ||
       (d.clase==="hecho_cliente" && !normal(d.evidencia).includes(normal(d.valor)))) {
      descartados++;
      continue;
    }
    const anterior=vigentes.get(k);
    // Una reconfirmación posterior actualiza la evidencia aunque conserve el valor.
    // Así una corrección intermedia procesada con retraso no se vuelve vigente.
    if(anterior && anterior.origen>=String(origen.fecha)) continue;
    const {evidencia:_evidencia,...dato}=d;
    datos.push(dato);
  }
  if (!datos.length && descartados) throw new ComercialError("memoria_sin_evidencia",422);
  return {datos,descartados};
}

export async function leerEcp(sql:TransactionSql,org:string,contacto:string,hilo:string,nombre:string|null) {
  const datos = await datosVigentes(sql,org,contacto,hilo,true);
  const memoria:(DatoGuardado & {confirmadoEn:string})[]=[];
  const configurado = Number(process.env.VOCERO_ECP_MAX_BYTES);
  const limite = Number.isSafeInteger(configurado) && configurado > 0 ? configurado : 8192;
  // Preferir hechos y señales recientes, manteniendo las hipótesis etiquetadas.
  for(const {dato,origen} of [...datos.filter(x=>x.dato.clase==="hecho_cliente"),...datos.filter(x=>x.dato.clase!=="hecho_cliente")]) {
    const confirmado={...dato,confirmadoEn:origen};
    if(Buffer.byteLength(JSON.stringify([...memoria,confirmado]),"utf8")>limite) continue;
    memoria.push(confirmado);
  }
  return {nombre:nombre?.slice(0,120)??null,memoria};
}
