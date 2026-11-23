import { describe, it, expect, vi } from "vitest";
import { clienteClip, configClip, avisoClip, urlClip } from "@/server/comercial/clip/cliente";

const id = "e1961597-eccd-4bf5-94f3-c343d529caaa";
const pedido = "bc631b13-bda7-4473-9181-bc43e04dfa28";
const intento = "d9fc7f11-bcf4-44ea-af49-dbb946911fa8";
const fecha = "2026-11-22T12:00:00Z";
const url = "https://pago.clip.mx/" + id;
const config = {
  org: "prueba", base: "https://crm.example.com", metodos: ["credit" as const],
  authorization: "Basic fixture",
};

describe("Checkout Redireccionado V2", () => {
  it("usa MXN, convierte centavos y remite únicamente el método verificado", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      payment_request_id: id, payment_request_url: url, expires_at: fecha,
    }));
    await expect(clienteClip(config, fetcher).crear(pedido, intento, 125050))
      .resolves.toMatchObject({ payment_request_id: id });
    const [end, init] = fetcher.mock.calls[0]!;
    expect(end).toBe("https://api.payclip.com/v2/checkout");
    expect(init).toMatchObject({ redirect: "error", method: "POST", headers: { Authorization: config.authorization } });
    expect(JSON.parse(String(init?.body))).toEqual({
      amount: 1250.5, currency: "MXN", purchase_description: "Servicios ModoNext",
      metadata: { external_reference: pedido },
      redirection_url: {
        success: config.base + "/clip/retorno", error: config.base + "/clip/retorno", default: config.base + "/clip/retorno",
      },
      webhook_url: config.base + "/api/webhooks/clip?intento=" + intento,
      override_settings: { tip_enabled: false },
      custom_payment_options: { payment_method_types: ["credit"] },
    });
  });

  it("distingue un rechazo de creación de un resultado externo incierto", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ message: "sintético" }, { status: 400 }))
      .mockRejectedValueOnce(new Error("sintético"))
      .mockResolvedValueOnce(Response.json({ payment_request_id: id }));
    const client = clienteClip(config, fetcher);
    await expect(client.crear(pedido, intento, 100)).rejects.toMatchObject({ code: "clip_creacion_rechazada" });
    await expect(client.crear(pedido, intento, 100)).rejects.toMatchObject({ code: "clip_consulta_no_disponible" });
    await expect(client.crear(pedido, intento, 100)).rejects.toMatchObject({ code: "clip_respuesta_invalida" });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("descarta datos ajenos a la conciliación y rechaza avisos mal formados", () => {
    const actual = { id: intento, api_version: "1.0", payment_request_id: id, attempts: 1, sent_date: fecha,
      resource: "CHECKOUT", resource_status: "PENDING" };
    expect(avisoClip.parse({ ...actual, barcode: "sintético", customer_email: "sintético" })).toEqual(actual);
    expect(avisoClip.safeParse({ ...actual, resource: "REFUND", resource_status: "PENDING" }).success).toBe(false);
    expect(avisoClip.safeParse({ ...actual, payment_request_id: "otro" }).success).toBe(false);
    expect(avisoClip.parse({ id, origin: "checkout-api", event_type: "UPDATE" })).toEqual({ id, origin: "checkout-api", event_type: "UPDATE" });
    expect(urlClip(url)).toBe(url);
    expect(() => urlClip("https://pago.payclip.com.example.com/" + id)).toThrow();
  });

  it("requiere habilitación, organización, credenciales y métodos declarados", () => {
    vi.stubEnv("CLIP_CHECKOUT_ENABLED", undefined);
    expect(() => configClip()).toThrow("clip_no_disponible");
    try {
      vi.stubEnv("COMERCIAL_V1_ENABLED", "true");
      vi.stubEnv("CLIP_CHECKOUT_ENABLED", "true");
      vi.stubEnv("CLIP_CHECKOUT_ORG_ID", "org-fixture");
      vi.stubEnv("CLIP_CHECKOUT_API_KEY", "fixture");
      vi.stubEnv("CLIP_CHECKOUT_SECRET_KEY", "fixture");
      vi.stubEnv("CLIP_CHECKOUT_METODOS_VERIFICADOS", undefined);
      vi.stubEnv("APP_BASE_URL", config.base);
      expect(() => configClip()).toThrow("clip_configuracion_incompleta");
      vi.stubEnv("CLIP_CHECKOUT_METODOS_VERIFICADOS", "cash");
      expect(configClip().metodos).toEqual(["cash"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
