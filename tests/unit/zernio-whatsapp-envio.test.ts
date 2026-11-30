import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetaApiError } from "@/lib/meta/client";
import { zernioFetch } from "@/server/zernio";
import { enviarNotaWhatsAppZernioDev, enviarTextoWhatsAppZernio } from "@/server/zernio/whatsapp-envio";

vi.mock("@/server/zernio", () => ({ zernioFetch: vi.fn() }));
const input = { token: "token-de-prueba", cuentaAutorizada: "cuenta-modo", conversationId: "hilo/1", texto: "hola", idempotencyKey: "solicitud-1" };
beforeEach(() => vi.resetAllMocks());
afterEach(() => { vi.unstubAllEnvs(); });
describe("envío WhatsApp por Zernio", () => {
  it("en laboratorio envía una nota Opus mediante el contrato de Zernio", async () => {
    vi.stubEnv("ZERNIO_DEV_VOICE_OUTBOUND", "true");
    const attachmentUrl = "https://archivo.example/prueba.ogg";
    vi.mocked(zernioFetch).mockResolvedValue({ success: true, data: { messageId: "wamid-nota-sintetica" } });
    expect(await enviarNotaWhatsAppZernioDev({ ...input, attachmentUrl })).toBe("wamid-nota-sintetica");
    expect(zernioFetch).toHaveBeenCalledWith("/inbox/conversations/hilo%2F1/messages",
      expect.objectContaining({ headers: { "Idempotency-Key": input.idempotencyKey },
        body: { accountId: input.cuentaAutorizada, attachmentType: "audio", attachmentUrl, voiceNote: true } }));
    vi.stubEnv("NODE_ENV", "production");
    await expect(enviarNotaWhatsAppZernioDev({ ...input, attachmentUrl })).rejects.toThrow("laboratorio");
    expect(zernioFetch).toHaveBeenCalledTimes(1);
  });
  it("envía a la cuenta y el hilo indicados con clave idempotente", async () => {
    vi.mocked(zernioFetch).mockResolvedValue({ success: true, data: { messageId: "wamid-1" } });
    expect(await enviarTextoWhatsAppZernio(input)).toBe("wamid-1");
    expect(zernioFetch).toHaveBeenCalledWith("/inbox/conversations/hilo%2F1/messages", {
      method: "POST", token: input.token, timeoutMs: 15000, headers: { "Idempotency-Key": "solicitud-1" },
      body: { accountId: "cuenta-modo", message: "hola" },
    });
  });
  it("no envía sin clave idempotente ni inventa un id al faltar confirmación", async () => {
    await expect(enviarTextoWhatsAppZernio({ ...input, idempotencyKey: "" })).rejects.toThrow();
    expect(zernioFetch).not.toHaveBeenCalled();
    vi.mocked(zernioFetch).mockResolvedValue({ success: true, data: {} });
    await expect(enviarTextoWhatsAppZernio(input)).rejects.toThrow("identificador");
  });
  it("conserva el estado del error sin filtrar texto privado ni reintentar", async () => {
    vi.mocked(zernioFetch).mockRejectedValue(new MetaApiError("texto privado", { status: 429 }));
    await expect(enviarTextoWhatsAppZernio(input)).rejects.toMatchObject({ status: 429, message: "No se pudo enviar por Zernio" });
    expect(zernioFetch).toHaveBeenCalledTimes(1);
  });
});
