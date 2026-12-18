"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth/session";
import { facultadAdminConsultiva } from "@/server/comercial/admin-consulta";
import { prepararRespuestaAdmin, confirmarRespuestaAdmin } from "@/server/comercial/comunicacion-admin";
import { turnoEjecutivo } from "@/server/comercial/ejecutivo-admin";
import { guardarTareaAdministrativa, registrarNotaAdministrativa } from "@/server/comercial/productividad-admin";
import { guardarPreferenciasAlertas } from "@/server/comercial/notificacion-admin";
import { resolverTareaAdministrativa } from "@/server/comercial/tareas-admin";

const ruta="/comercial/administrador";
const campo=(f:FormData,k:string)=>String(f.get(k)??"").trim();
export async function conversar(_estado:{error:string}, form:FormData) {
  const session=await requireSession();
  try {
    const registrado = await turnoEjecutivo(session,{id:campo(form,"nonce"),texto:campo(form,"mensaje"),
      contacto:campo(form,"contacto") || undefined,personal:form.get("personal")==="on"});
    if (!registrado) return {error:"Vocero no pudo registrar esta consulta. Revisa el expediente y vuelve a intentarlo."};
  } catch {
    return {error:"No se pudo confirmar el turno. Revisa el historial antes de volver a enviarlo."};
  }
  revalidatePath(ruta);
  return {error:""};
}

export async function productividad(form:FormData) {
  const session=await requireSession();
  if (!facultadAdminConsultiva(session)) return;
  const accion=campo(form,"accion");
  const nonce=campo(form,"nonce");
  if (accion==="resolver") await resolverTareaAdministrativa(session,campo(form,"id"));
  if (accion==="nota") await registrarNotaAdministrativa(session,campo(form,"texto"),nonce,campo(form,"hilo") || undefined);
  if (accion==="tarea") await guardarTareaAdministrativa(session,{
    asunto:campo(form,"asunto"),urgente:form.get("urgente")==="on",personal:form.get("personal")==="on",
    responsable:campo(form,"responsable") || undefined,recordar:campo(form,"recordar") || undefined,
  },nonce,campo(form,"id") || undefined);
  revalidatePath(ruta);
  revalidatePath("/comercial/pendientes");
}

export async function preferencias(form:FormData) {
  const session=await requireSession();
  if (!facultadAdminConsultiva(session)) return;
  await guardarPreferenciasAlertas(session,{activo:form.get("activo")==="on",prioridad:campo(form,"prioridad"),
    inicio:campo(form,"inicio"),fin:campo(form,"fin")});
  revalidatePath(ruta);
}

export async function comunicacion(form:FormData) {
  const session=await requireSession();
  if (campo(form,"accion")==="confirmar") await confirmarRespuestaAdmin(session,campo(form,"id"));
  else await prepararRespuestaAdmin(session,{id:campo(form,"nonce"),consulta:campo(form,"consulta"),texto:campo(form,"texto")});
  revalidatePath(ruta);
}
