import { apiError } from "@/lib/api";
import { comercialError } from "@/server/comercial/http";
import { avisoClip, clipUuid, configClip, organizacionClip } from "@/server/comercial/clip/cliente";
import { recibirClip } from "@/server/comercial/clip/cobro";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!organizacionClip()) return apiError(404, "not_found", "No disponible");
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json" || !req.body) {
    return apiError(415, "invalid_content_type", "Se requiere JSON");
  }
  const correlacion = new URL(req.url).searchParams.get("intento");
  const intento = clipUuid.nullable().safeParse(correlacion);
  if (!intento.success) return apiError(400, "clip_aviso_invalido", "Aviso inválido");
  const reader = req.body.getReader();
  let raw: unknown;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0, text = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8192) {
        await reader.cancel();
        return apiError(413, "payload_too_large", "Aviso demasiado grande");
      }
      text += decoder.decode(value, { stream: true });
    }
    raw = JSON.parse(text + decoder.decode());
  } catch {
    return apiError(400, "clip_aviso_invalido", "Aviso inválido");
  } finally {
    reader.releaseLock();
  }
  const aviso = avisoClip.safeParse(raw);
  if (!aviso.success) return apiError(400, "clip_aviso_invalido", "Aviso inválido");
  try {
    await recibirClip(configClip(), intento.data, aviso.data);
    return Response.json({ recibido: true });
  } catch (error) {
    return comercialError(error);
  }
}
