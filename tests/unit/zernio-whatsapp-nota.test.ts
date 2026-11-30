import { afterEach, describe, expect, it, vi } from "vitest";
import { firmaNotaValida, notaOgg, urlNotaOgg } from "@/server/zernio/whatsapp-nota";
import { limiteAdjuntoComercial } from "@/server/zernio/whatsapp-limites";

afterEach(() => vi.unstubAllEnvs());

describe("Notas de voz de Lukas", () => {
  it("conserva límites independientes por tipo de adjunto", () => {
    const mib = 1024 * 1024;
    expect(limiteAdjuntoComercial("image")).toBe(5 * mib);
    expect(limiteAdjuntoComercial("document", "menú.PDF")).toBe(20 * mib);
    expect(limiteAdjuntoComercial("document", "inventario.xlsx")).toBe(10 * mib);
    expect(limiteAdjuntoComercial("audio")).toBe(16 * mib);
  });
  it("usa URL HTTPS firmada, acotada a la nota y con vencimiento", () => {
    vi.stubEnv("BOT_API_KEY", "firma-de-pruebas");
    vi.stubEnv("APP_BASE_URL", "https://crm.example.invalid");
    const url = new URL(urlNotaOgg("msg_fixture", new Date())!);
    expect(url.pathname).toBe("/api/zernio/voice/msg_fixture.ogg");
    expect(firmaNotaValida("msg_fixture", url.searchParams)).toBe(true);
    expect(firmaNotaValida("msg_otro", url.searchParams)).toBe(false);
    expect(urlNotaOgg("msg_fixture", new Date(0))).toBeNull();
  });

  it("requiere activación explícita y Opus mono", () => {
    const mono = Buffer.concat([Buffer.from("OggSOpusHead"), Buffer.from([1, 1])]);
    expect(notaOgg(mono.toString("base64"))).toBeUndefined();
    vi.stubEnv("ZERNIO_NEA_VOZ_SALIENTE", "true");
    expect(notaOgg(mono.toString("base64"))).toEqual(mono);
    mono[mono.length - 1] = 2;
    expect(notaOgg(mono.toString("base64"))).toBeUndefined();
  });
});
