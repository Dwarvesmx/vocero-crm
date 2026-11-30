import { afterEach, expect, it, vi } from "vitest";
import { MetaApiError } from "@/lib/meta/client";
import { procesarEnvioZernioReservado } from "@/server/zernio/whatsapp-outbox";

const fixtures = vi.hoisted(() => ({
  voz: vi.fn(), texto: vi.fn(), estado: vi.fn(), actualizar: vi.fn(),
}));

vi.mock("@/lib/db", async (original) => {
  const mod = await original<typeof import("@/lib/db")>();
  const actualizar = () => ({ set: (valores: unknown) => {
    fixtures.actualizar(valores);
    return { where: () => ({ returning: async () => [{ id: "job-nota" }] }) };
  } });
  const query = { from: () => query, leftJoin: () => query, where: () => query, limit: async () => [fixtures.estado()] };
  const tx = { update: actualizar };
  return { ...mod, getDb: () => ({ select: () => query, update: actualizar, transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) }) };
});
vi.mock("@/server/zernio/whatsapp-envio", () => ({
  enviarNotaWhatsAppZernio: fixtures.voz, enviarTextoWhatsAppZernio: fixtures.texto,
}));
vi.mock("@/server/zernio/whatsapp-credenciales", () => ({
  obtenerZernioWhatsAppPorOrg: async () => ({ token: "sintetico", accountRef: "cuenta-prueba" }),
}));
vi.mock("@/server/events/bus", () => ({ publish: vi.fn() }));

function job(attempts = 1): Parameters<typeof procesarEnvioZernioReservado>[0] {
  return { id: "job-nota", messageId: "msg_fixture", organizationId: "org_prueba", conversationId: "cv_prueba",
    requestKey: "nea:respuesta-prueba", threadRef: "hilo-prueba", accountRef: "cuenta-prueba", attempts,
    createdAt: new Date() } as Parameters<typeof procesarEnvioZernioReservado>[0];
}

function preparar(error: number) {
  vi.stubEnv("ZERNIO_NEA_VOZ_SALIENTE", "true");
  vi.stubEnv("BOT_API_KEY", "sintetica");
  vi.stubEnv("APP_BASE_URL", "https://crm.example.invalid");
  fixtures.estado.mockReturnValue({ text: "Te explico el alcance general.", scope: "commercial", nota: { notaZernio: true }, notaId: "ma_prueba" });
  fixtures.voz.mockRejectedValue(new MetaApiError("Prueba", { status: error }));
  fixtures.texto.mockResolvedValue("wamid-texto");
}

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("un rechazo confirmado sustituye la nota por texto con clave estable", async () => {
  preparar(422);
  await procesarEnvioZernioReservado(job());
  expect(fixtures.voz).toHaveBeenCalledTimes(1);
  expect(fixtures.voz).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "nea:respuesta-prueba:voz" }));
  expect(fixtures.actualizar).toHaveBeenCalledWith({ type: "text", mediaAssetId: null });
  expect(fixtures.texto).toHaveBeenCalledTimes(1);
  expect(fixtures.texto).toHaveBeenCalledWith(expect.objectContaining({
    idempotencyKey: "nea:respuesta-prueba", texto: "Te explico el alcance general.",
  }));
  expect(fixtures.actualizar).toHaveBeenCalledWith(expect.objectContaining({ status: "completado" }));
});

it("un resultado incierto evita un segundo mensaje de texto", async () => {
  preparar(502);
  await procesarEnvioZernioReservado(job());
  expect(fixtures.voz).toHaveBeenCalledTimes(1);
  expect(fixtures.texto).not.toHaveBeenCalled();
  expect(fixtures.actualizar).toHaveBeenCalledWith(expect.objectContaining({ status: "pendiente" }));
});
