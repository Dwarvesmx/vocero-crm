import { withAuth, apiError } from "@/lib/api";
import { consultaAdministrativa } from "@/server/comercial/admin-consulta";

export const dynamic = "force-dynamic";
export const GET = withAuth(async (session, req: Request) => {
  const params = new URL(req.url).searchParams;
  const contacto = params.get("contacto")?.trim() || undefined;
  const buscar = params.get("buscar")?.trim() || undefined;
  if ((contacto && buscar) || (contacto && contacto.length > 128) || (buscar && buscar.length > 120))
    return apiError(422, "consulta_invalida", "Indica un contacto o una búsqueda.");
  const resultado = await consultaAdministrativa(session, contacto, buscar);
  if (!resultado) return apiError(403, "sin_permiso", "Consulta no autorizada.");
  if ("noEncontrado" in resultado) return apiError(404, "no_encontrado", "Contacto no disponible.");
  return Response.json(resultado, { headers: { "cache-control": "no-store" } });
});
