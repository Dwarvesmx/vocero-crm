import type { TransactionSql } from "postgres";
import { ComercialError, type Actor, type Comando } from "./contracts";

type Resolver = Extract<Comando,{action:"consulta_resolver"}>;

export async function leerConsultas(sql:TransactionSql,org:string,hilo?:string) {
  return sql`select e.id, c.id as "conversationId",p.name as cliente,
    e.data->>'proyecto' as proyecto,e.data->>'tipo' as tipo,e.data->>'consulta' as consulta,
    e.created_at as "creadaEn", transicion.created_at as "actualizadaEn",transicion.responsable,
    transicion.respuesta,coalesce(transicion.revision,0)::int as revision,
    case when salida.id is not null then 'comunicada' else coalesce(transicion.estado,'pendiente') end as estado,
    salida.id as "mensajeSalidaId",presupuesto.valor as presupuesto,
    exists(select 1 from comercial_evento s where s.organization_id=e.organization_id
      and s.action='consulta_seguimiento' and s.data->>'conversationId'=c.id
      and s.data->>'consultaId'=e.id) as "seguimientoSolicitado",
    exists(select 1 from comercial_evento v
      join comercial_cotizacion q on q.organization_id=v.organization_id and q.id=v.cotizacion_id
        and q.conversation_id=c.id and q.contact_id=p.id and q.aprobada_version=q.version
      where v.organization_id=e.organization_id and v.action='preparar'
        and v.data->>'consultaId'=e.id and (v.data->>'versionCreada')::int=q.version
        and q.estado in ('aprobada','aceptada')) as "precioAutorizado"
  from comercial_evento e
  join conversation c on c.organization_id=e.organization_id and c.id=e.data->>'conversationId'
  join contact p on p.organization_id=c.organization_id and p.id=c.contact_id and p.id=e.data->>'contactoId'
  left join lateral (
    select coalesce(data->>'estado','resuelta') as estado,data->>'respuesta' as respuesta,
      u.name as responsable,r.created_at,
      count(*) over() as revision
    from comercial_evento r left join "user" u on 'admin:'||u.id=r.actor
    where r.organization_id=e.organization_id and r.action='consulta_resolver'
      and r.data->>'consultaId'=e.id and r.data->>'conversationId'=c.id
    order by r.created_at desc,r.id desc limit 1
  ) transicion on true
  left join lateral (
    select m.id from message m where m.organization_id=e.organization_id and m.conversation_id=c.id
      and m.direction='out' and m.scope_kind='commercial' and m.ai_generated
      and m.status in ('sent','delivered','read') and m.created_at>=transicion.created_at
      and position(('Sobre «'||(e.data->>'proyecto')||'»: '||transicion.respuesta) in m.text)>0
    order by m.created_at,m.id limit 1
  ) salida on transicion.estado='resuelta'
  left join lateral (
    select dato->>'valor' as valor from comercial_evento memoria
    join message original on original.organization_id=memoria.organization_id and original.conversation_id=c.id
      and original.id=memoria.data->>'mensajeOrigenId'
    cross join lateral jsonb_array_elements(memoria.data->'datos') as lista(dato)
    where memoria.organization_id=e.organization_id and memoria.action='memoria'
      and memoria.data->>'conversationId'=c.id and memoria.data->>'contactoId'=p.id
      and lower(dato->>'proyecto')=lower(e.data->>'proyecto')
      and dato->>'campo'='presupuesto' and dato->>'clase'='hecho_cliente'
    order by original.created_at desc,memoria.created_at desc limit 1
  ) presupuesto on true
  where e.organization_id=${org} and e.action='consulta_interna' and not c.is_test
    and (${hilo??null}::text is null or c.id=${hilo??null})
  order by (coalesce(transicion.estado,'pendiente')='resuelta'),e.created_at desc,e.id desc
  limit ${hilo?12:60}`;
}

export async function estadoConsulta(sql:TransactionSql,actor:Actor,cmd:Resolver) {
  const [solicitud] = await sql`select id from comercial_evento where organization_id=${actor.organizationId}
    and id=${cmd.consultaId} and action='consulta_interna' and data->>'conversationId'=${cmd.conversationId}`;
  if(!solicitud) throw new ComercialError("no_encontrada",404);
  const [anterior] = await sql`select coalesce(data->>'estado','resuelta') as estado,count(*) over()::int as revision
    from comercial_evento where organization_id=${actor.organizationId} and action='consulta_resolver'
    and data->>'consultaId'=${cmd.consultaId} and data->>'conversationId'=${cmd.conversationId}
    order by created_at desc,id desc limit 1`;
  const estado=cmd.estado??"resuelta";
  const revision=anterior?.revision??0;
  if(anterior?.estado==="resuelta") throw new ComercialError("consulta_ya_resuelta");
  if((cmd.revision??0)!==revision) throw new ComercialError("consulta_revision_desactualizada");
  if(estado!=="en_revision" && !cmd.respuesta) throw new ComercialError("falta_respuesta_interna",422);
  return {consultaId:cmd.consultaId,estado,revision:revision+1,
    resultadoNegocio:estado==="resuelta"?"consulta_resuelta":"consulta_actualizada"};
}
