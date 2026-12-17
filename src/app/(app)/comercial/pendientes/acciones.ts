"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth/session";
import { crearTareaAdministrativa, resolverTareaAdministrativa } from "@/server/comercial/tareas-admin";

export async function crearTarea(form: FormData) {
  const session = await requireSession();
  await crearTareaAdministrativa(session, String(form.get("nonce")??""), String(form.get("asunto")??""), form.get("urgente")==="on");
  revalidatePath("/comercial/pendientes");
}
export async function resolverTarea(form: FormData) {
  const session = await requireSession();
  await resolverTareaAdministrativa(session, String(form.get("id")??""));
  revalidatePath("/comercial/pendientes");
}
