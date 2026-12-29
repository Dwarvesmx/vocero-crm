import { crm, operarCRM } from "@/server/operaciones/crm";
import { z } from "zod";
import { eq, isNull } from "drizzle-orm";
import { apiError, parseBody } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { camposTextoPerfilAgente } from "@/lib/agent-profile-limits";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { BOT_AUTH_FAILURES } from "@/server/bot/auth";
import { autenticar, resumen, identidad } from "@/server/operaciones/identidad";
import { ComercialError, productoSchema } from "@/server/comercial/contracts";
import { comercialEnabled, comercialEjecutar, comercialLeer, leerFichas } from "@/server/comercial/service";
import { adminCommand, consultarEspacio, guardarEspacio, listarEspacios, demoKnowledge } from "@/server/demo-center";

export const dynamic = "force-dynamic";
const id = z.string().trim().min(1).max(128);
const version = z.string().regex(/^[a-f0-9]{64}$/);
const entrada = z.discriminatedUnion("op", [
  ...crm,
  z.object({op:z.literal("diagnostico")}).strict(),
  z.object({op:z.literal("catalogo"), id:id.optional(), historial:z.boolean().optional()}).strict(),
  z.object({op:z.literal("borrador"), producto:productoSchema.required({ficha:true}), base:z.number().int().nonnegative()}).strict(),
  z.object({op:z.literal("publicar"), id, revision:z.number().int().positive()}).strict(),
  z.object({op:z.literal("comercial"), id:id.optional()}).strict(),
  z.object({op:z.literal("demos"), id:id.optional()}).strict(),
  z.object({op:z.literal("demo_perfil"), comando:adminCommand}).strict(),
  z.object({op:z.literal("agente"), espacio:id.optional()}).strict(),
  z.object({op:z.literal("perfil_editar"), version, cambios:z.object({
    ...camposTextoPerfilAgente, name:z.string().trim().min(1).max(60).optional(),
    tone:z.string().max(500).optional(), greeting:z.string().max(1000).optional()
  }).strict().refine(x=>Object.keys(x).length>0)}).strict(),
  z.object({op:z.literal("conocimiento_editar"), id, espacio:id.optional(), version,
    contenido:z.string().trim().min(1).max(8000)}).strict(),
]);
type Principal = NonNullable<ReturnType<typeof autenticar>>;
const perfil = schema.agentProfile, kb = schema.kbEntry;
const proyeccion = {name:perfil.name,tone:perfil.tone,instructions:perfil.instructions,
  greeting:perfil.greeting,escalationRules:perfil.escalationRules};
const alcanceKB = (org:string, espacio?:string) => scoped(kb.organizationId,org,
  espacio ? eq(kb.demoSpaceId,espacio):isNull(kb.demoSpaceId),isNull(kb.documentId));
const visible = <T,>(dato:T) => ({dato,version:resumen(dato)});

async function ejecutar(a:Principal, c:z.infer<typeof entrada>) {
  const org=a.organizationId;
  // Nunca se crea una membresía ni una sesión de administrador.
  const actor={organizationId:org,userId:identidad,role:"admin"};
  switch(c.op){
    case "contactos":case "embudo":case "automatizaciones":return operarCRM(org,c);
    case "diagnostico": {
      const [instancia]=await getDb().select({id:schema.organization.id}).from(schema.organization).where(eq(schema.organization.id,org));
      if(!instancia) throw new ComercialError("organizacion_no_configurada",503);
      return {identidad,organizationId:org,comercial:comercialEnabled(),
        catalogoBot:process.env.COMERCIAL_BOT_ENABLED==="true" && process.env.COMERCIAL_BOT_ORG_ID===org, permisos:a.permisos};
    }
    case "catalogo":{
      const {productos,fichas}=await leerFichas(org);
      const ids=new Set([...productos.map(p=>p.id),...fichas.map(f=>String(f.producto_id))]);
      return [...ids].filter(k=>!c.id||k===c.id).map(k=>{
        const vigente=productos.find(p=>p.id===k);
        const p=vigente??productoSchema.parse(fichas.find(f=>f.producto_id===k)?.data);
        const historial=fichas.filter(f=>f.producto_id===p.id);
        return {id:p.id,nombre:p.nombre,activo:vigente?.activo??false,precioEstado:p.precioEstado,
          publicada:vigente?.ficha?.version??0,ultima:historial[0]?.revision??0,
          ...(c.id||c.historial?{producto:vigente??null,historial}:{})};
      });
    }
    case "borrador":case "publicar":{
      const requestKey="codex-"+resumen(c);
      const cmd=c.op==="borrador"?{action:"ficha_borrador" as const,producto:c.producto,requestKey}:
        {action:"ficha_publicar" as const,productoId:c.id,revision:c.revision,requestKey};
      return comercialEjecutar(actor,cmd,{base:c.op==="borrador"?c.base:c.revision});
    }
    case "comercial":{
      const r=await comercialLeer(actor,undefined,c.id);
      return {cotizaciones:r.cotizaciones.map(q=>({id:q.id,folio:q.folio,version:q.version,estado:q.estado,proyecto:q.proyecto,
        fecha:q.createdAtUtc})),consultas:r.consultas?.map(q=>({id:q.id,estado:q.estado,proyecto:q.proyecto,tipo:q.tipo,consulta:q.consulta}))};
    }
    case "demos":{
      if(!c.id)return listarEspacios(actor);
      const d=await consultarEspacio(actor,c.id);
      return d?{space:d.space,profiles:d.profiles,operational:d.operational}:null;
    }
    case "demo_perfil":{
      if(c.comando.action!=="publishProfile")throw new ComercialError("sin_permiso",403);
      // Solo referencia para la FK de auditoría. Sin cuenta de acceso ni membresía.
      await getDb().insert(schema.user).values({id:identidad,name:"Servicio Codex",email:"svc-vocero-codex-v1@service.invalid"})
        .onConflictDoNothing({target:schema.user.id});
      return guardarEspacio(actor,c.comando);
    }
    case "agente":{
      const [p]=await getDb().select(proyeccion).from(perfil).where(scoped(perfil.organizationId,org));
      const entries=c.espacio?(await demoKnowledge(actor,c.espacio))?.entries??[]:
        await getDb().select().from(kb).where(alcanceKB(org));
      return {perfil:c.espacio?undefined:p?visible(p):null,entradas:entries.map(visible)};
    }
    case "perfil_editar":case "conocimiento_editar":
      return getDb().transaction(async tx=>{
        if(c.op==="perfil_editar"){
          const filtro=scoped(perfil.organizationId,org);
          const [p]=await tx.select(proyeccion).from(perfil).where(filtro).for("update");
          if(!p||resumen(p)!==c.version)throw new ComercialError("version_no_vigente");
          const [nuevo]=await tx.update(perfil).set({...c.cambios,updatedAt:new Date()}).where(filtro).returning(proyeccion);
          return visible(nuevo);
        }
        const filtro=scoped(kb.organizationId,org,alcanceKB(org,c.espacio),eq(kb.id,c.id),eq(kb.kind,"block"));
        const [b]=await tx.select().from(kb).where(filtro).for("update");
        if(!b||resumen(b)!==c.version)throw new ComercialError("version_no_vigente");
        const [nuevo]=await tx.update(kb).set({content:c.contenido,updatedAt:new Date()}).where(filtro).returning();
        return visible(nuevo);
      });
  }
}

export async function POST(req:Request){
  const a=autenticar(req);
  if(!a){
    const rl=checkRateLimit("codex-auth:"+clientIp(req.headers),BOT_AUTH_FAILURES);
    return apiError(rl.allowed?401:429,"unauthorized","Acceso no disponible");
  }
  const body=await parseBody(req,entrada);
  if(!body.ok)return apiError(422,"comando_invalido","Revisar campos");
  const c=body.data;
  const log={actor:identidad,organizationId:a.organizationId,op:c.op,
    objetivo:"id" in c?c.id:c.op==="borrador"?c.producto.id:undefined};
  try{
    if(!a.permisos.includes(c.op))throw new ComercialError("sin_permiso",403);
    const result=await ejecutar(a,c);
    console.info("vocero_operaciones",{...log,status:200});
    return Response.json(result,{headers:{"Cache-Control":"no-store"}});
  }catch(e){
    const error=e instanceof ComercialError?e:new ComercialError("operacion_fallida",500);
    console.warn("vocero_operaciones",{...log,status:error.status});
    return apiError(error.status,error.code,"Operación rechazada");
  }
}
