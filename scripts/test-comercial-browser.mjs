import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import postgres from "postgres";

if(process.env.COMERCIAL_TEST!=="1"||!process.env.DATABASE_URL?.includes("127.0.0.1:55546/comercial_ui"))throw Error("Solo laboratorio sintético");
const origin="http://127.0.0.1:55547",sql=postgres(process.env.DATABASE_URL,{max:1,connection:{TimeZone:"UTC"}});
const browser=await chromium.launch({channel:"chrome",headless:true});
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const r=await context.request.post(origin+"/api/auth/sign-up/email",{headers:{origin},data:{email:"comercial@example.invalid",password:"synthetic-test-password",name:"Operador sintético"}});
 assert.equal(r.ok(),true,`Registro sintético falló ${r.status()}`);
 const [member]=await sql`select organization_id,user_id from member limit 1`;assert.ok(member);
 const org=member.organization_id;
 await sql`insert into contact(id,organization_id,wa_identity,name) values('ui-contact',${org},'525500000000','Cliente sintético')`;
 await sql`insert into conversation(id,organization_id,contact_id) values('ui-conv',${org},'ui-contact')`;
 if (process.env.CLIP_TEST === "1") {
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

   async function abrirCobros() {
     const carga=page.waitForResponse(r=>r.url().endsWith("/api/comercial")&&r.request().method()==="GET"&&r.ok());
     await page.goto(origin+"/comercial");
     await carga;
     await page.getByRole("button",{name:"Contrataciones y pagos",exact:true}).click();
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
   await abrirCobros();
   const manual=page.locator("article").filter({hasText:"Pedido ui-manual-pedido"});
   await manual.getByLabel("Estado de pago").selectOption("pagado");
   await manual.getByRole("button",{name:"Guardar cobro",exact:true}).click();
   await page.getByRole("status").filter({hasText:"falta evidencia"}).waitFor();
   await manual.getByLabel("Evidencia revisada (referencia)",{exact:true}).fill("Recibo sintético cotejado");
   await manual.getByRole("button",{name:"Guardar cobro",exact:true}).click();
   await manual.getByRole("heading",{name:"Pedido ui-manual-pedido · pagado"}).waitFor();
   console.log("Panel Clip, retorno y cobro manual probados en Chrome con datos sintéticos, a 1440 y 390 px.");
 } else {
 await page.goto(origin+"/comercial");await page.getByRole("heading",{name:"Comercial",exact:true}).waitFor();
 await page.getByRole("button",{name:"Catálogo y extras",exact:true}).click();
 const loaded=page.waitForResponse(r=>r.url().endsWith("/api/comercial")&&r.request().method()==="POST");
 await page.getByRole("button",{name:"Cargar catálogo V3"}).click();const seed=await loaded;assert.equal(seed.status(),200,await seed.text());await page.getByRole("button",{name:"Editar tarjeta",exact:true}).waitFor();
 await page.getByRole("button",{name:"Editar web",exact:true}).click();
 await page.getByLabel("Autorización de precio").selectOption("aprobado");
 await page.getByLabel("Familia",{exact:true}).selectOption("presencia_digital");
 await page.getByRole("button",{name:"Guardar borrador",exact:true}).click();
 await page.getByRole("button",{name:"Aprobar y publicar v1",exact:true}).waitFor();
 assert.equal((await sql`select data->>'precioEstado' as estado from comercial_catalogo where organization_id=${org} and id='web'`)[0].estado,"orientativo");
 await page.getByRole("button",{name:"Aprobar y publicar v1",exact:true}).click();
 await page.getByText(/Página web · v1 · Publicada/).waitFor();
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
 if(process.env.MOTO_ONLY==="1")console.log("UI real: borrador y publicación de ficha MOTO-01, permisos y CSRF aprobados.");
 else if(process.env.CLIP_TEST!=="1")console.log("UI real: catálogo → aprobación v2 → aceptación → contratación → enlace → pago con evidencia; permisos/CSRF y capturas 1440/390 aprobados.");
 await context.close();
}finally{await browser.close();await sql.end();}
