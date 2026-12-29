import {z} from "zod";
import {asc} from "drizzle-orm";
import {getDb,schema} from "@/lib/db";
import {scoped} from "@/lib/db/tenant";
import {buscarContactos} from "@/server/buscar-contactos";
import {seguimientoInicial} from "@/lib/seguimiento-comercial";


export const crm = [
  z.object({op:z.literal("contactos"),q:z.string().optional(),etapa:z.string().optional()}).strict(),
  z.object({op:z.literal("embudo")}).strict(),
  z.object({op:z.literal("automatizaciones")}).strict()
] as const;

export async function operarCRM(organizationId:string,c:z.infer<typeof crm[number]>) {
  const db=getDb();
  switch(c.op){
    case "contactos":{
      const url=new URL("https://vocero.invalid/");
      if(c.q)url.searchParams.set("q",c.q);
      if(c.etapa)url.searchParams.set("stage",c.etapa);
      const filas=await buscarContactos({organizationId},new Request(url));
      return filas.map(({id,name,stageName,source,priority})=>({id,name,stageName,source,priority}));
    }
    case "embudo":{
      const t=schema.pipelineStage;
      return db.select({id:t.id,nombre:t.name,tipo:t.kind}).from(t)
        .where(scoped(t.organizationId,organizationId)).orderBy(asc(t.position));
    }
    case "automatizaciones":{
      const t=schema.agentProfile;
      const [p]=await db.select({activo:t.enabled,seguimiento:t.commercialFollowup}).from(t)
        .where(scoped(t.organizationId,organizationId));
      return {activo:p?.activo??false,seguimiento:p?.seguimiento??seguimientoInicial};
    }
  }
}
