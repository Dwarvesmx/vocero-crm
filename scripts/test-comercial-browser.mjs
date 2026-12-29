import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import postgres from "postgres";

if(process.env.COMERCIAL_TEST!=="1"||!process.env.DATABASE_URL?.includes("127.0.0.1:55546/comercial_ui"))throw Error("Solo laboratorio sintético");
const origin="http://127.0.0.1:55547",sql=postgres(process.env.DATABASE_URL,{max:1,connection:{TimeZone:"UTC"}});
const browser=await chromium.launch({channel:"chrome",headless:true});
let neaIndisponible;
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:"dark"});
 await context.addCookies([{url:origin,name:"vocero-apariencia",value:encodeURIComponent(JSON.stringify({tema:"noche",letra:"urbanist",tamano:"normal",densidad:"normal"}))}]);
 const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const r=await context.request.post(origin+"/api/auth/sign-up/email",{headers:{origin},data:{email:"comercial@example.invalid",password:"synthetic-test-password",name:"Operador sintético"}});
 assert.equal(r.ok(),true,`Registro sintético falló ${r.status()}`);
 const [member]=await sql`select organization_id,user_id from member limit 1`;assert.ok(member);
 const org=member.organization_id;
 await sql`insert into contact(id,organization_id,wa_identity,name) values('ui-contact',${org},'525500000000','Cliente sintético')`;
 await sql`insert into conversation(id,organization_id,contact_id) values('ui-conv',${org},'ui-contact')`;
 if (process.env.REVISIONES_UI === "1") {
   const { probarBandejas }=await import("./test-bandejas.mjs");
   await probarBandejas(context,origin,true);
 } else if (process.env.ADMIN_EXEC_UI === "1") {
   neaIndisponible=createServer((req,res)=>{
     req.resume();
     setTimeout(()=>res.writeHead(503).end(),800);
   });
   await new Promise((ok,fallo)=>neaIndisponible.once("error",fallo).listen(55561,"127.0.0.1",ok));
   const sinSesion = await browser.newContext();
   assert.equal((await sinSesion.request.get(origin+"/api/admin/consulta")).status(),401);
   await sinSesion.close();
   const largo = Array.from({length:34},(_,i)=>`Detalle ${i+1}. La revisión del proyecto conserva presupuesto y fecha acordada.\n- Verificar el expediente\n- Confirmar el siguiente paso`).join("\n\n")+"\n\nFin de la respuesta de laboratorio. "+("anexo".repeat(28));
   await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at)
     select 'ui-turno-'||i,${org},${"admin:"+member.user_id},'admin_turno_ejecutivo',
       jsonb_build_object('estado','respondido','pregunta','Turno de laboratorio '||i,
         'respuesta',case when i=21 then ${largo}::text else 'Seguimiento comprobado '||i end,'modo','modelo'),
       now()-(21-i)*interval '1 hour' from generate_series(1,21) i`;
   await sql`update conversation set channel='whatsapp',last_inbound_at=now()-interval '23 hours' where id='ui-conv'`;
   await sql`insert into comercial_evento(id,organization_id,actor,action,data,created_at)
     select 'ui-pendiente-'||i,${org},'bot','consulta_interna',
       jsonb_build_object('conversationId','ui-conv','contactoId','ui-contact','proyecto','Proyecto sintético '||i,
         'tipo','alcance','consulta','Revisar la gestión del laboratorio'), now()-i*interval '2 hours'
     from generate_series(1,18) i`;
   await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado)
     select 'ui-cot-pend-'||i,${org},'ui-conv','ui-contact',1,'pendiente' from generate_series(1,2) i`;
   await sql`insert into comercial_evento(id,organization_id,actor,action,data)
     select 'ui-alerta-'||i,${org},'sistema','admin_alerta',
       jsonb_build_object('tipo','consulta','hito','urgencia','motivo','evidencia '||i) from generate_series(1,25) i`;
   const rutaAdmin="/comercial/administrador", rutaPendientes="/comercial/pendientes";
   const evidencia=resolve("../../docs/vocero/evidencias/admin-01-interfaz");
   mkdirSync(evidencia,{recursive:true});
   const sinCorte=async (pantalla,selector) => {
     assert.equal(await pantalla.locator(selector).evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,selector+" no debe desbordar en X");
     assert.equal(await pantalla.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   };
   const hastaFinal=async (pantalla, elemento) => {
     await elemento.focus();
     await pantalla.keyboard.press("End");
     await pantalla.waitForFunction(sel=>{
       const e=document.querySelector(sel);
       return e.scrollTop>0 && e.scrollHeight-e.scrollTop-e.clientHeight<3;
     },await elemento.getAttribute("data-admin-scroll")!==null ? "[data-admin-scroll]" : '[aria-label="Historial de conversación"]');
   };
   const abrirArea=async (pantalla,nombre) => {
     const nav = pantalla.getByRole("navigation",{name:"Áreas administrativas",exact:true});
     if (await pantalla.locator("[data-admin-scroll] details").first().locator("summary").filter({hasText:"Áreas ·"}).isVisible()) {
       await pantalla.locator("summary").filter({hasText:"Áreas ·"}).click();
     }
     await nav.getByRole("link",{name:nombre,exact:true}).click();
   };
   const movil=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
     deviceScaleFactor:1,colorScheme:"dark",storageState:await context.storageState()});
   const celular=await movil.newPage(); celular.on("pageerror",error=>errors.push(error.message));
   for (const [nombre,pantalla,ancho,alto] of [
     ["escritorio",page,1440,980],["portatil",page,1180,680],["movil",celular,390,844],
   ]) {
     await pantalla.setViewportSize({width:ancho,height:alto});
     if (ancho<1024) {
       await Promise.all([pantalla.waitForResponse(r=>r.url().endsWith("/api/conversations") && r.ok()),pantalla.goto(origin+"/inbox")]);
       const menu=pantalla.getByRole("button",{name:"Abrir el menú"});
       await menu.click();
       await pantalla.locator('button[aria-label="Abrir el menú"][aria-expanded="true"]').waitFor();
     } else await pantalla.goto(origin+"/inbox");
     await pantalla.getByRole("link",{name:"Lukas Administrador",exact:true}).click();
     await pantalla.getByRole("heading",{name:"Lukas Administrador",exact:true}).waitFor();
     const historial=pantalla.getByRole("region",{name:"Historial de conversación"});
     const campo=pantalla.getByRole("textbox",{name:"Mensaje para Lukas Administrador"});
     await historial.focus(); await pantalla.keyboard.press("Home");
     await pantalla.waitForFunction(()=>document.querySelector('[aria-label="Historial de conversación"]').scrollTop===0);
     await hastaFinal(pantalla,historial);
     assert.equal(await pantalla.getByText(/Fin de la respuesta de laboratorio/).isVisible(),true);
     assert.equal(await campo.evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight),true);
     await sinCorte(pantalla,"[data-admin-scroll]");
     await pantalla.screenshot({path:resolve(evidencia,`conversacion-${nombre}.png`),animations:"disabled"});
     await pantalla.getByRole("link",{name:"Ver turnos anteriores"}).click();
     await pantalla.getByText("Turno de laboratorio 1",{exact:true}).waitFor();
     await pantalla.getByRole("link",{name:"Volver a recientes"}).click();

     await abrirArea(pantalla,"Pendientes y alertas");
     await pantalla.getByRole("heading",{name:"Pendientes administrativos",exact:true}).waitFor();
     const scroll=pantalla.getByRole("region",{name:"Centro de pendientes"});
     await scroll.focus(); await pantalla.keyboard.press("Home");
     await pantalla.waitForFunction(()=>document.querySelector("[data-admin-scroll]").scrollTop===0);
     await pantalla.screenshot({path:resolve(evidencia,`filtros-${nombre}.png`),animations:"disabled"});
     await hastaFinal(pantalla,scroll);
     await pantalla.locator("summary").filter({hasText:"Historial de alertas"}).click();
     await hastaFinal(pantalla,scroll);
     assert.equal(await pantalla.getByText(/evidencia 1$/).isVisible(),true);
     await sinCorte(pantalla,"[data-admin-scroll]");
     await pantalla.screenshot({path:resolve(evidencia,`pendientes-${nombre}.png`),animations:"disabled"});
     console.log(`ADMIN-01 ${nombre} ${ancho}×${alto}: desplazamiento y últimos controles verificados.`);
   }

   await celular.goto(origin+rutaAdmin);
   const mensaje=celular.getByRole("textbox",{name:"Mensaje para Lukas Administrador"});
   await mensaje.focus();
   await celular.setViewportSize({width:390,height:520});
   await mensaje.fill("¿Qué está pendiente hoy?");
   await celular.getByRole("button",{name:"Consultar",exact:true}).click();
   await celular.getByRole("status").filter({hasText:"Vocero está procesando tu consulta."}).waitFor({state:"attached"});
   await celular.getByText("Resumen de Vocero · sin modelo",{exact:true}).waitFor();
   assert.equal(await mensaje.evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight),true);
   const [turno]=await sql`select data from comercial_evento where organization_id=${org}
     and action='admin_turno_ejecutivo' and data->>'pregunta'='¿Qué está pendiente hoy?'`;
   assert.equal(turno.data.modo,"resumen_vocero");
   assert.ok(turno.data.reservadoNanoUsd>0);
   await celular.setViewportSize({width:390,height:844});
   await abrirArea(celular,"Tareas y recordatorios");
   await celular.getByRole("textbox",{name:"Nueva tarea",exact:true}).fill("Revisar agenda sintética");
   await celular.getByRole("button",{name:"Crear tarea",exact:true}).click();
   await celular.getByText("Revisar agenda sintética",{exact:true}).click();
   await celular.getByRole("textbox",{name:"Asunto",exact:true}).fill("Revisar agenda actualizada");
   await celular.getByRole("button",{name:"Guardar cambios",exact:true}).click();
   await celular.getByText("Revisar agenda actualizada",{exact:true}).waitFor();
   await celular.reload();
   await celular.getByText("Revisar agenda actualizada",{exact:true}).waitFor();
   await abrirArea(celular,"Notas y acuerdos");
   await celular.getByRole("textbox",{name:"Nota o acuerdo",exact:true}).fill("Acuerdo personal sintético persistido");
   await celular.getByRole("button",{name:"Guardar nota",exact:true}).click();
   await celular.getByText("Acuerdo personal sintético persistido",{exact:true}).waitFor();
   await celular.reload();
   await celular.getByText("Acuerdo personal sintético persistido",{exact:true}).waitFor();
   await abrirArea(celular,"Preferencias de notificaciones");
   await celular.getByLabel("Prioridad",{exact:true}).selectOption("criticas");
   await Promise.all([celular.waitForResponse(res=>res.request().method()==="POST" && res.ok()),
     celular.getByRole("button",{name:"Guardar preferencias",exact:true}).click()]);
   await celular.reload();
   assert.equal(await celular.getByLabel("Prioridad",{exact:true}).inputValue(),"criticas");
   await abrirArea(celular,"Clientes y proyectos");
   await celular.getByRole("textbox",{name:"Nombre del cliente o proyecto"}).fill("sintético");
   await celular.getByRole("button",{name:"Buscar",exact:true}).click();
   await celular.getByRole("link",{name:"Cliente sintético",exact:true}).waitFor();
   await abrirArea(celular,"Resumen ejecutivo");
   await celular.getByRole("link",{name:/Total 2 Cotizaciones pendientes/}).click();
   await celular.getByText(/2 en la vista/).first().waitFor();
   await celular.getByRole("textbox",{name:"Proyecto",exact:true}).fill("Proyecto sintético");
   await celular.getByLabel("Tipo de gestión",{exact:true}).selectOption("consulta");
   await celular.getByLabel("Estado",{exact:true}).selectOption("");
   await celular.getByLabel("Agrupar por",{exact:true}).selectOption("tipo");
   await celular.getByRole("button",{name:"Aplicar filtros",exact:true}).click();
   await celular.getByRole("heading",{name:"Consulta",exact:true}).waitFor();
   const siguiente=celular.getByRole("link",{name:"Siguiente",exact:true});
   await siguiente.click();
   await celular.getByText("Página 2 de 2",{exact:true}).waitFor();
   await movil.close();

   const otro=await browser.newContext();
   const emailOtro="otro-admin@example.invalid";
   assert.equal((await context.request.post(origin+"/api/settings/team",{headers:{origin},data:{
     email:emailOtro,password:"synthetic-test-password",name:"Otro equipo",
   }})).status(),201);
   const [usuarioOtro]=await sql`select id from "user" where email=${emailOtro}`;
   await sql`insert into organization(id,name) values('ui-otra-org','Otro equipo sintético')`;
   await sql`update member set organization_id='ui-otra-org',role='owner' where user_id=${usuarioOtro.id}`;
   assert.equal((await otro.request.post(origin+"/api/auth/sign-in/email",{headers:{origin},data:{
     email:emailOtro,password:"synthetic-test-password",
   }})).status(),200);
   assert.equal((await otro.request.get(origin+"/api/admin/consulta?contacto=ui-contact")).status(),404);
   const paginaOtro=await otro.newPage();
   await paginaOtro.goto(origin+rutaAdmin);
   await paginaOtro.getByRole("heading",{name:"Lukas Administrador",exact:true}).waitFor();
   assert.equal(await paginaOtro.getByText("Turno de laboratorio 21",{exact:true}).count(),0);
   await sql`update member set role='member' where organization_id='ui-otra-org'`;
   assert.equal((await otro.request.get(origin+"/api/admin/consulta")).status(),403);
   await paginaOtro.goto(origin+"/inbox");
   await paginaOtro.getByRole("link",{name:"Bandeja",exact:true}).waitFor();
   assert.equal(await paginaOtro.getByRole("link",{name:"Lukas Administrador",exact:true}).count(),0);
   await otro.close();
   const navegadorLocal={waitUntil:"domcontentloaded",timeout:90_000};
   await page.goto(origin+"/inbox",navegadorLocal);
   await page.getByText("Cliente sintético",{exact:true}).first().waitFor();
   assert.equal(await page.locator(".app-marco main").first().evaluate(e=>getComputedStyle(e).overflowY),"hidden");
   await page.goto(origin+"/pipeline",navegadorLocal);
   assert.equal(await page.locator(".app-marco main").first().evaluate(e=>getComputedStyle(e).overflowY),"hidden");
   await page.goto(origin+"/comercial",navegadorLocal);
   await page.getByRole("link",{name:"Pendientes administrativos",exact:true}).waitFor();
   assert.deepEqual(errors,[]);
   console.log("ADMIN-01: historial paginado, teclado emulado, filtros, persistencia, Nea inaccesible y aislamiento comprobados.");
 } else if (process.env.LUK_AS02_UI === "1") {
   await sql`insert into message(id,organization_id,conversation_id,direction,text,scope_kind)
     values('ui-consulta-origen',${org},'ui-conv','in','¿Pueden evaluar esta campaña?','commercial')`;
   const datos={conversationId:"ui-conv",contactoId:"ui-contact",mensajeOrigenId:"ui-consulta-origen",
     proyecto:"Campaña de muestra",tipo:"disponibilidad",consulta:"¿Pueden evaluar esta campaña?"};
   await sql`insert into comercial_evento(id,organization_id,actor,action,data)
     values('ui-consulta',${org},'bot:ui-conv','consulta_interna',${JSON.stringify(datos)}::text::jsonb)`;
   await page.setViewportSize({width:390,height:844});
   const carga=page.waitForResponse(r=>r.url().endsWith("/api/comercial")&&r.request().method()==="GET"&&r.ok());
   await page.goto(origin+"/comercial");
   assert.equal((await (await carga).json()).consultas[0]?.proyecto,"Campaña de muestra");
   await page.getByRole("button",{name:/Consultas internas/}).click();
   await page.getByRole("button",{name:/Abrir consulta/}).click();
   await page.getByRole("heading",{name:"Campaña de muestra"}).waitFor();
   await page.getByRole("button",{name:"Tomar en revisión"}).click();
   await page.getByText("En revisión",{exact:true}).waitFor();
   await page.getByText("ui-consulta",{exact:true}).waitFor();
   await page.getByText("Sin solicitud de aviso registrada.",{exact:true}).waitFor();
   const campo=page.getByRole("textbox",{name:"Respuesta para el prospecto"});
   const guardar=page.getByRole("button",{name:"Guardar resolución"});
   const larga="Información para revisar la campaña. ".repeat(45).trim();
   const excedida=larga.repeat(4);
   await campo.fill(excedida);
   assert.equal(await campo.inputValue(),excedida);
   assert.equal(await guardar.isDisabled(),true);
   await campo.fill(larga);
   assert.equal(await guardar.isEnabled(),true);
   await guardar.click();
   await page.getByText("Resolución emitida",{exact:true}).waitFor();
   await page.getByText(larga,{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
   assert.deepEqual(errors,[]);
   const { probarBandejas }=await import("./test-bandejas.mjs");
   await probarBandejas(context,origin);
   console.log("Consultas internas: lectura, toma y resolución mediante sesión real de Vocero en Chrome a 390 px.");
 } else if (process.env.CLIP_TEST === "1") {
   const quote="ui-clip-cotizacion", pedido="ui-clip-pedido";
   const publicId="e1961597-eccd-4bf5-94f3-c343d529caaa", link="https://pago.clip.mx/"+publicId;
   await sql`insert into message(id,organization_id,conversation_id,direction,text)
     values('ui-clip-aceptacion',${org},'ui-conv','in','Acepto la cotización aprobada')`;
   await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado,aprobada_version,accepted_message_id)
     values(${quote},${org},'ui-conv','ui-contact',1,'aceptada',1,'ui-clip-aceptacion')`;
   await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot)
     values('ui-clip-version',${org},${quote},1,'{"unico":149900,"mensual":0,"moneda":"MXN","conceptos":[],"condiciones":"Servicio sintético"}'::jsonb)`;
   await sql`insert into comercial_pedido(id,organization_id,cotizacion_id,version) values(${pedido},${org},${quote},1)`;
   await sql`insert into comercial_cobro_clip(pedido_id,organization_id,intento_id,clip_id,importe,estado,url,expires_at)
     values(${pedido},${org},'bc631b13-bda7-4473-9181-bc43e04dfa28',${publicId},149900,'generado',${link},now()+interval '1 day')`;

   async function abrirCobros(metodo=/Clip/) {
     const carga=page.waitForResponse(r=>r.url().endsWith("/api/comercial")&&r.request().method()==="GET"&&r.ok());
     await page.goto(origin+"/comercial");
     await carga;
     await page.getByRole("button",{name:"Contrataciones y pagos",exact:true}).click();
     await page.getByRole("button",{name:/Abrir contratación/}).filter({hasText:metodo}).click();
   }
   await abrirCobros();
   await page.getByText(/Clip · Enlace generado · .*1,499/).waitFor();
   assert.equal(await page.getByRole("link",{name:"Abrir enlace de Clip"}).getAttribute("href"),link);
   assert.equal(await page.getByRole("button",{name:"Guardar cobro",exact:true}).count(),0);
   const sobreescritura=await context.request.post(origin+"/api/comercial",{headers:{origin},data:{
     action:"pago",requestKey:"clip-ui-bypass",conversationId:"ui-conv",cotizacionId:quote,version:1,
     estado:"pagado",evidencia:"Intento sintético de confirmación manual",
   }});
   assert.equal(sobreescritura.status(),409);
   assert.equal((await sobreescritura.json()).error.code,"clip_gestionado_por_proveedor");

   const retorno=await context.newPage();
   await retorno.goto(origin+"/clip/retorno?status=success&amount=1");
   await retorno.getByRole("heading",{name:"Regresa a tu conversación"}).waitFor();
   assert.equal((await sql`select estado from comercial_pedido where id=${pedido}`)[0].estado,"pendiente");
   await retorno.close();

   await sql`update comercial_pedido set estado='pagado',evidencia='Clip Checkout · recibo clip-local' where id=${pedido}`;
   await sql`update comercial_cobro_clip set estado='pagado',metodo='CARD',recibo='clip-local',verified_at=now() where pedido_id=${pedido}`;
   await abrirCobros();
   await page.getByText(/Clip · Pago confirmado · .*1,499/).waitFor();
   assert.equal(await page.getByText("Recibo Clip · clip-local",{exact:true}).count(),1);
   assert.equal(await page.getByRole("link",{name:"Abrir enlace de Clip"}).count(),0);
   await page.setViewportSize({width:390,height:844});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
   await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado,aprobada_version,accepted_message_id)
     select 'ui-manual-cotizacion',organization_id,conversation_id,contact_id,version,estado,aprobada_version,accepted_message_id
     from comercial_cotizacion where id=${quote}`;
   await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot)
     select 'ui-manual-version',organization_id,'ui-manual-cotizacion',version,snapshot from comercial_version where cotizacion_id=${quote}`;
   await sql`insert into comercial_pedido(id,organization_id,cotizacion_id,version) values('ui-manual-pedido',${org},'ui-manual-cotizacion',1)`;
   await abrirCobros(/Método sin registrar/);
   const manual=page.locator("#pedido-ui-manual-pedido");
   await manual.getByLabel("Estado de pago").selectOption("pagado");
   await manual.getByRole("button",{name:"Guardar cobro",exact:true}).click();
   await page.getByRole("status").filter({hasText:"falta evidencia"}).waitFor();
   await manual.getByLabel("Evidencia revisada (referencia)",{exact:true}).fill("Recibo sintético cotejado");
   await manual.getByRole("button",{name:"Guardar cobro",exact:true}).click();
   await manual.getByText("Pago confirmado",{exact:true}).waitFor();
   console.log("Panel Clip, retorno y cobro manual probados en Chrome con datos sintéticos, a 1440 y 390 px.");
 } else {
 await page.goto(origin+"/comercial");await page.getByRole("heading",{name:"Comercial",exact:true}).waitFor();
 await page.getByRole("button",{name:"Catálogo y extras",exact:true}).click();
 await page.getByRole("button",{name:"Mantenimiento",exact:true}).click();
 const loaded=page.waitForResponse(r=>r.url().endsWith("/api/comercial")&&r.request().method()==="POST");
 page.once("dialog",dialog=>dialog.accept());
 await page.getByRole("button",{name:"Cargar catálogo V3"}).click();const seed=await loaded;assert.equal(seed.status(),200,await seed.text());
 await page.getByRole("button",{name:"Servicios",exact:true}).click();
 const moto=process.env.MOTO_ONLY==="1";
 const dir=resolve("../tmp/moto01-evidencia");
 async function captura(nombre,width,height){
   await page.setViewportSize({width,height});
   await page.getByRole("region",{name:"Panel comercial"}).evaluate(el=>el.scrollTo(0,0));
   const cabe=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('main,[aria-label="Panel comercial"]')].every(el=>el.scrollWidth<=el.clientWidth+1));
   assert.ok(cabe,`Desbordamiento en ${nombre} a ${width} px`);
   await page.screenshot({path:resolve(dir,`${nombre}-${width}.png`),animations:"disabled"});
 }
 if(moto){
   mkdirSync(dir,{recursive:true});
   const buscador=page.getByRole("searchbox",{name:"Buscar concepto"});
   await buscador.fill("web");
   await page.getByRole("button",{name:"Editar web",exact:true}).waitFor();
   await page.getByText(/^Filtros ·/).click();
   await page.getByLabel("Tipo de concepto").selectOption("extra");
   await page.getByRole("button",{name:"Editar web",exact:true}).waitFor({state:"hidden"});
   await page.getByLabel("Tipo de concepto").selectOption("");
   await buscador.clear();
   for(const [width,height] of [[360,800],[390,844],[430,900],[820,1000],[1440,1000]])await captura("catalogo",width,height);
 }
 await page.getByRole("button",{name:"Editar web",exact:true}).click();
 await page.getByLabel("Familia",{exact:true}).selectOption("presencia_digital");
 await page.getByRole("button",{name:"Precios",exact:true}).click();
 await page.getByLabel("Autorización de precio").selectOption("aprobado");
 const [original]=await sql`select data from comercial_catalogo where organization_id=${org} and id='web'`;
 if(moto){
   await page.getByRole("button",{name:"Alcance",exact:true}).click();
   await page.getByRole("button",{name:"Agregar límite",exact:true}).click();
   await page.getByLabel("Parámetro",{exact:true}).last().fill("fichas_laboratorio");
   await page.getByLabel("Valor",{exact:true}).last().fill("3");
   await captura("editor-alcance",390,844);
   await page.getByRole("button",{name:"Adicionales",exact:true}).click();
   const compatibles=page.getByRole("group",{name:"Conceptos compatibles"});
   await compatibles.getByRole("searchbox").fill("extra-01");
   const extra=compatibles.getByRole("checkbox").first();
   await extra.check();
   await captura("editor-adicionales",390,844);
   await page.getByRole("button",{name:"Alcance",exact:true}).click();
   assert.equal(await page.getByLabel("Valor",{exact:true}).last().inputValue(),"3");
   await page.getByRole("button",{name:"Publicación",exact:true}).click();
   await captura("editor-revision",1440,1000);
 }
 await page.getByRole("button",{name:"Guardar borrador",exact:true}).click();
 await page.getByRole("button",{name:"Revisiones",exact:true}).click();
 await page.getByRole("button",{name:"Aprobar y publicar v1",exact:true}).waitFor();
 assert.equal((await sql`select data->>'precioEstado' as estado from comercial_catalogo where organization_id=${org} and id='web'`)[0].estado,"orientativo");
 if(moto){
   const [draft]=await sql`select data from comercial_ficha_revision where organization_id=${org} and producto_id='web'`;
   assert.deepEqual(draft.data.limites,{...original.data.limites,fichas_laboratorio:3});
   assert.deepEqual(draft.data.caracteristicas,original.data.caracteristicas);
   assert.ok(draft.data.compatibles.includes("extra-01"));
 }
 await page.getByRole("button",{name:"Aprobar y publicar v1",exact:true}).click();
 await page.getByRole("button",{name:"Confirmar publicación",exact:true}).click();
 await page.getByText("Publicada v1",{exact:true}).filter({visible:true}).waitFor();
 if(moto){
   const quote="9fab132c-2dea-4e72-95fb-03f93f1f68df";
   await sql`insert into message(id,organization_id,conversation_id,direction,text) values('ui-moto-aceptacion',${org},'ui-conv','in','Acepto la cotización aprobada')`;
   await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado,aprobada_version,accepted_message_id) values(${quote},${org},'ui-conv','ui-contact',1,'aceptada',1,'ui-moto-aceptacion')`;
   await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot) values('ui-moto-version',${org},${quote},1,${sql.json({unico:149900,mensual:0,moneda:"MXN",conceptos:[],especial:"Sitio de taller",condiciones:"Servicio sintético"})})`;
   await sql`insert into comercial_pedido(id,organization_id,cotizacion_id,version) values('ui-moto-pedido',${org},${quote},1)`;
   await page.reload();
   await page.getByRole("button",{name:/Sitio de taller/}).click();
   await page.getByRole("article").getByText("Aceptada",{exact:true}).waitFor();
   await captura("cotizaciones",390,844);
   await page.getByRole("button",{name:"Contrataciones y pagos",exact:true}).click();
   await page.getByRole("button",{name:/Abrir contratación/}).waitFor();
   await captura("contrataciones",390,844);
   await page.getByRole("button",{name:"Catálogo y extras",exact:true}).click();
   await page.getByRole("button",{name:"Servicios",exact:true}).click();
   await page.getByRole("button",{name:"Nuevo concepto",exact:true}).click();
   await page.getByLabel("Nombre comercial",{exact:true}).fill("Soporte sintético");
   await page.getByLabel("Descripción comercial",{exact:true}).fill("Servicio de prueba");
   await page.getByLabel("Familia",{exact:true}).selectOption("consultoria");
   await page.getByRole("button",{name:"Precios",exact:true}).click();
   await page.getByLabel("Condiciones comerciales",{exact:true}).fill("Condiciones de laboratorio");
   const aviso=page.waitForEvent("dialog",{timeout:5000});
   const cerrar=page.getByRole("button",{name:"Cerrar",exact:true}).click();
   const confirmacion=await aviso;
   await confirmacion.dismiss();
   await cerrar;
   assert.equal(await page.getByLabel("Condiciones comerciales",{exact:true}).inputValue(),"Condiciones de laboratorio");
   await page.getByRole("button",{name:"Guardar borrador",exact:true}).click();
   await page.getByRole("button",{name:"Nuevo concepto",exact:true}).waitFor();
   const [nuevo]=await sql`select data,publicada_at from comercial_ficha_revision where organization_id=${org} and producto_id='soporte-sintetico'`;
   assert.equal(nuevo.publicada_at,null);
   assert.equal(nuevo.data.unico,null);
   assert.equal((await sql`select 1 from comercial_catalogo where organization_id=${org} and id='soporte-sintetico'`).length,0);
 }
 if(process.env.MOTO_ONLY!=="1"){
 await page.getByRole("button",{name:"Cotizaciones y aprobaciones",exact:true}).click();
 await page.getByLabel("Conversación",{exact:true}).fill("ui-conv");await page.getByLabel("Producto",{exact:true}).selectOption("web");
 let perdido=false;const keys=[];
 await page.route("**/api/comercial",async route=>{
   const request=route.request();
   if(request.method()==="POST"&&request.postDataJSON()?.action==="preparar"){
     keys.push(request.postDataJSON().requestKey);
     if(!perdido){perdido=true;assert.equal((await route.fetch()).status(),200);await route.abort();return;}
   }
   await route.continue();
 });
 await page.getByRole("button",{name:"Preparar cotización",exact:true}).click();await page.getByRole("status").filter({hasText:/fetch/i}).waitFor();
 await page.getByRole("button",{name:"Preparar cotización",exact:true}).click();await page.getByText(/v1 · aprobada/).waitFor();
 assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
 const [quotes]=await sql`select count(*)::int as n from comercial_cotizacion where organization_id=${org}`;assert.equal(quotes.n,1);
 assert.equal(await page.getByRole("link",{name:"Abrir conversación",exact:true}).getAttribute("href"),"/inbox?conversation=ui-conv");
 await page.getByText("Modificar propuesta (crea nueva versión)",{exact:true}).click();
 await page.getByLabel("Desarrollo especial",{exact:true}).fill("Alcance especial sintético");
 await page.getByRole("button",{name:"Crear revisión pendiente",exact:true}).click();await page.getByText(/v2 · pendiente/).waitFor();
 await page.getByPlaceholder("Motivo de decisión").fill("Alcance e importe cotejados");
 await page.getByRole("button",{name:"Registrar decisión",exact:true}).click();await page.getByText(/v2 · aprobada/).waitFor();
 await sql`insert into message(id,organization_id,conversation_id,direction,text) values('ui-aceptacion',${org},'ui-conv','in','Acepto la cotización v2')`;
 await page.getByLabel("Mensaje de aceptación",{exact:true}).fill("ui-aceptacion");await page.getByRole("button",{name:"Registrar aceptación",exact:true}).click();await page.getByText(/v2 · aceptada/).waitFor();
 await page.getByRole("button",{name:"Crear contratación",exact:true}).click();await page.getByRole("status").filter({hasText:"Guardado"}).waitFor();
 await page.getByRole("button",{name:"Contrataciones y pagos",exact:true}).click();await page.getByRole("heading",{name:/Pedido .*pendiente/}).waitFor();
 await page.getByLabel("Enlace HTTPS aprobado",{exact:true}).fill("https://payments.example.com/prueba-sintetica");await page.getByLabel("Estado de pago").selectOption("en_verificacion");
 await page.getByRole("button",{name:"Guardar cobro",exact:true}).click();await page.getByRole("link",{name:"Enlace de cobro autorizado",exact:true}).waitFor();
 assert.equal(await page.getByRole("link",{name:"Enlace de cobro autorizado"}).getAttribute("href"),"https://payments.example.com/prueba-sintetica");
 await page.getByLabel("Estado de pago").selectOption("pagado");await page.getByRole("button",{name:"Guardar cobro",exact:true}).click();await page.getByRole("status").filter({hasText:"falta evidencia"}).waitFor();
 await page.getByLabel("Evidencia revisada (referencia)",{exact:true}).fill("Transferencia sintética cotejada por administrador");await page.getByRole("button",{name:"Guardar cobro",exact:true}).click();await page.getByRole("heading",{name:/Pedido .*pagado/}).waitFor();
 await page.getByRole("button",{name:"Cotizaciones y aprobaciones",exact:true}).click();await page.getByRole("button",{name:/Ver historial/}).click();await page.getByRole("heading",{name:"Historial de versiones y decisiones"}).waitFor();
 const dir=resolve("../tmp/comercial-evidencia");mkdirSync(dir,{recursive:true});
 for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){await page.setViewportSize(viewport);await page.screenshot({path:resolve(dir,`comercial-${viewport.width}.png`),fullPage:true});}
 }
 }
 // Sesión real member: lectura, escritura y página administrativa denegadas.
 await sql`update member set role='member' where user_id=${member.user_id}`;
 const forbidden=await context.request.get(origin+"/api/comercial");assert.equal(forbidden.status(),403);
 const denied=await context.request.post(origin+"/api/comercial",{headers:{origin},data:{action:"sembrar",requestKey:"member-denied"}});assert.equal(denied.status(),403);
 const csrf=await context.request.post(origin+"/api/comercial",{headers:{origin:"https://evil.example.com"},data:{action:"sembrar",requestKey:"csrf-denied"}});assert.equal(csrf.status(),403);
 const anonymous=await browser.newContext();assert.equal((await anonymous.request.get(origin+"/api/comercial")).status(),401);await anonymous.close();
 assert.deepEqual(errors,[]);
 if(process.env.LUK_AS02_UI==="1")console.log("Consultas internas: permisos y CSRF comprobados.");
 else if(process.env.REVISIONES_UI==="1")console.log("Revisiones y permisos comprobados.");
 else if(process.env.MOTO_ONLY==="1")console.log("UI real: borrador y publicación de ficha MOTO-01, permisos y CSRF aprobados.");
 else if(process.env.CLIP_TEST!=="1")console.log("UI real: catálogo → aprobación v2 → aceptación → contratación → enlace → pago con evidencia; permisos/CSRF y capturas 1440/390 aprobados.");
 await context.close();
}finally{await browser.close();if(neaIndisponible)await new Promise(ok=>neaIndisponible.close(ok));await sql.end();}
