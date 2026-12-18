import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
vi.mock('@/server/zernio/whatsapp-credenciales',async(importOriginal)=>({
  ...await importOriginal<typeof import('@/server/zernio/whatsapp-credenciales')>(),
  obtenerZernioWhatsAppPorOrg:vi.fn(async()=>({token:'synthetic',accountRef:'cuenta-sintetica'})),
}));
vi.mock('@/server/zernio/whatsapp-envio',()=>({enviarTextoWhatsAppZernio:vi.fn(async()=> 'wamid-aviso-sintetico')}));
import { barrerEnviosWhatsAppZernio, encolarEnvioWhatsAppZernio } from '@/server/zernio/whatsapp-outbox';
import { enviarTextoWhatsAppZernio } from '@/server/zernio/whatsapp-envio';
import { guardarZernioWhatsApp } from "@/server/zernio/whatsapp-credenciales";
import { liberarSalidaZernio } from "@/server/zernio/whatsapp-autorizacion";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { createHash, createHmac, randomUUID } from "node:crypto";
import semilla from "@/server/comercial/catalogo-v3.json";
import cambios from "@/server/comercial/catalogo-conciliacion-v3.json";
import { prepararAlertasAdministrativas } from "@/server/comercial/pendientes-admin";
import { crearTareaAdministrativa, leerTareasAdministrativas, resolverTareaAdministrativa } from "@/server/comercial/tareas-admin";
import { leerNotasPersonales, registrarNotaAdministrativa, registrarRecordatoriosAdministrativos, guardarTareaAdministrativa } from "@/server/comercial/productividad-admin";
import { turnoEjecutivo, historialEjecutivo } from "@/server/comercial/ejecutivo-admin";
import { guardarPreferenciasAlertas, prepararAlertasWhatsAppAdmin, estadosAlertasPropias } from "@/server/comercial/notificacion-admin";
import { prepararRespuestaAdmin, confirmarRespuestaAdmin, borradoresPropios } from "@/server/comercial/comunicacion-admin";
import { prepararAvisosPreventivos, motivoBloqueoPreventivo } from "@/server/comercial/aviso-preventivo";
import { consultaAdministrativa } from "@/server/comercial/admin-consulta";
import { getDb, getSql } from "@/lib/db";
import { comercialEjecutar, comercialLeer } from "@/server/comercial/service";
import { comandoSchema, type Actor, type Comando, type Producto, type Snapshot } from "@/server/comercial/contracts";
import { GET as botGet, POST as botPost } from "@/app/api/bot/comercial/route";
import { prepararAvisosComerciales, motivoBloqueoAviso } from "@/server/comercial/avisos";
import { prepararAvisosResolucion, motivoBloqueoResolucion } from "@/server/comercial/consultas";
import { eventoPago, prepararAvisosPago, rutaAvisoPago } from "@/server/comercial/notificaciones-pago";
import { tanda } from "@/server/dispatch/worker";
import { evaluarSeguimiento } from "@/server/comercial/seguimiento";
import { applyStatusUpdate } from "@/server/inbox/status";
import { subscribe } from "@/server/events/bus";
import { MetaApiError } from "@/lib/meta/client";
import { GET as botProfile } from "@/app/api/bot/profile/route";
import { resolveInstanceOrg } from "@/server/bot/auth";
import { autorizacionAvisoNatural,respuestaAvisoEnContexto } from "@/server/comercial/consentimiento";

describe.skipIf(process.env.COMERCIAL_TEST !== "1")("Comercial V1 · PostgreSQL descartable",()=>{
  const owner: Actor = {organizationId:"comercial-test",userId:"owner",role:"owner"};
  const bot: Actor = {organizationId:owner.organizationId,role:"bot",conversationId:"conv"};
  let sql: ReturnType<typeof getSql>;
  const producto: Producto={id:"estandar",nombre:"Servicio sintético",descripcion:"Solo pruebas",tipo:"producto",caracteristicas:["Una entrega"],exclusiones:["Sin soporte indefinido"],unico:149900,mensual:0,precioEstado:"aprobado",limites:{secciones:5},compatibles:[],activo:true,condiciones:"Pago único; vigencia prueba"};
  const call = async (actor:Actor,cmd:Record<string,unknown>) => {
    if(!actor.userId && cmd.action==='preparar' && !cmd.mensajeOrigenId && cmd.conversationId===actor.conversationId){
      const id=randomUUID();await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${id},${actor.organizationId},${String(cmd.conversationId)},'in','Quiero otra cotización para un proyecto nuevo')`;
      cmd={...cmd,mensajeOrigenId:id,nuevaNegociacion:true};
    }
    return comercialEjecutar(actor,comandoSchema.parse({requestKey:randomUUID(),...cmd}));
  };
  const preparar = async (propuesta:Record<string,unknown>={conceptos:[{productoId:"estandar",cantidad:1}]}) => call(bot,{action:"preparar",conversationId:"conv",propuesta}) as Promise<{cotizacionId:string;version:number;estado:string;snapshot:Snapshot}>;
  beforeAll(async()=>{
    if (!process.env.DATABASE_URL?.includes("127.0.0.1:55546/") || process.env.OPENROUTER_API_TOKEN || process.env.BRAIN_DISPATCH_URL) throw Error("Requiere laboratorio aislado");
    getDb(); // Auth inicializa Drizzle: comparte serializers con getSql, como Next real.
    sql=getSql();
    const [d]=await sql`select current_setting('data_directory') as dir`;
    if (!String(d!.dir).replaceAll("\\","/").includes("/tmp/comercial-pg-")) throw Error("Clúster inesperado");
    await sql`insert into organization(id,name) values('comercial-test','Sintético'),('otra-org','Ajena')`;
    await sql`insert into "user"(id,name,email) values('owner','Operador','owner@example.invalid')`;
    await sql`insert into member(id,organization_id,user_id,role) values('owner-sintetico','comercial-test','owner','owner')`;
    for (const [id,org] of [["contacto",owner.organizationId],["ajeno","otra-org"],["segundo",owner.organizationId]]) {
      await sql`insert into contact(id,organization_id,wa_identity,name) values(${id!},${org!},${id!},'Ficticio')`;
      await sql`insert into conversation(id,organization_id,contact_id,is_test) values(${id==="contacto"?"conv":id!},${org!},${id!},false)`;
    }
    await sql`insert into conversation(id,organization_id,contact_id,is_test) values('lab','comercial-test','contacto',true)`;
    await call(owner,{action:"catalogo",producto});
    await call(owner,{action:"catalogo",producto:{...producto,id:"extra",tipo:"extra",unico:29000,compatibles:["estandar"]}});
  });
  afterAll(async()=>{await sql?.end();});
  it("ADMIN-01 pendientes calcula antigüedad, renovación y vencimiento sin duplicar ni comunicar", async () => {
    const org = owner.organizationId, hora = 3_600_000, origen = Date.now() - 26*hora;
    const momento = (h: number) => new Date(origen+h*hora);
    const id = randomUUID(), mid = randomUUID();
    vi.stubEnv("ADMIN_ALERTAS_ENABLED","true");
    vi.stubEnv("LUKAS_ADMIN_CONSULTA_ENABLED","true");
    try {
      await sql`update conversation set last_inbound_at=${momento(0).toISOString()} where organization_id=${org} and id='conv'`;
      await sql`insert into message(id,organization_id,conversation_id,direction,text,created_at)
        values(${mid},${org},'conv','in','Pido una evaluación',${momento(0).toISOString()})`;
      await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at)
        values(${id},${org},'bot:conv','consulta_interna',
          '{"conversationId":"conv","contactoId":"contacto","proyecto":"Validación sintética","tipo":"evaluacion"}',
          ${momento(0).toISOString()})`;
      const hist = async () => await sql`select action,data from comercial_evento where organization_id=${org}
        and data->>'gestionId'=${id} and action in ('admin_alerta','admin_alerta_cierre') order by data->>'hito'`;
      const hitos = async () => (await hist()).filter(x=>x.action==="admin_alerta").map(x=>x.data.hito);
      await Promise.all([prepararAlertasAdministrativas(momento(0),org),prepararAlertasAdministrativas(momento(0),org)]);
      expect(await hitos()).toEqual(["alta"]);
      await prepararAlertasAdministrativas(momento(12),org);
      await prepararAlertasAdministrativas(momento(20),org);
      expect(await hitos()).toEqual(["alta","intermedia","urgencia"]);
      await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at)
        values(${randomUUID()},${org},'admin:owner','consulta_resolver',
          ${JSON.stringify({consultaId:id,conversationId:"conv",estado:"en_revision"})}::jsonb,${momento(21).toISOString()})`;
      await prepararAlertasAdministrativas(momento(22),org);
      expect(await hitos()).toContain("critica");
      await sql`insert into message(id,organization_id,conversation_id,direction,text,created_at)
        values(${randomUUID()},${org},'conv','out','Salida que no abre ventana',${momento(23).toISOString()})`;
      await prepararAlertasAdministrativas(momento(24),org);
      expect(await hitos()).toContain("ventana_vencida");
      await sql`update conversation set last_inbound_at=${momento(24.5).toISOString()} where organization_id=${org} and id='conv'`;
      await prepararAlertasAdministrativas(momento(25),org);
      expect((await hist()).filter(x=>x.action==="admin_alerta_cierre").map(x=>x.data.motivo))
        .toEqual(["ventana_actualizada","ventana_actualizada","ventana_actualizada"]);
      const perfil={organizationId:org,userId:"owner",role:"owner"};
      const vista=await consultaAdministrativa(perfil,"contacto");
      expect(vista).toMatchObject({asistente:{canal:"vocero",inferenciaActiva:false}});
      expect(vista && "gestiones" in vista && vista.gestiones).toEqual(expect.arrayContaining([
        expect.objectContaining({id,estado:"en_revision",antiguedadHoras:expect.any(Number)}),
      ]));
      expect(await consultaAdministrativa({...perfil,role:"member"})).toBeNull();
      expect(await consultaAdministrativa({...perfil,role:"bot"})).toBeNull();
      expect(await consultaAdministrativa(perfil,"ajeno")).toEqual({noEncontrado:true});
      await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at)
        values(${randomUUID()},${org},'admin:owner','consulta_resolver',
          ${JSON.stringify({consultaId:id,conversationId:"conv",estado:"resuelta"})}::jsonb,${momento(25).toISOString()})`;
      await prepararAlertasAdministrativas(momento(26),org);
      expect(await hitos()).toHaveLength(5);
      expect((await hist()).filter(x=>x.action==="admin_alerta_cierre")).toHaveLength(5);
      expect(await sql`select id from zernio_whatsapp_outbox where organization_id=${org}`).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("ADMIN-01 pendientes acredita alta transaccional y cancelación temprana", async () => {
    vi.stubEnv("ADMIN_ALERTAS_ENABLED","true");
    try {
      const org = owner.organizationId;
      const q = await preparar({conceptos:[{productoId:"estandar",cantidad:1}],especial:"Alcance que requiere revisión"});
      expect(q.estado).toBe("pendiente");
      const id = String(q.cotizacionId);
      const eventos = () => sql`select action,data from comercial_evento where organization_id=${org}
        and data->>'gestionId'=${id} and action in ('admin_alerta','admin_alerta_cierre')`;
      expect(await eventos()).toEqual([expect.objectContaining({data:expect.objectContaining({hito:"alta"})})]);
      await sql`update comercial_cotizacion set estado='rechazada' where organization_id=${org} and id=${id}`;
      const ahora = new Date(Date.now() + 24*3_600_000);
      await Promise.all([prepararAlertasAdministrativas(ahora,org),prepararAlertasAdministrativas(ahora,org)]);
      expect(await eventos()).toEqual(expect.arrayContaining([
        expect.objectContaining({action:"admin_alerta_cierre",data:expect.objectContaining({motivo:"rechazada"})}),
      ]));
      expect(await eventos()).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("ADMIN-01 pendientes aísla búsqueda, tareas humanas y auditoría", async () => {
    vi.stubEnv("LUKAS_ADMIN_CONSULTA_ENABLED","true");
    try {
      const perfil = {organizationId:owner.organizationId,userId:"owner",role:"owner"};
      const miembro = {...perfil,role:"member"};
      const nonce = randomUUID();
      expect(await crearTareaAdministrativa(miembro,nonce,"Tarea no autorizada",true)).toBe(false);
      await Promise.all([crearTareaAdministrativa(perfil,nonce,"Revisar integración segura",true),
        crearTareaAdministrativa(perfil,nonce,"Revisar integración segura",true)]);
      const tareas = await leerTareasAdministrativas(perfil.organizationId);
      expect(tareas).toHaveLength(1);
      expect(await resolverTareaAdministrativa({...perfil,organizationId:"otra-org"},String(tareas[0]!.id))).toBe(false);
      expect(await resolverTareaAdministrativa(perfil,String(tareas[0]!.id))).toBe(true);
      expect(await resolverTareaAdministrativa(perfil,String(tareas[0]!.id))).toBe(false);
      expect((await leerTareasAdministrativas(perfil.organizationId))[0]?.resuelta).toBeTruthy();
      const consulta=await consultaAdministrativa(perfil,undefined,"Ficticio");
      expect(consulta).toMatchObject({contactos:[{id:"contacto"},{id:"segundo"}]});
      expect(await sql`select id from comercial_evento where organization_id=${perfil.organizationId}
        and action='admin_consulta' and data->>'operacion'='buscar_cliente'`).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("ADMIN-01 pendientes ejecutivos conserva tareas personales, agenda recordatorios y protege el turno", async () => {
    const org=owner.organizationId, perfil={organizationId:org,userId:"owner",role:"owner"};
    const recordar=new Date(Date.now()+60_000);
    vi.stubEnv("ADMIN_ALERTAS_ENABLED","true");
    vi.stubEnv("LUKAS_ADMIN_CONSULTA_ENABLED","true");
    try {
      expect(await guardarTareaAdministrativa(perfil,{asunto:"Preparar junta",urgente:false,personal:true,
        recordar:recordar.toISOString()},randomUUID())).toBe(true);
      const tareas=()=>leerTareasAdministrativas(org,"owner");
      const original=(await tareas()).find(t=>t.asunto==="Preparar junta")!;
      expect(original.destinatario).toBe("personal");
      const cambio={asunto:"Revisar agenda antes de la junta",urgente:true,personal:true,recordar:recordar.toISOString()};
      expect(await guardarTareaAdministrativa({...perfil,userId:"ajeno"},cambio,randomUUID(),String(original.id))).toBe(false);
      expect(await guardarTareaAdministrativa(perfil,cambio,randomUUID(),String(original.id))).toBe(true);
      expect((await leerTareasAdministrativas(org,"ajeno")).some(t=>t.id===original.id)).toBe(false);
      expect(await registrarNotaAdministrativa(perfil,"Acuerdo interno privado",randomUUID())).toBe(true);
      expect(await leerNotasPersonales({...perfil,userId:"ajeno"})).toHaveLength(0);
      expect(await registrarNotaAdministrativa(perfil,"Nota ajena",randomUUID(),"ajeno")).toBe(false);
      await registrarRecordatoriosAdministrativos(new Date(recordar.getTime()-5_000));
      const avisos=()=>sql`select data from comercial_evento where organization_id=${org}
        and action='admin_recordatorio' and data->>'tarea'=${original.id}`;
      expect(await avisos()).toHaveLength(0);
      await Promise.all([registrarRecordatoriosAdministrativos(recordar),registrarRecordatoriosAdministrativos(recordar)]);
      expect(await avisos()).toEqual([expect.objectContaining({data:expect.objectContaining({usuario:"owner",personal:true})})]);
      expect(await turnoEjecutivo({...perfil,role:"bot"},{id:randomUUID(),texto:"Estado",personal:false})).toBe(false);
      expect(await turnoEjecutivo(perfil,{id:randomUUID(),texto:"¿Qué está pendiente?",personal:true})).toBe(true);
      expect(await historialEjecutivo(perfil)).toMatchObject([{data:{modo:"resumen_vocero",reservadoNanoUsd:0}}]);
      expect(await historialEjecutivo({...perfil,userId:"ajeno"})).toHaveLength(0);
      expect(await resolverTareaAdministrativa(perfil,String(original.id))).toBe(true);
    } finally { vi.unstubAllEnvs(); }
  });
  it("ADMIN-01 pendientes alerta externa con destinatario autorizado, reintento y entrega comprobable", async () => {
    const org=owner.organizationId, perfil={organizationId:org,userId:"owner",role:"owner"}, alerta=randomUUID();
    vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
    vi.stubEnv("ADMIN_ALERTAS_WHATSAPP_ENABLED","true");
    vi.stubEnv("ADMIN_ALERTAS_WHATSAPP_RUTAS",JSON.stringify([{organizacion:org,usuario:"owner",hilo:"segundo"}]));
    try {
      await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
        values('cred-admin',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
      await sql`update conversation set channel='whatsapp',channel_thread_ref='hilo-admin',last_inbound_at=clock_timestamp()-interval '22 hours' where id='segundo'`;
      expect(await guardarPreferenciasAlertas(perfil,{activo:true,prioridad:"criticas",inicio:0,fin:24})).toBe(true);
      // El barrido compara fechas PostgreSQL (microsegundos) con su reloj JS (milisegundos).
      await sql`update comercial_evento set created_at=clock_timestamp()-interval '1 second'
        where organization_id=${org} and action='admin_preferencias'`;
      const gestion=randomUUID();
      await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at) values
        (${gestion},${org},'bot','consulta_interna','{"conversationId":"segundo","contactoId":"segundo","proyecto":"Alerta sintética"}',clock_timestamp()-interval '23 hours'),
        (${alerta},${org},'sistema','admin_alerta',
        jsonb_build_object('hito','critica','tipo','consulta','gestionId',${gestion}::text),clock_timestamp()-interval '100 milliseconds')`;
      await Promise.all([prepararAlertasWhatsAppAdmin(),prepararAlertasWhatsAppAdmin()]);
      const trabajos=()=>sql`select j.id,j.request_key,j.status,j.attempts,m.status entrega,m.scope_kind,m.text
        from zernio_whatsapp_outbox j join message m on j.message_id=m.id where j.request_key like 'admin-alerta-wa:%'`;
      expect(await trabajos()).toMatchObject([{status:"pendiente",scope_kind:"admin"}]);
      const job=(await trabajos())[0]!;
      expect(job.text).toContain("Consulta interna · Alerta sintética");
      expect(job.text).toContain(gestion);
      vi.mocked(enviarTextoWhatsAppZernio).mockRejectedValueOnce(new MetaApiError("Límite", {status:429}));
      await barrerEnviosWhatsAppZernio();
      expect(await trabajos()).toMatchObject([{status:"pendiente",attempts:1}]);
      await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp() where id=${job.id}`;
      vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce("wamid-admin-alerta");
      await barrerEnviosWhatsAppZernio(); await barrerEnviosWhatsAppZernio();
      await applyStatusUpdate(org,{id:"wamid-admin-alerta",status:"delivered",timestamp:String(Math.floor(Date.now()/1000))});
      expect(await estadosAlertasPropias(perfil)).toMatchObject([{id:alerta,estado:"completado",entrega:"delivered"}]);
      expect(await estadosAlertasPropias({...perfil,userId:"otro"})).toHaveLength(0);
      expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.filter(([envio])=>envio.idempotencyKey===job.request_key)).toHaveLength(2);
    } finally {
      await sql`delete from zernio_whatsapp_credentials where id='cred-admin'`;
      await sql`delete from zernio_whatsapp_outbox where request_key like 'admin-alerta-wa:%'`;
      await sql`delete from comercial_evento where id=${alerta} or id like 'admin-alerta-wa:lote:%'`;
      vi.unstubAllEnvs();
    }
  });
  it("ADMIN-01 pendientes agrupa doce gestiones, conserva el envío incierto y excluye gestiones resueltas", async () => {
    const org=owner.organizationId, perfil={organizationId:org,userId:"owner",role:"owner"};
    const ahora=new Date(), antiguo=new Date(ahora.getTime()-61_000).toISOString();
    vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
    vi.stubEnv("ADMIN_ALERTAS_WHATSAPP_ENABLED","true");
    vi.stubEnv("ADMIN_ALERTAS_WHATSAPP_RUTAS",JSON.stringify([
      {organizacion:org,usuario:"owner",hilo:"segundo"},{organizacion:"otra-org",usuario:"owner",hilo:"ajeno"},
    ]));
    try {
      await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
        values('cred-admin',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
      await sql`update conversation set channel='whatsapp',channel_thread_ref='hilo-admin',last_inbound_at=clock_timestamp()-interval '22 hours' where id='segundo'`;
      expect(await guardarPreferenciasAlertas(perfil,{activo:true,prioridad:"todas",inicio:0,fin:24})).toBe(true);
      await sql`update comercial_evento set created_at=clock_timestamp()-interval '5 minutes' where id=${"admin-preferencias:"+org+":owner"}`;
      await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at)
        select 'consulta-lote-'||n,${org},'bot','consulta_interna',
          jsonb_build_object('conversationId','segundo','contactoId','segundo','proyecto','Proyecto sintético '||n),
          ${antiguo}::timestamptz-interval '13 hours' from generate_series(1,12) n
        union all
        select 'alerta-lote-'||n,${org},'sistema','admin_alerta',
          jsonb_build_object('tipo','consulta','gestionId','consulta-lote-'||n,'hito','intermedia'),
          ${antiguo}::timestamptz from generate_series(1,12) n`;
      const trabajos=()=>sql`select j.request_key,j.status,j.attempts,m.text,e.data
        from zernio_whatsapp_outbox j join message m on m.id=j.message_id
        join comercial_evento e on e.id=j.request_key and e.organization_id=j.organization_id
        where j.organization_id=${org} and j.request_key like 'admin-alerta-wa:lote:%'
        order by j.created_at`;
      await prepararAlertasWhatsAppAdmin(new Date(ahora.getTime()-2_000));
      expect(await trabajos()).toHaveLength(0);
      // Una fila antigua sin intento se integra al lote sin borrar su historial.
      await sql`insert into message(id,organization_id,conversation_id,direction,type,text,status,origin,scope_kind)
        values('alerta-legada',${org},'segundo','out','text','Aviso genérico','pending','operator','admin')`;
      await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,request_key,status)
        values('alerta-legada',${org},'segundo','alerta-legada','cuenta-sintetica','hilo-admin',
          'admin-alerta-wa:'||md5(jsonb_build_array('alerta-lote-1','owner')::text),'pendiente')`;
      await Promise.all([prepararAlertasWhatsAppAdmin(ahora),prepararAlertasWhatsAppAdmin(ahora)]);
      const [lote]=await trabajos();
      expect(await trabajos()).toHaveLength(1);
      expect(lote?.data.alertas).toHaveLength(12);
      expect(lote?.text).toContain("12 asuntos por atender");
      expect(lote?.text).toContain("Otros 9 asuntos");
      expect(await sql`select status from zernio_whatsapp_outbox where id='alerta-legada'`).toMatchObject([{status:"cancelado"}]);
      expect(await estadosAlertasPropias({...perfil,organizationId:"otra-org"})).toHaveLength(0);
      expect(await estadosAlertasPropias({...perfil,userId:"otro"})).toHaveLength(0);
      vi.resetModules();
      const {prepararAlertasWhatsAppAdmin:prepararTrasReinicio}=await import("@/server/comercial/notificacion-admin");
      await prepararTrasReinicio(ahora);
      expect(await trabajos()).toHaveLength(1);
      await sql`insert into comercial_evento(id,organization_id,actor,action,data)
        values('cierre-lote-1',${org},'admin','consulta_resolver',
          '{"consultaId":"consulta-lote-1","conversationId":"segundo","estado":"resuelta"}')`;
      const envio=vi.mocked(enviarTextoWhatsAppZernio);
      envio.mockRejectedValueOnce(new Error("ACK desconocido"));
      await Promise.all([barrerEnviosWhatsAppZernio(),barrerEnviosWhatsAppZernio()]);
      await barrerEnviosWhatsAppZernio();
      const [incierto]=await trabajos();
      expect(incierto).toMatchObject({status:"incierto",attempts:1});
      expect(incierto?.data.vigentesAlDespacho).toHaveLength(11);
      expect(incierto?.data.vigentesAlDespacho).not.toContain("alerta-lote-1");
      expect(await estadosAlertasPropias(perfil)).toContainEqual(expect.objectContaining({
        id:"alerta-lote-1",estado:"omitida",entrega:"sin envío",
      }));
      expect(await estadosAlertasPropias({...perfil,role:"member"})).toHaveLength(0);
      expect(envio.mock.calls.filter(([e])=>e.idempotencyKey===lote?.request_key)).toMatchObject([
        [{texto:expect.stringContaining("11 asuntos por atender")}],
      ]);
      await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado)
        values('cotizacion-lote',${org},'segundo','segundo',2,'pendiente')`;
      await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot)
        values ('v1-lote',${org},'cotizacion-lote',1,'{"unico":100000,"mensual":8000}'),
        ('v2-lote',${org},'cotizacion-lote',2,'{"unico":149900,"mensual":20000}')`;
      await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at)
        values('critica-lote',${org},'sistema','admin_alerta',
          '{"tipo":"cotizacion","gestionId":"cotizacion-lote","hito":"critica"}',${ahora.toISOString()}::timestamptz)`;
      await prepararAlertasWhatsAppAdmin(ahora);
      const [,critica]=await trabajos();
      expect(critica?.text).toContain("crítica · umbral de 22 h");
      expect(critica?.text).toContain("v2 · $1,499.00 MXN único · $200.00 MXN/mes");
      expect(critica?.data.alertas).toEqual(["critica-lote"]);
      await sql`update comercial_cotizacion set estado='rechazada' where id='cotizacion-lote'`;
      await barrerEnviosWhatsAppZernio();
      expect((await trabajos())[1]).toMatchObject({status:"cancelado"});
      expect(envio.mock.calls.some(([e])=>e.idempotencyKey===critica?.request_key)).toBe(false);

      await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours' where id='segundo'`;
      await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at)
        values('vencida-lote-3',${org},'sistema','admin_alerta',
          '{"tipo":"consulta","gestionId":"consulta-lote-3","hito":"ventana_vencida"}',${ahora.toISOString()}::timestamptz)`;
      await prepararAlertasWhatsAppAdmin(ahora);
      expect(await trabajos()).toHaveLength(2);
      vi.stubEnv("ADMIN_ALERTAS_WHATSAPP_RUTAS",JSON.stringify([{organizacion:org,usuario:"owner",hilo:"segundo",
        plantilla:{nombre:"pendientes_utilidad",idioma:"es_MX"}}]));
      envio.mockResolvedValueOnce("wamid-admin-plantilla");
      await barrerEnviosWhatsAppZernio();
      const [, , fueraVentana]=await trabajos();
      expect(fueraVentana?.data.formato).toBe("plantilla");
      expect(envio.mock.calls.find(([e])=>e.idempotencyKey===fueraVentana?.request_key)?.[0].plantilla)
        .toEqual({nombre:"pendientes_utilidad",idioma:"es_MX",parametros:[]});

      const otroPerfil={...perfil,organizationId:"otra-org"};
      await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
        values('cred-admin-ajena','otra-org','cuenta-ajena','x','x','x','x','x','x',true)`;
      await sql`update conversation set channel='whatsapp',channel_thread_ref='hilo-ajeno',last_inbound_at=clock_timestamp()-interval '22 hours' where id='ajeno'`;
      await guardarPreferenciasAlertas(otroPerfil,{activo:true,prioridad:"criticas",inicio:0,fin:24});
      await sql`update comercial_evento set created_at=${antiguo}::timestamptz where id='admin-preferencias:otra-org:owner'`;
      await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at) values
        ('consulta-lote-ajena','otra-org','bot','consulta_interna',
          '{"conversationId":"ajeno","contactoId":"ajeno","proyecto":"Otro ámbito sintético"}',clock_timestamp()-interval '23 hours'),
        ('alerta-lote-ajena','otra-org','sistema','admin_alerta',
          '{"tipo":"consulta","gestionId":"consulta-lote-ajena","hito":"critica"}',${ahora.toISOString()}::timestamptz)`;
      vi.stubEnv("ADMIN_ALERTAS_WHATSAPP_RUTAS",JSON.stringify([{organizacion:"otra-org",usuario:"owner",hilo:"ajeno"}]));
      await prepararAlertasWhatsAppAdmin(ahora);
      expect(await estadosAlertasPropias(otroPerfil)).toHaveLength(0);
      await sql`insert into member(id,organization_id,user_id,role) values('miembro-sintetico-ajeno','otra-org','owner','admin')`;
      await prepararAlertasWhatsAppAdmin(ahora);
      expect(await estadosAlertasPropias(otroPerfil)).toMatchObject([{id:"alerta-lote-ajena",estado:"pendiente"}]);
      expect(await estadosAlertasPropias(perfil)).not.toContainEqual(expect.objectContaining({id:"alerta-lote-ajena"}));
    } finally {
      await sql`delete from zernio_whatsapp_outbox where organization_id=${org} and request_key like 'admin-alerta-wa:%'`;
      await sql`delete from comercial_evento where organization_id=${org} and
        (id like '%-lote-%' or id='critica-lote' or action='admin_alerta_lote')`;
      await sql`delete from comercial_version where cotizacion_id='cotizacion-lote'`;
      await sql`delete from comercial_cotizacion where id='cotizacion-lote'`;
      await sql`delete from zernio_whatsapp_outbox where organization_id='otra-org' and request_key like 'admin-alerta-wa:lote:%'`;
      await sql`delete from comercial_evento where organization_id='otra-org' and
        (id in ('consulta-lote-ajena','alerta-lote-ajena','admin-preferencias:otra-org:owner') or action='admin_alerta_lote')`;
      await sql`delete from member where id='miembro-sintetico-ajeno'`;
      await sql`delete from zernio_whatsapp_credentials where id in ('cred-admin','cred-admin-ajena')`;
      vi.unstubAllEnvs();
    }
  });
  it.each(["vigente","reinicia"] as const)("ADMIN-01 pendientes aviso preventivo (%s) y comunicación confirmada", async escenario => {
    const org=owner.organizationId, hilo="prev-"+escenario;
    const consulta=randomUUID(), decision=randomUUID(), permiso=randomUUID();
    const ahora=new Date(), entrada=new Date(ahora.getTime()-22*3600_000-1000);
    vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
    vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
    vi.stubEnv("ADMIN_AVISO_PREVENTIVO_ENABLED","true");
    vi.stubEnv("LUKAS_ADMIN_CONSULTA_ENABLED","true");
    vi.stubEnv("LUKAS_ADMIN_COMUNICACION_ENABLED","true");
    try {
      await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
        values('cred-prev',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
      await sql`insert into contact(id,organization_id,wa_identity,name) values(${hilo},${org},${hilo},'Contacto preventivo')`;
      await sql`insert into conversation(id,organization_id,contact_id,channel,channel_thread_ref,last_inbound_at,ai_enabled)
        values(${hilo},${org},${hilo},'whatsapp',${"hilo-"+hilo},${entrada.toISOString()},true)`;
      await sql`insert into message(id,organization_id,conversation_id,direction,text,created_at)
        values(${permiso},${org},${hilo},'in','Sí, mantenme al tanto de la revisión',${entrada.toISOString()})`;
      const agregar=(id:string,accion:string,data:object)=>sql`insert into comercial_evento(id,organization_id,actor,action,data)
        values(${id},${org},'bot',${accion},${JSON.stringify({conversationId:hilo,contactoId:hilo,proyecto:"Evaluación preventivo",...data})}::jsonb)`;
      await agregar(consulta,"consulta_interna",{tipo:"alcance"});
      await agregar(randomUUID(),"consulta_resolver",{consultaId:consulta,estado:"en_revision"});
      await agregar(decision,"decision_ofrecer",{operacion:"seguimiento_gestion"});
      const jobs=()=>sql`select * from zernio_whatsapp_outbox where request_key like 'comercial-preventivo:%'`;
      await prepararAvisosPreventivos(ahora);
      expect(await jobs()).toHaveLength(0);
      await agregar(randomUUID(),"decision_responder",{decisionId:decision,mensajeOrigenId:permiso,resultadoNegocio:"gestion_seguimiento_autorizado"});
      await prepararAvisosPreventivos(new Date(ahora.getTime()-3600_000));
      expect(await jobs()).toHaveLength(0);
      await Promise.all([prepararAvisosPreventivos(ahora),prepararAvisosPreventivos(ahora)]);
      expect(await jobs()).toHaveLength(1);
      const j=(await jobs())[0]!;
      const job={organizationId:org,conversationId:hilo,requestKey:String(j.request_key),accountRef:"cuenta-sintetica",threadRef:"hilo-"+hilo};
      expect(await motivoBloqueoPreventivo(job,ahora)).toBeNull();
      expect(await motivoBloqueoPreventivo(job,new Date(ahora.getTime()+2*3600_000))).toBe("preventivo_no_vigente");
      if (escenario==="reinicia") await sql`update conversation set last_inbound_at=clock_timestamp() where id=${hilo}`;
      if (escenario==="vigente") vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce("wamid-prev-"+escenario);
      await barrerEnviosWhatsAppZernio();
      expect(await jobs()).toMatchObject([{status:escenario==="reinicia"?"cancelado":"completado"}]);
      expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.some(([v])=>v.idempotencyKey===job.requestKey)).toBe(escenario==="vigente");
      if (escenario==="reinicia") {
        const perfil={organizationId:org,userId:"owner",role:"owner"};
        const id=randomUUID(), texto="Tenemos una actualización de tu revisión.";
        expect(await prepararRespuestaAdmin(perfil,{id,consulta,texto})).toBe(true);
        expect(await borradoresPropios({...perfil,userId:"otro"})).toHaveLength(0);
        expect(await borradoresPropios(perfil)).toMatchObject([{texto,envio:null}]);
        const confirmada=await Promise.all([confirmarRespuestaAdmin(perfil,"admin-borrador:"+id),
          confirmarRespuestaAdmin(perfil,"admin-borrador:"+id)]);
        expect(confirmada.filter(Boolean)).toHaveLength(1);
        vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce("wamid-admin-respuesta");
        await barrerEnviosWhatsAppZernio();
        await applyStatusUpdate(org,{id:"wamid-admin-respuesta",status:"delivered",timestamp:String(Math.floor(Date.now()/1000))});
        expect(await borradoresPropios(perfil)).toMatchObject([{texto,envio:"completado",entrega:"delivered"}]);
      }
    } finally {
      await sql`delete from comercial_evento where id=${consulta} or data->>'consultaId'=${consulta} or id=${decision}`;
      await sql`delete from message where id=${permiso}`;
      await sql`delete from zernio_whatsapp_outbox where request_key like 'comercial-preventivo:%'`;
      await sql`delete from zernio_whatsapp_credentials where id='cred-prev'`;
      vi.unstubAllEnvs();
    }
  });

  it.each(["entrega","incierto"] as const)("LUK-AS02 decisión contextual conserva un solo seguimiento por franja (%s)",async resultado=>{
    const org=owner.organizationId,hilo="seguimiento-lab-"+resultado,actor={...bot,conversationId:hilo};
    const wamidPrimero="wamid-seguimiento-primero-"+resultado;
    const qBase={conversationId:hilo};
    const hora=3_600_000, baseTime=Date.now();
    vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
    vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
    const trabajo=async(id:string)=> (await sql`select j.status,j.attempts,j.request_key,m.status as entrega,m.text
      from zernio_whatsapp_outbox j join message m on m.id=j.message_id
      where j.organization_id=${org} and j.source_dispatch_id=${id}`)[0];
    try {
      await sql`insert into contact(id,organization_id,wa_identity,name) values(${hilo},${org},${hilo},'Contacto aislado')`;
      await sql`insert into conversation(id,organization_id,contact_id,is_test,channel,channel_thread_ref,last_inbound_at,ai_enabled)
        values(${hilo},${org},${hilo},false,'whatsapp','hilo-seguimiento',clock_timestamp(),true)`;
      const horario=Object.fromEntries(["mon","tue","wed","thu","fri","sat","sun"].map(d=>[d,[{start:"00:00",end:"23:59"}]]));
      await sql`insert into calendar_settings(id,organization_id,weekly_hours,timezone)
        values('horario-seguimiento',${org},${JSON.stringify(horario)}::jsonb,'UTC')`;
      await sql`insert into agent_profile(id,organization_id,enabled,commercial_followup)
        values('perfil-seguimiento',${org},true,'{"habilitado":true,"primero":2,"segundo":18,"maximo":2}')`;
      await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
        values('cred-seguimiento',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
      const cot=await call(actor,{...qBase,action:"preparar",proyecto:"Taller sintético",propuesta:{conceptos:[{productoId:"estandar",cantidad:1}]}});
      const cotizacionId=String(cot.cotizacionId),q={...qBase,cotizacionId,version:1};
      // All source records precede both permissions on the simulated clock.
      await sql`update comercial_version set created_at=${new Date(baseTime-22*hora).toISOString()}
        where organization_id=${org} and cotizacion_id=${cotizacionId}`;
      const autorizar=async (seguimientoGestion:boolean,at:Date)=>{
        const texto=seguimientoGestion ? "Pueden escribirme sobre cómo seguimos con esto." : "Me avisan cuando quede aprobada.";
        const mid=randomUUID(),did=randomUUID();
        await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind,created_at)
          values(${mid},${org},${hilo},'in',${texto},'commercial',${at.toISOString()})`;
        await sql`insert into dispatch(id,organization_id,conversation_id,status,first_message_at,last_message_at,message_ids)
          values(${did},${org},${hilo},'entregado',${at.toISOString()},${at.toISOString()},${JSON.stringify([mid])}::jsonb)`;
        const cmd={...q,action:"decision_autorizar_aviso",dispatchId:did,mensajeOrigenId:mid,evidencia:texto,...(seguimientoGestion && {seguimientoGestion:true})};
        const resultados=await Promise.all([call(actor,cmd),call(actor,cmd)]);
        return {mid,resultados};
      };
      // The quote helper added an incoming record; move it before the permissions.
      await sql`update message set created_at=${new Date(baseTime-21*hora).toISOString()} where organization_id=${org} and conversation_id=${hilo}`;
      const limitado=await autorizar(false,new Date(baseTime-20*hora));
      expect(limitado.resultados[0]).toMatchObject({alcance:"aprobacion",seguimientosProgramados:0});
      const inicio=new Date(baseTime-3*hora);
      const gestor=await autorizar(true,inicio);
      expect(gestor.resultados.map(r=>r.seguimientosProgramados).sort()).toEqual([0,2]);
      const [primero,segundo]=await sql`select id,to_char(not_before,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as vencimiento,snapshot from dispatch
        where organization_id=${org} and conversation_id=${hilo} and scope_kind='commercial_followup' and not (snapshot ? 'aviso') order by not_before`;
      expect(primero!.snapshot).toMatchObject({mensajeId:gestor.mid,slot:1});
      expect(segundo!.snapshot).toMatchObject({mensajeId:gestor.mid,slot:2});
      expect(new Date(primero!.vencimiento).getTime()).toBe(inicio.getTime()+2*hora);
      expect(new Date(segundo!.vencimiento).getTime()).toBe(inicio.getTime()+18*hora);
      const evaluar=(id:string,edad:number)=>sql.begin(tx=>evaluarSeguimiento(tx,id,new Date(inicio.getTime()+edad*hora)));
      expect((await evaluar(primero!.id,1.9)).motivo).toBeTruthy();
      expect((await evaluar(primero!.id,2.01)).motivo).toBeNull();
      expect((await evaluar(segundo!.id,17.9)).motivo).toBeTruthy();
      expect((await evaluar(primero!.id,18.01)).motivo).toBe("franja_superada");
      expect((await evaluar(segundo!.id,18.01)).motivo).toBeNull();
      expect((await evaluar(segundo!.id,24)).motivo).toBe("ventana_cerrada_sin_plantilla");

      const guardar=async(id:string,texto:string)=>{
        await sql`update dispatch set status='entregado' where id=${id}`;
        return Promise.all([1,2].map(()=>call(actor,{...qBase,action:"seguimiento_resultado",dispatchId:id,texto})));
      };
      const entregarNea=vi.fn(async (_url: URL | string, req:RequestInit) => {
        const firma="sha256="+createHmac("sha256",process.env.BOT_API_KEY!).update(String(req.body)).digest("hex");
        expect(new Headers(req.headers).get("x-vocero-signature")).toBe(firma);
        expect(JSON.parse(String(req.body))).toMatchObject({
          dispatchId:primero!.id,conversation:{id:hilo},messages:[],
          seguimiento:{cotizacionId,franja:1},
        });
        return new Response(null,{status:entregarNea.mock.calls.length===1?503:200});
      });
      vi.stubGlobal("fetch",entregarNea);
      vi.stubEnv("BRAIN_DISPATCH_URL","http://127.0.0.1:55549/vocero/dispatch");
      try {
        await tanda();
        expect((await sql`select status,attempts from dispatch where id=${primero!.id}`)[0])
          .toMatchObject({status:"pendiente",attempts:1});
        await sql`update dispatch set not_before=clock_timestamp()-interval '1 second' where id=${primero!.id}`;
        await tanda();
        expect((await sql`select status,attempts from dispatch where id=${primero!.id}`)[0])
          .toMatchObject({status:"entregado",attempts:2});
        expect(entregarNea).toHaveBeenCalledTimes(2);
        expect((await sql`select ai_enabled,handoff_at from conversation where id=${hilo}`)[0])
          .toMatchObject({ai_enabled:true,handoff_at:null});
      } finally {
        vi.unstubAllGlobals();
        vi.stubEnv("BRAIN_DISPATCH_URL",undefined);
      }
      const contenido="Podemos revisar la primera etapa del taller si todavía te interesa.";
      expect(await guardar(primero!.id,contenido)).toEqual(Array(2).fill(expect.objectContaining({resultadoNegocio:"seguimiento_encolado"})));
      expect(await trabajo(primero!.id)).toMatchObject({status:"pendiente",attempts:0,text:contenido});
      await sql`update zernio_whatsapp_outbox set status='procesando',attempts=1,leased_until=clock_timestamp()-interval '1 second'
        where source_dispatch_id=${primero!.id}`;
      if(resultado==="entrega") {
        vi.mocked(enviarTextoWhatsAppZernio).mockRejectedValueOnce(new MetaApiError("Límite temporal del proveedor",{status:429}));
        await Promise.all([barrerEnviosWhatsAppZernio(),barrerEnviosWhatsAppZernio()]);
        expect(await trabajo(primero!.id)).toMatchObject({status:"pendiente",attempts:2,text:contenido});
        await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second'
          where source_dispatch_id=${primero!.id}`;
      }
      vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce(wamidPrimero);
      await Promise.all([barrerEnviosWhatsAppZernio(),barrerEnviosWhatsAppZernio()]);
      expect(await trabajo(primero!.id)).toMatchObject({status:"completado",attempts:resultado==="entrega"?3:2,entrega:"sent"});
      await applyStatusUpdate(org,{id:wamidPrimero,status:"delivered",timestamp:String(Math.floor(Date.now()/1000))});
      expect(await trabajo(primero!.id)).toMatchObject({entrega:"delivered"});
      const [salida]=await sql`select id from message where wa_message_id=${wamidPrimero}`;
      expect(salida?.id).toBeTruthy();

      // Move the clock's anchor to 19 hours ago for the second dispatch.
      await sql`update message set created_at=${new Date(baseTime-19*hora).toISOString()} where id=${gestor.mid}`;
      await sql`update zernio_whatsapp_outbox set updated_at=${new Date(baseTime-3*hora).toISOString()} where source_dispatch_id=${primero!.id}`;
      expect(await guardar(segundo!.id,"Si deseas retomar el taller más adelante, podemos revisar el alcance."))
        .toEqual(Array(2).fill(expect.objectContaining({resultadoNegocio:"seguimiento_encolado"})));
      const segundoEnvio=await trabajo(segundo!.id);
      await sql`update conversation set ai_enabled=false where id=${hilo} and organization_id=${org}`;
      expect((await evaluar(segundo!.id,18.01)).motivo).toBe("atencion_humana");
      await sql`update conversation set ai_enabled=true where id=${hilo} and organization_id=${org}`;
      const posterior = randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
        values(${posterior},${org},${hilo},'in','Gracias, lo retomamos después','commercial')`;
      expect((await evaluar(segundo!.id,18.01)).motivo).toBe("episodio_superado");
      await sql`delete from message where id=${posterior} and organization_id=${org}`;
      if(resultado==="incierto") {
        await sql`update zernio_whatsapp_outbox set status='iniciado',attempts=1,leased_until=clock_timestamp()-interval '1 second'
          where source_dispatch_id=${segundo!.id}`;
        await Promise.all([barrerEnviosWhatsAppZernio(),barrerEnviosWhatsAppZernio()]);
        expect(await trabajo(segundo!.id)).toMatchObject({status:"incierto",attempts:1});
      } else {
        const wamidSegundo="wamid-seguimiento-segundo";
        vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce(wamidSegundo);
        await Promise.all([barrerEnviosWhatsAppZernio(),barrerEnviosWhatsAppZernio()]);
        await applyStatusUpdate(org,{id:wamidSegundo,status:"delivered",timestamp:String(Math.floor(Date.now()/1000))});
        expect(await trabajo(segundo!.id)).toMatchObject({status:"completado",entrega:"delivered",attempts:1});
      }
      expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.filter(([envio])=>envio.idempotencyKey===segundoEnvio!.request_key))
        .toHaveLength(resultado==="entrega"?1:0);
      const posteriores=await sql`select id from dispatch where organization_id=${org} and conversation_id=${hilo} and scope_kind='commercial_followup'`;
      expect(posteriores).toHaveLength(2);
      expect((await comercialLeer(actor,hilo)).pedidos).toHaveLength(0);
    } finally {
      await sql`delete from zernio_whatsapp_credentials where id='cred-seguimiento'`;
      await sql`delete from calendar_settings where id='horario-seguimiento'`;
      await sql`delete from agent_profile where id='perfil-seguimiento'`;
      vi.unstubAllEnvs();
    }
  });
  it("LUK-AS02 decisión contextual acompaña el proyecto desde antes de cotizar y conserva el episodio",async()=>{
    const org=owner.organizationId,hilo="seguimiento-prospecto",actor={...bot,conversationId:hilo};
    const proyecto="Distribución de refacciones",hora=3_600_000,fecha=new Date(Date.now()-3*hora);
    const calendario=Object.fromEntries(["mon","tue","wed","thu","fri","sat","sun"].map(d=>[d,[{start:"00:00",end:"23:59"}]]));
    vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
    vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
    try {
      await sql`insert into contact(id,organization_id,wa_identity,name) values(${hilo},${org},${hilo},'Prospecto aislado')`;
      await sql`insert into conversation(id,organization_id,contact_id,channel,channel_thread_ref,ai_enabled)
        values(${hilo},${org},${hilo},'whatsapp','hilo-prospecto',true)`;
      await sql`insert into calendar_settings(id,organization_id,weekly_hours,timezone)
        values('horario-prospecto',${org},${JSON.stringify(calendario)}::jsonb,'UTC')`;
      await sql`insert into agent_profile(id,organization_id,enabled,commercial_followup)
        values('perfil-prospecto',${org},true,'{"habilitado":true,"primero":2,"segundo":18,"maximo":2,"soloPiloto":true}')`;
      await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
        values('cred-prospecto',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
      const entrada=async(text:string,at=new Date())=>{
        const id=randomUUID(),dispatchId=randomUUID(),creado=at.toISOString();
        await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind,created_at)
          values(${id},${org},${hilo},'in',${text},'commercial',${creado})`;
        await sql`insert into dispatch(id,organization_id,conversation_id,status,first_message_at,last_message_at,message_ids)
          values(${dispatchId},${org},${hilo},'entregado',${creado},${creado},${JSON.stringify([id])}::jsonb)`;
        return {mensajeOrigenId:id,dispatchId,evidencia:text};
      };
      const inicial=await entrada("Quiero ordenar cómo reparto refacciones en la zona.",new Date(fecha.getTime()-5_000));
      const alcance={conversationId:hilo};
      const pregunta="¿Podemos escribirte por aquí para seguir trabajando en la distribución de refacciones?";
      const oferta=await call(actor,{...alcance,action:"decision_ofrecer",operacion:"seguimiento_gestion",proyecto,pregunta,dispatchId:inicial.dispatchId});
      const gestionId=String(oferta.decisionId),salida=randomUUID();
      // Reloj del laboratorio: el mensaje real de salida es anterior a la respuesta.
      await sql`update comercial_evento set created_at=${new Date(fecha.getTime()-4_000).toISOString()} where id=${gestionId}`;
      await sql`insert into message(id,organization_id,conversation_id,direction,text,status,scope_kind,ai_generated,created_at)
        values(${salida},${org},${hilo},'out',${pregunta},'sent','commercial',true,${new Date(fecha.getTime()-3_000).toISOString()})`;
      await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,
        request_key,status,source_dispatch_id,updated_at)
        values(${salida},${org},${hilo},${salida},'cuenta-sintetica','hilo-prospecto',${salida},'completado',
          ${inicial.dispatchId},${new Date(fecha.getTime()-2_000).toISOString()})`;
      const confirmar=await entrada("Sí, me ayuda que lo retomemos por aquí.",fecha);
      expect(await call(actor,{...alcance,...confirmar,action:"decision_responder",decisionId:gestionId,decision:"confirmar"}))
        .toMatchObject({resultadoNegocio:"gestion_seguimiento_autorizado",gestionId,cantidad:2});
      const lista=()=>sql`select id,snapshot from dispatch where organization_id=${org} and conversation_id=${hilo}
        and scope_kind='commercial_followup' and not (snapshot ? 'aviso') order by not_before`;
      const [primero,segundo]=await lista();
      const evaluar=()=>sql.begin(tx=>evaluarSeguimiento(tx,primero!.id));
      expect((await evaluar()).objetivo).toMatchObject({gestionId,proyecto,etapa:"asesoramiento"});
      expect(await comercialLeer(actor,hilo)).toMatchObject({cotizaciones:[],consultas:[],pedidos:[],
        permisosSeguimiento:[{gestionId,proyecto}]});
      expect(await call(actor,{...alcance,...confirmar,action:"decision_programar_seguimiento",gestionId}))
        .toMatchObject({resultadoNegocio:"sin_cambios"});
      await expect(call(actor,{...alcance,...confirmar,action:"decision_programar_seguimiento",gestionId:"otra-gestion"}))
        .rejects.toMatchObject({code:"sin_permiso_de_seguimiento"});

      const consulta=await call(actor,{...alcance,action:"consulta_interna",proyecto,tipo:"alcance",
        mensajeOrigenId:confirmar.mensajeOrigenId,consulta:"Evaluar la operación local de reparto."});
      expect((await evaluar()).motivo).toBe("accion_pendiente_de_modonext");
      await call(owner,{...alcance,action:"consulta_resolver",consultaId:consulta.consultaId,estado:"requiere_informacion",
        respuesta:"¿Cuántas rutas usan por semana?"});
      expect((await evaluar()).objetivo).toMatchObject({gestionId,etapa:"informacion"});
      const solicitud=await entrada("Déjame por escrito cuánto quedaría por organizar el reparto.",new Date(fecha.getTime()-500));
      const prepararPropuesta={...alcance,...solicitud,action:"preparar",proyecto,nuevaNegociacion:true,
        propuesta:{conceptos:[{productoId:"estandar",cantidad:1}]}};
      await expect(call(actor,{...prepararPropuesta,evidencia:"Texto que el cliente no escribió"}))
        .rejects.toMatchObject({code:"decision_sin_evidencia"});
      const q=await call(actor,prepararPropuesta);
      expect((await evaluar()).objetivo).toMatchObject({gestionId,cotizacionId:q.cotizacionId,etapa:"propuesta"});
      const cotizacionId=String(q.cotizacionId);
      expect((await comercialLeer(actor,hilo)).cotizaciones).toEqual([expect.objectContaining({
        id:cotizacionId,consentimiento:expect.objectContaining({registrado:true}),
      })]);
      expect((await comercialLeer(actor,hilo)).consultas).toEqual([expect.objectContaining({
        id:consulta.consultaId,seguimientoSolicitado:true,seguimientoVigente:true,
      })]);
      for(const [estado,esperado] of [["pendiente","accion_pendiente_de_modonext"],["pospuesta","gestion_no_disponible"],
        ["rechazada","gestion_no_disponible"]] as const) {
        await sql`update comercial_cotizacion set estado=${estado} where organization_id=${org} and id=${String(q.cotizacionId)}`;
        expect((await evaluar()).motivo).toBe(esperado);
      }
      // Las mismas evidencias vinculan dos eventos diferentes, sin permisos por folio.
      await sql`update conversation set last_inbound_at=clock_timestamp() where organization_id=${org} and id=${hilo}`;
      await call(owner,{...alcance,cotizacionId,version:1,action:"revisar",
        propuesta:{conceptos:[{productoId:"estandar",cantidad:2}]}});
      await call(owner,{...alcance,cotizacionId,version:2,action:"decidir",decision:"aprobar",motivo:"Viabilidad aprobada"});
      await call(owner,{...alcance,consultaId:consulta.consultaId,revision:1,action:"consulta_resolver",
        estado:"resuelta",respuesta:"Podemos trabajar con sus dos rutas."});
      vi.stubEnv("BRAIN_DISPATCH_URL","http://127.0.0.1:55549/vocero/dispatch");
      try {
        await prepararAvisosResolucion();
        await prepararAvisosComerciales();
      } finally { vi.stubEnv("BRAIN_DISPATCH_URL",undefined); }
      const avisos=await sql`select id,request_key,message_id from zernio_whatsapp_outbox
        where organization_id=${org} and conversation_id=${hilo} and request_key like 'comercial-%' order by request_key`;
      expect(avisos.map(a=>a.request_key.split(":")[0])).toEqual(["comercial-aviso","comercial-resolucion"]);
      expect(await motivoBloqueoAviso(avisos[0]!.id)).toBeNull();
      const [narrativa]=await sql`update dispatch set status='entregado' where organization_id=${org} and conversation_id=${hilo}
        and snapshot->'aviso'->>'jobId'=${avisos[0]!.id} returning id`;
      const plan=await botGet(new Request("http://localhost/api/bot/comercial?"+new URLSearchParams({
        conversationId:hilo,seguimientoId:narrativa!.id,historialLimite:"60",
      }),{headers:{"x-api-key":process.env.BOT_API_KEY!}}));
      expect(await plan.json()).toMatchObject({activo:true,aviso:{tipo:"aprobacion",
        hechos:expect.stringContaining("$2,998")}});
      expect(await call(actor,{...alcance,action:"seguimiento_reservar",dispatchId:narrativa!.id}))
        .toMatchObject({resultadoNegocio:"generacion_reservada"});
      const personal="En su caso, podemos organizar la ruta de reparto sin cambiar su forma de recibir pedidos.";
      const textoAviso={...alcance,action:"seguimiento_resultado",dispatchId:narrativa!.id,texto:personal};
      expect(await call(actor,textoAviso)).toMatchObject({resultadoNegocio:"aviso_contextual_preparado"});
      expect(await call(actor,textoAviso)).toMatchObject({resultadoNegocio:"aviso_contextual_preparado"});
      expect((await sql`select text from message where id=${avisos[0]!.message_id}`)[0]?.text)
        .toContain("$2,998 MXN");
      expect((await sql`select text from message where id=${avisos[0]!.message_id}`)[0]?.text.split(personal)).toHaveLength(2);
      // La resolución autorizada sale sin inferencia ni asesoramiento añadido.
      const textoResolucion=`Sobre «${proyecto}»: Podemos trabajar con sus dos rutas.`;
      expect(await sql`select id from dispatch where organization_id=${org}
        and snapshot->'aviso'->>'jobId'=${avisos[1]!.id}`).toHaveLength(0);
      expect((await sql`select text from message where id=${avisos[1]!.message_id}`)[0]?.text).toBe(textoResolucion);
      // Una respuesta tardía de un despacho anterior tampoco puede modificarla.
      const avisoAnterior=randomUUID();
      await sql`insert into dispatch(id,organization_id,conversation_id,scope_kind,snapshot,status,
        first_message_at,last_message_at,message_ids) values(${avisoAnterior},${org},${hilo},'commercial_followup',
        ${JSON.stringify({aviso:{jobId:avisos[1]!.id,tipo:"resolucion"}})}::jsonb,'entregado',
        clock_timestamp(),clock_timestamp(),'[]'::jsonb)`;
      await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()+interval '1 minute'
        where id=${avisos[1]!.id}`;
      expect(await call(actor,{...alcance,action:"seguimiento_resultado",dispatchId:avisoAnterior,texto:personal}))
        .toMatchObject({resultadoNegocio:"aviso_factual_conservado"});
      expect((await sql`select text from message where id=${avisos[1]!.message_id}`)[0]?.text).toBe(textoResolucion);
      vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce("wamid-prospecto-resolucion").mockResolvedValueOnce("wamid-prospecto-aprobacion");
      // El aviso de aprobación queda como último saliente para contextualizar la aceptación.
      const aprobacion=avisos.find(a=>a.request_key.startsWith("comercial-aviso:"))!;
      await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()+interval '1 hour' where id=${aprobacion.id}`;
      await barrerEnviosWhatsAppZernio();
      expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.map(([envio])=>envio))
        .toContainEqual(expect.objectContaining({idempotencyKey:avisos[1]!.request_key,texto:textoResolucion}));
      await applyStatusUpdate(org,{id:"wamid-prospecto-resolucion",status:"delivered",timestamp:String(Math.floor(Date.now()/1000))});
      expect((await sql`select status from message where id=${avisos[1]!.message_id}`)[0]?.status).toBe("delivered");
      await sql`update message set created_at=clock_timestamp() where organization_id=${org} and id=${aprobacion.message_id}`;
      await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second' where id=${aprobacion.id}`;
      await barrerEnviosWhatsAppZernio();
      const aceptacion=await entrada("Me quedo con lo que acaban de detallarme. Pongámoslo en marcha.");
      const aceptar={...alcance,action:"aceptar",cotizacionId,version:2,mensajeId:aceptacion.mensajeOrigenId,
        dispatchId:aceptacion.dispatchId,evidencia:aceptacion.evidencia};
      await expect(call(actor,{...aceptar,evidencia:"otra frase"})).rejects.toMatchObject({code:"decision_sin_evidencia"});
      expect(await call(actor,aceptar)).toMatchObject({estado:"aceptada",cotizacionId,version:2});
      const contrato=await call(actor,{...alcance,action:"contratar",cotizacionId,version:2});
      expect(contrato).toMatchObject({
        pedido:{estado:"pendiente",cotizacion_id:cotizacionId,version:2},
      });
      expect((await lista()).map(d=>d.id)).toEqual([primero!.id,segundo!.id]);

      // Evento de conciliación simulado, sin abrir una sesión de cobro ni tocar un proveedor.
      vi.stubEnv("COMERCIAL_COBROS_ALCANCE","organizacion");
      vi.stubEnv("CLIP_CHECKOUT_ORG_ID",org);
      const pago=await sql.begin(tx=>eventoPago(tx,{org,pedido:String(contrato.pedido.id),cotizacion:cotizacionId,
        actor:"owner",tipo:"liquidado",importe:299800}));
      await prepararAvisosPago();
      expect((await sql`select motivo from comercial_aviso_pago where evento_id=${pago}`)[0]?.motivo)
        .toBe("decision_entrante_pendiente");
      const acuse=randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text,status,scope_kind)
        values(${acuse},${org},${hilo},'out','La propuesta quedó aceptada.','sent','commercial')`;
      await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,thread_ref,
        request_key,status,source_dispatch_id) values(${acuse},${org},${hilo},${acuse},'cuenta-sintetica',
        'hilo-prospecto',${acuse},'completado',${aceptacion.dispatchId})`;
      await sql`update comercial_aviso_pago set revisar_at=clock_timestamp() where evento_id=${pago}`;
      await prepararAvisosPago();
      const [avisoPago]=await sql`select job_id from comercial_aviso_pago where evento_id=${pago}`;
      expect(avisoPago?.job_id).toBeTruthy();
      const destinoPago={id:avisoPago!.job_id,organizationId:org,accountRef:"cuenta-sintetica",threadRef:"hilo-prospecto"};
      expect(await rutaAvisoPago(destinoPago)).toEqual({});

      const retirar=await entrada("Por favor, ya no me contacten por este proyecto.");
      expect(await call(actor,{...alcance,...retirar,action:"decision_revocar_aviso",gestionId}))
        .toMatchObject({resultadoNegocio:"gestion_seguimiento_revocado"});
      expect(await comercialLeer(actor,hilo)).toMatchObject({permisosSeguimiento:[],pedidos:[{estado:"pendiente"}]});
      expect(await rutaAvisoPago(destinoPago)).toEqual({bloqueo:"permiso_pago_revocado"});
      await barrerEnviosWhatsAppZernio();
      expect((await sql`select motivo from comercial_aviso_pago where evento_id=${pago}`)[0]?.motivo)
        .toBe("permiso_pago_revocado");
      expect((await evaluar()).motivo).toBe("episodio_superado");
    } finally {
      await sql`delete from zernio_whatsapp_credentials where id='cred-prospecto'`;
      await sql`delete from calendar_settings where id='horario-prospecto'`;
      await sql`delete from agent_profile where id='perfil-prospecto'`;
      vi.unstubAllEnvs();
    }
  });
  it("LUK-AS02 decisión contextual sobre el aviso usa la pregunta entregada y el despacho del cliente",async()=>{
    const org=owner.organizationId, hilo="decisiones-lab", actor={...bot,conversationId:hilo};
    await sql`insert into contact(id,organization_id,wa_identity,name) values(${hilo},${org},${hilo},'Sintético')`;
    await sql`insert into conversation(id,organization_id,contact_id,is_test,channel,channel_thread_ref,last_inbound_at,ai_enabled)
      values(${hilo},${org},${hilo},false,'whatsapp','hilo-ficticio',clock_timestamp(),true)`;
    const entrada=async(text:string)=>{
      const id=randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
        values(${id},${org},${hilo},'in',${text},'commercial')`;
      return id;
    };
    const despacho=async(ids:string[])=>{
      const id=randomUUID();
      await sql`update dispatch set status='entregado' where organization_id=${org} and conversation_id=${hilo} and status='en_vuelo'`;
      await sql`insert into dispatch(id,organization_id,conversation_id,status,first_message_at,last_message_at,message_ids)
        values(${id},${org},${hilo},'entregado',clock_timestamp(),clock_timestamp(),${JSON.stringify(ids)}::jsonb)`;
      return id;
    };
    const preg="Para que no tengas que estar preguntando, ¿quieres que te avisemos por este WhatsApp cuando haya una respuesta sobre la viabilidad y el costo?";
    const origen=await entrada("Quiero evaluar qué podemos hacer para mi negocio de comida.");
    const q=await call(actor,{action:"consulta_interna",conversationId:hilo,mensajeOrigenId:origen,
      proyecto:"Negocio de comida",tipo:"alcance",consulta:"Evaluar viabilidad y costo de la difusión del negocio."});
    const otra=await call(actor,{action:"consulta_interna",conversationId:hilo,
      mensajeOrigenId:await entrada("También quiero evaluar un asunto distinto de fotografía."),
      proyecto:"Fotografía",tipo:"disponibilidad",consulta:"Evaluar la disponibilidad de fotografía de producto."});
    const oferta={action:"decision_ofrecer",conversationId:hilo,dispatchId:await despacho([origen]),
      consultaId:q.consultaId,operacion:"aviso_resolucion",pregunta:preg};
    const decision=await call(actor,oferta);
    await expect(call(actor,{...oferta,consultaId:otra.consultaId})).rejects.toMatchObject({code:"decision_ya_ofrecida"});
    expect((await comercialLeer(actor,hilo)).decisiones).toEqual([]);
    const salida=randomUUID(), job=randomUUID();
    await sql`insert into message(id,organization_id,conversation_id,direction,text,status,scope_kind,ai_generated)
      values(${salida},${org},${hilo},'out',${preg},'pending','commercial',true)`;
    await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,
      thread_ref,request_key,status,source_dispatch_id)
      values(${job},${org},${hilo},${salida},'cuenta-ficticia','hilo-ficticio',${job},'retenido',${oferta.dispatchId})`;
    const antes=await entrada("Sí, por favor. Muchas gracias.");
    const responde={action:"decision_responder",conversationId:hilo,decisionId:decision.decisionId,
      decision:"confirmar",evidencia:"Sí, por favor. Muchas gracias.",mensajeOrigenId:antes,dispatchId:await despacho([antes])};
    await expect(call(actor,responde)).rejects.toMatchObject({code:"decision_no_vigente"});
    await sql`update message set status='sent',wa_message_id='wamid-laboratorio' where id=${salida}`;
    await sql`update zernio_whatsapp_outbox set status='completado',updated_at=clock_timestamp() where id=${job}`;
    await expect(call(actor,responde)).rejects.toMatchObject({code:"decision_fuera_de_contexto"});
    expect((await comercialLeer(actor,hilo)).decisiones).toEqual([expect.objectContaining({
      decisionId:decision.decisionId,consultaId:q.consultaId,mensajePreguntaId:salida})]);
    await expect(call(actor,{...responde,mensajeOrigenId:origen})).rejects.toMatchObject({code:"decision_sin_evidencia"});
    const previo=await entrada("Eso merece que lo revise.");
    const texto="Sí, por favor. Muchas gracias.";
    const mensaje=await entrada(texto);
    const grupo=await despacho([previo,mensaje]);
    const intercalado=await entrada("En otro tema, tengo disponibles las fotos del local.");
    await expect(call(actor,{action:"consulta_seguimiento",conversationId:hilo,consultaId:q.consultaId,
      mensajeOrigenId:mensaje})).rejects.toMatchObject({code:"seguimiento_no_acreditado"});
    const aceptar={...responde,mensajeOrigenId:mensaje,dispatchId:grupo,
      evidencia:"Eso merece que lo revise.\n"+texto,requestKey:"permiso-contextual"};
    await expect(call(actor,{...aceptar,decisionId:"otro-objeto"})).rejects.toMatchObject({code:"decision_no_vigente"});
    const resultados=await Promise.all([call(actor,aceptar),call(actor,aceptar)]);
    expect(resultados).toEqual(resultados.map(()=>expect.objectContaining({
      resultadoNegocio:"seguimiento_registrado",consultaId:q.consultaId,mensajePreguntaId:salida})));
    expect(await sql`select id from comercial_evento where organization_id=${org} and action='consulta_seguimiento'
      and data->>'decisionId'=${String(decision.decisionId)}`).toHaveLength(1);
    expect((await comercialLeer(actor,hilo)).consultas).toEqual(expect.arrayContaining([
      expect.objectContaining({id:q.consultaId,seguimientoVigente:true}),
      expect.objectContaining({id:otra.consultaId,seguimientoVigente:false}),
    ]));
    const ack=async (dispatchId:string)=>{
      const mid=randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text,status,scope_kind,ai_generated)
        values(${mid},${org},${hilo},'out','Entendido, lo vemos por separado.','sent','commercial',true)`;
      await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,
        thread_ref,request_key,status,source_dispatch_id,updated_at)
        values(${mid},${org},${hilo},${mid},'cuenta-sintetica','hilo-ficticio',${mid},'completado',${dispatchId},clock_timestamp())`;
    };
    await ack(await despacho([intercalado]));
    const retiro="Mejor déjame iniciar el contacto cuando lo necesite";
    vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
    vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
    await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
      values('cred-decisiones',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
    try {
      await call(owner,{action:"consulta_resolver",conversationId:hilo,consultaId:q.consultaId,
        respuesta:"Podemos explorar un alcance acotado para la difusión."});
      await prepararAvisosResolucion();
      const [jobAviso]=await sql`select id,request_key from zernio_whatsapp_outbox where organization_id=${org}
        and conversation_id=${hilo} and request_key like 'comercial-resolucion:%'`;
      const mensajeRetiro=await entrada(retiro);
      const despachoRetiro=await despacho([mensajeRetiro]);
      await barrerEnviosWhatsAppZernio();
      expect((await sql`select status,attempts from zernio_whatsapp_outbox where id=${jobAviso!.id}`)[0])
        .toMatchObject({status:"pendiente",attempts:0});
      expect(await call(actor,{action:"decision_revocar_aviso",conversationId:hilo,consultaId:q.consultaId,
        mensajeOrigenId:mensajeRetiro,dispatchId:despachoRetiro,evidencia:retiro}))
        .toMatchObject({resultadoNegocio:"seguimiento_revocado"});
      await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second' where id=${jobAviso!.id}`;
      await Promise.all([barrerEnviosWhatsAppZernio(),barrerEnviosWhatsAppZernio()]);
      expect((await sql`select j.status,m.error from zernio_whatsapp_outbox j join message m on m.id=j.message_id
        where j.id=${jobAviso!.id}`)[0]).toMatchObject({status:"cancelado",error:"permiso_aviso_revocado"});
      expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.some(([envio])=>envio.idempotencyKey===jobAviso!.request_key)).toBe(false);

      const declaracion="Cuando consigan el dato de la fotografía, pónganlo por aquí en WhatsApp.";
      const entradaDirecta=await entrada(declaracion);
      const consentimiento={action:"decision_autorizar_aviso",conversationId:hilo,consultaId:otra.consultaId,
        mensajeOrigenId:entradaDirecta,dispatchId:await despacho([entradaDirecta]),evidencia:declaracion};
      expect(await call(actor,consentimiento)).toMatchObject({consultaId:otra.consultaId,resultadoNegocio:"seguimiento_registrado"});
      await expect(call(actor,{...consentimiento,consultaId:q.consultaId})).rejects.toMatchObject({code:"evidencia_de_otra_consulta"});
      await call(owner,{action:"consulta_resolver",conversationId:hilo,consultaId:otra.consultaId,
        respuesta:"Se puede revisar conforme al número de productos."});
      await prepararAvisosResolucion();
      const [trabajo]=await sql`select j.id,j.request_key from zernio_whatsapp_outbox j
        join comercial_evento r on r.organization_id=j.organization_id and r.data->>'jobId'=j.id
        where r.organization_id=${org} and r.action='consulta_resolver' and r.data->>'consultaId'=${String(otra.consultaId)}`;
      const ajeno=await despacho([await entrada("¿Qué opciones de página tienen para un negocio nuevo?")]);
      await barrerEnviosWhatsAppZernio();
      expect((await sql`select status,attempts from zernio_whatsapp_outbox where id=${trabajo!.id}`)[0])
        .toMatchObject({status:"pendiente",attempts:0});
      await ack(ajeno);
      await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second' where id=${trabajo!.id}`;
      vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce("wamid-aviso-recuperado-contextual");
      await Promise.all([barrerEnviosWhatsAppZernio(),barrerEnviosWhatsAppZernio()]);
      expect((await sql`select status,attempts from zernio_whatsapp_outbox where id=${trabajo!.id}`)[0])
        .toMatchObject({status:"completado",attempts:1});
      expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.filter(([envio])=>envio.idempotencyKey===trabajo!.request_key)).toHaveLength(1);

      await sql`update message set status='delivered' where id=
        (select message_id from zernio_whatsapp_outbox where id=${trabajo!.id})`;
      const respuestaCliente=await entrada("Mi catálogo tiene cuatro pasteles y recibo más pedidos en las tardes.");
      const foto=randomUUID(), archivo=randomUUID();
      await sql`insert into media_asset(id,organization_id,kind,fetch_status)
        values(${archivo},${org},'image','available')`;
      await sql`insert into message(id,organization_id,conversation_id,direction,text,type,media_asset_id,scope_kind)
        values(${foto},${org},${hilo},'in','','image',${archivo},'commercial')`;
      const ampliar={action:"consulta_interna",conversationId:hilo,consultaId:otra.consultaId,
        proyecto:"Fotografía",tipo:"disponibilidad",consulta:"El catálogo tiene cuatro pasteles; recibe más pedidos en las tardes.",
        alcanceContextual:true,mensajeOrigenId:respuestaCliente,dispatchId:await despacho([respuestaCliente,foto]),
        materiales:[foto],requestKey:"aporte-con-foto"};
      await expect(call(actor,{...ampliar,proyecto:"Negocio de comida"})).rejects.toMatchObject({code:"consulta_no_ampliable"});
      await expect(call(actor,{...ampliar,materiales:[entradaDirecta]})).rejects.toMatchObject({code:"material_consulta_no_acreditado"});
      const aportes=await Promise.all([call(actor,ampliar),call(actor,ampliar)]);
      expect(aportes.map(a=>a.resultadoNegocio).sort()).toEqual(["consulta_ampliada","sin_cambios"]);
      expect(aportes.every(a=>a.estado==="en_revision")).toBe(true);
      expect((await comercialLeer(owner,hilo)).consultas?.find(c=>c.id===otra.consultaId)).toMatchObject({
        estado:"en_revision",revision:2,informacionNueva:true,materialesVinculados:1,
        respuesta:"Se puede revisar conforme al número de productos.",estadoAviso:"delivered",seguimientoVigente:false,
      });
      const resolver={action:"consulta_resolver",conversationId:hilo,consultaId:otra.consultaId,
        respuesta:"Podemos revisar la fotografía de los cuatro productos."};
      await expect(call(owner,{...resolver,revision:1})).rejects.toMatchObject({code:"consulta_revision_desactualizada"});
      await call(owner,{...resolver,revision:2});
      await prepararAvisosResolucion();
      expect(await sql`select id from comercial_evento where organization_id=${org}
        and action='consulta_contexto' and data->>'consultaId'=${String(otra.consultaId)}`).toHaveLength(1);
      expect(await sql`select j.id from zernio_whatsapp_outbox j join comercial_evento r
        on r.organization_id=j.organization_id and r.data->>'jobId'=j.id
        where r.organization_id=${org} and r.action='consulta_resolver' and r.data->>'consultaId'=${String(otra.consultaId)}`).toHaveLength(1);
    } finally {
      await sql`delete from zernio_whatsapp_credentials where id='cred-decisiones'`;
      vi.unstubAllEnvs();
    }
    const estado=await comercialLeer(actor,hilo);
    expect(estado.consultas?.find(x=>x.id===q.consultaId)).toMatchObject({seguimientoSolicitado:true,seguimientoVigente:false});
    expect(estado.cotizaciones).toHaveLength(0);
    expect(estado.pedidos).toHaveLength(0);

    const pedir=await entrada("Quiero cotizar un sitio para el otro local.");
    const propuesta=await call(actor,{action:"preparar",conversationId:hilo,proyecto:"Sitio del otro local",
      mensajeOrigenId:pedir,propuesta:{conceptos:[{productoId:"estandar",cantidad:1}]}});
    const preguntaPausa="¿Dejamos la propuesta del sitio en pausa hasta que tengas el material?";
    const despachoPausa=await despacho([pedir]);
    const pausa=await call(actor,{action:"decision_ofrecer",conversationId:hilo,
      dispatchId:despachoPausa,cotizacionId:propuesta.cotizacionId,version:1,operacion:"posponer_propuesta",pregunta:preguntaPausa});
    const salidaPausa=randomUUID();
    await sql`insert into message(id,organization_id,conversation_id,direction,text,status,scope_kind,ai_generated)
      values(${salidaPausa},${org},${hilo},'out',${preguntaPausa},'sent','commercial',true)`;
    await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,
      thread_ref,request_key,status,source_dispatch_id,updated_at)
      values(${salidaPausa},${org},${hilo},${salidaPausa},'cuenta-ficticia','hilo-ficticio',${salidaPausa},'completado',${despachoPausa},clock_timestamp())`;
    const mismaFrase=await entrada(texto);
    expect(await call(actor,{action:"decision_responder",conversationId:hilo,dispatchId:await despacho([mismaFrase]),
      decisionId:pausa.decisionId,mensajeOrigenId:mismaFrase,decision:"confirmar",evidencia:texto})).toMatchObject({
      resultadoNegocio:"propuesta_pospuesta",cotizacionId:propuesta.cotizacionId,version:1});
    const historial=await comercialLeer(actor,hilo);
    expect(historial.cotizaciones).toEqual([expect.objectContaining({folio:propuesta.folio,estado:"pospuesta"})]);
    expect(historial.pedidos).toHaveLength(0);
    expect(await sql`select id from comercial_evento where organization_id=${org} and action='consulta_seguimiento'
      and data->>'conversationId'=${hilo}`).toHaveLength(2);

    const otro=await entrada("Quiero una cotización para una web del negocio nuevo.");
    const cot=await call(actor,{action:"preparar",conversationId:hilo,proyecto:"Web nueva",
      mensajeOrigenId:otro,nuevaNegociacion:true,propuesta:{especial:"Sitio con revisión interna",conceptos:[{productoId:"estandar",cantidad:1}]}});
    const base={conversationId:hilo,cotizacionId:cot.cotizacionId,version:1};
    const emitir=async(pregunta:string,gestionar:boolean)=>{
      const did=await despacho([await entrada("Sobre la web nueva.")]), mid=randomUUID();
      const oferta=gestionar ? await call(actor,{...base,action:"decision_ofrecer",dispatchId:did,
        operacion:"aviso_aprobacion",pregunta}) : null;
      await sql`insert into message(id,organization_id,conversation_id,direction,text,status,scope_kind,ai_generated)
        values(${mid},${org},${hilo},'out',${pregunta},'sent','commercial',true)`;
      await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,
        thread_ref,request_key,status,source_dispatch_id,updated_at)
        values(${mid},${org},${hilo},${mid},'cuenta-ficticia','hilo-ficticio',${mid},'completado',${did},clock_timestamp())`;
      return oferta;
    };
    const pregunta="¿Quieres que te avisemos por este WhatsApp si se aprueba esta cotización?";
    const evidencia="Va, me avisas porfa. Ojalá podamos empezar pronto";
    expect(respuestaAvisoEnContexto(evidencia,pregunta)).toBe(false);
    expect(autorizacionAvisoNatural(evidencia)).toBeNull();
    const contestar=async(txt:string)=>{
      const mensajeOrigenId=await entrada(txt);
      return {mensajeOrigenId,evidencia:txt,dispatchId:await despacho([mensajeOrigenId])};
    };
    await emitir("¿Te sirve esa información?",false);
    const informativa=await contestar(evidencia);
    await expect(call(actor,{...informativa,conversationId:hilo,action:"decision_responder",
      decisionId:randomUUID(),decision:"confirmar"})).rejects.toMatchObject({code:"decision_no_vigente"});
    const declinable=await emitir(pregunta,true);
    const negativa=await contestar("Se agradece. Por ahora mejor espero y les escribo yo.");
    expect(await call(actor,{...negativa,conversationId:hilo,action:"decision_responder",
      decisionId:declinable!.decisionId,decision:"declinar"})).toMatchObject({resultadoNegocio:"decision_declina_gestion"});
    expect((await comercialLeer(actor,hilo)).cotizaciones.find(x=>x.id===cot.cotizacionId)?.consentimiento.registrado).toBe(false);
    await expect(emitir(pregunta,true)).resolves.toMatchObject({resultadoNegocio:"pregunta_preparada"});
    const [ofertaAprobacion]=((await comercialLeer(actor,hilo)).decisiones??[]);
    const original=await contestar(evidencia);
    const cmd={...original,conversationId:hilo,action:"decision_responder",
      decisionId:ofertaAprobacion!.decisionId,decision:"confirmar",requestKey:"aviso-aprobacion-contextual"};
    await expect(call(actor,{...cmd,evidencia:"Texto inventado"})).rejects.toMatchObject({code:"decision_sin_evidencia"});
    await expect(call(actor,{...base,...original,action:"decision_autorizar_aviso",version:2})).rejects.toMatchObject({code:"decision_no_vigente"});
    await expect(call(actor,{...base,...original,action:"decision_autorizar_aviso"})).rejects.toMatchObject({code:"usar_decision_ofrecida"});
    const permisos=await Promise.all([call(actor,cmd),call(actor,cmd)]);
    for(const permiso of permisos) expect(permiso).toMatchObject({cotizacionId:cot.cotizacionId,version:1,resultadoNegocio:"aviso_aprobacion_autorizado"});
    expect((await comercialLeer(actor,hilo)).cotizaciones.find(x=>x.id===cot.cotizacionId)?.consentimiento.registrado).toBe(true);
    const retiroAprobacion=await contestar("Mejor lo checo yo después, sin avisos de esa web.");
    expect(await call(actor,{...base,...retiroAprobacion,action:"decision_revocar_aviso"}))
      .toMatchObject({resultadoNegocio:"aviso_aprobacion_revocado"});
    expect((await comercialLeer(actor,hilo)).cotizaciones.find(x=>x.id===cot.cotizacionId)?.consentimiento.registrado).toBe(false);
    await expect(call(actor,{...base,...original,action:"decision_autorizar_aviso"})).rejects.toMatchObject({code:"permiso_aviso_revocado"});
    const directo=await contestar("Cuando den luz verde a la web nueva, mándenme el resultado por aquí.");
    expect(await call(actor,{...base,...directo,action:"decision_autorizar_aviso"}))
      .toMatchObject({resultadoNegocio:"aviso_aprobacion_autorizado"});
    const revisada=await call(owner,{...base,action:"revisar",propuesta:{
      conceptos:[{productoId:"estandar",cantidad:1}],especial:"Alcance final de la misma web",importeUnico:179900,
    }});
    expect(revisada).toMatchObject({version:2,estado:"pendiente"});
    expect((await comercialLeer(actor,hilo)).cotizaciones.find(x=>x.id===cot.cotizacionId)?.consentimiento.registrado).toBe(true);
    vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
    vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
    await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
      values('cred-aprobacion-contextual',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
    try {
      await call(owner,{...base,version:2,action:"decidir",decision:"aprobar",motivo:"Aprobación sintética"});
      await prepararAvisosComerciales();
      const [tarea]=await sql`select data->>'jobId' as id from comercial_evento
        where organization_id=${org} and action='aviso_aprobacion' and cotizacion_id=${String(cot.cotizacionId)}`;
      expect(tarea?.id).toBeTruthy();
      const retener=await contestar("De esa propuesta prefiero revisar yo el resultado.");
      expect(await motivoBloqueoAviso(tarea!.id)).toBe("decision_entrante_pendiente");
      await call(actor,{...base,version:2,...retener,action:"decision_revocar_aviso"});
      expect(await motivoBloqueoAviso(tarea!.id)).toBe("permiso_aviso_revocado");
      expect(await sql`select status,attempts from zernio_whatsapp_outbox where id=${tarea!.id}`)
        .toEqual([{status:"pendiente",attempts:0}]);
    } finally {
      await sql`delete from zernio_whatsapp_credentials where id='cred-aprobacion-contextual'`;
      vi.unstubAllEnvs();
    }
    expect((await comercialLeer(actor,hilo)).pedidos).toHaveLength(0);
    const descripcion="El cliente pidió que evaluemos una alternativa. ".repeat(30);
    expect(await call(actor,{action:"consulta_interna",conversationId:hilo,mensajeOrigenId:await entrada(descripcion),
      proyecto:"Otra evaluación",tipo:"alcance",consulta:descripcion,alcanceContextual:true}))
      .toMatchObject({resultadoNegocio:"consulta_registrada"});
    expect((await comercialLeer(owner,hilo)).consultas?.find(x=>x.proyecto==="Otra evaluación")?.consulta).toBe(descripcion.trim());

    const instructions="á🚜\n".repeat(6000);
    await sql`insert into agent_profile(id,organization_id,name,instructions) values
      ('perfil-24000',${(await resolveInstanceOrg())!},'Lukas sintético',${instructions})
      on conflict (organization_id) do update set instructions=excluded.instructions`;
    const perfil=await botProfile(new Request("http://127.0.0.1/api/bot/profile",{headers:{"x-api-key":process.env.BOT_API_KEY!}}));
    expect(perfil.status).toBe(200);
    const persistidas=(await perfil.json()).profile.instructions;
    expect(persistidas).toBe(instructions);
    expect(createHash("sha256").update(persistidas).digest("hex")).toBe(createHash("sha256").update(instructions).digest("hex"));
  });
  it("LUK-AS02 pospone y retoma una propuesta sin sustituir folio ni versión",async()=>{
    const org=owner.organizationId, hilo="continuidad-lab", actor={...bot,conversationId:hilo};
    await sql`insert into contact(id,organization_id,wa_identity,name) values(${hilo},${org},${hilo},'Sintético')`;
    await sql`insert into conversation(id,organization_id,contact_id,is_test) values(${hilo},${org},${hilo},false)`;
    const entrada=async(text:string)=>{
      const id=randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
        values(${id},${org},${hilo},'in',${text},'commercial')`;
      return id;
    };
    await call(owner,{action:"catalogo",producto:{...producto,id:"continuidad"}});
    const propuesta={conceptos:[{productoId:"continuidad",cantidad:1}]};
    const q=await call(actor,{action:"preparar",conversationId:hilo,proyecto:"Sitio de Bruma",
      mensajeOrigenId:await entrada("Quiero cotizar el sitio de Bruma"),propuesta});
    const base={conversationId:hilo,cotizacionId:q.cotizacionId,version:1};
    const evidencia="Dejemos la web de Bruma para el mes que entra";
    const pausa={...base,action:"continuidad_propuesta",operacion:"posponer",evidencia,mensajeOrigenId:await entrada(evidencia)};
    await expect(call(actor,{...pausa,evidencia:"Frase que nadie dijo"})).rejects.toMatchObject({code:"decision_sin_evidencia"});
    await expect(call(actor,{...pausa,version:2})).rejects.toMatchObject({code:"version_desactualizada"});
    const respuestas=await Promise.all([call(actor,pausa),call(actor,pausa)]);
    expect(respuestas.map(x=>x.resultadoNegocio).sort()).toEqual(["propuesta_pospuesta","sin_cambios"]);
    expect(await comercialLeer(actor,hilo)).toMatchObject({negociacionActiva:null,
      cotizaciones:[expect.objectContaining({folio:q.folio,version:1,estado:"pospuesta"})]});
    await expect(call(owner,{...base,action:"decidir",decision:"aprobar",motivo:"No se puede aprobar en pausa"})).rejects.toMatchObject({code:"estado_invalido"});
    await expect(call(owner,{...base,action:"revisar",propuesta})).rejects.toMatchObject({code:"propuesta_pospuesta"});
    const seguir="Ahora sí quiero retomar el sitio de Bruma";
    const retomar={...pausa,operacion:"retomar",evidencia:seguir,mensajeOrigenId:await entrada(seguir)};
    expect(await call(actor,retomar)).toMatchObject({resultadoNegocio:"propuesta_retomada",estado:"pendiente",
      version:1,folio:q.folio,requiereNuevaVersion:false});
    await expect(call(actor,pausa)).rejects.toMatchObject({code:"decision_comercial_desactualizada"});
    const segundaPausa="Mejor lo retomamos más adelante";
    await call(actor,{...pausa,evidencia:segundaPausa,mensajeOrigenId:await entrada(segundaPausa)});
    await call(owner,{action:"catalogo",producto:{...producto,id:"continuidad",unico:189900}});
    expect(await call(actor,{...retomar,mensajeOrigenId:await entrada(seguir)})).toMatchObject({
      resultadoNegocio:"propuesta_retomada",requiereNuevaVersion:true,version:1,folio:q.folio});
    await expect(call(owner,{...base,action:"decidir",decision:"aprobar",motivo:"Comprobación de revisión de tarifa"})).rejects.toMatchObject({code:"requiere_nueva_version"});
    const gestion=await comercialLeer(owner,hilo);
    expect(gestion.pedidos).toHaveLength(0);
    expect(await sql`select version from comercial_version where cotizacion_id=${String(q.cotizacionId)}`).toEqual([{version:1}]);
    expect(await sql`select id from zernio_whatsapp_outbox where conversation_id=${hilo}`).toHaveLength(0);
    expect(await sql`select id from comercial_evento where cotizacion_id=${String(q.cotizacionId)} and action='aviso_aprobacion'`).toHaveLength(0);
  });
  it("LUK-AS02 revoca avisos pendientes y reintentos sin borrar el envío aceptado",async()=>{
    const org=owner.organizationId;
    vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
    vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
    await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
      values('cred-revocacion',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
    const casos = ["pendiente","reintento","enviado"] as const;
    try {
      const jobs = new Map<string,string>();
      let avisoCotizacion:string|undefined;
      for (const caso of casos) {
        const hilo="revoca-"+caso, actor={...bot,conversationId:hilo};
        await sql`insert into contact(id,organization_id,wa_identity,name) values(${hilo},${org},${hilo},'Sintético')`;
        await sql`insert into conversation(id,organization_id,contact_id,is_test,channel,channel_thread_ref,last_inbound_at,ai_enabled)
          values(${hilo},${org},${hilo},false,'whatsapp',${hilo},clock_timestamp(),true)`;
        const mensajeOrigenId=randomUUID(), permisoId=randomUUID();
        await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
          values(${mensajeOrigenId},${org},${hilo},'in',
            'Quiero evaluar difusión.','commercial')`;
        const consulta = await call(actor,{action:"consulta_interna",conversationId:hilo,mensajeOrigenId,
          proyecto:"Difusión",tipo:"alcance",consulta:"Evaluar difusión con alcance personalizado."});
        await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
          values(${permisoId},${org},${hilo},'in','Sí, avísame por WhatsApp cuando tengan respuesta sobre difusión.','commercial')`;
        await call(actor,{action:"consulta_seguimiento",conversationId:hilo,mensajeOrigenId:permisoId,consultaId:consulta.consultaId});
        await call(owner,{action:"consulta_resolver",conversationId:hilo,consultaId:consulta.consultaId,
          respuesta:"Podemos evaluar un alcance ajustado al objetivo."});
        await Promise.all([prepararAvisosResolucion(),prepararAvisosResolucion()]);
        const [job] = await sql`select id,request_key from zernio_whatsapp_outbox where organization_id=${org} and conversation_id=${hilo}`;
        jobs.set(caso,job!.request_key);
        if (caso==="pendiente") {
          const origen=randomUUID();
          await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
            values(${origen},${org},${hilo},'in',
              'Quiero cotizar un catálogo para 12 productos para un proyecto nuevo. También te autorizo expresamente a avisarme por este WhatsApp cuando la cotización esté aprobada.',
              'commercial')`;
          const q=await call(actor,{action:"preparar",conversationId:hilo,proyecto:"Catálogo",
            mensajeOrigenId:origen,nuevaNegociacion:true,propuesta:{conceptos:[{productoId:"estandar",cantidad:1}],especial:"Catálogo sintético"}});
          const ref={conversationId:hilo,cotizacionId:q.cotizacionId,version:1};
          await call(actor,{action:"solicitar_aprobacion",...ref,mensajeAvisoId:origen});
          await call(owner,{action:"decidir",...ref,decision:"aprobar",motivo:"Revisado en laboratorio"});
          await prepararAvisosComerciales();
          const [trabajo]=await sql`select request_key from zernio_whatsapp_outbox where organization_id=${org}
            and conversation_id=${hilo} and request_key like 'comercial-aviso:%'`;
          avisoCotizacion=trabajo!.request_key;
        }
        if (caso==="enviado") await barrerEnviosWhatsAppZernio();
        if (caso==="reintento") {
          vi.mocked(enviarTextoWhatsAppZernio).mockRejectedValueOnce(new MetaApiError("Límite sintético",{status:429}));
          await barrerEnviosWhatsAppZernio();
          expect((await sql`select status,attempts from zernio_whatsapp_outbox where id=${job!.id}`)[0])
            .toMatchObject({status:"pendiente",attempts:1});
          await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second' where id=${job!.id}`;
        }
        await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
          values(${randomUUID()},${org},${hilo},'in','No me estén mandando mensajes después, yo les aviso si me animo.','commercial')`;
      }
      await Promise.all([barrerEnviosWhatsAppZernio(),barrerEnviosWhatsAppZernio()]);
      await barrerEnviosWhatsAppZernio();
      for (const caso of casos) {
        const filas=await sql`select j.status,j.attempts,m.error,m.wa_message_id from zernio_whatsapp_outbox j
          join message m on m.organization_id=j.organization_id and m.id=j.message_id
          where j.organization_id=${org} and j.request_key=${jobs.get(caso)!}`;
        expect(filas).toHaveLength(1);
        const aceptado=caso==="enviado";
        expect(filas[0]).toMatchObject({status:aceptado?"completado":"cancelado",
          error:aceptado?null:"permiso_aviso_revocado",wa_message_id:aceptado?"wamid-aviso-sintetico":null,
          attempts:caso==="reintento"?2:1});
        expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.filter(([envio])=>envio.idempotencyKey===jobs.get(caso)))
          .toHaveLength(caso==="pendiente"?0:1);
        expect((await comercialLeer(owner,"revoca-"+caso)).consultas).toEqual([
          expect.objectContaining({seguimientoSolicitado:true,seguimientoVigente:false}),
        ]);
      }
      expect(await sql`select id from comercial_evento where organization_id=${org} and action='consulta_seguimiento'
        and data->>'conversationId' like 'revoca-%'`).toHaveLength(3);
      expect((await sql`select j.status,m.error from zernio_whatsapp_outbox j
        join message m on m.organization_id=j.organization_id and m.id=j.message_id
        where j.organization_id=${org} and j.request_key=${avisoCotizacion!}`)[0])
        .toMatchObject({status:"cancelado",error:"permiso_aviso_revocado"});
      expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.some(([envio])=>envio.idempotencyKey===avisoCotizacion)).toBe(false);
    } finally {
      await sql`delete from zernio_whatsapp_credentials where id='cred-revocacion'`;
      vi.unstubAllEnvs();
    }
  });
  it("ECP y bandeja mantienen evidencia, concurrencia y continuidad por proyecto", async () => {
    const org=owner.organizationId, hilo="ecp-laboratorio";
    const actor={...bot,conversationId:hilo};
    await sql`insert into contact(id,organization_id,wa_identity,name) values(${hilo},${org},${hilo},'Prospecto sintético')`;
    await sql`insert into conversation(id,organization_id,contact_id,is_test) values(${hilo},${org},${hilo},false)`;
    const entrada=async(text:string)=>{
      const id=randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
        values(${id},${org},${hilo},'in',${text},'commercial')`;
      return id;
    };
    const mensajeOrigenId=await entrada("Mi negocio es Bruma y tengo un presupuesto de $800 MXN");
    const hecho={campo:"presupuesto",clase:"hecho_cliente",proyecto:"Difusión",valor:"$800 MXN",evidencia:"presupuesto de $800 MXN"};
    const cmd={action:"memoria",conversationId:hilo,mensajeOrigenId,datos:[hecho]};
    const guardados=await Promise.all([call(actor,cmd),call(actor,cmd)]);
    expect(guardados.map(x=>x.resultadoNegocio).sort()).toEqual(["memoria_actualizada","sin_cambios"]);
    await expect(call(actor,{...cmd,datos:[{...hecho,valor:"$2,000 MXN"}]})).rejects.toMatchObject({code:"memoria_sin_evidencia"});
    const posterior=await entrada("Quiero explorar si me conviene hacer publicidad");
    await call(actor,{...cmd,mensajeOrigenId:posterior,datos:[{...hecho,clase:"interpretacion",valor:"Podría ampliar el presupuesto",evidencia:"explorar si me conviene"}]});
    const leido=await comercialLeer({...actor},hilo);
    expect(leido.ecp).toMatchObject({nombre:"Prospecto sintético",memoria:expect.arrayContaining([
      expect.objectContaining({clase:"hecho_cliente",valor:"$800 MXN"}),
      expect.objectContaining({clase:"interpretacion",valor:"Podría ampliar el presupuesto"}),
    ])});
    expect(JSON.stringify(leido.ecp)).not.toContain("evidencia");
    expect((await comercialLeer({...bot,conversationId:"segundo"},"segundo")).ecp?.memoria).toHaveLength(0);
    await expect(comercialLeer({...actor,organizationId:"otra-org"},hilo)).rejects.toMatchObject({status:404});
    const correccion=await entrada("Ahora son $900 MXN");
    const confirmado=await entrada("Sigue en $800 MXN");
    await call(actor,{...cmd,mensajeOrigenId:confirmado,datos:[{...hecho,evidencia:"Sigue en $800 MXN"}]});
    const atrasado=await call(actor,{...cmd,mensajeOrigenId:correccion,datos:[{...hecho,valor:"$900 MXN",evidencia:"Ahora son $900 MXN"}]});
    expect(atrasado.resultadoNegocio).toBe("sin_cambios");
    const vigente=await comercialLeer(actor,hilo);
    expect(vigente.ecp?.memoria.filter(d=>d.campo==="presupuesto" && d.clase==="hecho_cliente").map(d=>d.valor)).toEqual(["$800 MXN"]);

    const datoFlexible=await entrada("Tengo margen si el alcance lo justifica.");
    const recursos={campo:"flexibilidad",clase:"hecho_cliente",proyecto:"Difusión",
      valor:"Tengo margen si el alcance lo justifica",evidencia:"Tengo margen si el alcance lo justifica"};
    const mixta=await call(actor,{...cmd,mensajeOrigenId:datoFlexible,
      datos:[recursos,{...hecho,proyecto:"Sin evidencia",valor:"$9,000 MXN"}]});
    expect(mixta).toMatchObject({resultadoNegocio:"memoria_actualizada",datos:1,descartados:1});
    const fuenteReciente=await entrada("Hay materiales disponibles");
    await sql`insert into comercial_evento(id,organization_id,actor,action,data)
      select 'ecp-capacidad-'||i,${org},'fixture','memoria',
        jsonb_build_object('conversationId',${hilo}::text,'contactoId',${hilo}::text,
          'mensajeOrigenId',${fuenteReciente}::text,'datos',jsonb_build_array(jsonb_build_object(
            'proyecto','Proyecto '||i,'campo','recursos','clase','hecho_cliente','valor',repeat('insumos ',18))))
      from generate_series(1,130) as i`;
    vi.stubEnv("VOCERO_ECP_MAX_BYTES","32768");
    try {
      const ampliado=await comercialLeer(actor,hilo);
      const memoria=ampliado.ecp?.memoria ?? [];
      expect(memoria.filter(d=>d.campo==="recursos").length).toBeGreaterThan(110);
      expect(memoria.slice(0,2)).toEqual(expect.arrayContaining([
        expect.objectContaining({campo:"presupuesto",proyecto:"Difusión",valor:"$800 MXN",confirmadoEn:expect.any(String)}),
        expect.objectContaining({campo:"flexibilidad",proyecto:"Difusión",valor:recursos.valor}),
      ]));
      expect(JSON.stringify(memoria)).not.toContain("$9,000 MXN");
      expect(Buffer.byteLength(JSON.stringify(memoria),"utf8")).toBeGreaterThan(12288);
      expect(Buffer.byteLength(JSON.stringify(memoria),"utf8")).toBeLessThanOrEqual(32768);
    } finally { vi.unstubAllEnvs(); }

    let avisos=0;
    const cerrar=subscribe(org,e=>{if(e.type==="comercial.consulta")avisos++;});
    const solicitud={action:"consulta_interna",conversationId:hilo,mensajeOrigenId:posterior,
      proyecto:"Difusión",tipo:"disponibilidad",consulta:"¿Puede evaluarse esta campaña?",requestKey:randomUUID()};
    try {
      const alta=await call(actor,solicitud);
      await call(actor,solicitud);
      expect(avisos).toBe(1);
      const consultaId=alta.consultaId;
      const seguimiento={action:"consulta_seguimiento",conversationId:hilo,consultaId};
      const mensajeSeguimiento=await entrada("Sí, avísame por este WhatsApp cuando tengan respuesta sobre difusión.");
      await expect(call(actor,{...seguimiento,mensajeOrigenId:posterior})).rejects.toMatchObject({code:"seguimiento_no_acreditado"});
      await expect(call(actor,{...seguimiento,consultaId:randomUUID(),mensajeOrigenId:mensajeSeguimiento})).rejects.toMatchObject({code:"seguimiento_no_acreditado"});
      await expect(call(actor,{...seguimiento,mensajeOrigenId:await entrada("No me avises por WhatsApp sobre difusión.")})).rejects.toMatchObject({code:"seguimiento_no_acreditado"});
      for(const _ of [0,1]){
        expect(await call(actor,{...seguimiento,mensajeOrigenId:mensajeSeguimiento})).toMatchObject({resultadoNegocio:"seguimiento_registrado",consultaId});
      }
      const [cantidad]=await sql`select count(*)::int as total from comercial_evento where organization_id=${org} and action='consulta_seguimiento' and data->>'consultaId'=${consultaId} and cotizacion_id is null`;
      expect(cantidad?.total).toBe(1);
      expect((await comercialLeer(actor,hilo)).consultas).toEqual([expect.objectContaining({seguimientoSolicitado:true})]);
      const administrar={action:"consulta_resolver",conversationId:hilo,consultaId};
      await expect(comercialLeer({...owner,role:"member"},hilo)).rejects.toMatchObject({status:403});
      expect((await comercialLeer(owner,hilo)).consultas).toEqual([expect.objectContaining({id:consultaId,presupuesto:"$800 MXN",estado:"pendiente"})]);
      await expect(call(actor,{...administrar,estado:"en_revision",revision:0})).rejects.toMatchObject({status:403});
      await call(owner,{...administrar,estado:"en_revision",revision:0});
      const repetida=await call(actor,{...solicitud,mensajeOrigenId:await entrada("Retomo mi consulta de difusión"),requestKey:randomUUID()});
      expect(repetida).toMatchObject({consultaId,estado:"en_revision",resultadoNegocio:"sin_cambios"});
      const ambos=await Promise.allSettled([
        call(owner,{...administrar,estado:"requiere_informacion",revision:1,respuesta:"¿Qué canal te interesa?"}),
        call(owner,{...administrar,estado:"requiere_informacion",revision:1,respuesta:"¿Qué canal te interesa?"}),
      ]);
      expect(ambos.filter(x=>x.status==="fulfilled")).toHaveLength(1);
      expect((await comercialLeer({...actor},hilo)).consultas).toEqual([expect.objectContaining({proyecto:"Difusión",estado:"requiere_informacion"})]);
      const respuesta="Podemos evaluar el alcance de la campaña. " + "Información aprobada. ".repeat(166).trim();
      await expect(call(owner,{...administrar,estado:"resuelta",revision:2,respuesta:respuesta+"x".repeat(3800)})).rejects.toThrow();
      await call(owner,{...administrar,estado:"resuelta",revision:2,respuesta});
      expect(await call(actor,solicitud)).toMatchObject({consultaId,estado:"resuelta",resultadoNegocio:"sin_cambios"});
      const lista=(await comercialLeer({...actor},hilo)).consultas;
      expect(lista).toEqual([expect.objectContaining({proyecto:"Difusión",estado:"resuelta",respuesta})]);
      expect(lista?.[0]).not.toHaveProperty("responsable");
      vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
      vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
      try {
        await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
          values('cred-resolucion',${org},'cuenta-sintetica','x','x','x','x','x','x',true)`;
        await sql`update conversation set channel='whatsapp',channel_thread_ref='consulta-sintetica',
          last_inbound_at=clock_timestamp(),ai_enabled=true where organization_id=${org} and id=${hilo}`;
        await prepararAvisosResolucion();
        expect((await comercialLeer(owner,hilo)).consultas).toEqual([expect.objectContaining({
          estado:"resuelta",motivoAviso:"permiso_aviso_revocado",
        })]);
        await call(actor,{...seguimiento,mensajeOrigenId:await entrada("Sí, avísame por WhatsApp cuando tengan respuesta sobre difusión.")});
        await Promise.all([prepararAvisosResolucion(),prepararAvisosResolucion()]);
        const avisosResolucion=await sql`select id,request_key as "requestKey",account_ref as "accountRef",thread_ref as "threadRef"
          from zernio_whatsapp_outbox where organization_id=${org} and conversation_id=${hilo}
          and request_key like 'comercial-resolucion:%'`;
        expect(avisosResolucion).toHaveLength(1);
        const [avisoResolucion]=avisosResolucion;
        if (!avisoResolucion) throw new Error("El aviso de resolución no se encoló");
        const job={id:avisoResolucion.id,requestKey:avisoResolucion.requestKey,
          accountRef:avisoResolucion.accountRef,threadRef:avisoResolucion.threadRef,
          organizationId:org,conversationId:hilo};
        expect(await motivoBloqueoResolucion(job)).toBeNull();
        vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","false");
        expect(await motivoBloqueoResolucion(job)).toBe("emisor_desactivado");
        vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
        await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours'
          where organization_id=${org} and id=${hilo}`;
        expect(await motivoBloqueoResolucion(job)).toBe("ventana_cerrada_sin_plantilla");
        await sql`update conversation set last_inbound_at=clock_timestamp() where organization_id=${org} and id=${hilo}`;
        await barrerEnviosWhatsAppZernio();
        await barrerEnviosWhatsAppZernio();
        expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.filter(([envio])=>envio.idempotencyKey===job.requestKey)).toHaveLength(1);
        await applyStatusUpdate(org,{id:"wamid-aviso-sintetico",status:"delivered",timestamp:String(Math.floor(Date.now()/1000))});
        expect((await comercialLeer(owner,hilo)).consultas).toEqual([expect.objectContaining({
          estado:"comunicada",estadoAviso:"delivered",
        })]);
        await sql`delete from zernio_whatsapp_credentials where id='cred-resolucion'`;
      } finally {
        vi.unstubAllEnvs();
      }
      await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind,ai_generated,status)
        values(${randomUUID()},${org},${hilo},'out',${'Sobre «Difusión»: '+respuesta},'commercial',true,'sent')`;
      const despues=await comercialLeer(owner,hilo);
      expect(despues.consultas).toEqual([expect.objectContaining({estado:"comunicada",responsable:"Operador"})]);
      expect(despues.cotizaciones).toHaveLength(0);
      expect(despues.pedidos).toHaveLength(0);
      expect(avisos).toBe(4);
      const preparar={action:"preparar",conversationId:hilo,consultaId,
        mensajeOrigenId:await entrada("Ahora quiero cotizar el alcance acordado para difusión"),
        propuesta:{conceptos:[{productoId:"estandar",cantidad:1}]}};
      await expect(call(actor,{...preparar,proyecto:"Otra campaña"})).rejects.toMatchObject({code:"alcance_de_otro_proyecto"});
      const cotizada=await call(actor,{...preparar,proyecto:"Difusión"});
      expect(cotizada).toMatchObject({estado:"pendiente",snapshot:{requiereAprobacion:true}});
      await call(owner,{action:"decidir",conversationId:hilo,cotizacionId:cotizada.cotizacionId,version:1,
        decision:"aprobar",motivo:"Confirmación del alcance sintético"});
      expect((await comercialLeer(owner,hilo)).consultas).toEqual([expect.objectContaining({precioAutorizado:true})]);
      const inventario={action:"consulta_interna",conversationId:hilo,proyecto:"Taller central",tipo:"alcance"};
      const inicial=await call(actor,{...inventario,mensajeOrigenId:await entrada("Quiero integrar el inventario de refacciones"),consulta:"Evaluar integración de inventario de refacciones. Hoy anota citas manualmente y recibe solicitudes por WhatsApp, falta evaluar compatibilidad y una propuesta independiente."});
      const reformulada=await call(actor,{...inventario,mensajeOrigenId:await entrada("Confirma la integración del inventario. Usamos Microsip."),consulta:"Confirmar la integración del inventario de refacciones con Microsip: identificar requisitos técnicos y modalidades disponibles, sin iniciar cotización."});
      expect(reformulada).toMatchObject({consultaId:inicial.consultaId,resultadoNegocio:"sin_cambios"});
      const ampliaciones=await sql`select id from comercial_evento where organization_id=${org} and action='consulta_contexto' and data->>'consultaId'=${inicial.consultaId}`;
      expect(ampliaciones).toHaveLength(1);
      const cambio={...inventario,consultaId:inicial.consultaId,
        mensajeOrigenId:await entrada("Agreguen que operamos desde dos sucursales."),
        consulta:"Evaluar operación en dos sucursales como parte de la solicitud vigente."};
      await expect(call(actor,{...cambio,proyecto:"Otro proyecto"})).rejects.toMatchObject({code:"consulta_no_ampliable"});
      expect(await call(actor,cambio)).toMatchObject({consultaId:inicial.consultaId,resultadoNegocio:"consulta_ampliada"});
      expect(await call(actor,cambio)).toMatchObject({consultaId:inicial.consultaId,resultadoNegocio:"sin_cambios"});
      expect((await comercialLeer(owner,hilo)).consultas).toContainEqual(expect.objectContaining({
        id:inicial.consultaId,ampliaciones:expect.arrayContaining([cambio.consulta]),
      }));
      const distinta=await call(actor,{...inventario,mensajeOrigenId:await entrada("¿Pueden abrir una tienda de bicicletas?"),consulta:"Evaluar tienda de bicicletas."});
      expect(distinta.consultaId).not.toBe(inicial.consultaId);
      const alcance={...inventario,consultaId:distinta.consultaId};
      const conPermiso=await call(actor,{...alcance,
        mensajeOrigenId:await entrada("Agreguen entrega local. Les autorizo avisarme por WhatsApp cuando esté la respuesta."),
        consulta:"Evaluar tienda de bicicletas con entrega local."});
      expect(conPermiso).toMatchObject({consultaId:distinta.consultaId,
        resultadoNegocio:"consulta_ampliada",seguimientoSolicitado:true});

      const sinCoincidencia=await call(actor,{...inventario,consultaId:inicial.consultaId,
        mensajeOrigenId:await entrada("Incluyan la sincronización. Cuando tengan noticias, me escriben por WhatsApp."),
        consulta:"Evaluar también sincronización de inventario."});
      expect(sinCoincidencia).toMatchObject({consultaId:inicial.consultaId,resultadoNegocio:"consulta_ampliada"});
      expect(sinCoincidencia).not.toHaveProperty("seguimientoSolicitado");
      const frase="Si necesitan confirmarlo con alguien, autorizo que me avisen por este WhatsApp";
      const asunto="podrían conectarlo a nuestro inventario";
      const turno=`Quisiera saber si ${asunto}. Por ahora solo estoy evaluando. ${frase}.`;
      const evidencia={canal:"whatsapp",asunto,autorizacion:frase};
      const ampliar={...inventario,consultaId:inicial.consultaId,
        consulta:"Validar integración de inventario con la sincronización analizada."};
      const negar=await call(actor,{...ampliar,consulta:"Validar otra modalidad de inventario.",
        avisoResolucion:evidencia,mensajeOrigenId:await entrada(turno+" No me avisen después.")});
      expect(negar).toMatchObject({resultadoNegocio:"consulta_ampliada",avisoResultado:"no_acreditado"});
      expect(negar).not.toHaveProperty("seguimientoSolicitado");
      const cruce=await call(actor,{...alcance,consulta:"Evaluar bicicletas y entrega local.",
        avisoResolucion:evidencia,mensajeOrigenId:await entrada(turno)});
      expect(cruce).toMatchObject({avisoResultado:"no_acreditado"});
      const inventada=await call(actor,{...ampliar,consulta:"Validar datos de inventario.",
        avisoResolucion:evidencia,mensajeOrigenId:await entrada(`Quisiera saber si ${asunto}.`)});
      expect(inventada).toMatchObject({avisoResultado:"no_acreditado"});
      const confirmada={...ampliar,requestKey:randomUUID(),avisoResolucion:evidencia,mensajeOrigenId:await entrada(turno)};
      expect(await call(actor,confirmada)).toMatchObject({consultaId:inicial.consultaId,
        resultadoNegocio:"consulta_ampliada",avisoResultado:"registrado",seguimientoSolicitado:true});
      expect(await call(actor,confirmada)).toMatchObject({reintento:true,avisoResultado:"registrado"});
      const permisos=await sql`select id from comercial_evento where organization_id=${org}
        and action='consulta_seguimiento' and data->>'mensajeOrigenId'=${confirmada.mensajeOrigenId}`;
      expect(permisos).toHaveLength(1);
      const permisoSelectivo="Si necesitan confirmarlo con alguien, autorizo que me avisen sobre el inventario por este WhatsApp";
      const fraseCompleta=`¿${asunto}?`;
      const selectivo=await call(actor,{...ampliar,consulta:"Validar integración de inventario de dos almacenes.",
        asuntoConsulta:fraseCompleta,avisoResolucion:{...evidencia,asunto:fraseCompleta,autorizacion:permisoSelectivo},
        mensajeOrigenId:await entrada(`${fraseCompleta} Por ahora solo estoy evaluando. ${permisoSelectivo}. No me avisen por WhatsApp sobre la fotografía.`)});
      expect(selectivo).toMatchObject({consultaId:inicial.consultaId,avisoResultado:"registrado",seguimientoSolicitado:true});
      const avisoEstructurado={action:"consulta_seguimiento",conversationId:hilo,consultaId:inicial.consultaId,
        avisoResolucion:evidencia,mensajeOrigenId:await entrada(turno)};
      await expect(call(actor,{...avisoEstructurado,consultaId:distinta.consultaId})).rejects.toMatchObject({code:"seguimiento_no_acreditado"});
      expect(await call(actor,avisoEstructurado)).toMatchObject({consultaId:inicial.consultaId,resultadoNegocio:"seguimiento_registrado"});
      const previa=await comercialLeer(owner,hilo);
      const preview={action:"comparar_alternativas",conversationId:hilo,alternativas:[
        {conceptos:[{productoId:"estandar",cantidad:1}]},
        {conceptos:[{productoId:"no-publicado",cantidad:1}]},
      ]};
      await expect(call({...actor,conversationId:"otro-hilo"},preview)).rejects.toMatchObject({code:"sin_permiso"});
      const alternativas=await call(actor,preview);
      expect(alternativas).toMatchObject({resultadoNegocio:"alternativas_evaluadas",alternativas:[
        {conceptos:[{producto:"estandar",cantidad:1}]},{estado:"no_combinable",motivo:"producto_no_disponible"},
      ]});
      const trasComparar=await comercialLeer(owner,hilo);
      expect(trasComparar.cotizaciones).toHaveLength(previa.cotizaciones.length);
      expect(trasComparar.consultas).toHaveLength(previa.consultas!.length);
      const avisoInventario={action:"consulta_seguimiento",conversationId:hilo,consultaId:inicial.consultaId,
        mensajeOrigenId:await entrada("Sí, avísame por este WhatsApp cuando tengan respuesta sobre la integración de inventario.")};
      await expect(call(actor,{...avisoInventario,consultaId:distinta.consultaId})).rejects.toMatchObject({code:"seguimiento_no_acreditado"});
      expect(await call(actor,avisoInventario)).toMatchObject({consultaId:inicial.consultaId,resultadoNegocio:"seguimiento_registrado"});
      expect((await comercialLeer(actor,hilo)).consultas).toEqual(expect.arrayContaining([
        expect.objectContaining({id:inicial.consultaId,objeto:expect.arrayContaining(["integracion","inventario"]),seguimientoSolicitado:true}),
        expect.objectContaining({id:distinta.consultaId,seguimientoSolicitado:true}),
      ]));
      const mismoMensaje=await entrada("Quiero revisar publicidad local. ¿Pueden revisar capacitación de empleados?");
      const paralelo={...inventario,mensajeOrigenId:mismoMensaje};
      const publicidad=await call(actor,{...paralelo,asuntoConsulta:"revisar publicidad local",consulta:"Evaluar publicidad local"});
      const capacitacion=await call(actor,{...paralelo,asuntoConsulta:"revisar capacitación de empleados",consulta:"Evaluar capacitación de empleados"});
      expect(publicidad.consultaId).not.toBe(capacitacion.consultaId);
      await expect(call(actor,{...paralelo,asuntoConsulta:"revisar publicidad local",consulta:"Evaluar publicidad nacional"}))
        .rejects.toMatchObject({code:"mensaje_origen_reutilizado"});
    } finally { cerrar(); }
  });

  it("LUK-AS02 conserva dos proyectos, trata HTTP 200 sin cambios y aísla la consulta administrativa", async () => {
    const org = owner.organizationId;
    const id = "luk-as02";
    const actor: Actor = {...bot, conversationId:id};
    await sql`insert into contact(id,organization_id,wa_identity,name) values(${id},${org},${id},'Sintético')`;
    await sql`insert into conversation(id,organization_id,contact_id,is_test) values(${id},${org},${id},false)`;
    const entrada = async (text: string) => {
      const mensaje = randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
        values(${mensaje},${org},${id},'in',${text},'commercial')`;
      return mensaje;
    };
    const linea = {productoId:"estandar",cantidad:1};
    const anterior = await call(actor,{action:"preparar",conversationId:id,mensajeOrigenId:await entrada("Quiero cotizar el portal de biblioteca"),proyecto:"Biblioteca",propuesta:{conceptos:[linea]}});
    expect(anterior).toMatchObject({resultadoNegocio:"cotizacion_creada",version:1});
    const soloConsulta = await entrada("Confirma con tu equipo si pueden evaluar la integración de inventario del taller. Solo necesito esa consulta, sin cotizar todavía.");
    await expect(call(actor,{action:"preparar",conversationId:id,mensajeOrigenId:soloConsulta,nuevaNegociacion:true,
      proyecto:"Inventario",propuesta:{conceptos:[],pendientes:[{descripcion:"Evaluar inventario",solicitud:"Integración"}]}}))
      .rejects.toMatchObject({code:"cotizacion_no_solicitada"});
    const lecturaSinCotizar = await comercialLeer(actor,id);
    expect(lecturaSinCotizar.cotizaciones).toHaveLength(1);
    expect(lecturaSinCotizar.cotizaciones[0]?.id).toBe(anterior.cotizacionId);
    const evaluacion = await entrada("Necesito una evaluación de la automatización. Sin generar una cotización formal. Autorizo que comuniquen la resolución por WhatsApp.");
    const automatizacion = {conversationId:id,mensajeOrigenId:evaluacion,proyecto:"Automatización"};
    await expect(call(actor,{action:"preparar",...automatizacion,nuevaNegociacion:true,propuesta:{conceptos:[linea]}}))
      .rejects.toMatchObject({code:"cotizacion_no_solicitada"});
    const interna=await call(actor,{action:"consulta_interna",...automatizacion,tipo:"disponibilidad",consulta:"Evaluar disponibilidad de automatización"});
    expect(interna).toMatchObject({resultadoNegocio:"consulta_registrada",seguimientoSolicitado:true});
    const [permiso]=await sql`select count(*)::int as total from comercial_evento where organization_id=${org}
      and action='consulta_seguimiento' and data->>'consultaId'=${interna.consultaId} and data->>'mensajeOrigenId'=${evaluacion}`;
    expect(permiso?.total).toBe(1);
    const permisoNuevo=await entrada("Confirma la disponibilidad de automatización. Autorizo que comuniquen la resolución por WhatsApp.");
    const recuperar={action:"consulta_interna",...automatizacion,mensajeOrigenId:permisoNuevo,
      tipo:"disponibilidad",consulta:"Evaluar disponibilidad de automatización"};
    const recuperadas=await Promise.all([call(actor,recuperar),call(actor,recuperar)]);
    for(const recuperada of recuperadas) expect(recuperada).toMatchObject({
      consultaId:interna.consultaId,resultadoNegocio:"sin_cambios",seguimientoSolicitado:true,
    });
    const permisosNuevos=await sql`select data from comercial_evento where organization_id=${org}
      and action='consulta_seguimiento' and data->>'mensajeOrigenId'=${permisoNuevo}`;
    expect(permisosNuevos).toHaveLength(1);
    expect(permisosNuevos[0]?.data).toMatchObject({consultaId:interna.consultaId});
    const soloPrecio=await entrada("Quiero saber si ofrecen automatización y cuánto cuesta.");
    await expect(call(actor,{action:"preparar",...automatizacion,mensajeOrigenId:soloPrecio,nuevaNegociacion:true,
      propuesta:{conceptos:[linea]}})).rejects.toMatchObject({code:"falta_solicitud_comercial"});
    const solicitud = await entrada("Quiero cotizar publicidad para un negocio de perfumes");
    const propuesta = {conceptos:[],pendientes:[{descripcion:"Publicidad",solicitud:"Perfumes"}]};
    await expect(call(actor,{action:"preparar",conversationId:id,mensajeOrigenId:solicitud,propuesta})).rejects.toMatchObject({code:"seleccionar_negociacion"});
    await expect(call(actor,{action:"preparar",conversationId:id,mensajeOrigenId:solicitud,cotizacionId:anterior.cotizacionId,
      version:1,actualizarAlcance:true,proyecto:"Perfumes",propuesta})).rejects.toMatchObject({code:"alcance_de_otro_proyecto"});
    const consulta = await call(actor,{action:"consulta_interna",conversationId:id,mensajeOrigenId:solicitud,
      proyecto:"Perfumes",tipo:"disponibilidad",consulta:"Confirmar servicio de difusión"});
    expect(consulta).toMatchObject({resultadoNegocio:"consulta_registrada"});
    const reinicio = await comercialLeer({...actor},id);
    expect(reinicio).toMatchObject({negociacionActiva:null,consultaActiva:{proyecto:"Perfumes",estado:"pendiente"}});
    expect(reinicio.cotizaciones).toHaveLength(1);
    const consentimiento = await entrada("Sí, avísame por este WhatsApp cuando aprueben la publicidad");
    await expect(call(actor,{action:"solicitar_aprobacion",conversationId:id,cotizacionId:anterior.cotizacionId,version:1,
      mensajeAvisoId:consentimiento})).rejects.toMatchObject({code:"consentimiento_de_otra_negociacion"});
    await expect(call(actor,{action:"consulta_resolver",conversationId:id,consultaId:consulta.consultaId,respuesta:"Revisada"})).rejects.toMatchObject({code:"sin_permiso"});
    await call(owner,{action:"consulta_resolver",conversationId:id,consultaId:consulta.consultaId,respuesta:"Disponibilidad por confirmar"});
    expect(await comercialLeer({...actor},id)).toMatchObject({consultaActiva:{estado:"resuelta",respuesta:"Disponibilidad por confirmar"}});
    const nuevaEntrada = await entrada("Quiero cotizar el portal de la asociación deportiva");
    const nuevo = {action:"preparar",conversationId:id,mensajeOrigenId:nuevaEntrada,nuevaNegociacion:true,
      proyecto:"Asociación deportiva",propuesta:{conceptos:[linea]}};
    const segunda = await call(actor,nuevo);
    expect(segunda).toMatchObject({resultadoNegocio:"cotizacion_creada",version:1});
    expect(segunda.cotizacionId).not.toBe(anterior.cotizacionId);
    expect(await call(actor,nuevo)).toMatchObject({resultadoNegocio:"sin_cambios",cotizacionId:segunda.cotizacionId});
    const cambios = await entrada("Quiero ampliar el portal de la biblioteca");
    const revision = await call(actor,{action:"preparar",conversationId:id,mensajeOrigenId:cambios,actualizarAlcance:true,
      cotizacionId:anterior.cotizacionId,version:1,proyecto:"Biblioteca",propuesta:{conceptos:[{...linea,cantidad:2}]}});
    expect(revision).toMatchObject({resultadoNegocio:"revision_creada",cotizacionId:anterior.cotizacionId,version:2});
    expect(await comercialLeer({...actor},id,String(segunda.cotizacionId))).toMatchObject({resultadoNegocio:"consulta_recuperada",
      cotizaciones:[expect.objectContaining({proyecto:"Asociación deportiva",version:1})]});
    expect(await sql`select version from comercial_version where cotizacion_id=${String(anterior.cotizacionId)} order by version`).toEqual([{version:1},{version:2}]);
  });

  it("MOTO-01 política de revisión conserva el menú estándar, exige resolver excepciones y protege inclusiones", async () => {
    const historica = await preparar();
    const menu = {...producto,id:"menu",nombre:"Menú sintético",unico:129000,
      ficha:{familia:"presencia_digital" as const,incluyeIds:["extra-12"]}};
    await call(owner,{action:"catalogo",producto:{...producto,id:"extra-12",tipo:"extra",unico:0,compatibles:["menu"]}});
    await call(owner,{action:"catalogo",producto:{...producto,id:"extra-menu-prueba",tipo:"extra",unico:39000,compatibles:["menu"]}});
    await call(owner,{action:"ficha_borrador",producto:{...menu,precioEstado:"orientativo"}});
    await call(owner,{action:"ficha_borrador",producto:menu});
    await call(owner,{action:"ficha_publicar",productoId:"menu",revision:2});
    const respuesta = await botGet(new Request("http://localhost/api/bot/comercial?conversationId=conv",
      {headers:{"x-api-key":process.env.BOT_API_KEY!}}));
    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toMatchObject({modalidadesComerciales:true,productos:expect.arrayContaining([expect.objectContaining({
      id:"menu",unico:129000,ficha:expect.objectContaining({version:2,politicaRevision:"alta_estandar_confirmada"})
    })])});

    const alta = {productoId:"menu",cantidad:1,modalidad:"alta_estandar"};
    const crear = (actor: Actor, propuesta: Record<string,unknown>) => call(actor,{
      action:"preparar",conversationId:"conv",propuesta,
    }) as ReturnType<typeof preparar>;
    expect(await crear(owner,{conceptos:[alta]})).toMatchObject({estado:"aprobada",snapshot:{unico:129000}});
    expect(await crear(bot,{conceptos:[alta]})).toMatchObject({estado:"pendiente",snapshot:{unico:129000}});
    const omitida = await crear(bot,{conceptos:[{productoId:"menu",cantidad:1}]});
    expect(omitida).toMatchObject({estado:"pendiente",snapshot:{unico:null,mensual:null}});
    await expect(call(owner,{action:"decidir",conversationId:"conv",cotizacionId:omitida.cotizacionId,
      version:1,decision:"aprobar",motivo:"Validación de importe pendiente"})).rejects.toMatchObject({code:"importe_pendiente"});
    expect(await crear(owner,{conceptos:[{...alta,modalidad:"renovacion"}],importeUnico:69000,importeMensual:0}))
      .toMatchObject({estado:"pendiente",snapshot:{unico:69000,mensual:0}});
    expect(await crear(owner,{conceptos:[{...alta,modalidad:"dominio_propio"}]}))
      .toMatchObject({estado:"pendiente",snapshot:{unico:null}});
    await call(owner,{action:"ficha_borrador",producto:{...menu,id:"web",unico:149900,
      ficha:{...menu.ficha,politicaRevision:"obligatoria"}}});
    await call(owner,{action:"ficha_publicar",productoId:"web",revision:1});
    expect(await crear(owner,{conceptos:[{...alta,productoId:"web"}]}))
      .toMatchObject({estado:"pendiente",snapshot:{unico:149900}});
    expect(await crear(owner,{conceptos:[{...alta,productoId:"web",modalidad:"dominio_propio"}],importeUnico:134900,importeMensual:0}))
      .toMatchObject({estado:"pendiente",snapshot:{unico:134900,mensual:0}});
    expect(await crear(owner,{conceptos:[alta],especial:"Excepción de alcance"}))
      .toMatchObject({estado:"pendiente"});
    expect(await crear(owner,{conceptos:[alta],condiciones:"Condiciones fuera del paquete"}))
      .toMatchObject({estado:"pendiente"});
    expect(await crear(owner,{conceptos:[alta,{productoId:"extra-menu-prueba",cantidad:1,baseId:"menu"}]}))
      .toMatchObject({estado:"pendiente",snapshot:{unico:168000}});
    await expect(crear(owner,{conceptos:[alta,{productoId:"extra-12",cantidad:1,baseId:"menu"}]}))
      .rejects.toMatchObject({code:"prestacion_ya_incluida"});
    const vigente = await comercialLeer(owner,"conv",historica.cotizacionId);
    expect(vigente.cotizaciones[0]).toMatchObject({estado:historica.estado,version:1,snapshot:{unico:historica.snapshot.unico}});
  });
  it("MOTO-01 consulta solo versiones históricas aprobadas del contacto y conversación", async () => {
    const q = await preparar({conceptos:[{productoId:"estandar",cantidad:1}],especial:"Integración de almacén"});
    const ref={conversationId:"conv",cotizacionId:q.cotizacionId};
    const propuesta={conceptos:[{productoId:"estandar",cantidad:2}]};
    await call(owner,{action:"decidir",...ref,version:1,decision:"aprobar",motivo:"Primera propuesta autorizada"});
    await call(owner,{action:"revisar",...ref,version:1,propuesta});
    await call(owner,{action:"decidir",...ref,version:2,decision:"aprobar",motivo:"Segunda revisión autorizada"});
    await call(owner,{action:"revisar",...ref,version:2,propuesta:{...propuesta,especial:"Revisión aún privada"}});
    await call(owner,{action:"revisar",...ref,version:3,propuesta:{...propuesta,especial:"Revisión vigente"}});
    const leer=async(version:number,conversationId="conv")=>botGet(new Request(
      `http://localhost/api/bot/comercial?conversationId=${conversationId}&cotizacionId=${q.cotizacionId}&version=${version}`,
      {headers:{"x-api-key":process.env.BOT_API_KEY!}},
    ));
    for(const version of [1,2]){
      const respuesta=await leer(version);
      expect(respuesta.status).toBe(200);
      expect(await respuesta.json()).toMatchObject({versionHistorica:{version,folio:q.cotizacionId.slice(0,6)}});
    }
    expect((await leer(3)).status).toBe(404);
    expect((await leer(1,"segundo")).status).toBe(404);
    expect((await leer(1,"ajeno")).status).toBe(404);
    const vigente=await comercialLeer(bot,"conv",q.cotizacionId);
    expect(vigente.cotizaciones[0]).toMatchObject({version:4,estado:"pendiente"});
    expect(vigente.pedidos).toHaveLength(0);
    await sql`insert into contact(id,organization_id,wa_identity,name) values('moto-reasignado',${owner.organizationId},'moto-reasignado','Contacto sintético nuevo')`;
    await sql`update conversation set contact_id='moto-reasignado' where id='conv'`;
    try {
      await expect(comercialLeer(bot,"conv",q.cotizacionId)).rejects.toMatchObject({code:"no_encontrada"});
      expect((await leer(1)).status).toBe(404);
    } finally { await sql`update conversation set contact_id='contacto' where id='conv'`; }
  });
  it('Diagnóstico focalizado INC-01 limita la activación y no habilita avisos', async () => {
    const cotizacionId = '7cca677e-38ab-4395-8386-6df9435c0da2';
    const conversationId = 'cv_23blpiykaljo7xnuwywg';
    const org = 'org_cp8uoa1ukrhkgtv5kix0';
    const actor = { ...bot, organizationId:org, conversationId };
    const contacto = 'ct_1nldr78yp983ivg9x7jt';
    await sql`insert into organization(id,name) values(${org},'Piloto sintético')`;
    await sql`insert into contact(id,organization_id,wa_identity,name) values(${contacto},${org},${contacto},'Sintético')`;
    await sql`insert into conversation(id,organization_id,contact_id) values(${conversationId},${org},${contacto})`;
    await call(owner,{action:'catalogo',producto:{...producto,id:'web-piloto',nombre:'Página web'}});
    const base = await preparar({conceptos:[{productoId:'web-piloto',cantidad:1}]});
    await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado)
      values(${cotizacionId},${org},${conversationId},${contacto},1,'pendiente')`;
    await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot)
      select ${randomUUID()},${org},${cotizacionId},1,snapshot from comercial_version where cotizacion_id=${base.cotizacionId} and version=1`;
    const texto = 'Este mensaje sintético solo se acredita en el experimento.';
    const mensaje = async (contenido: string, canal = true) => {
      const id = randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text,wa_message_id)
        values(${id},${org},${conversationId},'in',${contenido},${canal ? 'wamid.'+id : null})`;
      return id;
    };
    const cmd = {action:'solicitar_aprobacion',conversationId,cotizacionId,version:1};
    const intentar = (mensajeAvisoId: string, cambios: Record<string,unknown> = {}) => call(actor,{...cmd,mensajeAvisoId,...cambios});
    const rechazado = (promesa: Promise<unknown>) => expect(promesa).rejects.toMatchObject({code:'consentimiento_no_acreditado'});
    try {
      const id = await mensaje(texto);
      vi.stubEnv('INC01_DIAGNOSTICO_ACTIVO','false');
      await rechazado(intentar(id));
      vi.stubEnv('INC01_DIAGNOSTICO_ACTIVO','true');
      await expect(call({...actor,organizationId:'otra-org'},{...cmd,mensajeAvisoId:id})).rejects.toMatchObject({code:'conversacion_no_disponible'});
      await sql`insert into contact(id,organization_id,wa_identity,name) values('diagnostico-ajeno',${org},'diagnostico-ajeno','Sintético')`;
      await sql`update conversation set contact_id='diagnostico-ajeno' where id=${conversationId}`;
      await rechazado(intentar(id));
      await sql`update conversation set contact_id=${contacto} where id=${conversationId}`;
      await expect(intentar(id,{version:2})).rejects.toMatchObject({code:'version_desactualizada'});
      await expect(intentar(id,{cotizacionId:base.cotizacionId})).rejects.toMatchObject({code:'no_encontrada'});
      await expect(call(bot,{...cmd,mensajeAvisoId:id})).rejects.toMatchObject({code:'sin_permiso'});
      await rechazado(intentar(await mensaje(texto,false)));
      const requestKey = randomUUID();
      const recibos = await Promise.all([intentar(id,{requestKey}),intentar(id,{requestKey}),intentar(id)]);
      expect(recibos[0]).toMatchObject({consentimiento:{registrado:false},diagnosticoInc01:true});
      expect(recibos[1]).toEqual(recibos[0]);
      expect(recibos[2]).toEqual(recibos[0]);
      const otroId = await mensaje('Segundo mensaje sintético, sin frase acordada.');
      const segundo = await intentar(otroId);
      expect(segundo).toMatchObject({consentimiento:{registrado:false},diagnosticoInc01:true});
      expect(segundo.eventoId).not.toBe(recibos[0]!.eventoId);
      vi.stubEnv('INC01_DIAGNOSTICO_ACTIVO','false');
      await rechazado(intentar(id));
      await expect(intentar(id,{requestKey})).resolves.toMatchObject({consentimiento:{registrado:false}});
      const estado = await comercialLeer({...owner,organizationId:org},conversationId,cotizacionId);
      expect(estado.cotizaciones[0]).toMatchObject({estado:'pendiente',consentimiento:{registrado:false}});
      expect(estado.pedidos).toHaveLength(0);
      expect(estado.eventos).toHaveLength(2);
      expect(estado.eventos.map(e=>e.data.mensajeAvisoId)).toEqual(expect.arrayContaining([id,otroId]));
      expect(estado.eventos.find(e=>e.id===recibos[0]!.eventoId)).toMatchObject({action:'diagnostico_consentimiento_inc01',data:{version:1,mensajeAvisoId:id,
        diagnosticoInc01:{aplicado:true,resultadoNormal:'consentimiento_no_acreditado',motivoNormal:'solicitud_previa_no_vigente',consentimientoRegistrado:true,
          origenHash:createHash('sha256').update(`${conversationId}:${id}`).digest('hex')}}});
      const admin = {...owner,organizationId:org};
      await rechazado(call(admin,{...cmd,mensajeAvisoId:id,eventoDiagnosticoId:recibos[0]!.eventoId}));
      const natural = await mensaje('Lukas, quiero que me avises por este WhatsApp cuando aprueben la cotización de la página web que hicimos. ¿Puedes registrar mi autorización?');
      // Representa la fila histórica emitida antes del reconocimiento ordinario.
      const anterior = String(recibos[0]!.eventoId);
      const evidencia = randomUUID();
      const hash = createHash('sha256').update(conversationId + ':' + natural).digest('hex');
      await sql`insert into comercial_evento(id,organization_id,cotizacion_id,actor,action,data)
        select ${evidencia},organization_id,cotizacion_id,actor,action,
          jsonb_set(jsonb_set(data,'{mensajeAvisoId}',to_jsonb(${natural}::text)),'{diagnosticoInc01,origenHash}',to_jsonb(${hash}::text))
        from comercial_evento where id=${anterior}`;
      const recuperar = {...cmd,mensajeAvisoId:natural,eventoDiagnosticoId:evidencia};
      await expect(call(actor,recuperar)).rejects.toMatchObject({code:'sin_permiso'});
      await expect(call(admin,{...recuperar,mensajeAvisoId:id})).rejects.toMatchObject({code:'evidencia_diagnostica_invalida'});
      for(const resultado of await Promise.all([call(admin,recuperar),call(admin,recuperar)])) {
        expect(resultado).toMatchObject({estado:'pendiente',consentimiento:{registrado:true}});
      }
      const final = await comercialLeer(admin,conversationId,cotizacionId);
      expect(final.eventos.filter(e=>e.action==='solicitar_aprobacion')).toMatchObject([
        {data:{mensajeAvisoId:natural,eventoDiagnosticoId:evidencia,version:1}},
      ]);
      expect(final.eventos.some(e=>e.action==='aviso_aprobacion')).toBe(false);
      expect(final.pedidos).toHaveLength(0);
    } finally { vi.unstubAllEnvs(); }
  });
  it('INC-01 resuelve la propuesta de aviso y persiste un solo consentimiento por versión', async () => {
    const anterior = await preparar();
    const actual = await preparar();
    const mensaje = async (text: string, direction = 'in') => {
      const id = randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text)
        values(${id},${owner.organizationId},'conv',${direction},${text})`;
      return id;
    };
    const aviso = (cotizacionId: string, mensajeAvisoId?: string, requestKey = randomUUID()) =>
      call(bot, { action: 'solicitar_aprobacion', conversationId: 'conv', cotizacionId, version: 1, mensajeAvisoId, requestKey });

    const ambiguo = await mensaje('Cuando aprueben mi propuesta, mándame un WhatsApp.');
    await expect(aviso(actual.cotizacionId, ambiguo)).rejects.toMatchObject({ code: 'seleccionar_negociacion' });
    const homonimas = await mensaje('Quiero que me avises por WhatsApp cuando aprueben la cotización del servicio sintético.');
    await expect(aviso(actual.cotizacionId, homonimas)).rejects.toMatchObject({ code: 'seleccionar_negociacion' });
    for (const texto of ['Claro', 'No me avises cuando aprueben la propuesta actual',
      'Avísame cuando aprueben la propuesta actual si mantienen el precio']) {
      await expect(aviso(actual.cotizacionId, await mensaje(texto))).rejects.toMatchObject({ code: 'consentimiento_no_acreditado' });
    }

    const vigente = await mensaje('Cuando aprueben la propuesta actual, mándame un WhatsApp.');
    await expect(aviso(anterior.cotizacionId, vigente)).rejects.toMatchObject({ code: 'seleccionar_negociacion' });
    const requestKey = randomUUID();
    const permisos = await Promise.all([aviso(actual.cotizacionId, vigente, requestKey), aviso(actual.cotizacionId, vigente, requestKey), aviso(actual.cotizacionId, vigente)]);
    for (const permiso of permisos) expect(permiso).toMatchObject({ consentimiento: { registrado: true } });
    const permisosActual = await sql`select data->>'mensajeAvisoId' as mensaje from comercial_evento
      where cotizacion_id=${actual.cotizacionId} and action='solicitar_aprobacion' and data->>'mensajeAvisoId' is not null`;
    expect(permisosActual).toEqual([{ mensaje: vigente }]);

    const prefijo = anterior.cotizacionId.slice(0, 8);
    const versionErronea = await mensaje(`Autorizo que me avises por este WhatsApp cuando se apruebe mi cotización ${prefijo}, versión 2.`);
    await expect(aviso(anterior.cotizacionId, versionErronea)).rejects.toMatchObject({ code: 'consentimiento_no_acreditado' });
    const explicita = await mensaje(`Autorizo que me avises por este WhatsApp cuando se apruebe mi cotización ${prefijo}, versión 1.`);
    await expect(aviso(anterior.cotizacionId, explicita)).resolves.toMatchObject({ consentimiento: { registrado: true } });

    const tercera = await preparar();
    await mensaje('También estoy viendo otro proyecto, por ahora solo quiero información.');
    const proyectoSinCotizar = await mensaje('Avísame cuando aprueben la propuesta actual.');
    await expect(aviso(tercera.cotizacionId, proyectoSinCotizar)).rejects.toMatchObject({ code: 'seleccionar_negociacion' });
    await aviso(tercera.cotizacionId);
    await mensaje('¿Te aviso por este WhatsApp cuando tu cotización esté autorizada?', 'out');
    await expect(aviso(tercera.cotizacionId, await mensaje('Claro'))).resolves.toMatchObject({ consentimiento: { registrado: true } });
  });
  it('La negativa explícita impide crear desde el servidor aunque el adaptador lo solicite',async()=>{
    const id=randomUUID();
    await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${id},${owner.organizationId},'conv','in','Solo quiero información de una lavandería. No deseo una cotización.')`;
    const antes=(await comercialLeer(owner,'conv')).cotizaciones.length;
    await expect(call(bot,{action:'preparar',conversationId:'conv',mensajeOrigenId:id,propuesta:{conceptos:[{productoId:'estandar',cantidad:1}]}})).rejects.toMatchObject({code:'cotizacion_no_solicitada'});
    expect((await comercialLeer(owner,'conv')).cotizaciones).toHaveLength(antes);
  });
  it("Conciliación conserva ediciones, rechaza concurrencia y es idempotente",async()=>{
    const entrada=structuredClone(semilla.find(x=>x.id==='web')!);
    const cambio=cambios.find(x=>x.id==='web')!;
    if(!('campos' in cambio) || !cambio.campos) throw Error('sin cambios');
    for(const [k,v] of Object.entries(cambio.campos)) (entrada as unknown as Record<string,unknown>)[k]=v.antes;
    entrada.nombre='Nombre modificado por administrador';
    await call(owner,{action:'catalogo',producto:entrada});
    const esperado=(await comercialLeer(owner)).productos;
    const actualizado={...entrada,nombre:'Edición concurrente'};
    await call(owner,{action:'catalogo',producto:actualizado});
    await expect(call(owner,{action:'conciliar_catalogo',esperado,confirmar:true})).rejects.toMatchObject({code:'catalogo_modificado'});
    const fresco=(await comercialLeer(owner)).productos;
    const resultado=await call(owner,{action:'conciliar_catalogo',esperado:fresco,confirmar:true});
    expect((resultado.cambios as {id:string}[]).some(x=>x.id==='web')).toBe(true);
    const final=(await comercialLeer(owner)).productos;
    expect(final.find(x=>x.id==='web')?.nombre).toBe('Edición concurrente');
    const repetido=await call(owner,{action:'conciliar_catalogo',esperado:final,confirmar:true});
    expect(repetido.cambios).toEqual([]);
    const conflicto={...entrada,descripcion:'Descripción editada por administración'};
    await call(owner,{action:'catalogo',producto:conflicto});
    const antesConflicto=(await comercialLeer(owner)).productos;
    await call(owner,{action:'conciliar_catalogo',esperado:antesConflicto,confirmar:true});
    const despuesConflicto=(await comercialLeer(owner)).productos.find(x=>x.id==='web');
    expect(despuesConflicto).toEqual(conflicto);
  });
  it("Solicitud fuera de catálogo queda pendiente y no permite aprobación",async()=>{
    const q=await preparar({conceptos:[],pendientes:[{descripcion:"Solución personalizada",solicitud:"Evaluar alcance solicitado"}]});
    expect(q.estado).toBe("pendiente"); expect(q.snapshot.unico).toBeNull();
    await expect(call(owner,{action:"decidir",conversationId:"conv",cotizacionId:q.cotizacionId,version:1,decision:"aprobar",motivo:"Prueba"})).rejects.toMatchObject({code:"importe_pendiente"});
    const leida=await comercialLeer(bot,"conv",q.cotizacionId);expect(leida.cotizaciones[0]!.id).toBe(q.cotizacionId);
  });
  it("Nuevo proyecto anunciado en un turno informativo no revisa la propuesta anterior; consentimiento del origen",async()=>{
    const anterior=await preparar();
    const marker=randomUUID();await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${marker},${owner.organizationId},'conv','in','Quiero consultar un proyecto nuevo, diferente de los anteriores. Por ahora solo información.')`;
    expect(await comercialLeer(bot,'conv')).toMatchObject({negociacionActiva:null,nuevoProyectoPendiente:true});
    const origen=randomUUID();await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${origen},${owner.organizationId},'conv','in','Prepara una cotización. También autorizo que me avises por este WhatsApp cuando esté aprobada. ¿El precio es definitivo?')`;
    const cmd=comandoSchema.parse({action:'preparar',requestKey:randomUUID(),conversationId:'conv',mensajeOrigenId:origen,cotizacionId:anterior.cotizacionId,version:1,actualizarAlcance:true,propuesta:{conceptos:[{productoId:'estandar',cantidad:1}],especial:'Revisión necesaria'}});
    if(cmd.action!=="preparar")throw Error("Contrato de preparación");
    await expect(comercialEjecutar(bot,cmd)).rejects.toMatchObject({code:"seleccionar_negociacion"});
    const {cotizacionId:_anterior,version:_version,actualizarAlcance:_revision,...nueva}=cmd;
    const nuevo=comandoSchema.parse({...nueva,nuevaNegociacion:true});
    const [a,b]=await Promise.all([comercialEjecutar(bot,structuredClone(nuevo)),comercialEjecutar(bot,structuredClone(nuevo))]);
    expect(a.cotizacionId).not.toBe(anterior.cotizacionId);expect(a.cotizacionId).toBe(b.cotizacionId);expect(a.version).toBe(1);
    expect((await comercialLeer(bot,'conv',anterior.cotizacionId)).cotizaciones[0]!.version).toBe(1);
    const ref={conversationId:'conv',cotizacionId:a.cotizacionId,version:1};
    await expect(call(bot,{action:'solicitar_aprobacion',conversationId:'conv',cotizacionId:anterior.cotizacionId,version:1,mensajeAvisoId:origen})).rejects.toMatchObject({code:'consentimiento_de_otra_negociacion'});
    await call(bot,{action:'solicitar_aprobacion',...ref,mensajeAvisoId:origen});
    expect((await comercialLeer(bot,'conv',String(a.cotizacionId))).cotizaciones[0]!.consentimiento).toMatchObject({registrado:true});
    await expect(call(bot,{action:'solicitar_aprobacion',conversationId:'conv',cotizacionId:anterior.cotizacionId,version:1,mensajeAvisoId:marker})).rejects.toMatchObject({code:'consentimiento_no_acreditado'});
  });
  it("A. precio aprobado y reintento concurrente sin duplicación ni cambio de payload",async()=>{
    const origen=randomUUID();await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${origen},${owner.organizationId},'conv','in','Quiero otra cotización para un proyecto nuevo')`;
    const cmd = comandoSchema.parse({action:"preparar",conversationId:"conv",mensajeOrigenId:origen,nuevaNegociacion:true,requestKey:randomUUID(),propuesta:{conceptos:[{productoId:"estandar",cantidad:1}]}});
    const [a,b]=await Promise.all([comercialEjecutar(bot,cmd),comercialEjecutar(bot,cmd)]);
    expect(a).toEqual(b); expect(a).toMatchObject({estado:"aprobada",snapshot:{unico:149900,mensual:0}});
    await expect(comercialEjecutar(bot,{...cmd,propuesta:{conceptos:[{productoId:"estandar",cantidad:2}]}} as Comando)).rejects.toMatchObject({code:"clave_reutilizada"});
  });
  it("B. extras autorizados calculados en servidor y compatibilidad",async()=>{
    const q=await preparar({conceptos:[{productoId:"estandar",cantidad:1},{productoId:"extra",cantidad:2,baseId:"estandar"}]});
    expect(q.snapshot.unico).toBe(207900);expect(q.estado).toBe("aprobada");
    await expect(preparar({conceptos:[{productoId:"extra",cantidad:1,baseId:"no-existe"}]})).rejects.toMatchObject({code:"extra_incompatible"});
  });
  it("C/D. propuesta especial, revisión revoca aprobación, bot recupera decisión sin handoff",async()=>{
    const q=await preparar({conceptos:[{productoId:"estandar",cantidad:1}],especial:"Ajuste a medida"});
    const ref={conversationId:"conv",cotizacionId:q.cotizacionId,version:1};
    expect(q.estado).toBe("pendiente");await call(bot,{action:"solicitar_aprobacion",...ref});
    await expect(call(bot,{action:"contratar",...ref})).rejects.toMatchObject({code:"falta_aceptacion"});
    await call(owner,{action:"decidir",...ref,decision:"aprobar",motivo:"Alcance revisado"});
    const avisos = await sql`select data from comercial_evento where organization_id=${owner.organizationId} and cotizacion_id=${q.cotizacionId} and action='aviso_aprobacion'`;
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.data).toMatchObject({version:1,estado:"pendiente",motivo:"consentimiento_no_acreditado"});
    expect((await comercialLeer(bot,"conv",q.cotizacionId)).cotizaciones[0]!.estado).toBe("aprobada");
    const revised=await call(owner,{action:"revisar",...ref,propuesta:{conceptos:[{productoId:"estandar",cantidad:1}],importeUnico:140000}});
    expect(revised).toMatchObject({version:2,estado:"pendiente"});
    await expect(call(owner,{action:"decidir",...ref,decision:"aprobar",motivo:"Vieja"})).rejects.toMatchObject({code:"version_desactualizada"});
    await call(owner,{action:"decidir",...ref,version:2,decision:"aprobar",motivo:"Descuento aprobado"});
    const data=await comercialLeer(bot,"conv",q.cotizacionId);expect(data.cotizaciones[0]!.aprobada_version).toBe(2);expect(data.eventos).toEqual([]);
    const [conv]=await sql`select ai_enabled,handoff_at from conversation where id='conv'`;expect(conv!.ai_enabled).toBe(true);expect(conv!.handoff_at).toBe(null);
  });
  it("E/F. aceptación con evidencia, contratación única, enlace HTTPS y pago revisado",async()=>{
    const q=await preparar();const ref={conversationId:"conv",cotizacionId:q.cotizacionId,version:1};
    await expect(call(bot,{action:"aceptar",...ref,mensajeId:"no-existe"})).rejects.toMatchObject({code:"evidencia_aceptacion_invalida"});
    const id=randomUUID(); await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${id},${owner.organizationId},'conv','in','Acepto esta cotización')`;
    await call(bot,{action:"aceptar",...ref,mensajeId:id});
    const a=await call(bot,{action:"contratar",...ref});const b=await call(bot,{action:"contratar",...ref});expect(a).toEqual(b);
    expect(a.pedido).toMatchObject({estado:"pendiente",enlace:null});
    await expect(call(owner,{action:"pago",...ref,estado:"pagado"})).rejects.toMatchObject({code:"falta_evidencia"});
    for (const enlace of ["http://payments.example.com/p/1","javascript:alert(1)","https://127.0.0.1/x","https://user:secret@payments.example.com/p"]) await expect(call(owner,{action:"pago",...ref,estado:"pendiente",enlace})).rejects.toMatchObject({code:"enlace_invalido"});
    await call(owner,{action:"pago",...ref,estado:"en_verificacion",enlace:"https://payments.example.com/pedido-sintetico",evidencia:"Documento sintético por revisar"});
    const data=await comercialLeer(bot,"conv",q.cotizacionId);expect(data.pedidos[0]).toMatchObject({estado:"en_verificacion",enlace:"https://payments.example.com/pedido-sintetico"});expect(data.pedidos[0]).not.toHaveProperty("evidencia");
    await call(owner,{action:"pago",...ref,estado:"pagado",evidencia:"Administrador cotejó transferencia sintética 123"});
    expect((await comercialLeer(bot,"conv",q.cotizacionId)).pedidos[0]!.estado).toBe("pagado");
    await expect(call(owner,{action:"pago",...ref,estado:"pendiente"})).rejects.toMatchObject({code:"pago_terminal"});
    await expect(sql`update comercial_pedido set evidencia=null where organization_id=${owner.organizationId} and cotizacion_id=${q.cotizacionId}`).rejects.toMatchObject({code:"23514"});
  });
  it("Cierre integrado V2: evidencia válida, herramientas Nea, aceptación y pedido pendiente",async()=>{
    await call(owner,{action:"catalogo",producto});
    const q=await preparar({conceptos:[{productoId:"estandar",cantidad:1}],especial:"Revisión sintética"});
    const ref={conversationId:"conv",cotizacionId:q.cotizacionId,version:2};
    await call(owner,{action:"revisar",...ref,version:1,propuesta:{conceptos:[{productoId:"estandar",cantidad:1}],importeUnico:217900}});
    await call(owner,{action:"decidir",...ref,decision:"aprobar",motivo:"V2 autorizada"});
    for(const [id,conversation,scope,fecha] of [["previo","conv","commercial","2000-01-01"],["ajena","segundo","commercial",null]] as const){
      await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind,created_at) values(${id},${owner.organizationId},${conversation},'in','Sí',${scope},coalesce(${fecha}::timestamptz,clock_timestamp()))`;
      await expect(call(bot,{action:"aceptar",...ref,mensajeId:id})).rejects.toMatchObject({code:"evidencia_aceptacion_invalida"});
    }
    expect((await comercialLeer(owner,undefined,q.cotizacionId)).pedidos).toHaveLength(0);
    for (const texto of ['Gracias, ¿cuánto tarda?', 'Sí', 'Claro', 'Sí, avísame por WhatsApp',
      'Acepto esta cotización si bajas el precio', 'No acepto esta cotización', 'Acepto esta propuesta de un seguro']) {
      const mensaje=randomUUID();
      await sql`insert into message(id,organization_id,conversation_id,direction,text)
        values(${mensaje},${owner.organizationId},'conv','in',${texto})`;
      const response=await botPost(new Request('http://127.0.0.1/api/bot/comercial',{
        method:'POST',headers:{'x-api-key':process.env.BOT_API_KEY!,'content-type':'application/json'},
        body:JSON.stringify({action:'aceptar',...ref,mensajeId:mensaje,requestKey:randomUUID()}),
      }));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({error:{code:'intencion_aceptacion_no_acreditada'}});
    }
    const sinAceptar=await comercialLeer(owner,undefined,q.cotizacionId);
    expect(sinAceptar.cotizaciones[0]).toMatchObject({estado:'aprobada',accepted_message_id:null});
    expect(sinAceptar.eventos.filter(e=>e.action==='aceptar')).toHaveLength(0);
    await expect(call(bot,{action:"contratar",...ref})).rejects.toMatchObject({code:"falta_aceptacion"});
    const id=randomUUID();await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind) values(${id},${owner.organizationId},'conv','in','Sí, acepto la propuesta aprobada','commercial')`;
    const server=createServer(async(req,res)=>{
      try{
        const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
        const response=await botPost(new Request('http://127.0.0.1/api/bot/comercial',{method:'POST',headers:{'x-api-key':process.env.BOT_API_KEY!,'content-type':'application/json'},body:Buffer.concat(chunks).toString()}));
        res.writeHead(response.status,{'content-type':'application/json'});res.end(await response.text());
      }catch{res.writeHead(500);res.end('{}');}
    });
    await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
    try{
      const address=server.address();if(!address||typeof address==='string')throw Error('Sin puerto local');
      const output=await new Promise<string>((yes,no)=>{
        const child=spawn(resolve('../tmp/nea-test-venv/Scripts/python.exe'),['tests/comercial_cierre_api.py',`http://127.0.0.1:${address.port}`,q.cotizacionId,id],{cwd:resolve('../nea-comercial-v1'),windowsHide:true,env:{...process.env,PYTHONPATH:resolve('../nea-comercial-v1')}});
        let stdout='',stderr='';child.stdout.on('data',c=>stdout+=c);child.stderr.on('data',c=>stderr+=c);child.on('error',no);child.on('exit',code=>code===0?yes(stdout):no(Error(stderr)));
      });
      const result=JSON.parse(output);expect(result.pedido).toMatchObject({cotizacion_id:q.cotizacionId,version:2,estado:'pendiente',enlace:null});
      const data=await comercialLeer(owner,undefined,q.cotizacionId);expect(data.cotizaciones[0]).toMatchObject({estado:'aceptada',accepted_message_id:id});expect(data.pedidos[0]!.id).toBe(result.pedido.id);
      expect(data.eventos.filter(e=>['aceptar','contratar'].includes(e.action))).toHaveLength(2);
    }finally{await new Promise<void>((yes,no)=>server.close(e=>e?no(e):yes()));}
  });
  it.skipIf(process.env.COMERCIAL_REAL_MODEL_TEST!=='1')('Asesor: modelo autónomo real contra API y PostgreSQL aislados',async()=>{
    await call(owner,{action:'sembrar'});
    if(process.env.COMERCIAL_FOCAL==="dorados"){
      // Reproducción de los cinco alcances publicados documentados en LUK-AS01.
      // Las referencias privadas y paquetes hipotéticos de la semilla no se exponen.
      const base:Record<string,{caracteristicas:string[];condiciones:string}>={
        web:{caracteristicas:["Una página informativa adaptable, hasta cinco secciones","Botón de WhatsApp","Dominio básico, alojamiento y cuenta de correo durante 12 meses"],condiciones:"Precio fijo de alta estándar. Un canal de contacto distinto requiere confirmar alcance."},
        tarjeta:{caracteristicas:["Un perfil profesional, contacto y hasta dos redes sociales","Subdominio y alojamiento durante 12 meses"],condiciones:"Precio fijo de alta estándar. No incluye dominio propio."},
        menu:{caracteristicas:["Hasta 20 platillos en cuatro categorías","Consulta por WhatsApp","No confirma pedidos ni cobra dentro del menú","Subdominio y alojamiento durante 12 meses"],condiciones:"Precio fijo de alta estándar. Los excedentes requieren confirmar alcance y precio."},
        catalogo:{caracteristicas:["Hasta 15 productos en cinco categorías con búsqueda","Consulta por WhatsApp","Dominio básico, alojamiento y cuenta de correo durante 12 meses","Sin carrito, cobro en línea ni inventario automático"],condiciones:"Precio fijo de alta estándar."},
        citas:{caracteristicas:["Hasta seis servicios y solicitudes por WhatsApp","El negocio confirma cada cita manualmente","Dominio básico, alojamiento y cuenta de correo durante 12 meses"],condiciones:"Precio fijo de alta estándar. No incluye reservas automáticas."},
      };
      const ids=Object.keys(base);
      await sql`update comercial_catalogo set data=jsonb_set(data,'{activo}','false'::jsonb)
        where organization_id=${owner.organizationId} and not(id=any(${ids}::text[]))`;
      for(const [id,ficha] of Object.entries(base)){
        const datos=JSON.stringify({...ficha,precioEstado:"aprobado",...(id==="catalogo"&&{limites:{productos:15,categorias:5}})});
        await sql`update comercial_catalogo set data=data||${datos}::jsonb where organization_id=${owner.organizationId} and id=${id}`;
      }
    }
    const server=createServer(async(req,res)=>{
      try{
        const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const raw=Buffer.concat(chunks).toString();
        if(req.url==='/fixture/start'){
          const body=JSON.parse(raw);const conv='real-model-'+randomUUID(),contact='real-model-'+randomUUID();
          await sql`insert into contact(id,organization_id,wa_identity,name) values(${contact},${owner.organizationId},${contact},'Barbería sintética')`;
          await sql`insert into conversation(id,organization_id,contact_id,is_test) values(${conv},${owner.organizationId},${contact},false)`;
          let quote=null;
          if(body.retornoConsulta && process.env.COMERCIAL_FOCAL==="dorados") {
            const actor={...bot,conversationId:conv}, origen=randomUUID();
            await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
              values(${origen},${owner.organizationId},${conv},'in',${body.retornoConsulta.origen},'commercial')`;
            const q=await call(actor,{action:"consulta_interna",conversationId:conv,mensajeOrigenId:origen,
              proyecto:"Negocio de comida",tipo:"alcance",consulta:"Evaluar atención de pedidos por WhatsApp con carga mínima para el negocio."});
            await call(owner,{action:"consulta_resolver",conversationId:conv,consultaId:q.consultaId,
              respuesta:body.retornoConsulta.respuesta});
            await sql`insert into message(id,organization_id,conversation_id,direction,text,status,scope_kind,ai_generated)
              values(${randomUUID()},${owner.organizationId},${conv},'out',
                ${"Sobre «Negocio de comida»: "+body.retornoConsulta.respuesta},'delivered','commercial',true)`;
          }
          if(body.flujoDecision && process.env.COMERCIAL_FOCAL==="dorados") {
            await guardarZernioWhatsApp({organizationId:owner.organizationId,accountRef:"cuenta-sintetica",
              token:"credencial-sintetica",secreto:"secreto-sintetico",enabled:true});
            await sql`insert into agent_profile(id,organization_id,enabled) values('perfil-decision',${owner.organizationId},true)
              on conflict do nothing`;
            await sql`update conversation set channel='whatsapp',channel_thread_ref=${conv},ai_enabled=true where id=${conv}`;
          }
          if(body.preguntaContextual && process.env.COMERCIAL_FOCAL==="dorados") {
            const hilo=conv, actor={...bot,conversationId:hilo};
            const origen=randomUUID(),dispatchId=randomUUID(),salida=randomUUID();
            await sql`update conversation set channel='whatsapp',channel_thread_ref=${hilo},ai_enabled=true where id=${hilo}`;
            await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
              values(${origen},${owner.organizationId},${hilo},'in',
                ${body.aprobacionContextual?"Quiero cotizar una página web para mi nuevo negocio.":
                  "Mi negocio de comida tiene $2,000 con flexibilidad. Quiero evaluar difusión."},'commercial')`;
            const q=body.aprobacionContextual
              ? await call(actor,{action:"preparar",conversationId:hilo,proyecto:"Sitio sintético",mensajeOrigenId:origen,nuevaNegociacion:true,
                propuesta:{especial:"Sitio con revisión interna",conceptos:[{productoId:"web",cantidad:1}]}})
              : await call(actor,{action:"consulta_interna",conversationId:hilo,mensajeOrigenId:origen,
                proyecto:"Negocio de comida",tipo:"alcance",consulta:"Evaluar la viabilidad y costo de la difusión del negocio."});
            if(body.aprobacionContextual) quote=q.cotizacionId;
            await sql`insert into dispatch(id,organization_id,conversation_id,status,first_message_at,last_message_at,message_ids)
              values(${dispatchId},${owner.organizationId},${hilo},'en_vuelo',clock_timestamp(),clock_timestamp(),${JSON.stringify([origen])}::jsonb)`;
            if(body.ofertaContextual) await call(actor,{action:"decision_ofrecer",conversationId:hilo,
              ...(body.aprobacionContextual ? {cotizacionId:quote,version:1,operacion:"aviso_aprobacion"}
                : {consultaId:q.consultaId,operacion:"aviso_resolucion"}),dispatchId,pregunta:body.preguntaContextual});
            await sql`insert into message(id,organization_id,conversation_id,direction,text,status,scope_kind,ai_generated)
              values(${salida},${owner.organizationId},${hilo},'out',${body.preguntaContextual},'sent','commercial',true)`;
            await sql`insert into zernio_whatsapp_outbox(id,organization_id,conversation_id,message_id,account_ref,
              thread_ref,request_key,status,source_dispatch_id,updated_at)
              values(${salida},${owner.organizationId},${hilo},${salida},'cuenta-ficticia',${hilo},${salida},'completado',${dispatchId},clock_timestamp())`;
            await sql`update dispatch set status='entregado' where id=${dispatchId}`;
          }
          if(body.estado){
            const actor={...bot,conversationId:conv};const q=await call(actor,{action:'preparar',conversationId:conv,propuesta:{conceptos:[{productoId:body.proyecto==='web'?'web':'citas',cantidad:1}]}});
            quote=q.cotizacionId;const ref={conversationId:conv,cotizacionId:quote,version:1};
            await call(actor,{action:'solicitar_aprobacion',...ref});
            if(body.estado==='aprobada')await call(owner,{action:'decidir',...ref,decision:'aprobar',motivo:'Prueba sintética aprobada'});
            await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${randomUUID()},${owner.organizationId},${conv},'out',${body.estado==='aprobada'?'La propuesta está aprobada por $2,490 MXN. ¿Aceptas esas condiciones?':'¿Te aviso por este WhatsApp cuando tu cotización esté autorizada?'})`;
          }
          res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({conversationId:conv,cotizacionId:quote}));return;
        }
        if(req.url==='/fixture/message'){
          const body=JSON.parse(raw),id=randomUUID();if(!String(body.conversationId).startsWith('real-model-'))throw Error('Fuera de fixture');
          await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${id},${owner.organizationId},${body.conversationId},${body.direction},${body.text})`;
          if(body.turnoContextual && body.direction==='in' && process.env.COMERCIAL_FOCAL==="dorados") {
            await sql`update dispatch set status='entregado' where organization_id=${owner.organizationId}
              and conversation_id=${body.conversationId} and status='en_vuelo'`;
            await sql`insert into dispatch(id,organization_id,conversation_id,status,first_message_at,last_message_at,message_ids)
              values(${id},${owner.organizationId},${body.conversationId},'entregado',clock_timestamp(),clock_timestamp(),${JSON.stringify([id])}::jsonb)`;
          }
          res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id}));return;
        }
        if(req.url==='/fixture/decision-turno' && process.env.COMERCIAL_FOCAL==="dorados"){
          const body=JSON.parse(raw),hilo=String(body.conversationId),id=randomUUID(),org=owner.organizationId;
          if(!hilo.startsWith('real-model-'))throw Error('Fuera de fixture');
          if(body.salida) {
            vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","false");
            const m=await encolarEnvioWhatsAppZernio({organizationId:org,conversationId:hilo,
              accountRef:"cuenta-sintetica",threadRef:hilo,text:body.salida,aiGenerated:true,
              sourceDispatchId:body.dispatchId,requestKey:"nea:"+id});
            const [j]=await sql`select id from zernio_whatsapp_outbox where organization_id=${org} and message_id=${m}`;
            vi.stubEnv("ZERNIO_WHATSAPP_ENABLED","true");
            vi.stubEnv("ZERNIO_NEA_AUTO_ENABLED","true");
            vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce("wamid-lab-"+id);
            try{await liberarSalidaZernio(j!.id);}finally{vi.unstubAllEnvs();}
            const [estado]=await sql`select status from zernio_whatsapp_outbox where organization_id=${org} and id=${j!.id}`;
            if(estado?.status!=="completado")throw Error("Transporte simulado no aceptó la pregunta");
            res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:m}));return;
          }
          const fragmentos=[];
          for(const text of body.entradas as string[]) {
            const mid=randomUUID();
            await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
              values(${mid},${org},${hilo},'in',${text},'commercial')`;
            fragmentos.push({id:mid,text});
          }
          await sql`update conversation set last_inbound_at=clock_timestamp() where organization_id=${org} and id=${hilo}`;
          await sql`insert into dispatch(id,organization_id,conversation_id,status,first_message_at,last_message_at,message_ids)
            values(${id},${org},${hilo},'entregado',clock_timestamp(),clock_timestamp(),${JSON.stringify(fragmentos.map(m=>m.id))}::jsonb)`;
          res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({dispatchId:id,fragmentos}));return;
        }
        const headers={'x-api-key':process.env.BOT_API_KEY!,'content-type':'application/json'};
        if(req.url?.startsWith('/fixture/state')){
          const conversationId=new URL('http://local'+req.url).searchParams.get('conversationId')!;
          if(!conversationId.startsWith('real-model-'))throw Error('Fuera de fixture');
          const state=await comercialLeer({...bot,conversationId},conversationId);
          const eventos=await sql`select action,cotizacion_id,
              case when action='continuidad_propuesta' or action in ('decision_ofrecer','decision_responder','decision_revocar_aviso','decision_autorizar_aviso','consulta_seguimiento')
                then data- 'evidencia' - 'declaracionDirecta'
                when action='consulta_contexto' then jsonb_build_object('reanuda',data->'reanuda') else null end as data
            from comercial_evento where organization_id=${owner.organizationId}
            and data->>'conversationId'=${conversationId}`;
          state.eventos=eventos;
          res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(state));return;
        }
        const request=new Request('http://127.0.0.1'+req.url,{method:req.method,headers,...(req.method==='POST'?{body:raw}:{})});
        const response=req.method==='GET'?await botGet(request):await botPost(request);
        res.writeHead(response.status,{'content-type':'application/json'});res.end(await response.text());
      }catch(error){console.warn("fixture comercial",req.url,error instanceof Error?error.message:"error");
        res.writeHead(500);res.end('{}');}
    });
    await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
    try{
      const address=server.address();if(!address||typeof address==='string')throw Error('Puerto local ausente');
      await new Promise<void>((yes,no)=>{
        const child=spawn(resolve(process.env.CIRCUITO_PYTHON??'../tmp/nea-test-venv/Scripts/python.exe'),['tests/comercial_asesor_modelo_real.py',`http://127.0.0.1:${address.port}`,process.env.COMERCIAL_REAL_MODEL??'google/gemini-3-flash-preview',process.env.COMERCIAL_REAL_CASES??''],{cwd:resolve(process.env.NEA_COMERCIAL_PATH??'../nea-comercial-v1'),windowsHide:true,env:{...process.env,PYTHONPATH:resolve(process.env.NEA_COMERCIAL_PATH??'../nea-comercial-v1')}});
        let error='';child.stdout.on('data',c=>process.stdout.write(c));child.stderr.on('data',c=>error+=c);child.on('error',no);child.on('exit',code=>code===0?yes():no(Error(error.slice(-7000))));
      });
    }finally{await new Promise<void>((yes,no)=>server.close(e=>e?no(e):yes()));}
  },600000);
  it('Estética: runtime Nea conserva una cotización y un consentimiento entre tres turnos',async()=>{
    await sql`insert into contact(id,organization_id,wa_identity,name) values('contacto-estetica-integrada',${owner.organizationId},'estetica-integrada','Estética sintética')`;
    await sql`insert into conversation(id,organization_id,contact_id,is_test) values('estetica-integrada',${owner.organizationId},'contacto-estetica-integrada',false)`;
    await call(owner,{action:'catalogo',producto:{...producto,id:'citas-integrada',unico:249000,precioEstado:'orientativo'}});
    const server=createServer(async(req,res)=>{
      try{
        const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
        if(req.url==='/fixture/message'){
          const body=JSON.parse(Buffer.concat(chunks).toString());const id=randomUUID();
          await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${id},${owner.organizationId},'estetica-integrada',${body.direction},${body.text})`;
          res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id}));return;
        }
        const request=new Request(`http://127.0.0.1${req.url}`,{method:req.method,headers:{'x-api-key':process.env.BOT_API_KEY!,'content-type':'application/json'},...(req.method==='POST'?{body:Buffer.concat(chunks).toString()}:{})});
        const response=req.method==='GET'?await botGet(request):await botPost(request);
        res.writeHead(response.status,{'content-type':'application/json'});res.end(await response.text());
      }catch{res.writeHead(500);res.end('{}');}
    });
    await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
    try{
      const address=server.address();if(!address||typeof address==='string')throw Error('Sin puerto local');
      const output=await new Promise<string>((yes,no)=>{
        const child=spawn(resolve('../tmp/nea-test-venv/Scripts/python.exe'),['tests/comercial_continuidad_api.py',`http://127.0.0.1:${address.port}`],{cwd:resolve('../nea-comercial-v1'),windowsHide:true,env:{...process.env,PYTHONPATH:resolve('../nea-comercial-v1')}});
        let stdout='',stderr='';child.stdout.on('data',c=>stdout+=c);child.stderr.on('data',c=>stderr+=c);child.on('error',no);child.on('exit',code=>code===0?yes(stdout):no(Error(stderr)));
      });
      const resultado=JSON.parse(output);expect(resultado).toMatchObject({version:1,estado:'pendiente'});
      const data=await comercialLeer(owner,'estetica-integrada');expect(data.cotizaciones).toHaveLength(1);expect(data.cotizaciones[0]!.snapshot.subtotalUnico).toBe(249000);
      expect(data.eventos.filter(e=>e.cotizacion_id===resultado.cotizacionId&&e.action==='solicitar_aprobacion'&&e.data.mensajeAvisoId)).toHaveLength(1);
    }finally{await new Promise<void>((yes,no)=>server.close(e=>e?no(e):yes()));}
  });
  it('Negociación estable: concurrencia, origen, consentimiento, versiones y proyectos distintos',async()=>{
    await sql`insert into contact(id,organization_id,wa_identity,name) values('contacto-estetica',${owner.organizationId},'estetica','Estética sintética')`;
    await sql`insert into conversation(id,organization_id,contact_id,is_test) values('estetica',${owner.organizationId},'contacto-estetica',false)`;
    const actor={...bot,conversationId:'estetica'};
    await call(owner,{action:'catalogo',producto:{...producto,id:'citas-prueba',unico:249000,precioEstado:'orientativo'}});
    const mensaje=async(text:string,direction='in')=>{const id=randomUUID();await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${id},${owner.organizationId},'estetica',${direction},${text})`;return id;};
    const propuesta={conceptos:[{productoId:'citas-prueba',cantidad:1}]};
    const origen=await mensaje('Tengo una estética y quiero cotizar Servicios y Citas');
    const cmd={action:'preparar',conversationId:'estetica',mensajeOrigenId:origen,propuesta};
    const requestKey=randomUUID();
    const [a,b]=await Promise.all([call(actor,{...cmd,requestKey}),call(actor,cmd)]);expect(a.cotizacionId).toBe(b.cotizacionId);expect([a.resultadoNegocio,b.resultadoNegocio].sort()).toEqual(['cotizacion_creada','sin_cambios']);expect(a.snapshot).toMatchObject({subtotalUnico:249000});
    const id=String(a.cotizacionId);const ref={conversationId:'estetica',cotizacionId:id,version:1};
    await call(actor,{action:'solicitar_aprobacion',...ref});
    const sinPregunta=await mensaje('Sí quiero');await expect(call(actor,{action:'solicitar_aprobacion',...ref,mensajeAvisoId:sinPregunta})).rejects.toMatchObject({code:'consentimiento_no_acreditado'});
    await mensaje('¿Te aviso por este WhatsApp cuando tu cotización esté autorizada?','out');
    const si=await mensaje('Sí quiero');const permisos=await Promise.all([call(actor,{action:'solicitar_aprobacion',...ref,mensajeAvisoId:si}),call(actor,{action:'solicitar_aprobacion',...ref,mensajeAvisoId:si})]);for(const permiso of permisos)expect(permiso).toMatchObject({consentimiento:{registrado:true}});
    const corto=await mensaje('Sí, avísame');await expect(call(actor,{...cmd,mensajeOrigenId:corto})).rejects.toMatchObject({code:'seleccionar_negociacion'});
    await call(actor,{action:'solicitar_aprobacion',...ref,mensajeAvisoId:corto});
    const [conteo]=await sql`select count(*)::int n from comercial_evento where cotizacion_id=${id} and action='solicitar_aprobacion' and data->>'mensajeAvisoId' is not null`;expect(conteo!.n).toBe(1);
    const consulta=await comercialLeer(actor,'estetica');expect(consulta.cotizaciones).toHaveLength(1);expect(consulta.cotizaciones[0]!.consentimiento).toMatchObject({registrado:true});
    await call(owner,{action:'decidir',...ref,decision:'aprobar',motivo:'Revisión sintética'});
    expect(await call(actor,{action:'solicitar_aprobacion',...ref,mensajeAvisoId:corto})).toMatchObject({estado:'aprobada',consentimiento:{registrado:true}});
    const seguir=await mensaje('Sigo esperando, no cambia la solicitud');await expect(call(actor,{...cmd,mensajeOrigenId:seguir})).rejects.toMatchObject({code:'seleccionar_negociacion'});
    expect(await comercialLeer(actor,'estetica',id)).toMatchObject({resultadoNegocio:'consulta_recuperada'});
    const cambio=await mensaje('Agrega una segunda unidad a esta misma propuesta');const revisar={...cmd,mensajeOrigenId:cambio,cotizacionId:id,actualizarAlcance:true,version:1,propuesta:{conceptos:[{productoId:'citas-prueba',cantidad:2}]}};
    const v2=await call(actor,revisar);expect(v2).toMatchObject({cotizacionId:id,version:2,estado:'pendiente',consentimiento:{registrado:true}});expect(await call(actor,revisar)).toMatchObject({version:2});expect(await call(actor,{...cmd,requestKey})).toMatchObject({version:2,consentimiento:{registrado:true}});
    await expect(call(actor,{action:'solicitar_aprobacion',...ref})).rejects.toMatchObject({code:'version_desactualizada'});
    const viejo=await mensaje('Agrega un detalle a la versión vieja');await expect(call(actor,{...cmd,mensajeOrigenId:viejo,cotizacionId:id,actualizarAlcance:true,version:1})).rejects.toMatchObject({code:'version_desactualizada'});
    const segunda=await mensaje('Quiero otra cotización para un proyecto distinto');const otra=await call(actor,{...cmd,mensajeOrigenId:segunda,nuevaNegociacion:true});expect(otra.cotizacionId).not.toBe(id);
    const proyecto=await mensaje('Ahora quiero cotizar una cafetería como nuevo proyecto');const tercera=await call(actor,{...cmd,mensajeOrigenId:proyecto,nuevaNegociacion:true});expect(tercera.cotizacionId).not.toBe(otra.cotizacionId);
    const ambiguo=await mensaje('Sí');await expect(call(actor,{...cmd,mensajeOrigenId:ambiguo,nuevaNegociacion:true})).rejects.toMatchObject({code:'falta_solicitud_comercial'});
    await expect(call(bot,{...cmd,conversationId:'conv',mensajeOrigenId:origen})).rejects.toMatchObject({code:'mensaje_origen_invalido'});
    expect((await comercialLeer(actor,'estetica')).cotizaciones).toHaveLength(3);
  });
  it("G. bot y miembros no pueden cambiar precios, decisiones o pagos; inputs estrictos",async()=>{
    await expect(call(bot,{action:"catalogo",producto})).rejects.toMatchObject({code:"sin_permiso"});
    await expect(call({...owner,role:"member"},{action:"catalogo",producto})).rejects.toMatchObject({code:"sin_permiso"});
    await expect(preparar({conceptos:[{productoId:"estandar",cantidad:1}],importeUnico:1})).rejects.toMatchObject({code:"sin_permiso"});
    await expect(call(bot,{action:"pago",conversationId:"conv",cotizacionId:"x",version:1,estado:"pagado",evidencia:"Falsa"})).rejects.toMatchObject({code:"sin_permiso"});
    expect(comandoSchema.safeParse({action:"preparar",requestKey:"x",spaceId:"otro",conversationId:"conv",propuesta:{conceptos:[{productoId:"estandar",cantidad:1}]}}).success).toBe(false);
  });
  it("H. aislamiento entre organizaciones, clientes y laboratorio",async()=>{
    const q=await preparar();
    await expect(comercialLeer({...bot,organizationId:"otra-org"},"conv")).rejects.toMatchObject({status:404});
    await expect(comercialLeer({...bot,conversationId:"segundo"},"segundo",q.cotizacionId)).rejects.toMatchObject({status:404});
    await expect(comercialLeer(bot,"segundo")).rejects.toMatchObject({status:403});
    await expect(comercialLeer({...bot,conversationId:"lab"},"lab")).rejects.toMatchObject({status:404});
    await expect(call(bot,{action:"preparar",conversationId:"ajeno",propuesta:{conceptos:[{productoId:"estandar",cantidad:1}]}})).rejects.toMatchObject({status:403});
  });
  it("I. snapshots emitidos no cambian al editar el catálogo; rechazo y cancelación",async()=>{
    const q=await preparar();await call(owner,{action:"catalogo",producto:{...producto,unico:990000}});
    expect(((await comercialLeer(bot,"conv",q.cotizacionId)).cotizaciones[0]!.snapshot as Snapshot).unico).toBe(149900);
    const special=await preparar({conceptos:[{productoId:"estandar",cantidad:1}],especial:"Pendiente"});
    await call(owner,{action:"decidir",conversationId:"conv",cotizacionId:special.cotizacionId,version:1,decision:"rechazar",motivo:"No autorizado"});
    await expect(call(bot,{action:"aceptar",conversationId:"conv",cotizacionId:special.cotizacionId,version:1,mensajeId:"x"})).rejects.toMatchObject({code:"falta_aprobacion"});
  });
  it("J. semilla idempotente conserva edición administrativa y precios V3 pendientes",async()=>{
    await call(owner,{action:"sembrar"});const antes=await comercialLeer(owner);
    await call(owner,{action:"catalogo",producto:{...antes.productos.find(p=>p.id==="web")!,nombre:"Nombre editado"}});
    await call(owner,{action:"sembrar"});const despues=await comercialLeer(owner);
    expect(despues.productos.length).toBe(antes.productos.length);expect(despues.productos.find(p=>p.id==="web")!.nombre).toBe("Nombre editado");
    expect(despues.productos.filter(p=>p.id!=="estandar"&&p.id!=="extra").every(p=>p.precioEstado!=="aprobado")).toBe(true);
  });
  it("API bot: banderas, autenticación, ámbito y precios en servidor",async()=>{
    const url="http://127.0.0.1:55547/api/bot/comercial?conversationId=conv";
    expect((await botGet(new Request(url))).status).toBe(401);
    const headers={"x-api-key":process.env.BOT_API_KEY!,"content-type":"application/json"};
    expect((await botGet(new Request(url,{headers}))).status).toBe(200);
    expect((await botGet(new Request(url+"&spaceId=ajeno",{headers}))).status).toBe(422);
    expect((await botPost(new Request(url,{method:"POST",headers,body:JSON.stringify({action:"catalogo",requestKey:"forbidden",producto})}))).status).toBe(403);
    process.env.COMERCIAL_BOT_ORG_ID="no-autorizada";expect((await botGet(new Request(url,{headers}))).status).toBe(403);process.env.COMERCIAL_BOT_ORG_ID=owner.organizationId;
    process.env.COMERCIAL_V1_ENABLED="false";expect((await botGet(new Request(url,{headers}))).status).toBe(404);process.env.COMERCIAL_V1_ENABLED="true";
  });
  it('Propuesta flexible conserva subtotal, bloquea finalización y resuelve en nueva versión',async()=>{
    await call(owner,{action:'catalogo',producto});
    await call(owner,{action:'catalogo',producto:{...producto,id:'extra2',tipo:'extra',unico:29000,compatibles:['estandar']}});
    const pendientes=[{descripcion:'Enlaces sociales a medida',solicitud:'Cliente solicita enlaces adicionales',estado:'pendiente',unico:null,mensual:null}];
    const propuesta={conceptos:[{productoId:'estandar',cantidad:1},{productoId:'extra',cantidad:1,baseId:'estandar'},{productoId:'extra2',cantidad:1,baseId:'estandar'}],pendientes};
    const q=await preparar(propuesta);
    const ref={conversationId:'conv',cotizacionId:q.cotizacionId,version:1};
    expect(q.snapshot).toMatchObject({subtotalUnico:207900,unico:null,mensual:null});
    await expect(call(owner,{action:'decidir',...ref,decision:'aprobar',motivo:'Intento incompleto'})).rejects.toMatchObject({code:'importe_pendiente'});
    await expect(call(bot,{action:'aceptar',...ref,mensajeId:'x'})).rejects.toMatchObject({code:'falta_aprobacion'});
    await expect(call(bot,{action:'contratar',...ref})).rejects.toMatchObject({code:'falta_aceptacion'});
    await expect(preparar({...propuesta,pendientes:[{...pendientes[0],estado:'incluido',condiciones:'Incluido'}]})).rejects.toMatchObject({code:'sin_permiso'});
    const revisada=await call(owner,{action:'revisar',...ref,propuesta:{...propuesta,pendientes:[{...pendientes[0],estado:'cotizado',unico:15000,mensual:0,condiciones:'Dos enlaces adicionales'}]}});
    expect(revisada).toMatchObject({version:2,estado:'pendiente',snapshot:{unico:222900}});
    await call(owner,{action:'decidir',...ref,version:2,decision:'aprobar',motivo:'Alcance y precio completos'});
    const historia=await comercialLeer(owner,'conv',q.cotizacionId);
    expect(historia.versiones).toHaveLength(2);
    expect((historia.versiones.find(v=>v.version===1)!.snapshot as Snapshot).unico).toBeNull();
    await expect(comercialLeer({...bot,conversationId:'segundo'},'segundo',q.cotizacionId)).rejects.toMatchObject({code:'no_encontrada'});
  });
  it('Promoción administrativa versionada, consultable por Lukas y sin aviso al revisar',async()=>{
    await call(owner,{action:'catalogo',producto});
    const q=await preparar();
    const ref={conversationId:'conv',cotizacionId:q.cotizacionId,version:1};
    const promocion={nombre:'Lanzamiento sintético',descuento:20000,condiciones:'Una sola vez en instalación'};
    await expect(preparar({conceptos:[{productoId:'estandar',cantidad:1}],promocion})).rejects.toMatchObject({code:'sin_permiso'});
    await call(owner,{action:'revisar',...ref,propuesta:{conceptos:[{productoId:'estandar',cantidad:1}],promocion}});
    const revision=await comercialLeer(bot,'conv',q.cotizacionId);
    expect(revision.cotizaciones[0]).toMatchObject({estado:'pendiente',version:2,snapshot:{unico:129900,subtotalUnico:149900,promocion}});
    const [avisos]=await sql`select count(*)::int as n from comercial_evento where cotizacion_id=${q.cotizacionId} and action='aviso_aprobacion'`;
    expect(avisos!.n).toBe(0);
    await call(owner,{action:'decidir',...ref,version:2,decision:'aprobar',motivo:'Precio y promoción autorizados'});
    const consulta=await comercialLeer(bot,'conv',q.cotizacionId);
    expect(consulta.cotizaciones[0]).toMatchObject({estado:'aprobada',aprobada_version:2,snapshot:{unico:129900,promocion}});
    const versiones=await comercialLeer(owner,'conv',q.cotizacionId);
    expect((versiones.versiones.find(v=>v.version===1)!.snapshot as Snapshot).unico).toBe(149900);
    expect((await comercialLeer(owner)).productos.find(p=>p.id==='estandar')!.unico).toBe(149900);
    await expect(call(bot,{action:'revisar',...ref,version:2,propuesta:{conceptos:[{productoId:'estandar',cantidad:1}],promocion}})).rejects.toMatchObject({code:'sin_permiso'});
  });
  it("INC-01 aviso durable: consentimiento, duplicados, ventana y continuidad hasta pedido pendiente",async()=>{
    process.env.ZERNIO_WHATSAPP_ENABLED='true';
    await sql`insert into zernio_whatsapp_credentials(id,organization_id,account_ref,token_cipher,token_iv,token_tag,secret_cipher,secret_iv,secret_tag,enabled)
      values('cred-aviso',${owner.organizationId},'cuenta-sintetica','x','x','x','x','x','x',true)`;
    await sql`update conversation set channel='whatsapp',channel_thread_ref='hilo-sintetico',last_inbound_at=clock_timestamp(),ai_enabled=true where id='conv'`;
    const origen='consent-aviso';
    const texto='Quiero cotizar un catálogo para 12 productos para un proyecto nuevo. También te autorizo expresamente a avisarme por este WhatsApp cuando la cotización esté aprobada.';
    // La autorización precede a su cotización, pero no debe antedatarse a
    // mensajes ya persistidos por los casos anteriores del mismo hilo.
    await sql`insert into message(id,organization_id,conversation_id,direction,text,created_at)
      values(${origen},${owner.organizationId},'conv','in',${texto},clock_timestamp())`;
    const q=await call(bot,{action:'preparar',conversationId:'conv',mensajeOrigenId:origen,nuevaNegociacion:true,
      propuesta:{conceptos:[{productoId:'estandar',cantidad:1}],especial:'Catálogo sintético'}});
    const ref={conversationId:'conv',cotizacionId:q.cotizacionId,version:1};
    expect(q.version).toBe(1);
    const [evidencia]=await sql`select e.data, m.created_at < v.created_at as anterior
      from comercial_evento e join comercial_version v on v.cotizacion_id=e.cotizacion_id and v.organization_id=e.organization_id and v.version=1
      join message m on m.id=${origen} and m.organization_id=e.organization_id
      where e.cotizacion_id=${q.cotizacionId} and e.action='preparar'`;
    expect(evidencia).toMatchObject({anterior:true,data:{mensajeOrigenId:origen,versionCreada:1}});
    await expect(call(bot,{action:'solicitar_aprobacion',...ref,mensajeAvisoId:'inexistente'})).rejects.toMatchObject({code:'consentimiento_no_acreditado'});
    const solicitar=(requestKey:string)=>botPost(new Request('http://127.0.0.1/api/bot/comercial',{
      method:'POST',headers:{'x-api-key':process.env.BOT_API_KEY!,'content-type':'application/json'},
      body:JSON.stringify({action:'solicitar_aprobacion',...ref,mensajeAvisoId:origen,requestKey}),
    }));
    for(const key of ['aviso-origen','aviso-origen','aviso-origen-reintento']){
      const respuesta=await solicitar(key);
      expect(await respuesta.json()).toMatchObject({cotizacionId:q.cotizacionId,version:1,consentimiento:{registrado:true}});
      expect(respuesta.status).toBe(200);
    }
    const permisos=await sql`select data from comercial_evento where cotizacion_id=${q.cotizacionId} and action='solicitar_aprobacion'`;
    expect(permisos).toHaveLength(1);
    expect(permisos[0]?.data).toMatchObject({mensajeAvisoId:origen,version:1});
    const decision=comandoSchema.parse({action:'decidir',...ref,requestKey:'decision-aviso',decision:'aprobar',motivo:'Revisado'});
    await comercialEjecutar(owner,decision); await comercialEjecutar(owner,decision);
    await prepararAvisosComerciales(); await prepararAvisosComerciales();
    const jobs=await sql`select * from zernio_whatsapp_outbox where request_key like ${'comercial-aviso:'+q.cotizacionId+':%'}`;
    expect(jobs).toHaveLength(1);
    expect(await motivoBloqueoAviso(jobs[0]!.id)).toBeNull();
    await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours' where id='conv'`;
    expect(await motivoBloqueoAviso(jobs[0]!.id)).toBe('ventana_cerrada_sin_plantilla');
    await sql`update conversation set last_inbound_at=clock_timestamp(),ai_enabled=false where id='conv'`;
    expect(await motivoBloqueoAviso(jobs[0]!.id)).toBe('atencion_humana');
    await sql`update conversation set ai_enabled=true where id='conv'`;
    const wamidAprobacion="wamid-inc01-aprobacion-entregada";
    vi.mocked(enviarTextoWhatsAppZernio).mockResolvedValueOnce(wamidAprobacion);
    await barrerEnviosWhatsAppZernio();
    const [enviado]=await sql`select j.status,m.wa_message_id from zernio_whatsapp_outbox j join message m on m.id=j.message_id where j.id=${jobs[0]!.id}`;
    expect(enviado).toMatchObject({status:'completado',wa_message_id:wamidAprobacion});
    expect((await comercialLeer(owner,'conv',q.cotizacionId)).cotizaciones[0]).toMatchObject({aviso:{estado:'enviado'}});
    await barrerEnviosWhatsAppZernio();
    expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls.filter(([envio])=>envio.idempotencyKey===jobs[0]!.request_key)).toHaveLength(1);
    await applyStatusUpdate(owner.organizationId,{id:wamidAprobacion,status:'delivered',timestamp:String(Math.floor(Date.now()/1000))});
    const entregada=await comercialLeer(owner,'conv',q.cotizacionId);
    expect(entregada.cotizaciones[0]).toMatchObject({aviso:{estado:'entregado'}});
    expect(entregada.pedidos).toHaveLength(0);
    await sql`insert into message(id,organization_id,conversation_id,direction,text) values('accept-aviso',${owner.organizationId},'conv','in','Va')`;
    await call(bot,{action:'aceptar',...ref,mensajeId:'accept-aviso'});
    const pedido=await call(bot,{action:'contratar',...ref});
    expect(pedido).toMatchObject({pedido:{estado:'pendiente',enlace:null}});
    const sinConsentimiento=await sql`select count(*)::int as n from zernio_whatsapp_outbox j
      join comercial_evento e on e.data->>'jobId'=j.id where e.data->>'motivo'='consentimiento_no_acreditado'`;
    expect(sinConsentimiento[0]!.n).toBe(0);
    const otra=await preparar({conceptos:[{productoId:'estandar',cantidad:1}],especial:'Aviso incierto'});
    const r2={conversationId:'conv',cotizacionId:otra.cotizacionId,version:1};
    await sql`insert into message(id,organization_id,conversation_id,direction,text) values('consent-2',${owner.organizationId},'conv','in','Sí, avísame cuando mi cotización esté autorizada')`;
    await expect(call(bot,{action:'solicitar_aprobacion',...r2,mensajeAvisoId:'consent-2'})).rejects.toMatchObject({code:'seleccionar_negociacion'});
    await call(bot,{action:'solicitar_aprobacion',...r2});
    await sql`insert into message(id,organization_id,conversation_id,direction,text) values
      ('pregunta-2',${owner.organizationId},'conv','out','¿Quieres que te avise por este WhatsApp cuando aprueben tu cotización?')`;
    await sql`insert into message(id,organization_id,conversation_id,direction,text) values
      ('respuesta-2',${owner.organizationId},'conv','in','Claro')`;
    expect(await call(bot,{action:'solicitar_aprobacion',...r2,mensajeAvisoId:'respuesta-2'})).toMatchObject({consentimiento:{registrado:true}});
    await call(owner,{action:'decidir',...r2,decision:'aprobar',motivo:'Revisado'});
    vi.mocked(enviarTextoWhatsAppZernio).mockRejectedValueOnce(new Error('Timeout sintético'));
    await barrerEnviosWhatsAppZernio();
    const [incierto]=await sql`select status from zernio_whatsapp_outbox where request_key like ${'comercial-aviso:'+otra.cotizacionId+':%'}`;
    expect(incierto!.status).toBe('incierto');
    const llamadas=vi.mocked(enviarTextoWhatsAppZernio).mock.calls.length;
    await barrerEnviosWhatsAppZernio();
    expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls).toHaveLength(llamadas);
    const tardia=await preparar({conceptos:[{productoId:'estandar',cantidad:1}],especial:'Aviso con permiso posterior'});
    const refTardia={conversationId:'conv',cotizacionId:tardia.cotizacionId,version:1};
    await call(owner,{action:'decidir',...refTardia,decision:'aprobar',motivo:'Revisado sin permiso'});
    await prepararAvisosComerciales();
    const avisoTardio=()=>sql`select data from comercial_evento where cotizacion_id=${tardia.cotizacionId} and action='aviso_aprobacion'`;
    const [bloqueado]=await avisoTardio();
    expect(bloqueado?.data).toMatchObject({estado:'bloqueado',motivo:'consentimiento_no_acreditado'});
    expect(bloqueado?.data.jobId).toBeUndefined();
    await call(bot,{action:'solicitar_aprobacion',...refTardia});
    await sql`insert into message(id,organization_id,conversation_id,direction,text) values
      ('pregunta-tardia',${owner.organizationId},'conv','out','¿Te aviso por este WhatsApp cuando tu cotización esté aprobada?')`;
    await sql`insert into message(id,organization_id,conversation_id,direction,text) values('consent-tardio',${owner.organizationId},'conv','in','Porfa')`;
    await call(bot,{action:'solicitar_aprobacion',...refTardia,mensajeAvisoId:'consent-tardio'});
    const reactivado=await avisoTardio();
    expect(reactivado).toHaveLength(1);
    expect(reactivado[0]?.data).toMatchObject({estado:'pendiente',motivo:null});
    await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours' where id='conv'`;
    await prepararAvisosComerciales();
    expect((await avisoTardio())[0]?.data).toMatchObject({estado:'bloqueado',motivo:'ventana_cerrada_sin_plantilla'});
    await sql`update conversation set last_inbound_at=clock_timestamp() where id='conv'`;
    await prepararAvisosComerciales();
    await prepararAvisosComerciales();
    const [encolado]=await avisoTardio();
    expect(encolado?.data).toMatchObject({estado:'encolado'});
    const trabajos=await sql`select id from zernio_whatsapp_outbox where request_key like ${'comercial-aviso:'+tardia.cotizacionId+':%'}`;
    expect(trabajos).toHaveLength(1);
    await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours' where id='conv'`;
    await barrerEnviosWhatsAppZernio();
    const cerrada=await comercialLeer(owner,'conv',tardia.cotizacionId);
    expect(cerrada.cotizaciones[0]).toMatchObject({aviso:{estado:'bloqueado'}});
    expect(cerrada.eventos.find(e=>e.action==='aviso_aprobacion')).toMatchObject({
      estado_outbox:'cancelado',error_envio:'ventana_cerrada_sin_plantilla',
    });
    expect(vi.mocked(enviarTextoWhatsAppZernio).mock.calls).toHaveLength(llamadas);
    process.env.ZERNIO_WHATSAPP_ENABLED='false';
  });
});
