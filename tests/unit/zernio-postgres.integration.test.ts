import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getSql } from "@/lib/db";
import { guardarEvento, tomarEvento } from "@/server/webhooks/eventos";
import { barrido, detenerBarrido, procesarEvento } from "@/server/webhooks/worker";
import { programarFallosDePrueba } from "@/server/dev/webhook-fallo";
import { guardarZernioWhatsApp, obtenerZernioWhatsAppPorOrg, obtenerZernioWhatsAppPorCuenta } from "@/server/zernio/whatsapp-credenciales";
import { barrerEnviosWhatsAppZernio, detenerEnviosWhatsAppZernio, encolarEnvioWhatsAppZernio } from "@/server/zernio/whatsapp-outbox";
import { listMessages, updateConversation } from "@/server/inbox/queries";
import { procesarEntranteWhatsAppZernio } from "@/server/zernio/whatsapp-ingesta";
import { POST } from "@/app/api/webhooks/zernio-whatsapp/route";
import { GET as leerMedia } from "@/app/api/bot/media/[mediaId]/route";
import { POST as botHandoff } from "@/app/api/bot/handoff/route";
import { POST as botMessages } from "@/app/api/bot/messages/route";
import { GET as botAvailability } from "@/app/api/bot/availability/route";
import { POST as botBooking } from "@/app/api/bot/bookings/route";
import { GET as leerNota } from "@/app/api/zernio/voice/[archivo]/route";
import { listBookingsInRange } from "@/server/agenda/queries";
import { addDaysISO, todayInTz, zonedWallClockToUtc } from "@/lib/time/slots";
import { tanda as tandaDespachos } from "@/server/dispatch/worker";
import { tomarPendientes } from "@/server/dispatch/outbox";
import { finalizarConPendientes } from "@/server/dispatch/transaccion";
import { autorizarSalidaZernio, liberarSalidaZernio, recuperarSalidasInciertasZernio } from "@/server/zernio/whatsapp-autorizacion";
import { createHmac } from "node:crypto";
import postgres from "postgres";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/server/bot/auth", () => ({ requireBotKey: () => null, resolveInstanceOrg: async () => "org_zernio_prueba" }));

// Nunca ejecutar contra una URL arbitraria: además se verifica data_directory.
const url = process.env.DATABASE_URL;
const habilitado = process.env.VOCERO_TEST_POSTGRES === "1";
if (habilitado) {
  const parsed = new URL(url ?? "");
  if (parsed.hostname !== "127.0.0.1" || parsed.pathname !== "/vocero_zernio_test" || !process.env.VOCERO_TEST_PGDATA) {
    throw new Error("La base no es la instancia local efímera autorizada");
  }
}

describe.skipIf(!habilitado)("PostgreSQL real aislado — WhatsApp Zernio", () => {
  const org = "org_zernio_prueba";
  const cuenta = "cuenta_ficticia";
  let sql: ReturnType<typeof getSql>;
  const normalize = (s: string) => s.replaceAll("\\", "/").replace(/\/$/, "").toLowerCase();
  const evento = (id: string, wamid: string) => ({ id, event: "message.received", account: { accountId: cuenta, platform: "whatsapp" },
    conversation: { id: "hilo_ficticio" }, message: { id: `interno_${id}`, platformMessageId: wamid, conversationId: "hilo_ficticio",
      platform: "whatsapp", direction: "incoming", text: "mensaje ficticio", sentAt: new Date().toISOString(), sender: { phoneNumber: "+525512340001" } } });
  const crearEvento = (id: string, wamid: string) => guardarEvento({ organizationId: org, fuente: "zernio_whatsapp", payload: evento(id, wamid), rawBody: `zernio-whatsapp:${cuenta}:${id}` });

  beforeAll(async () => {
    sql = getSql();
    const [identity] = await sql`select current_database() as db, current_setting('data_directory') as dir, host(inet_server_addr()) as host`;
    if (!identity || identity.db !== "vocero_zernio_test" || identity.host !== "127.0.0.1" ||
        normalize(String(identity.dir)) !== normalize(process.env.VOCERO_TEST_PGDATA!)) {
      throw new Error("No coincide el directorio o la identidad de PostgreSQL de prueba");
    }
    // Solo esta organización sintética dentro de la instancia efímera validada.
    await sql`delete from organization where id=${org}`;
    await sql`insert into organization (id, name) values (${org}, 'Prueba aislada')`;
    await sql`insert into pipeline_stage (id, organization_id, name, position) values ('stage_zernio_prueba', ${org}, 'Nuevo', 0)`;
    await guardarZernioWhatsApp({ organizationId: org, accountRef: cuenta, token: "token-ficticio", secreto: "secreto-ficticio", enabled: true });
    process.env.WA_MOCK_ENABLED = "true";
  });
  afterAll(async () => { detenerBarrido(); vi.unstubAllGlobals(); if (sql) await sql.end(); });

  it("guarda credenciales cifradas sin activar y recupera la configuración inactiva", async () => {
    await sql`insert into organization (id, name) values ('org_config_prueba', 'Configuración ficticia') on conflict do nothing`;
    try {
      await guardarZernioWhatsApp({ organizationId: "org_config_prueba", accountRef: "cuenta_config", token: "token-config-ficticio", secreto: "firma-config-ficticia" });
      expect(await obtenerZernioWhatsAppPorOrg("org_config_prueba")).toBeNull();
      expect(await obtenerZernioWhatsAppPorCuenta("cuenta_config")).toBeNull();
      expect(await obtenerZernioWhatsAppPorOrg("org_config_prueba", true)).toMatchObject({ token: "token-config-ficticio", enabled: false });
      const [row] = await sql`select token_cipher, secret_cipher, enabled from zernio_whatsapp_credentials where organization_id='org_config_prueba'`;
      expect(row!.token_cipher).not.toBe("token-config-ficticio"); expect(row!.secret_cipher).not.toBe("firma-config-ficticia"); expect(row!.enabled).toBe(false);
    } finally { await sql`delete from organization where id='org_config_prueba'`; }
  });

  it("procesa la ingesta de texto con la base aislada", async () => {
    await expect(procesarEntranteWhatsAppZernio(evento("ev_debug", "wamid_debug"))).resolves.toBeUndefined();
  });

  it("persiste adjuntos extendidos del hilo y permite recuperar el original autorizado", async () => {
    const proceso = (id: string, archivo: string, type = "document") => {
      const base = evento(id, id);
      return procesarEntranteWhatsAppZernio({ ...base, message: { ...base.message, attachments: [
        { type, payload: { id, filename: archivo } },
      ] } });
    };
    const pdf = Buffer.alloc(21 * 1024 * 1024);
    pdf.write("%PDF-1.7");
    const foto = Buffer.alloc(6 * 1024 * 1024);
    foto.set([0xff, 0xd8, 0xff]);
    const audio = Buffer.from("ID3audio-sintético");
    vi.stubEnv("ZERNIO_NEA_MEDIA_ENABLED", "true");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const esPdf = url.includes("pdf_extendido");
      const esAudio = url.includes("audio_mp3");
      const datos = esPdf ? pdf : esAudio ? audio : foto;
      return new Response(new Uint8Array(datos), { headers: {
        "Content-Type": esPdf ? "application/pdf" : esAudio ? "audio/mpeg" : "image/jpeg",
        "Content-Length": String(datos.length),
      } });
    }));
    try {
      await proceso("pdf_extendido", "propuesta.pdf");
      await proceso("foto_documental", "catalogo.jpg");
      await proceso("foto_nativa", "catalogo.jpg", "image");
      await proceso("audio_mp3", "consulta.mp3", "audio");
      const rows = await sql`select m.id, m.wa_message_id, m.conversation_id, a.file_size from message m
        left join media_asset a on a.id=m.media_asset_id where m.organization_id=${org}
        and m.wa_message_id in ('pdf_extendido','foto_documental','foto_nativa','audio_mp3')`;
      expect(rows).toHaveLength(4);
      expect(rows.find(row => row.wa_message_id === "audio_mp3")!.file_size).toBe(audio.length);
      const rowPdf = rows.find(row => row.wa_message_id === "pdf_extendido")!;
      const rowFoto = rows.find(row => row.wa_message_id === "foto_documental")!;
      expect(rowPdf.file_size).toBe(pdf.length);
      expect(rowFoto.file_size).toBe(foto.length);
      expect(rows.find(row => row.wa_message_id === "foto_nativa")!.file_size).toBeNull();
      const leer = (id: string) => leerMedia(new Request("http://localhost/media"), { params: Promise.resolve({ mediaId: id }) });
      const listado = await leer("zernio." + rowPdf.conversation_id);
      expect((await listado.json()).documentos).toEqual([{ id: `zernio.${rowPdf.conversation_id}.${rowPdf.id}`, nombre: "propuesta.pdf" }]);
      const original = await leer(`zernio.${rowPdf.conversation_id}.${rowPdf.id}`);
      expect((await original.arrayBuffer()).byteLength).toBe(pdf.length);
      const imagen = await leer(`zernio.${rowFoto.conversation_id}.${rowFoto.id}`);
      expect((await imagen.arrayBuffer()).byteLength).toBe(foto.length);
      expect((await leer(`zernio.cv_ajena.${rowPdf.id}`)).status).toBe(404);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("la ruta autenticada guarda en PostgreSQL y rechaza otra cuenta", async () => {
    process.env.ZERNIO_WHATSAPP_ENABLED = "true";
    const req = (payload: unknown) => {
      const body = JSON.stringify(payload);
      return new Request("http://localhost/webhook", { method: "POST", body,
        headers: { "x-zernio-signature": createHmac("sha256", "secreto-ficticio").update(body).digest("hex") } });
    };
    const original = evento("ev_ruta", "wamid_ruta");
    expect((await POST(req({ ...original, account: { accountId: "cuenta_ajena", platform: "whatsapp" } }))).status).toBe(401);
    expect((await POST(req(original))).status).toBe(200);
    const rows = await sql`select id from webhook_event where organization_id=${org} and payload->>'id'='ev_ruta'`;
    expect(rows).toHaveLength(1);
    await sql`update webhook_event set not_before=now()-interval '1 second' where id=${String(rows[0]!.id)}`;
    await procesarEvento(String(rows[0]!.id));
  });

  it("persiste un evento antes de procesarlo y evita duplicados", async () => {
    const a = await crearEvento("ev_1", "wamid_prueba_1");
    const b = await crearEvento("ev_1", "wamid_prueba_1");
    expect(b).toMatchObject({ id: a.id, nuevo: false });
    expect((await sql`select status from webhook_event where id=${a.id}`)[0]?.status).toBe("pendiente");
    await procesarEvento(a.id);
    const messages = await sql`select id, conversation_id from message where wa_message_id='wamid_prueba_1' and organization_id=${org}`;
    expect(messages).toHaveLength(1);
    expect((await listMessages(org, String(messages[0]!.conversation_id))).map((row) => row.message.id)).toContain(messages[0]!.id);
    expect((await sql`select status from webhook_event where id=${a.id}`)[0]?.status).toBe("procesado");
  });

  it("recupera un fallo de procesamiento y una reserva vencida", async () => {
    const a = await crearEvento("ev_2", "wamid_prueba_2");
    programarFallosDePrueba(1);
    await sql`update webhook_event set not_before=now()-interval '1 second' where id=${a.id}`;
    await procesarEvento(a.id);
    expect((await sql`select status, attempts from webhook_event where id=${a.id}`)[0]).toMatchObject({ status: "pendiente", attempts: 1 });
    await sql`update webhook_event set not_before=now()-interval '1 second' where id=${a.id}`;
    expect((await sql`select not_before <= now()::timestamp as elegible from webhook_event where id=${a.id}`)[0]?.elegible).toBe(true);
    await procesarEvento(a.id);
    expect((await sql`select status, attempts from webhook_event where id=${a.id}`)[0]).toMatchObject({ status: "procesado", attempts: 2 });
    const recuperados = await sql`select id, conversation_id from message where wa_message_id='wamid_prueba_2' and organization_id=${org}`;
    expect(recuperados).toHaveLength(1);
    expect((await listMessages(org, String(recuperados[0]!.conversation_id))).map((row) => row.message.id)).toContain(recuperados[0]!.id);
    const b = await crearEvento("ev_3", "wamid_prueba_3");
    await sql`update webhook_event set not_before=now()-interval '1 second' where id=${b.id}`;
    expect(await tomarEvento(b.id)).not.toBeNull();
    await sql`update webhook_event set leased_until=now()-interval '1 second' where id=${b.id}`;
    await barrido();
    expect((await sql`select status, attempts from webhook_event where id=${b.id}`)[0]).toMatchObject({ status: "procesado", attempts: 2 });
    expect(await sql`select id from message where wa_message_id='wamid_prueba_3'`).toHaveLength(1);
  });

  it("dos workers no reclaman dos veces el mismo evento", async () => {
    const a = await crearEvento("ev_4", "wamid_prueba_4");
    await sql`update webhook_event set not_before=now()-interval '1 second' where id=${a.id}`;
    const claims = await Promise.all([tomarEvento(a.id), tomarEvento(a.id)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it("reintenta un timeout de envío con la misma clave y confirma una sola salida", async () => {
    const [conv] = await sql`select id from conversation where organization_id=${org} limit 1`;
    expect(conv).toBeDefined();
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input).startsWith("http://127.0.0.1:9/")) throw new Error("Red externa prohibida en pruebas");
      calls.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
      if (calls.length === 1) throw new Error("timeout simulado");
      return Response.json({ success: true, data: { messageId: "wamid_salida_prueba" } });
    }));
    process.env.ZERNIO_WHATSAPP_ENABLED = "false";
    const input = { organizationId: org, conversationId: String(conv!.id), accountRef: cuenta, threadRef: "hilo_ficticio", text: "respuesta ficticia", requestKey: "clave_prueba_1" };
    const messageId = await encolarEnvioWhatsAppZernio(input);
    expect(await encolarEnvioWhatsAppZernio(input)).toBe(messageId);
    process.env.ZERNIO_WHATSAPP_ENABLED = "true";
    await barrerEnviosWhatsAppZernio();
    expect((await sql`select status from zernio_whatsapp_outbox where message_id=${messageId}`)[0]?.status).toBe("pendiente");
    await sql`update zernio_whatsapp_outbox set not_before=now()-interval '1 second' where message_id=${messageId}`;
    await Promise.all([barrerEnviosWhatsAppZernio(), barrerEnviosWhatsAppZernio()]);
    expect(calls).toEqual(["clave_prueba_1", "clave_prueba_1"]);
    expect((await sql`select status, wa_message_id from message where id=${messageId}`)[0]).toMatchObject({ status: "sent", wa_message_id: "wamid_salida_prueba" });
    expect(await sql`select id from zernio_whatsapp_outbox where request_key='clave_prueba_1'`).toHaveLength(1);
  });

  it("revierte el mensaje si la transacción de envío viola una clave foránea", async () => {
    process.env.ZERNIO_WHATSAPP_ENABLED = "false";
    await expect(encolarEnvioWhatsAppZernio({ organizationId: org, conversationId: "conversacion_inexistente", accountRef: cuenta,
      threadRef: "hilo", text: "no debe guardarse", requestKey: "clave_rollback" })).rejects.toThrow();
    expect(await sql`select id from message where text='no debe guardarse' and organization_id=${org}`).toHaveLength(0);
    expect(await sql`select id from zernio_whatsapp_outbox where request_key='clave_rollback'`).toHaveLength(0);
  });

  it("deduplica solicitudes concurrentes por identidad y conserva respuestas distintas con igual texto", async () => {
    process.env.ZERNIO_WHATSAPP_ENABLED = "false";
    const [conv] = await sql`select id from conversation where organization_id=${org} limit 1`;
    const base = { organizationId: org, conversationId: String(conv!.id), accountRef: cuenta,
      threadRef: "hilo_ficticio", text: "mismo texto", requestKey: "nea:00000000-0000-4000-8000-000000000001" };
    const [a, b] = await Promise.all([encolarEnvioWhatsAppZernio(base), encolarEnvioWhatsAppZernio(base)]);
    expect(a).toBe(b);
    const c = await encolarEnvioWhatsAppZernio({ ...base, requestKey: "nea:00000000-0000-4000-8000-000000000002" });
    expect(c).not.toBe(a);
    const filas = await sql`select request_key from zernio_whatsapp_outbox where organization_id=${org} and request_key like 'nea:%'`;
    expect(filas).toHaveLength(2);
    expect(await encolarEnvioWhatsAppZernio(base)).toBe(a);
  });

  it("sincroniza el teléfono una sola vez sin tomar el control humano ni despachar", async () => {
    const [conv] = await sql`select id, ai_enabled, last_message_at from conversation where organization_id=${org} limit 1`;
    const base = evento("ev_telefono", "wamid_telefono");
    const salida = { ...base, event: "message.sent", conversation: { id: "hilo_ficticio", participantId: "525512340001" },
      message: { ...base.message, direction: "outgoing", source: "whatsapp_business_app", sentAt: "2020-01-01T12:00:00Z" } };
    const antes = await sql`select count(*)::int as n from dispatch where organization_id=${org}`;
    await procesarEntranteWhatsAppZernio(salida);
    await procesarEntranteWhatsAppZernio(salida);
    const mensajes = await sql`select id, direction, origin, conversation_id from message where wa_message_id='wamid_telefono'`;
    expect(mensajes).toHaveLength(1);
    expect(mensajes[0]).toMatchObject({ direction: "out", origin: "manual", conversation_id: conv!.id });
    const [despues] = await sql`select ai_enabled, last_message_at from conversation where id=${String(conv!.id)}`;
    expect(despues?.ai_enabled).toBe(conv!.ai_enabled);
    expect(String(despues?.last_message_at)).toBe(String(conv!.last_message_at));
    expect(await sql`select count(*)::int as n from dispatch where organization_id=${org}`).toEqual(antes);
    await updateConversation(org, String(conv!.id), { aiEnabled: false });
    await procesarEntranteWhatsAppZernio({ ...salida, id: "ev_telefono2", message: { ...salida.message, platformMessageId: "wamid_telefono2" } });
    const conexionNueva = postgres(process.env.DATABASE_URL!, { max: 1 });
    try { expect((await conexionNueva`select ai_enabled from conversation where id=${String(conv!.id)}`)[0]?.ai_enabled).toBe(false); }
    finally { await conexionNueva.end(); }
    await updateConversation(org, String(conv!.id), { reactivate: true });
    expect((await sql`select ai_enabled from conversation where id=${String(conv!.id)}`)[0]?.ai_enabled).toBe(true);
  });

  it("concilia ecos de API con mensajes existentes y reintenta los aún desconocidos", async () => {
    const base = evento("ev_api", "wamid_salida_prueba");
    const salida = { ...base, event: "message.sent", message: { ...base.message, direction: "outgoing", source: "cloud_api" } };
    await procesarEntranteWhatsAppZernio(salida);
    expect(await sql`select id from message where wa_message_id='wamid_salida_prueba'`).toHaveLength(1);
    await expect(procesarEntranteWhatsAppZernio({ ...salida, message: { ...salida.message, platformMessageId: "wamid_aun_no_confirmado" } })).rejects.toThrow("conciliado");
    expect(await sql`select id from message where wa_message_id='wamid_aun_no_confirmado'`).toHaveLength(0);
  });

  it("agota de forma visible los ecos API desconocidos sin crear mensajes", async () => {
    const base = evento("ev_api_desconocido", "wamid_api_desconocido");
    const payload = { ...base, event: "message.sent", message: { ...base.message, direction: "outgoing", source: "cloud_api" } };
    const guardado = await guardarEvento({ organizationId: org, fuente: "zernio_whatsapp", payload,
      rawBody: `zernio-whatsapp:${cuenta}:ev_api_desconocido` });
    for (let intento = 1; intento <= 6; intento++) {
      await sql`update webhook_event set not_before=now()-interval '1 second' where id=${guardado.id}`;
      await procesarEvento(guardado.id);
      const [fila] = await sql`select status, attempts, last_error from webhook_event where id=${guardado.id}`;
      expect(fila).toMatchObject({ status: intento === 6 ? "agotado" : "pendiente", attempts: intento,
        last_error: "No se pudo procesar el evento de Zernio" });
    }
    expect(await sql`select id from message where wa_message_id='wamid_api_desconocido'`).toHaveLength(0);
  });

  it("revierte toda la ingesta si falla la actualización de la conversación", async () => {
    await sql`create or replace function prueba_interrupcion_conversacion() returns trigger language plpgsql as $$ begin if new.organization_id = 'org_zernio_prueba' then raise exception 'fallo simulado'; end if; return new; end $$`;
    await sql`create trigger prueba_interrupcion before update on conversation for each row execute function prueba_interrupcion_conversacion()`;
    try {
      await expect(procesarEntranteWhatsAppZernio(evento("ev_rollback", "wamid_rollback"))).rejects.toThrow();
      expect(await sql`select id from message where wa_message_id='wamid_rollback'`).toHaveLength(0);
    } finally {
      await sql`drop trigger prueba_interrupcion on conversation`;
      await sql`drop function prueba_interrupcion_conversacion()`;
    }
  });

  it("el contrato bot conserva una intención retenida por UUID y respeta el interruptor", async () => {
    process.env.ZERNIO_WHATSAPP_ENABLED = "true";
    process.env.ZERNIO_NEA_RESPONSE_ID_ENABLED = "true";
    const [conv] = await sql`select id from conversation where organization_id=${org} limit 1`;
    const cv = String(conv!.id);
    await sql`update conversation set ai_enabled=true, handoff_at=null, last_inbound_at=now()::timestamp where id=${cv}`;
    await sql`insert into agent_profile (id, organization_id, enabled) values ('perfil_prueba', ${org}, false)`;
    const req = (id?: string) => new Request("http://localhost/api/bot/messages", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: cv, text: "igual", responseId: id }) });
    const id = "e5e46abb-14d3-4fe2-b7c9-497da6e98791";
    expect((await botMessages(req(id))).status).toBe(409);
    await sql`update agent_profile set enabled=true where organization_id=${org}`;
    expect((await botMessages(req())).status).not.toBe(200);
    const [a, b] = await Promise.all([botMessages(req(id)), botMessages(req(id))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect((await a.json()).messageId).toBe((await b.json()).messageId);
    expect((await botMessages(req("e5e46abb-14d3-4fe2-b7c9-497da6e98792"))).status).toBe(200);
    const filas = await sql`select o.status, m.origin, m.ai_generated from zernio_whatsapp_outbox o join message m on m.id=o.message_id where o.organization_id=${org} and o.request_key like 'nea:e5e46abb-%'`;
    expect(filas).toHaveLength(2);
    expect(filas.every((f) => f.status === "retenido" && f.origin === "ai" && f.ai_generated === true)).toBe(true);
    process.env.ZERNIO_NEA_RESPONSE_ID_ENABLED = "false";
    process.env.ZERNIO_WHATSAPP_ENABLED = "false";
  });

  it("no entrega un despacho pendiente si el agente se apagó", async () => {
    const [conv] = await sql`select id from conversation where organization_id=${org} limit 1`;
    const cv = String(conv!.id);
    await sql`update agent_profile set enabled=false where organization_id=${org}`;
    await sql`insert into dispatch (id, organization_id, conversation_id, status, not_before, first_message_at, last_message_at)
      values ('dsp_interruptor_prueba', ${org}, ${cv}, 'pendiente', now()-interval '1 second', now(), now())`;
    const fetchMock = vi.fn().mockRejectedValue(new Error("ninguna red permitida"));
    vi.stubGlobal("fetch", fetchMock);
    process.env.BRAIN_DISPATCH_URL = "http://127.0.0.1:9/despacho";
    process.env.BOT_API_KEY = "clave-ficticia-exclusiva-prueba";
    try {
      await tandaDespachos();
      expect((await sql`select status, last_error from dispatch where id='dsp_interruptor_prueba'`)[0])
        .toMatchObject({ status: "descartado", last_error: "el agente se apagó antes de despachar" });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await sql`update agent_profile set enabled=true where organization_id=${org}`;
      delete process.env.BRAIN_DISPATCH_URL;
      delete process.env.BOT_API_KEY;
    }
  });

  it.skipIf(!process.env.NEA_TEST_PYTHON || !process.env.NEA_TEST_PATH)("Nea reintenta una respuesta HTTP perdida sin duplicar la intención en Vocero", async () => {
    process.env.ZERNIO_WHATSAPP_ENABLED = "true";
    process.env.ZERNIO_NEA_RESPONSE_ID_ENABLED = "true";
    const [conv] = await sql`select id from conversation where organization_id=${org} limit 1`;
    const cv = String(conv!.id);
    const ids: string[] = [];
    const server = createServer(async (incoming, outgoing) => {
      try {
        let body = "";
        for await (const chunk of incoming) body += chunk;
        ids.push(JSON.parse(body).responseId);
        const result = await botMessages(new Request("http://localhost/api/bot/messages", {
          method: "POST", headers: { "content-type": "application/json" }, body,
        }));
        const payload = await result.text();
        if (ids.length === 1) { incoming.socket.destroy(); return; }
        outgoing.writeHead(result.status, { "content-type": "application/json" });
        outgoing.end(payload);
      } catch { outgoing.writeHead(500); outgoing.end(); }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Servidor local no disponible");
    const source = `import asyncio, os, sys\nfrom app import turn\nfrom app.crm import CrmClient\nfrom tests.conftest import make_ctx\nasync def main():\n os.environ['NEA_DURABLE_RESPONSE_IDS']='true'\n ctx=make_ctx()\n await ctx.crm.aclose()\n ctx.crm=CrmClient(sys.argv[1], 'clave-ficticia-de-prueba')\n conv=await ctx.store.get_or_create_conversation('identidad-ficticia')\n async def instant(_): pass\n turn.asyncio.sleep=instant\n assert await turn._send(ctx, conv.id, sys.argv[2], 'respuesta desde Nea')\n await ctx.crm.aclose()\nasyncio.run(main())`;
    try {
      await promisify(execFile)(process.env.NEA_TEST_PYTHON!, ["-c", source, `http://127.0.0.1:${address.port}`, cv],
        { cwd: process.env.NEA_TEST_PATH!, timeout: 30000 });
      expect(ids).toHaveLength(2);
      expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
      expect(ids[0]).toBe(ids[1]);
      const key = `nea:${ids[0]}`;
      const rows = await sql`select status from zernio_whatsapp_outbox where organization_id=${org} and request_key=${key}`;
      expect(rows).toEqual([expect.objectContaining({ status: "retenido" })]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      process.env.ZERNIO_NEA_RESPONSE_ID_ENABLED = "false";
      process.env.ZERNIO_WHATSAPP_ENABLED = "false";
    }
  }, 30000);

  it("DDL de las migraciones nuevas se puede revertir dentro de una transacción", async () => {
    await expect(sql.begin(async (tx) => {
      await tx`drop table zernio_whatsapp_outbox`;
      await tx`drop table zernio_whatsapp_credentials`;
      throw new Error("rollback intencional");
    })).rejects.toThrow("rollback intencional");
    const [row] = await sql`select to_regclass('zernio_whatsapp_outbox') as outbox, to_regclass('zernio_whatsapp_credentials') as credenciales`;
    expect(row?.outbox).toBe("zernio_whatsapp_outbox");
    expect(row?.credenciales).toBe("zernio_whatsapp_credentials");
  });

  it("confirma ingesta y despacho juntos y conserva tres mensajes durante el vuelo", async () => {
    process.env.ZERNIO_NEA_DISPATCH_ENABLED = "true";
    process.env.BRAIN_DISPATCH_URL = "http://127.0.0.1:9/despacho";
    process.env.BOT_API_KEY = "clave-ficticia-exclusiva-prueba";
    try {
      await procesarEntranteWhatsAppZernio(evento("tx_1", "wamid_tx_1"));
      const [msg] = await sql`select id from message where wa_message_id='wamid_tx_1'`;
      await sql`update dispatch set not_before=now()-interval '1 second' where organization_id=${org} and status='pendiente'`;
      const claims = await Promise.all([tomarPendientes(), tomarPendientes()]);
      const jobs = claims.flat();
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.messageIds).toContain(msg!.id);
      for (let i = 2; i <= 4; i++) await procesarEntranteWhatsAppZernio(evento(`tx_${i}`, `wamid_tx_${i}`));
      await sql`update dispatch set leased_until=now()-interval '1 second' where id=${jobs[0]!.id}`;
      const [recuperado] = await tomarPendientes();
      expect(recuperado!.id).toBe(jobs[0]!.id);
      expect(await finalizarConPendientes(jobs[0]!, [String(msg!.id)])).toBe(false);
      await finalizarConPendientes(recuperado!, [String(msg!.id)]);
      const [aceptado] = await sql`select message_ids from dispatch where id=${recuperado!.id} and status='entregado'`;
      expect(aceptado?.message_ids).toEqual([msg!.id]);
      const rows = await sql`select message_ids from dispatch where organization_id=${org} and status='pendiente'`;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.message_ids).toHaveLength(3);
      // Fallo SQL al registrar el despacho: también revierte el mensaje.
      await sql`create function prueba_fallo_dispatch() returns trigger language plpgsql as $$ begin raise exception 'fallo despacho'; end $$`;
      await sql`create trigger prueba_fallo_dispatch before insert on dispatch for each row execute function prueba_fallo_dispatch()`;
      try {
        await expect(procesarEntranteWhatsAppZernio(evento("tx_rollback", "wamid_tx_rollback"))).rejects.toThrow();
        expect(await sql`select id from message where wa_message_id='wamid_tx_rollback'`).toHaveLength(0);
      } finally {
        await sql`drop trigger prueba_fallo_dispatch on dispatch`;
        await sql`drop function prueba_fallo_dispatch()`;
      }
    } finally {
      delete process.env.ZERNIO_NEA_DISPATCH_ENABLED;
      delete process.env.BRAIN_DISPATCH_URL;
      delete process.env.BOT_API_KEY;
    }
  });
  it("autoriza salidas con exclusión de control humano y detiene resultados ambiguos", async () => {
    detenerEnviosWhatsAppZernio();
    process.env.ZERNIO_WHATSAPP_ENABLED = "true";
    process.env.ZERNIO_NEA_AUTO_ENABLED = "true";
    const [conv] = await sql`select id from conversation where organization_id=${org} limit 1`;
    const cv = String(conv!.id);
    let n = 0;
    const crear = async () => {
      const suffix = `seguro_${++n}`;
      await sql`update conversation set ai_enabled=true, handoff_at=null, last_inbound_at=now(), channel_thread_ref='hilo_ficticio' where id=${cv}`;
      await sql`update agent_profile set enabled=true where organization_id=${org}`;
      await sql`insert into message (id, organization_id, conversation_id, direction, type, text, status, origin, ai_generated)
        values (${suffix}, ${org}, ${cv}, 'out', 'text', 'ficticio', 'pending', 'ai', true)`;
      await sql`insert into zernio_whatsapp_outbox (id, organization_id, conversation_id, message_id, account_ref, thread_ref, request_key, status)
        values (${suffix}, ${org}, ${cv}, ${suffix}, ${cuenta}, 'hilo_ficticio', ${'nea:'+suffix}, 'retenido')`;
      return suffix;
    };
    const status = async (id: string) => (await sql`select status from zernio_whatsapp_outbox where id=${id}`)[0]?.status;
    const fetchMock = vi.fn(async () => {
      // El asesor puede tomar el control durante HTTP: no hay transacción
      // abierta. Esta solicitud ya cruzó el límite de cancelación.
      await updateConversation(org, cv, { aiEnabled: false });
      return Response.json({ success: true, data: { messageId: "wamid_seguro" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const human = await crear();
      let pending: ReturnType<typeof autorizarSalidaZernio> | undefined;
      await sql.begin(async (tx) => {
        await tx`update conversation set ai_enabled=false where id=${cv}`;
        pending = autorizarSalidaZernio(human);
      });
      expect(await pending).toBeNull();
      expect(await status(human)).toBe("cancelado");
      expect(fetchMock).not.toHaveBeenCalled();
      const off = await crear();
      await sql`update agent_profile set enabled=false where organization_id=${org}`;
      expect(await autorizarSalidaZernio(off)).toBeNull();
      expect(await status(off)).toBe("cancelado");
      const expired = await crear();
      await sql`update conversation set last_inbound_at=now()-interval '25 hours' where id=${cv}`;
      expect(await autorizarSalidaZernio(expired)).toBeNull();
      const account = await crear();
      await sql`update zernio_whatsapp_outbox set account_ref='cuenta_ajena' where id=${account}`;
      expect(await autorizarSalidaZernio(account)).toBeNull();
      const good = await crear();
      await Promise.all([liberarSalidaZernio(good), liberarSalidaZernio(good)]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await status(good)).toBe("completado");
      const ambiguous = await crear();
      fetchMock.mockImplementation(async () => { throw new Error("timeout simulado"); });
      await liberarSalidaZernio(ambiguous);
      expect(await status(ambiguous)).toBe("incierto");
      await liberarSalidaZernio(ambiguous);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const crashed = await crear();
      expect(await autorizarSalidaZernio(crashed)).not.toBeNull();
      // Una pausa posterior al commit no revoca una solicitud autorizada.
      await updateConversation(org, cv, { aiEnabled: false });
      await sql`update zernio_whatsapp_outbox set leased_until=now()-interval '1 second' where id=${crashed}`;
      await recuperarSalidasInciertasZernio();
      expect(await status(crashed)).toBe("incierto");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      process.env.ZERNIO_NEA_AUTO_ENABLED = "false";
      process.env.ZERNIO_WHATSAPP_ENABLED = "false";
    }
  });
  it("retiene la pausa hasta el ACK del aviso y no duplica ni reenvía resultados inciertos", async () => {
    detenerEnviosWhatsAppZernio();
    process.env.ZERNIO_WHATSAPP_ENABLED = "false";
    process.env.ZERNIO_NEA_AUTO_ENABLED = "true";
    const [c] = await sql`select id from conversation where organization_id=${org} limit 1`;
    const cv = String(c!.id);
    const reset = async () => {
      await sql`update conversation set ai_enabled=true, handoff_at=null, handoff_pending_message_id=null, last_inbound_at=now(), channel_thread_ref='hilo_ficticio' where id=${cv}`;
      await sql`update agent_profile set enabled=true where organization_id=${org}`;
    };
    const input = { organizationId: org, conversationId: cv, accountRef: cuenta, threadRef: "hilo_ficticio", text: "Un asesor te atenderá", requestKey: "nea:handoff-prueba", aiGenerated: true, handoffReason: "cliente" };
    try {
      await reset();
      const [a,b] = await Promise.all([encolarEnvioWhatsAppZernio(input), encolarEnvioWhatsAppZernio(input)]);
      expect(a).toBe(b);
      expect((await sql`select ai_enabled, handoff_pending_message_id from conversation where id=${cv}`)[0]).toMatchObject({ai_enabled:true,handoff_pending_message_id:a});
      expect((await botHandoff(new Request("http://localhost/api/bot/handoff",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({conversationId:cv,reason:"error"})}))).status).toBe(200);
      expect((await sql`select ai_enabled,handoff_at from conversation where id=${cv}`)[0]).toMatchObject({ai_enabled:true,handoff_at:null});
      const [job] = await sql`select id from zernio_whatsapp_outbox where message_id=${a}`;
      const mock = vi.fn(async () => {
        expect((await sql`select ai_enabled from conversation where id=${cv}`)[0]!.ai_enabled).toBe(true);
        return Response.json({success:true,data:{messageId:"wamid_handoff"}});
      });
      vi.stubGlobal("fetch",mock);
      process.env.ZERNIO_WHATSAPP_ENABLED = "true";
      await Promise.all([liberarSalidaZernio(String(job!.id)),liberarSalidaZernio(String(job!.id))]);
      expect(mock).toHaveBeenCalledTimes(1);
      expect((await sql`select ai_enabled, handoff_reason, handoff_pending_message_id from conversation where id=${cv}`)[0]).toMatchObject({ai_enabled:false,handoff_reason:"cliente",handoff_pending_message_id:null});
      expect((await sql`select status from message where id=${a}`)[0]!.status).toBe("sent");
      process.env.ZERNIO_WHATSAPP_ENABLED = "false";
      await reset();
      const uncertain = await encolarEnvioWhatsAppZernio({...input,requestKey:"nea:handoff-timeout"});
      const [u] = await sql`select id from zernio_whatsapp_outbox where message_id=${uncertain}`;
      mock.mockImplementation(async () => {throw new Error("timeout");});
      process.env.ZERNIO_WHATSAPP_ENABLED = "true";
      await liberarSalidaZernio(String(u!.id));
      await liberarSalidaZernio(String(u!.id));
      expect(mock).toHaveBeenCalledTimes(2);
      expect((await sql`select status from zernio_whatsapp_outbox where id=${u!.id}`)[0]!.status).toBe("incierto");
      expect((await sql`select ai_enabled,handoff_pending_message_id from conversation where id=${cv}`)[0]).toMatchObject({ai_enabled:true,handoff_pending_message_id:uncertain});
      await updateConversation(org,cv,{aiEnabled:false});
      expect((await sql`select handoff_pending_message_id from conversation where id=${cv}`)[0]!.handoff_pending_message_id).toBeNull();
      process.env.ZERNIO_WHATSAPP_ENABLED = "false";
      await reset();
      const controlled = await encolarEnvioWhatsAppZernio({...input,requestKey:"nea:handoff-human"});
      const [h] = await sql`select id from zernio_whatsapp_outbox where message_id=${controlled}`;
      mock.mockImplementation(async () => {
        await updateConversation(org,cv,{aiEnabled:false});
        await updateConversation(org,cv,{reactivate:true});
        return Response.json({success:true,data:{messageId:"wamid_reactivado"}});
      });
      process.env.ZERNIO_WHATSAPP_ENABLED = "true";
      await liberarSalidaZernio(String(h!.id));
      // El ACK no revoca una decisión humana posterior al inicio externo.
      expect((await sql`select ai_enabled,handoff_at,handoff_pending_message_id from conversation where id=${cv}`)[0]).toMatchObject({ai_enabled:true,handoff_at:null,handoff_pending_message_id:null});
      process.env.ZERNIO_WHATSAPP_ENABLED = "false";
      await reset();
      const revoked = await encolarEnvioWhatsAppZernio({...input,requestKey:"nea:handoff-revoked"});
      const [r] = await sql`select id from zernio_whatsapp_outbox where message_id=${revoked}`;
      await updateConversation(org,cv,{aiEnabled:false});
      await updateConversation(org,cv,{reactivate:true});
      const calls=mock.mock.calls.length;
      process.env.ZERNIO_WHATSAPP_ENABLED = "true";
      await liberarSalidaZernio(String(r!.id));
      expect(mock).toHaveBeenCalledTimes(calls);
      expect((await sql`select status from zernio_whatsapp_outbox where id=${r!.id}`)[0]!.status).toBe("cancelado");


    } finally {
      process.env.ZERNIO_WHATSAPP_ENABLED = "false";
      process.env.ZERNIO_NEA_AUTO_ENABLED = "false";
    }
  });

  it("Agenda persiste la elección de las 16:00 y la muestra en el día de México", async () => {
    vi.stubEnv("AGENDA", "true");
    try {
      await procesarEntranteWhatsAppZernio(evento("agenda_valida", "wamid_agenda_valida"));
      const [c] = await sql`select conversation_id from message where organization_id=${org} and wa_message_id='wamid_agenda_valida'`;
      const zona = "America/Mexico_City";
      const fecha = addDaysISO(todayInTz(new Date(),zona), 1);
      const horario = Object.fromEntries(["mon","tue","wed","thu","fri","sat","sun"].map(d=>[d,[{start:"12:00",end:"18:00"}]]));
      await sql`insert into calendar_settings(id,organization_id,weekly_hours,timezone,slot_minutes,min_notice_hours,max_days_ahead)
        values('agenda-voz-dev',${org},${JSON.stringify(horario)}::jsonb,${zona},30,2,7)`;
      const inicio = zonedWallClockToUtc(fecha,"16:00",zona)!.toISOString();
      const disponibilidad = await botAvailability(new Request(`http://localhost/api/bot/availability?conversationId=${c!.conversation_id}&date=${fecha}&limit=48`));
      expect(disponibilidad.status).toBe(200);
      expect((await disponibilidad.json()).slots).toEqual(expect.arrayContaining([expect.objectContaining({startUtc:inicio})]));
      const respuesta = await botBooking(new Request("http://localhost/api/bot/bookings", {method:"POST",
        headers:{"content-type":"application/json"},body:JSON.stringify({conversationId:c!.conversation_id,startUtc:inicio})}));
      expect(respuesta.status).toBe(201);
      const {bookingId} = await respuesta.json();
      expect(bookingId).toBeTruthy();
      expect((await listBookingsInRange(org,{from:fecha,to:fecha})).bookings.map(b=>b.id)).toContain(bookingId);
      expect((await sql`select id from booking where organization_id=${org} and id=${bookingId}`)).toHaveLength(1);
    } finally { vi.unstubAllEnvs(); }
  });

  it("voz comercial retenida entrega audio y texto una vez y protege fallos inciertos", async () => {
    detenerEnviosWhatsAppZernio();
    vi.stubEnv("APP_BASE_URL", "https://vocero.example.com");
    vi.stubEnv("BOT_API_KEY", "clave-ficticia-voz-dev");
    vi.stubEnv("ZERNIO_NEA_VOZ_SALIENTE", "true");
    vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED", "true");
    try {
      await procesarEntranteWhatsAppZernio(evento("voz_valida", "wamid_voz_valida"));
      const [c] = await sql`select conversation_id from message where organization_id=${org} and wa_message_id='wamid_voz_valida'`;
      const hilo = String(c!.conversation_id);
      await sql`update conversation set ai_enabled=true,handoff_at=null,handoff_pending_message_id=null,last_inbound_at=now(),
        channel_thread_ref='hilo_ficticio' where id=${hilo}`;
      await sql`insert into agent_profile(id,organization_id,enabled) values ('agente-voz-dev',${org},true)
        on conflict(organization_id) do update set enabled=true`;
      await sql`insert into dispatch(id,organization_id,conversation_id,status,first_message_at,last_message_at,message_ids)
        values('voz-origen-dev',${org},${hilo},'entregado',now(),now(),'[]'::jsonb)`;
      const nota = Buffer.alloc(512_000);
      nota.write("OggS"); nota.write("OpusHead",28); nota[37]=1;
      const texto = "La propuesta queda en $1,799 MXN de pago único. ".repeat(11);
      for (const modo of ["mixta","rechazo","incierta"]) {
        vi.stubEnv("ZERNIO_WHATSAPP_ENABLED", "false");
        const messageId = await encolarEnvioWhatsAppZernio({organizationId:org,conversationId:hilo,accountRef:cuenta,
          threadRef:"hilo_ficticio",text:texto,requestKey:`nea:voz-${modo}`,aiGenerated:true,sourceDispatchId:"voz-origen-dev",nota,notaConTexto:true});
        detenerEnviosWhatsAppZernio();
        expect((await sql`select type from message where id=${messageId}`)[0]?.type).toBe("audio");
        const [job] = await sql`select id from zernio_whatsapp_outbox where message_id=${messageId}`;
        const llamadas:Record<string,unknown>[] = [];
        vi.stubGlobal("fetch",vi.fn(async (_url,init) => {
          const payload = JSON.parse(String(init.body)); llamadas.push(payload);
          if (payload.voiceNote && modo === "mixta") {
            const url = new URL(payload.attachmentUrl);
            const respuesta = await leerNota(new Request(url),{params:Promise.resolve({archivo:url.pathname.split("/").at(-1)!})});
            expect(respuesta.status).toBe(200);
            expect((await respuesta.arrayBuffer()).byteLength).toBe(nota.length);
          }
          if (payload.voiceNote && modo === "incierta") throw new Error("timeout");
          if (payload.voiceNote && modo === "rechazo") return Response.json({error:"invalid media"},{status:415});
          return Response.json({success:true,data:{messageId:`wamid_${modo}_${llamadas.length}`}});
        }));
        vi.stubEnv("ZERNIO_WHATSAPP_ENABLED", "true");
        await liberarSalidaZernio(String(job!.id));
        await liberarSalidaZernio(String(job!.id));
        const [hijo] = await sql`select id from zernio_whatsapp_outbox where request_key=${`nea:voz-${modo}:texto`}`;
        expect(Boolean(hijo),JSON.stringify({modo,llamadas})).toBe(modo === "mixta");
        if (hijo) await liberarSalidaZernio(String(hijo.id));
        expect(llamadas[0]).toMatchObject({voiceNote:true,attachmentType:"audio"});
        expect(llamadas).toHaveLength(modo === "incierta" ? 1 : 2);
        if (modo !== "incierta") expect(llamadas[1]).toMatchObject({message:texto});
        expect((await sql`select status from zernio_whatsapp_outbox where id=${job!.id}`)[0]?.status)
          .toBe(modo === "incierta" ? "incierto" : "completado");
      }
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });

});
