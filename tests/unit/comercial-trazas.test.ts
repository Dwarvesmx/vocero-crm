import { afterEach, describe, expect, test, vi } from "vitest";
import { POST } from "@/app/api/bot/comercial/route";
import { ComercialError } from "@/server/comercial/contracts";
import { comercialEjecutar } from "@/server/comercial/service";

vi.mock("@/server/bot/auth", () => ({ requireBotKey: () => null }));
vi.mock("@/lib/db", () => ({ getSql: () => async () => [{ id: "org-sintetica" }] }));
vi.mock("@/server/comercial/service", () => ({ comercialEnabled: () => true, comercialEjecutar: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const entrada = (cantidad: unknown) => new Request("http://127.0.0.1/api/bot/comercial", {
  method: "POST",
  body: JSON.stringify({ action: "preparar", requestKey: "clave-sintetica", conversationId: "hilo-sintetico",
    propuesta: { conceptos: [{ productoId: "menu-sintetico", cantidad }] } }),
});

describe("diagnóstico de rechazos de preparación", () => {
  test("registra la regla y la ruta del contrato sin valores de la solicitud", async () => {
    vi.stubEnv("COMERCIAL_BOT_ENABLED", "true");
    vi.stubEnv("COMERCIAL_BOT_ORG_ID", "org-sintetica");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await POST(entrada("valor-privado-sintetico"));
    expect(res.status).toBe(422);
    const linea = String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(linea)).toMatchObject({ etapa: "contrato", codigo: "invalid_body",
      id: res.headers.get("X-Comercial-Trace-Id"), campos: ["invalid_type:propuesta.conceptos.[].cantidad"] });
    expect(linea).not.toMatch(/privado|hilo-sintetico|clave-sintetica/);
  });

  test("correlaciona el 422 de dominio con el identificador de respuesta", async () => {
    vi.stubEnv("COMERCIAL_BOT_ENABLED", "true");
    vi.stubEnv("COMERCIAL_BOT_ORG_ID", "org-sintetica");
    vi.mocked(comercialEjecutar).mockRejectedValueOnce(new ComercialError("falta_solicitud_comercial", 422));
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await POST(entrada(1));
    expect(res.status).toBe(422);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      id: res.headers.get("X-Comercial-Trace-Id"), codigo: "falta_solicitud_comercial", etapa: "dominio",
    });
  });
});
