import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ingestInboundMessage } from "@/server/inbox/ingest";
import { obtenerZernioWhatsAppPorCuenta } from "@/server/zernio/whatsapp-credenciales";
import { procesarEntranteWhatsAppZernio } from "@/server/zernio/whatsapp-ingesta";
import { resolverIngresoComercialWhatsApp } from "@/server/demo-center/infra/whatsapp-selector";

vi.mock("@/server/inbox/ingest", () => ({ ingestInboundMessage: vi.fn() }));
vi.mock("@/server/demo-center/infra/whatsapp-selector", () => ({ resolverIngresoComercialWhatsApp: vi.fn() }));
vi.mock("@/server/zernio/whatsapp-credenciales", () => ({ obtenerZernioWhatsAppPorCuenta: vi.fn() }));
const evento = { id: "evt", event: "message.received", account: { accountId: "cuenta-modo", platform: "whatsapp" },
  conversation: { id: "hilo" }, message: { id: "interno", platformMessageId: "wamid-1", conversationId: "hilo", platform: "whatsapp",
    direction: "incoming", text: "hola", sentAt: "2026-01-01T12:00:00Z", sender: { phoneNumber: "+525512345678" } } };
beforeEach(() => { vi.resetAllMocks(); vi.mocked(resolverIngresoComercialWhatsApp).mockResolvedValue({ blocked: false }); vi.mocked(obtenerZernioWhatsAppPorCuenta).mockResolvedValue({ accountRef: "cuenta-modo", organizationId: "org-modo", token: "falso", secreto: "falso" }); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("ingesta WhatsApp Zernio", () => {
  it("recupera la imagen desde el id de Zernio y conserva el pie en el despacho", async () => {
    vi.stubEnv("ZERNIO_NEA_MEDIA_ENABLED", "true");
    vi.stubEnv("ZERNIO_NEA_DISPATCH_ENABLED", "true");
    const imagen = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    const fetch = vi.fn().mockResolvedValue(new Response(imagen));
    vi.stubGlobal("fetch", fetch);
    await procesarEntranteWhatsAppZernio({ ...evento, message: { ...evento.message,
      text: "[Unsupported message]", attachments: [{ type: "image", url: "https://ignored.invalid",
        payload: { id: "media-demo", filename: "menu.png", caption: "Este es mi menú" } }],
    } });
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/whatsapp\/media\/media-demo\?accountId=cuenta-modo$/),
      expect.objectContaining({ redirect: "error", headers: { Authorization: "Bearer falso" } }));
    expect(ingestInboundMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: "image", text: "Este es mi menú", despachoTransaccional: true,
      media: expect.objectContaining({ mimeType: "image/png", fileName: "menu.png",
        payload: { multimediaZernio: true }, archivo: Buffer.from(imagen) }),
    }));
  });

  it("persiste una sola vez el aviso de formato no disponible mediante el identificador de origen", async () => {
    vi.stubEnv("ZERNIO_NEA_MEDIA_ENABLED", "true");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await procesarEntranteWhatsAppZernio({ ...evento, message: { ...evento.message,
      text: "[Unsupported message]", attachments: [{ type: "unsupported", payload: { id: "fixture" } }],
    } });
    expect(fetch).not.toHaveBeenCalled();
    expect(ingestInboundMessage).toHaveBeenCalledWith(expect.objectContaining({
      waMessageId: "wamid-1", type: "text", text: "[Adjunto no disponible]", conservarOrden: true,
    }));
  });
  it("entrega el mensaje al núcleo de bandeja con identidad y referencias", async () => {
    await procesarEntranteWhatsAppZernio(evento);
    expect(ingestInboundMessage).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-modo", waMessageId: "wamid-1", threadRef: "hilo", omitirDespacho: true, conservarOrden: true }));
  });
  it("no despacha al agente en standby", async () => {
    await procesarEntranteWhatsAppZernio({ ...evento, metadata: { standby: true } });
    expect(ingestInboundMessage).toHaveBeenCalledWith(expect.objectContaining({ omitirDespacho: true }));
  });
  it("no vuelve a ingresar por Lukas un webhook rezagado de un hilo demo", async () => {
    vi.mocked(resolverIngresoComercialWhatsApp).mockResolvedValue({ blocked: true });
    await procesarEntranteWhatsAppZernio(evento);
    expect(ingestInboundMessage).not.toHaveBeenCalled();
  });
  it("si la cuenta se eliminó, falla para que el worker reintente", async () => {
    vi.mocked(obtenerZernioWhatsAppPorCuenta).mockResolvedValue(null);
    await expect(procesarEntranteWhatsAppZernio(evento)).rejects.toThrow();
    expect(ingestInboundMessage).not.toHaveBeenCalled();
  });
});
