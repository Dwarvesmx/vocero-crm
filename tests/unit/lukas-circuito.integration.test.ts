import { it, expect, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';

// Solo contexto de ejecución de Next: no reemplaza handlers, auth ni servicios.
const framework = vi.hoisted(() => ({ context: null as AsyncLocalStorage<Headers> | null, after: [] as (()=>Promise<unknown>)[] }));
vi.mock('next/headers',()=>({headers:async()=>framework.context!.getStore()!}));
vi.mock('next/server',()=>({after:(fn:()=>Promise<unknown>)=>framework.after.push(fn)}));
import { getAuth } from '@/lib/auth';
import { getDb, getSql } from '@/lib/db';
import * as comercial from '@/app/api/comercial/route';
import * as botComercial from '@/app/api/bot/comercial/route';
import * as context from '@/app/api/bot/context/route';
import * as profile from '@/app/api/bot/profile/route';
import * as messages from '@/app/api/bot/messages/route';
import * as typing from '@/app/api/bot/typing/route';
import * as handoff from '@/app/api/bot/handoff/route';
import * as knowledge from '@/app/api/bot/knowledge/route';
import * as botMedia from '@/app/api/bot/media/[mediaId]/route';
import * as proxyIA from '@/app/api/bot/llm/[...ruta]/route';
import { purgarAdjuntosZernio } from '@/server/zernio/whatsapp-retencion';
import * as webhook from '@/app/api/webhooks/zernio-whatsapp/route';
import { idPedidoPilotoClip } from '@/server/comercial/clip/pedido-piloto';
import * as webhookClip from '@/app/api/webhooks/clip/route';
import { guardarZernioWhatsApp } from '@/server/zernio/whatsapp-credenciales';
import { procesarEvento, detenerBarrido } from '@/server/webhooks/worker';
import { tanda, detenerWorker } from '@/server/dispatch/worker';
import { prepararAvisosComerciales } from '@/server/comercial/avisos';
import { comercialEjecutar } from '@/server/comercial/service';
import { comandoSchema } from '@/server/comercial/contracts';
import { barrerEnviosWhatsAppZernio, detenerEnviosWhatsAppZernio } from '@/server/zernio/whatsapp-outbox';

it.skipIf(process.env.COMERCIAL_TEST!=='1')('Lukas: circuito real único con PostgreSQL aislado',async()=>{
  if(!process.env.DATABASE_URL?.includes('@127.0.0.1:55546/postgres'))throw Error('Solo clúster efímero');
  getDb(); const sql=getSql();
  const [identity]=await sql`select current_setting('data_directory') as dir`;
  expect(String(identity!.dir).replaceAll('\\','/')).toContain('/tmp/comercial-pg-');
  framework.context=new AsyncLocalStorage<Headers>();
  const origin='http://127.0.0.1:55548', key=process.env.BOT_API_KEY!, signature='synthetic-webhook-signature';
  const pruebaClip=process.env.CLIP_TEST==='1', pagoId=randomUUID(), refundId=randomUUID();
  let clipId=randomUUID(), metodosEsperados=['debit','credit','cash'];
  const automatico=process.env.CLIP_AUTO_TEST==='1';
  const pruebaMetodos=process.env.CLIP_METODOS_TEST==='1';
  const general=process.env.CLIP_GENERAL_TEST==='1';
  let plantillaCompatible=!general;
  let versionObjetivo=1;
  let aceptarContextual=false;
  const urlPago='https://pago.clip.mx/'+clipId, appPublica='https://vocero.example.com';
  let clipPosts=0, clipGets=0, consultaFalla=false, pruebaConcurrente=false, unix=Date.now();
  let checkout: Record<string,unknown>={}, proveedorModo='normal', pagoEstado='approved';
  const checkoutsConcurrentes=new Map<string,Record<string,unknown>>();
  const huérfano=randomUUID();
  const calls:Record<string,unknown>[]=[], sends:Record<string,unknown>[]=[], checks:Record<string,unknown>[]=[];
  const neaPath=resolve(process.env.NEA_COMERCIAL_PATH??'../nea-catalogo-consolidado');
  const revision=(cwd:string)=>execFileSync('git',['rev-parse','HEAD'],{cwd,windowsHide:true,encoding:'utf8'}).trim();
  const report:Record<string,unknown>={estado:'BLOQUEADO',fecha:new Date().toISOString(),fuentes:{vocero:revision(resolve('.')),nea:revision(neaPath)},entorno:'PostgreSQL 16 local descartable, datos sintéticos',simulaciones:['Respuestas HTTP OpenRouter','Aceptación HTTP y ACK firmado de Zernio',...(pruebaClip?['Clip Checkout, pagos y reembolsos']:[])],calls,sends,checks};
  let cookie='',org='',conv='',quote='',phase='informacion',modelStep=0,child:ReturnType<typeof spawn>|undefined,childLog='';
  let adjuntoEsperado="", transcripciones=0;
  let resetInvocado=false;
  const routes:Record<string,Record<string,unknown>>={
    '/api/comercial':comercial,'/api/bot/comercial':botComercial,'/api/bot/context':context,
    '/api/bot/profile':profile,'/api/bot/messages':messages,'/api/bot/typing':typing,
    '/api/bot/handoff':handoff,'/api/bot/knowledge':knowledge,'/api/webhooks/zernio-whatsapp':webhook,'/api/webhooks/clip':webhookClip,
  };
  const realFetch=globalThis.fetch;
  let perderAckDespacho=false;
  vi.stubGlobal('fetch',async(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    const url=new URL(input instanceof Request?input.url:String(input));
    if(pruebaClip && url.hostname==='api.payclip.com'){
      expect(new Headers(init?.headers).get('authorization')).toBe('Basic '+Buffer.from('local-api:local-secret').toString('base64'));
      if(url.pathname==='/v2/checkout' && init?.method==='POST'){
        clipPosts++;
        await new Promise(resolve=>setTimeout(resolve,100));
        const body=JSON.parse(String(init.body));
        expect(body).toMatchObject({currency:'MXN',metadata:{external_reference:expect.any(String)},
          custom_payment_options:{payment_method_types:metodosEsperados}});
        const id=proveedorModo==='incierto'?huérfano:proveedorModo==='concurrente'?randomUUID():clipId;
        const creado={...body,payment_request_id:id,payment_request_url:'https://pago.clip.mx/'+id,status:'CHECKOUT_CREATED',
          modified_at:new Date(unix).toISOString(),expires_at:new Date(unix+86400000).toISOString()};
        if(proveedorModo==='rechazo') return Response.json({error:'rechazo sintético'},{status:400});
        if(proveedorModo==='concurrente') checkoutsConcurrentes.set(id,creado);
        else checkout=creado;
        if(proveedorModo==='incierto') throw Error('Clip creó el enlace y se perdió la respuesta');
        return Response.json(creado);
      }
      const concurrente=checkoutsConcurrentes.get(url.pathname.split('/').at(-1) ?? '');
      if(concurrente && init?.method!=='POST') return Response.json(concurrente);
      if(url.pathname==='/v2/checkout/'+checkout.payment_request_id){
        clipGets++;
        return consultaFalla ? Response.json({error:'sintético'},{status:503}) : Response.json(checkout);
      }
      if(url.pathname==='/payments/'+pagoId) return Response.json({id:pagoId,receipt_no:'clip-local',currency:'MXN',amount:checkout.amount,
        payment_method:{type:'credit_card',card:{bin:'campo descartado'}},status:pagoEstado});
      if(url.pathname==='/refunds/'+refundId) return Response.json({id:refundId,status:'approved',amount:checkout.amount,currency:'MXN',
        reference:{type:'payment',id:pagoId}});
      throw Error('Endpoint Clip sin fixture');
    }
    if(url.hostname!=='127.0.0.1')throw Error('Red externa prohibida');
    if(perderAckDespacho&&url.href===process.env.BRAIN_DISPATCH_URL){
      perderAckDespacho=false;
      const accepted=await realFetch(input,init);
      expect(accepted.status).toBe(200);
      await accepted.body?.cancel();
      throw Error('ACK del despacho perdido después de persistir en Nea');
    }
    return realFetch(input,init);
  });
  function modelReply(body:{model:string;messages:{role:string;content:string}[];
    tools?:{function:{name:string;parameters:{properties:Record<string,unknown>}}}[]}) {
    const tool=(name:string,args:Record<string,unknown>)=>({role:'assistant',content:null,tool_calls:[{id:`${phase}-${modelStep}`,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
    const evidencia=body.messages.findLast(m=>m.role==='user')?.content;
    if(body.model==='fixture-es-mx'){
      expect(body.messages[0]?.content).toEqual(expect.arrayContaining([
        expect.objectContaining({type:'input_audio',input_audio:{data:expect.stringMatching(/^UklGR/),format:'wav'}}),
      ]));
      transcripciones++;
      return {role:'assistant',content:'El menú incluye flanes de vainilla.'};
    }
    modelStep++;
    if(phase==='formatos_media'){
      const entrada=body.messages.findLast(m=>m.role==='user')?.content;
      if(adjuntoEsperado.startsWith("data:"))
        expect(entrada).toEqual(expect.arrayContaining([expect.objectContaining({
          type:'image_url',image_url:{url:expect.stringContaining(adjuntoEsperado)},
        })]));
      else expect(entrada).toContain(adjuntoEsperado);
      return {role:'assistant',content:adjuntoEsperado.startsWith("data:")?'Recibí la imagen para revisarla.':`Del archivo recuperé: ${adjuntoEsperado}.`};
    }
    if(phase==='continuidad_media'){
      expect(body.messages.filter(m=>m.role==='user').map(m=>m.content).join(' ')).toContain('flanes de vainilla');
      return {role:'assistant',content:'Los flanes de vainilla se pueden agrupar en postres fríos.'};
    }
    if(phase==='presupuesto_normal') return {role:'assistant',content:'El catálogo muestra tus postres por categorías y permite que tus clientes consulten cada ficha por WhatsApp. Podemos revisar cuáles fotos y descripciones ya tienes para facilitar la preparación.'};
    if(phase==='presupuesto_agotado') throw Error('El proveedor no debe recibir solicitudes sin cupo');
    if(phase==='multimedia'){
      const entrada=body.messages.findLast(m=>m.role==='user')?.content;
      expect(entrada).toEqual(expect.arrayContaining([
        expect.objectContaining({type:'text',text:expect.stringContaining('Mi menú de ejemplo')}),
        expect.objectContaining({type:'image_url',image_url:{url:expect.stringMatching(/^data:image\/png;base64,/)} }),
      ]));
      return {role:'assistant',content:'Recibí el menú de ejemplo. Puedo ayudarte a organizar sus categorías.'};
    }
    if(phase==='rechazo_cotizacion'){
      if(modelStep===6 || modelStep===8)
        return {role:'assistant',content:'Puedo ayudarte a organizar los servicios por categoría.'};
      return tool('comercial_preparar',{conceptos:[{productoId:'catalogo',cantidad:1}]});
    }
    if(phase==='oferta_cotizacion')
      return {role:'assistant',content:'¿Quieres que te prepare una cotización para tu catálogo de postres?'};
    if(phase==='cotizacion_confirmada'){
      if(modelStep===1) return tool('comercial_preparar',{conceptos:[{productoId:'catalogo',cantidad:1,modalidad:'alta_estandar'}],proyecto:'Catálogo de postres',evidencia});
      return {role:'assistant',content:'Preparé la cotización de tu catálogo de postres.'};
    }
    if(phase==='reset_cliente') return {role:'assistant',content:'Puedo ayudarte con tus servicios. ¿Qué te gustaría consultar?'};
    if(phase==='cotizacion'){
      if(modelStep===1)return tool('comercial_preparar',{conceptos:[{productoId:'citas',cantidad:1}],proyecto:'Lavandería',evidencia,nuevaNegociacion:true,especial:'Lavandería: servicios, precios y solicitudes de cita dentro del paquete base'});
      const prepared=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content)).find(m=>m.data?.cotizacionId);
      if(prepared)quote=prepared.data.cotizacionId;
      if(modelStep===2)return tool('comercial_preparar',{conceptos:[{productoId:'citas',cantidad:1}],proyecto:'Lavandería',evidencia,nuevaNegociacion:true}); // adversarial: misma intención, distinto tool id
      if(modelStep===3)return tool('comercial_solicitar_aprobacion',{cotizacionId:quote,version:1});
      if(modelStep===4)return tool('comercial_decision',{operacion:'autorizar',gestion:'aviso_aprobacion',cotizacionId:quote,version:1,evidencia});
    }
    if(phase==='contratacion'){
      const texto=String(body.messages.findLast(m=>m.role==='user')?.content ?? '');
      if(!aceptarContextual && modelStep===1)return tool('comercial_buscar_cotizaciones',{folio:quote.slice(0,8)});
      if(modelStep===(aceptarContextual?1:2)){
        const contextual=body.tools?.some(t=>t.function.name==='comercial_aceptar' && t.function.parameters.properties.tipoAceptacion);
        const version=texto.match(/versión (\d+)/)?.[1];
        const importe=texto.match(/\$([\d,]+)/)?.[1];
        return tool('comercial_aceptar',{cotizacionId:quote,version:versionObjetivo,...(contextual?{
          evidencia,tipoAceptacion:'explicita',
          ...(version && {versionAceptada:Number(version)}),
          ...(importe && {importeAceptado:Number(importe.replaceAll(',',''))*100}),
          ...(texto.includes('catálogo digital') && {referenciaAceptacion:'catálogo digital'}),
        }:aceptarContextual?{evidencia}:{})});
      }
      if(modelStep===(aceptarContextual?2:3))return tool('comercial_contratar',{cotizacionId:quote,version:versionObjetivo});
    }
    if(phase==='clip' && general && modelStep===1)return tool('comercial_buscar_cotizaciones',{folio:quote.slice(0,8)});
    if(phase==='clip' && modelStep<=2) return tool('comercial_enlace_cobro',{cotizacionId:quote});
    if(phase==='clip_estado' && modelStep===1) return tool('comercial_consultar_cobro',{cotizacionId:quote});
    if(phase==='clip') return {role:'assistant',content:'Sigues con el pedido que ya contrataste. Consulta el enlace de Clip en esta conversación para continuar con ese mismo pedido. El pago todavía está pendiente de confirmación en Vocero.'};
    if(phase==='clip_estado') return {role:'assistant',content:'El pago de tu pedido está confirmado por Clip. Tu contratación sigue vinculada a la misma cotización que aceptaste. Si necesitas revisar el alcance del servicio, sigo a tu disposición.'};
    if(phase==='metodos') return {role:'assistant',content:`Para asegurar que el pago corresponda al pedido correcto, revisemos a qué contratación corresponde. Mensaje recibido: ${body.messages.findLast(m=>m.role==='user')?.content}.`};
    if(phase==='metodos_antes'){
      const medios=process.env.CLIP_CHECKOUT_METODOS_VERIFICADOS?.includes('cash') ? '"tarjeta", "oxxo", "spei"' : '"tarjeta", "spei"';
      expect(body.messages.some(m=>m.role==='system' && m.content?.includes('"disponibles": ['+medios+']'))).toBe(true);
      return {role:'assistant',content:'Puedes pagar con tarjeta o transferencia. Las instrucciones corresponden al pedido cuando decidas contratar.'};
    }
    if(phase==='aceptacion_condicionada') return {role:'assistant',content:'Primero debemos acordar el nuevo alcance. La propuesta vigente sigue disponible para revisar.'};
    if(general && phase==='contratacion' && body.messages.some(m=>m.role==='tool' && JSON.parse(m.content).error==='intencion_aceptacion_no_acreditada')){
      const mensaje=body.messages.findLast(m=>m.role==='user')?.content ?? '';
      return {role:'assistant',content:mensaje.includes('versión 2')?'¿Qué proyecto quieres contratar? Así reviso su versión vigente.':'¿Te refieres a la página web o al catálogo digital?'};
    }
    if(phase==='contratacion' && automatico) {
      const contrato=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content)).find(m=>m.data?.pedido);
      expect(contrato?.data?.clip?.ok).toBe(true);
      return {role:'assistant',content:'Tu pedido quedó registrado y el pago sigue pendiente. El enlace de Clip quedó en cola para este chat. La contratación corresponde exactamente a la cotización aprobada y aceptada.'};
    }
    const content=phase==='informacion'?'Para una lavandería ofrecemos Servicios y Citas: muestra servicios y precios y permite solicitudes de cita. Puedes consultar el alcance y las condiciones antes de decidir. Por ahora seguimos solo con información.':phase==='cotizacion'?'Servicios y Citas cubre tu lavandería: servicios, precios y solicitudes de cita en la misma propuesta. El precio orientativo es $2,490 MXN y requiere aprobación administrativa. Tu autorización de aviso quedó registrada. Para contratar, primero se aprueba esta propuesta y después aceptas las condiciones; el pago queda pendiente.':'Tu pedido quedó registrado con pago pendiente. La contratación corresponde a la propuesta aprobada que aceptaste por este chat. No hay pago confirmado ni enlace de cobro disponible todavía.';
    return {role:'assistant',content};
  }
  const server=createServer(async(req,res)=>{
    try{
      const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
      const raw=Buffer.concat(chunks).toString(),path=new URL(origin+req.url).pathname;
      const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(v)headers.set(k,Array.isArray(v)?v.join(','):v);
      if(path==='/openrouter/v1/chat/completions'){
        expect(headers.get('authorization')).toBe('Bearer synthetic-provider-only');
        const answer=modelReply(JSON.parse(raw));res.writeHead(200,{'content-type':'application/json'});
        res.end(JSON.stringify({id:'synthetic-completion',object:'chat.completion',created:1,model:'z-ai/glm-5.3-flash',choices:[{index:0,message:answer,finish_reason:'tool_calls' in answer?'tool_calls':'stop'}],
          ...(phase==='presupuesto_normal'&&{usage:{prompt_tokens:8,completion_tokens:2,total_tokens:10,cost:0.0002}})}));return;
      }
      if(path.startsWith('/provider/')){
        expect(headers.get('authorization')).toBe('Bearer synthetic-provider-token');
        if(path==='/provider/whatsapp/media/recibo-dev'){
          res.writeHead(200,{'content-type':'application/pdf'});res.end('%PDF-1.4\nDocumento sintético aislado.');return;
        }
        if(path==='/provider/whatsapp/media/menu-dev'){
          expect(new URL(origin+req.url).searchParams.get('accountId')).toBe('cuenta-circuito');
          res.writeHead(200,{'content-type':'image/png'});
          res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqVUAAAAASUVORK5CYII=','base64'));return;
        }
        if(path.startsWith('/provider/whatsapp/media/fixture-')){
          const archivo=path.slice(path.indexOf('fixture-')+'fixture-'.length).replace('_','.');
          const prueba=await fetch('http://127.0.0.1:55549/fixture/media/'+archivo);
          expect(prueba.status).toBe(200);
          res.writeHead(200,{'content-type':prueba.headers.get('content-type')!});
          res.end(Buffer.from(await prueba.arrayBuffer()));return;
        }
        if(path==='/provider/whatsapp/templates'){
          const text=plantillaCompatible?'Confirmamos tu pago por {{1}}.':'Confirmamos {{1}} por {{2}}.';
          res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({templates:[{name:'pago_dev',language:'es_MX',status:'APPROVED',category:'UTILITY',components:[{type:'BODY',text}]}]}));return;
        }
        if(req.method==='POST'){
          const requestKey=headers.get('idempotency-key');expect(requestKey).toBeTruthy();
          expect(path).toMatch(/^\/provider\/inbox\/conversations\/hilo-(?:circuito|admin|general-[345])\/messages$/);
          const payload=JSON.parse(raw);expect(payload.accountId).toBe('cuenta-circuito');expect(payload.message ?? payload.templateName).toBeTruthy();
          let send=sends.find(s=>s.requestKey===requestKey);
          if(!send){send={requestKey,id:`wamid-salida-${sends.length+1}`,attempts:0,path,plantilla:payload.templateName};sends.push(send);}
          send.attempts=Number(send.attempts)+1;
          if(((automatico && String(requestKey).startsWith('comercial-clip:')) ||
              (pruebaMetodos && path.includes('hilo-admin'))) && send.attempts===1) {
            res.writeHead(503,{'content-type':'application/json'});res.end('{"error":"fallo temporal sintético"}');return;
          }
          res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({success:true,data:{messageId:send.id}}));return;
        }
        res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({messages:[],pagination:{hasMore:false}}));return;
      }
      const request=new Request(origin+req.url,{method:req.method,headers,...(raw?{body:raw}:{})});
      const response=await framework.context!.run(headers,async()=>{
        if(path.startsWith('/api/auth/'))return getAuth().handler(request);
        if(path==='/api/bot/reset'){resetInvocado=true;return Response.json({ok:true});}
        if(path==='/api/bot/llm/chat/completions')
          return proxyIA.POST(request,{params:Promise.resolve({ruta:['chat','completions']})});
        if(path.startsWith('/api/bot/media/'))
          return botMedia.GET(request,{params:Promise.resolve({mediaId:path.split('/').at(-1)!})});
        const handler=routes[path]?.[req.method??'GET'] as ((r:Request)=>Promise<Response>)|undefined;
        if(!handler)throw Error('Ruta sin puente: '+path);
        if(pruebaClip && !general && !pruebaConcurrente && path==='/api/bot/comercial' && req.method==='POST' &&
          ((automatico && phase==='contratacion' && JSON.parse(raw).action==='clip_enlace_automatico') ||
           (!automatico && phase==='clip' && JSON.parse(raw).action==='clip_enlace'))){
          pruebaConcurrente=true;
          const rival=new Request(request.url,{method:'POST',headers,body:JSON.stringify({...JSON.parse(raw),requestKey:'rival-clip'})});
          const [primera,segunda]=await Promise.all([handler(request),handler(rival)]);
          expect([primera.status,segunda.status]).toEqual([200,200]);
          return primera;
        }
        return handler(request);
      });
      if(path.startsWith('/api/bot/media/')){
        res.writeHead(response.status,Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));return;
      }
      const text=await response.text();
      if(path==='/api/bot/comercial'||path==='/api/bot/messages'){
        const input=raw?JSON.parse(raw):{};const output=JSON.parse(text);
        calls.push({method:req.method,tool:path==='/api/bot/messages'?'messages':input.action?'comercial_'+input.action:'comercial_catalogo',action:path==='/api/bot/messages'?'responder':input.action??'consultar',requestKey:input.requestKey,conversationId:input.conversationId,status:response.status,code:output.error?.code,
          result:{cotizacionId:output.cotizacionId,version:output.version,estado:output.estado,consentimiento:output.consentimiento,pedido:output.pedido,messageId:output.messageId},command:raw?input:undefined});
      }
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(text);
    }catch(e){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:String(e)}));}
  });
  await new Promise<void>(r=>server.listen(55548,'127.0.0.1',r));
  async function request(path:string,body?:unknown,admin=false){
    const r=await fetch(origin+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(admin?{cookie,origin:general?new URL(process.env.APP_BASE_URL!).origin:origin}:{'x-api-key':key})},...(body?{body:JSON.stringify(body)}:{})});
    const text=await r.text();expect(r.status,text).toBe(200);return JSON.parse(text);
  }
  async function admin(body:Record<string,unknown>){return request('/api/comercial',{requestKey:randomUUID(),...body},true);}
  const envelope=(id:string,text:string,event='message.received',outId='')=>({id,event,account:{accountId:'cuenta-circuito',platform:'whatsapp'},conversation:{id:'hilo-circuito'},message:{id:'zernio-'+id,platformMessageId:outId||'wamid-'+id,conversationId:'hilo-circuito',platform:'whatsapp',direction:event==='message.received'?'incoming':'outgoing',text,sentAt:new Date().toISOString(),sender:{phoneNumber:'+525500000001'}},...(event==='message.delivered'?{statusAt:new Date().toISOString()}:{})});
  async function inbound(payload:ReturnType<typeof envelope>){
    const body=JSON.stringify(payload);
    const r=await fetch(origin+'/api/webhooks/zernio-whatsapp',{method:'POST',headers:{'x-zernio-signature':createHmac('sha256',signature).update(body).digest('hex')},body});
    expect(r.status,await r.text()).toBe(200);
    while(framework.after.length)await framework.after.shift()!();
    const events=await sql`select id from webhook_event where status='pendiente'`;
    for(const e of events)await procesarEvento(String(e.id));
  }
  async function turn(payload:ReturnType<typeof envelope>){
    modelStep=0;await inbound(payload);detenerWorker();
    if (!conv) {
      const [creada]=await sql`select id from conversation where organization_id=${org} and channel_thread_ref=${payload.conversation.id}`;
      expect(creada?.id).toBeTruthy();
      conv=creada!.id;
    }
    await sql`update dispatch set not_before=clock_timestamp()-interval '1 second' where status='pendiente'`;
    perderAckDespacho=phase==='cotizacion';
    await tanda();
    if(phase==='cotizacion'){
      const [retry]=await sql`select id,status,attempts from dispatch where status='pendiente'`;
      expect(retry).toMatchObject({status:'pendiente',attempts:1});
      expect(await sql`select dispatch_id from nea_circuito.dispatch_inbox where dispatch_id=${retry!.id}`).toHaveLength(1);
      await sql`update dispatch set not_before=clock_timestamp()-interval '1 second' where id=${retry!.id}`;
      expect(await tanda()).toBe(1);
      const [confirmed]=await sql`select status,attempts from dispatch where id=${retry!.id}`;
      expect(confirmed).toMatchObject({status:'entregado',attempts:2});
      checks.push({transicion:'reintento_despacho',dispatchId:retry!.id,...confirmed});
    }
    const r=await fetch('http://127.0.0.1:55549/fixture/drain',{method:'POST'});expect(r.status,childLog).toBe(200);
    expect((await r.json()).processed).toBe(true);
    await barrerEnviosWhatsAppZernio();
    // El encolado despierta un barrido real en segundo plano. Esperar su commit.
    for(let i=0;i<100;i++){
      const pending=await sql`select id from zernio_whatsapp_outbox where status in ('retenido','iniciado','procesando')`;
      if(!pending.length)break;await new Promise(r=>setTimeout(r,50));
    }
    const replies=await sql`select m.text,m.status,j.status as job_status from message m join zernio_whatsapp_outbox j on j.message_id=m.id
      join dispatch d on d.id=j.source_dispatch_id and j.request_key not like 'comercial-clip:%' and j.request_key not like 'comercial-spei:%'
      join message inbound on inbound.id=any(array(select jsonb_array_elements_text(d.message_ids)))
      where m.conversation_id=${conv} and m.ai_generated and inbound.wa_message_id=${payload.message.platformMessageId}`;
    expect(replies,childLog).toHaveLength(1);expect(replies[0]!.status,childLog).toBe('sent');expect(replies[0]!.job_status).toBe('completado');
    if (!pruebaMetodos) expect(String(replies[0]!.text).split(/\s+/).length).toBeGreaterThan(25);
    if(phase==='cotizacion'){
      expect(replies[0]!.text).toMatch(/2,490/);expect(replies[0]!.text).toMatch(/contratar/);
      expect(replies[0]!.text).toMatch(/autorización.*registrada/);expect(replies[0]!.text).not.toMatch(/¿.*aviso/);
    }
    checks.push({transicion:phase,respuesta:replies[0]!.text,estado:replies[0]!.status});
  }
  function activarClip() {
    process.env.CLIP_CHECKOUT_ENABLED='true';process.env.CLIP_CHECKOUT_ORG_ID=org;
    process.env.CLIP_CHECKOUT_API_KEY='local-api';process.env.CLIP_CHECKOUT_SECRET_KEY='local-secret';
    process.env.CLIP_CHECKOUT_METODOS_VERIFICADOS='debit,credit,cash';
    process.env.APP_BASE_URL=appPublica;
  }
  function activarMetodos() {
    process.env.COMERCIAL_METODOS_PAGO_ENABLED='true';
    process.env.CLIP_CHECKOUT_METODOS_VERIFICADOS='debit,cash';
    metodosEsperados=['debit','cash'];
    process.env.COMERCIAL_SPEI_BBVA_ENABLED='true';
    process.env.COMERCIAL_SPEI_BBVA_BENEFICIARIO='Beneficiario sintético DEV';
    process.env.COMERCIAL_SPEI_BBVA_CLABE='012000000000000001';
    process.env.COMERCIAL_SPEI_BBVA_INSTRUCCIONES='Solo prueba local.';
  }
  async function prepararAdministracion() {
    const [owner]=await sql`select user_id from member where organization_id=${org} and role='owner'`;
    await sql`insert into contact(id,organization_id,wa_identity,phone,name) values
      ('admin-circuito',${org},'525500000002','525500000002','Administración DEV'),
      ('no-autorizado',${org},'525500000003','525500000003','Sin permiso')`;
    await sql`insert into conversation(id,organization_id,contact_id,channel_thread_ref,last_inbound_at) values
      ('conv-admin',${org},'admin-circuito','hilo-admin',clock_timestamp()),
      ('conv-no-autorizada',${org},'no-autorizado','hilo-restringido',clock_timestamp())`;
    process.env.COMERCIAL_ADMIN_WHATSAPP_DESTINATARIOS=JSON.stringify([
      {usuario:owner!.user_id,conversacion:'conv-admin',telefono:'525500000002'},
      {usuario:'sin-permisos',conversacion:'conv-no-autorizada',telefono:'525500000003'},
    ]);
  }
  try{
    // El runner ya verificó la sentinela; solo se retira esa fila sintética.
    await sql`delete from organization where id='sentinela'`;
    const signup=await fetch(origin+'/api/auth/sign-up/email',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:'circuito@example.invalid',password:'synthetic-commercial-password',name:'Circuito sintético'})});
    expect(signup.status,await signup.text()).toBe(200);cookie=signup.headers.get('set-cookie')!.split(';')[0]!;
    const [member]=await sql`select organization_id from member limit 1`;org=String(member!.organization_id);process.env.COMERCIAL_BOT_ORG_ID=org;
    await sql`update agent_profile set enabled=true where organization_id=${org}`;
    await guardarZernioWhatsApp({organizationId:org,accountRef:'cuenta-circuito',token:'synthetic-provider-token',secreto:signature,enabled:true});
    await admin({action:'sembrar'});
    await sql`insert into contact(id,organization_id,wa_identity,name) values('cliente-circuito',${org},'525500000001','Lavandería sintética')`;
    await sql`insert into conversation(id,organization_id,contact_id) values('conv-circuito',${org},'cliente-circuito')`;conv='conv-circuito';
    const previous=[];
    for(const product of ['web','catalogo']){
      const id='origen-anterior-'+product;
      await sql`insert into message(id,organization_id,conversation_id,direction,text) values(${id},${org},${conv},'in','Quiero cotizar otro proyecto nuevo anterior sintético')`;
      previous.push(await admin({action:'preparar',conversationId:conv,mensajeOrigenId:id,propuesta:{conceptos:[{productoId:product,cantidad:1}]}}));
    }
    const previousIds=previous.map(p=>p.cotizacionId);report.proyectosAnteriores=previousIds;
    if (general) {
      activarClip();
      activarMetodos();
      await prepararAdministracion();
      process.env.COMERCIAL_COBROS_ALCANCE='organizacion';
      process.env.COMERCIAL_WHATSAPP_PLANTILLA_PAGO='pago_dev';
      process.env.COMERCIAL_WHATSAPP_PLANTILLA_IDIOMA='es_MX';
    }
    const entornoInicial={...process.env};
    child=spawn(process.env.CIRCUITO_PYTHON!,['tests/lukas_circuito_server.py'],{cwd:neaPath,env:{...process.env,PYTHONPATH:neaPath},windowsHide:true,stdio:['ignore','pipe','pipe']});
    child.stderr!.on('data',c=>{childLog+=c;});child.stdout!.on('data',c=>{childLog+=c;});
    let ready=false;for(let i=0;i<300;i++){try{if((await fetch('http://127.0.0.1:55549/fixture/ready')).ok){ready=true;break;}}catch{}if(child.exitCode!==null)break;await new Promise(r=>setTimeout(r,100));}expect(ready,childLog).toBe(true);
    // Autenticación de servicio y firma se verifican sin bypass.
    expect((await fetch(origin+'/api/bot/comercial?conversationId='+conv)).status).toBe(401);
    expect((await fetch('http://127.0.0.1:55549/vocero/dispatch',{method:'POST',body:'{}'})).status).toBe(401);
    await turn(envelope('info','Quiero información para un proyecto nuevo de lavandería. No quiero cotización.'));
    let state=await request('/api/comercial?conversationId='+conv,undefined,true);
    expect(state.cotizaciones).toHaveLength(2);expect(state.eventos.filter((e:{action:string})=>e.action==='solicitar_aprobacion')).toHaveLength(0);
    checks.push({transicion:'informacion',cotizacionesNuevas:0,consentimientos:0});
    phase='cotizacion';const second=envelope('cotizar','Quiero una cotización para mi lavandería con servicios, precios y solicitudes de cita. Te autorizo expresamente a avisarme por este WhatsApp cuando esta nueva cotización sea aprobada. ¿Cuánto cuesta y cómo contrato?');
    await turn(second);
    state=await request('/api/comercial?conversationId='+conv,undefined,true);
    expect(state.cotizaciones).toHaveLength(3);quote=state.cotizaciones.find((q:{id:string})=>!previousIds.includes(q.id)).id;
    const q=state.cotizaciones.find((q:{id:string})=>q.id===quote);expect(q.consentimiento.registrado).toBe(true);expect(q.version).toBe(1);expect(q.snapshot.conceptos).toHaveLength(1);expect(q.snapshot.especial).toContain('Lavandería');expect(q.snapshot.pendientes).toHaveLength(0);
    checks.push({transicion:'cotizacion',cotizacionId:quote,version:q.version,consentimiento:q.consentimiento,snapshot:q.snapshot});
    await inbound(second);
    const beforeReplay=calls.length;expect(await tanda()).toBe(0);
    const [dispatch]=await sql`select payload from nea_circuito.dispatch_inbox order by created_at desc limit 1`;
    const replay=JSON.stringify(dispatch!.payload);
    const repeated=await fetch('http://127.0.0.1:55549/vocero/dispatch',{method:'POST',body:replay,headers:{'x-vocero-signature':createHmac('sha256',key).update(replay).digest('hex')}});expect(repeated.status).toBe(200);
    expect((await (await fetch('http://127.0.0.1:55549/fixture/drain',{method:'POST'})).json()).processed).toBe(false);
    expect(calls).toHaveLength(beforeReplay);
    const saved=calls.find(c=>c.action==='solicitar_aprobacion'&&c.status===200)!;
    await request('/api/bot/comercial',saved.command);
    const prepare=calls.find(c=>c.action==='preparar'&&c.status===200)!;
    expect((await request('/api/bot/comercial',prepare.command)).cotizacionId).toBe(quote);
    const ref={conversationId:conv,cotizacionId:quote,version:1};
    expect((await fetch(origin+'/api/comercial',{method:'POST',headers:{origin:general?appPublica:origin,'content-type':'application/json'},body:JSON.stringify({action:'decidir',requestKey:'anonymous',...ref,decision:'aprobar',motivo:'Sin sesión'})})).status).toBe(401);
    await admin({action:'decidir',...ref,decision:'aprobar',motivo:'Alcance sintético incluido en paquete cotejado'});
    await prepararAvisosComerciales();await prepararAvisosComerciales();
    const approval=await sql`select action,data from comercial_evento where cotizacion_id=${quote} and action in ('decidir','aviso_aprobacion')`;
    expect(approval.filter(e=>e.action==='decidir')).toHaveLength(1);expect(approval.filter(e=>e.action==='aviso_aprobacion')).toHaveLength(1);
    const jobs=await sql`select j.* from zernio_whatsapp_outbox j where request_key like 'comercial-aviso:%'`;expect(jobs).toHaveLength(1);
    await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp() where id=${jobs[0]!.id}`;
    await barrerEnviosWhatsAppZernio();
    const [notice]=await sql`select status,wa_message_id,text from message where id=${jobs[0]!.message_id}`;expect(notice!.status).toBe('sent');
    expect(notice!.text).toContain('Alcance aprobado: Lavandería: servicios, precios y solicitudes de cita dentro del paquete base');
    checks.push({transicion:'aceptacion_proveedor',estado:notice!.status,entregaConfirmada:false});
    await inbound(envelope('ack','', 'message.delivered',String(notice!.wa_message_id)));
    await inbound(envelope('ack','', 'message.delivered',String(notice!.wa_message_id)));
    const [delivered]=await sql`select status from message where id=${jobs[0]!.message_id}`;expect(delivered!.status).toBe('delivered');
    const sentCount=sends.length;await barrerEnviosWhatsAppZernio();expect(sends).toHaveLength(sentCount);
    checks.push({transicion:'aprobacion_outbox_ack',approval,jobs,estadoFinal:delivered!.status});
    const baseOriginal=process.env.APP_BASE_URL;
    const previsto=idPedidoPilotoClip(org,conv,quote,1);
    if(!general&&(automatico||pruebaMetodos)){
      expect(idPedidoPilotoClip(org,conv,quote,2)).not.toBe(previsto);
      activarClip();
      process.env.CLIP_CHECKOUT_PILOT_CONVERSATION_ID=conv;
      process.env.CLIP_CHECKOUT_PILOT_ORDER_ID=previsto;
    }
    if (pruebaMetodos && !general) activarMetodos();
    if (pruebaMetodos) {
      const previos=calls.length;
      phase='metodos_antes';
      process.env.CLIP_CHECKOUT_METODOS_VERIFICADOS='debit';
      await turn(envelope('informacion-medios','Antes de decidir, ¿con qué medios puedo pagar?'));
      process.env.CLIP_CHECKOUT_METODOS_VERIFICADOS='debit,cash';
      await turn(envelope('informacion-efectivo','¿También manejan efectivo para pagar?'));
      phase='aceptacion_condicionada';
      await turn(envelope('condicion-contrato','Me interesa la propuesta. La contrataría si agregan el servicio mensual al mismo precio.'));
      expect(calls.slice(previos).filter(c=>['consulta_interna','aceptar','contratar','clip_enlace','clip_enlace_automatico'].includes(String(c.action)))).toHaveLength(0);
      expect(await sql`select id from comercial_pedido where cotizacion_id=${quote}`).toHaveLength(0);
      expect(clipPosts).toBe(0);
      phase='contratacion';aceptarContextual=true;
      await turn(envelope('importe-distinto','Acepto el alcance por $9,555. ¿Puedo abonar por transferencia?'));
      expect(calls.filter(c=>c.action==='aceptar').at(-1)?.code).toBe('importe_aceptacion_distinto');
      expect(await sql`select id from comercial_pedido where cotizacion_id=${quote}`).toHaveLength(0);
    }
    phase='contratacion';aceptarContextual=true;
    await turn(envelope('aceptar','Quedémonos con los $2,490 y el alcance aprobado. Arranquemos con eso. ¿Qué opciones de pago hay? Preferiría tarjeta o transferencia.'));
    aceptarContextual=false;
    state=await request('/api/comercial?conversationId='+conv,undefined,true);
    expect(state.pedidos,JSON.stringify(calls.filter(call=>call.action==='aceptar'||call.action==='contratar'))).toHaveLength(1);
    if (pruebaMetodos) {
      expect(checks.at(-1)?.respuesta).toMatch(/Pago con Clip[\s\S]*Transferencia a BBVA[\s\S]*Solo necesitas pagar una vez/);
      expect(checks.at(-1)?.respuesta).not.toMatch(/Vocero|Nea|OXXO/);
      expect(clipPosts).toBe(1);
      expect(state.pedidos[0]).toMatchObject({id:previsto,estado:'pendiente',clip:{estado:'generado'},spei:{referencia:expect.any(String)}});
      const referenciaBanco=state.pedidos[0].spei.referencia;
      const enviar=async (body:Record<string,unknown>, administrador=false) => {
        const ruta=administrador?'/api/comercial':'/api/bot/comercial';
        const response=await fetch(origin+ruta,{method:'POST',headers:{'content-type':'application/json',
          ...(administrador?{cookie,origin:new URL(process.env.APP_BASE_URL!).origin}:{'x-api-key':key})},body:JSON.stringify({requestKey:randomUUID(),conversationId:conv,...body})});
        return {status:response.status,data:await response.json()};
      };
      const contrato=calls.find(c=>c.action==='clip_enlace_automatico'&&c.status===200)!.command as Record<string,unknown>;
      expect((await Promise.all([enviar(contrato),enviar(contrato)])).map(r=>r.status)).toEqual([200,200]);
      expect(clipPosts).toBe(1);
      expect(await sql`select id from zernio_whatsapp_outbox where request_key like 'comercial-opciones:%'`).toHaveLength(1);
      if (!general) await prepararAdministracion();
      const aviso=(resource_status:string)=>({id:randomUUID(),api_version:'1.0',payment_request_id:clipId,
        resource:'CHECKOUT',resource_status,attempts:1,sent_date:new Date().toISOString()});
      const hook=new URL(String(checkout.webhook_url));
      const verificar=async (estado:string)=>fetch(origin+hook.pathname+hook.search,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(aviso(estado))});
      checkout={...checkout,status:'CHECKOUT_PENDING',payment_type:'CASH',modified_at:new Date(++unix).toISOString()};
      expect((await verificar('PENDING')).status).toBe(200);
      expect((await sql`select estado from comercial_pedido where id=${previsto}`)[0]?.estado).toBe('pendiente');
      phase='metodos';
      const archivo=(id:string)=>{
        const base=envelope(id,'');
        return {...base,message:{...base.message,attachments:[{type:'document',payload:{id:'recibo-dev'}}]}};
      };
      const recibido=archivo('comprobante-uno');
      await turn(recibido);
      expect(checks.at(-1)?.respuesta).toMatch(/comprobante.*revisión/);
      await turn(archivo('comprobante-reenviado'));
      expect(checks.at(-1)?.respuesta).toMatch(/ya está registrado/);
      const [comprobante]=await sql`select id,estado from comercial_comprobante where pedido_id=${previsto}`;
      expect(comprobante?.estado).toBe('recibido');
      expect(await sql`select id from comercial_evento where action='pago_comprobante' and cotizacion_id=${quote}`).toHaveLength(1);
      const [adminJob]=await sql`select j.id,j.attempts from zernio_whatsapp_outbox j join comercial_aviso_pago a on a.job_id=j.id where a.conversacion_id='conv-admin'`;
      expect(adminJob?.attempts).toBe(1);
      await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second' where id=${adminJob!.id}`;
      await barrerEnviosWhatsAppZernio();
      expect((await sql`select status,attempts from zernio_whatsapp_outbox where id=${adminJob!.id}`)[0]).toEqual({status:'completado',attempts:2});
      expect((await sql`select motivo,job_id from comercial_aviso_pago where conversacion_id='conv-no-autorizada'`)[0]).toEqual({motivo:'destino_no_autorizado',job_id:null});
      const conciliacion={cotizacionId:quote,version:1,comprobanteId:comprobante!.id};
      expect((await enviar({action:'spei_revision',...conciliacion},true)).status).toBe(200);
      expect((await enviar({action:'spei_confirmar',...conciliacion,rastreo:'PARCIAL-DEV',importe:100,verificadoEnBBVA:true} ,true)).status).toBe(422);
      const deposito={action:'spei_confirmar',...conciliacion,evidenciaBanco:'Referencia sintética verificada',verificadoEnBBVA:true};
      expect((await enviar({...deposito,operacionBanco:'OP-PARCIAL-DEV',rastreo:'PARCIAL-DEV',importe:100})).status).toBe(403);
      await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours' where id='conv-admin'`;
      expect((await enviar({...deposito,operacionBanco:'OP-PARCIAL-DEV',rastreo:'PARCIAL-DEV',importe:100},true)).data).toMatchObject({estado:'pendiente',aplicado:100});
      await barrerEnviosWhatsAppZernio();
      expect((await sql`select motivo,job_id from comercial_aviso_pago where tipo='parcial' and conversacion_id='conv-admin'`)[0])
        .toEqual({motivo:'sin_plantilla_aprobada',job_id:null});
      await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours' where id=${conv}`;
      const final={...deposito,operacionBanco:'OP-SALDO-DEV',rastreo:'SALDO-DEV',importe:q.snapshot.unico-100};
      const segundoAdmin=randomUUID();
      await sql`insert into "user"(id,name,email) values(${segundoAdmin},'Segunda administración DEV','segundo-admin@example.invalid')`;
      await sql`insert into member(id,organization_id,user_id,role) values(${randomUUID()},${org},${segundoAdmin},'admin')`;
      const concurrentes=await Promise.all([enviar(final,true),comercialEjecutar({organizationId:org,userId:segundoAdmin,role:'admin'},
        comandoSchema.parse({requestKey:randomUUID(),conversationId:conv,...final})).then(data=>({status:200,data}))]);
      expect(concurrentes.map(r=>r.status)).toEqual([200,200]);
      expect(concurrentes.filter(r=>r.data.duplicado)).toHaveLength(1);
      await barrerEnviosWhatsAppZernio();
      expect((await sql`select job_id,motivo from comercial_aviso_pago where tipo='liquidado'`)[0]).toEqual({job_id:null,motivo:'sin_plantilla_aprobada'});
      if (general) {
        const permiso='Autorizo a ModoNext a enviarme avisos de pago por WhatsApp';
        await inbound(envelope('consentimiento-avisos-pago',permiso));
        await sql`update dispatch set status='entregado' where status='pendiente' and conversation_id=${conv}`;
        await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours' where id=${conv}`;
        await sql`update comercial_aviso_pago set revisar_at=clock_timestamp() where tipo='liquidado'`;
        await barrerEnviosWhatsAppZernio();
        expect(sends.filter(s=>s.plantilla==='pago_dev')).toHaveLength(0);
        expect((await sql`select motivo from comercial_aviso_pago where tipo='liquidado'`)[0]?.motivo).toBe('sin_plantilla_aprobada');
        plantillaCompatible=true;
        await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second'
          where id in (select job_id from comercial_aviso_pago where tipo='liquidado')`;
      } else {
        process.env.COMERCIAL_WHATSAPP_PLANTILLA_PAGO='pago_dev';process.env.COMERCIAL_WHATSAPP_PLANTILLA_IDIOMA='es_MX';
        process.env.COMERCIAL_WHATSAPP_CLIENTES_AUTORIZADOS=conv;
      }
      await sql`update comercial_aviso_pago set revisar_at=clock_timestamp() where tipo='liquidado'`;
      await barrerEnviosWhatsAppZernio();
      expect(sends.filter(s=>s.plantilla==='pago_dev')).toHaveLength(1);
      checkout={...checkout,status:'CHECKOUT_COMPLETED',payment_type:'CARD',receipt_no:'clip-local',transaction_id:pagoId,modified_at:new Date(++unix).toISOString()};
      expect((await verificar('COMPLETED')).status).toBe(200);
      expect((await verificar('COMPLETED')).status).toBe(200);
      checkout={...checkout,status:'CHECKOUT_PENDING',modified_at:new Date(unix-100).toISOString()};
      expect((await verificar('PENDING')).status).toBe(200);
      const detalle=await request('/api/comercial?pedidoId='+previsto,undefined,true);
      expect(detalle.pedidos[0]).toMatchObject({estado:'pagado',spei:{referencia:referenciaBanco},clip:{estado:'pagado'}});
      expect(detalle.pedidos[0].ingresos).toHaveLength(3);
      expect(detalle.pedidos[0].ingresos.find((i:{proveedor:string})=>i.proveedor==='clip')).toMatchObject({importe:q.snapshot.unico,aplicado:0});
      expect(detalle.eventos.filter((e:{action:string})=>e.action==='pago_liquidado')).toHaveLength(1);
      expect(detalle.eventos.filter((e:{action:string})=>e.action==='pago_excedente')).toHaveLength(1);
      const origenCotizacion=quote;
      if (general) {
        expect(process.env.CLIP_CHECKOUT_PILOT_ORDER_ID).toBeUndefined();
        expect(process.env.CLIP_CHECKOUT_PILOT_CONVERSATION_ID).toBeUndefined();
        expect(process.env.ALLOWED_WA_IDS).toBe('525500000001');
        const refClienteOriginal=state.pedidos[0].spei.referencia;
        async function prepararProyecto(especial:string, version:number) {
          const id=randomUUID();
          await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado,aprobada_version)
            select ${id},organization_id,id,contact_id,${version},'aprobada',${version} from conversation where id=${conv}`;
          await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot)
            select ${randomUUID()},organization_id,${id},${version},snapshot || jsonb_build_object('especial',${especial}::text)
            from comercial_version where cotizacion_id=${origenCotizacion}`;
          return id;
        }
        function otroCliente(i:3|4|5,id:string,texto:string) {
          const base=envelope(id,texto);
          const hilo='hilo-general-'+i;
          return {...base,conversation:{id:hilo},message:{...base.message,conversationId:hilo,
            sender:{phoneNumber:'+5255000000'+String(i+5).padStart(2,'0')}}};
        }
        async function primeraEntrada(i:3|4, fase='informacion') {
          const telefono='52550000000'+(i+5);
          expect(await sql`select id from contact where organization_id=${org} and wa_identity=${telefono}`).toHaveLength(0);
          phase=fase;
          conv='';
          const texto=fase==='cotizacion'
            ? 'Quiero una cotización para mi lavandería con servicios, precios y solicitudes de cita. Te autorizo expresamente a avisarme por este WhatsApp cuando esta nueva cotización sea aprobada. ¿Cuánto cuesta y cómo contrato?'
            : 'Quiero información para una lavandería. No quiero cotización.';
          await turn(otroCliente(i,'general-primer-mensaje-'+i,texto));
          const [entregado]=await sql`select payload from nea_circuito.dispatch_inbox
            where payload->'conversation'->>'id'=${conv} order by created_at desc limit 1`;
          expect(entregado?.payload).toMatchObject({organization:{id:org},conversation:{id:conv,channel:'whatsapp',atencionComercialGeneral:true}});
          return entregado!.payload;
        }
        const autorizado=await primeraEntrada(3);
        async function comprobarDespachoRestringido(cambio:Record<string,unknown>, conversacion:Record<string,unknown>={}) {
          const body=JSON.stringify({...autorizado,...cambio,dispatchId:'restriccion-'+randomUUID(),
            conversation:{...autorizado.conversation,...conversacion},
            messages:[{id:'restringido-'+randomUUID(),type:'text',text:'Quiero un enlace de cobro.'}]});
          const total=calls.length;
          const response=await fetch('http://127.0.0.1:55549/vocero/dispatch',{method:'POST',body,
            headers:{'x-vocero-signature':createHmac('sha256',key).update(body).digest('hex')}});
          expect(response.status).toBe(200);
          expect((await (await fetch('http://127.0.0.1:55549/fixture/drain',{method:'POST'})).json()).processed).toBe(true);
          expect(calls.length).toBe(total);
        }
        await comprobarDespachoRestringido({organization:{id:'otra-organizacion',slug:'otra'}});
        await comprobarDespachoRestringido({},{channel:'instagram'});
        await comprobarDespachoRestringido({},{atencionComercialGeneral:undefined});
        quote=await prepararProyecto('página web',3);versionObjetivo=3;
        const alterna=await prepararProyecto('catálogo digital',1);
        phase='contratacion';
        await turn(otroCliente(3,'general-ambigua','Acepto la propuesta de $2,490.'));
        expect(calls.filter(c=>c.action==='aceptar').at(-1)?.code).toBe('intencion_aceptacion_no_acreditada');
        await turn(otroCliente(3,'general-version-anterior','Sí, acepto la versión 2.'));
        expect(calls.filter(c=>c.action==='aceptar').at(-1)?.code).toBe('version_desactualizada');
        clipId=randomUUID();
        await turn(otroCliente(3,'general-version','Sí, acepto la versión 3.'));
        expect(checks.at(-1)?.respuesta).toMatch(/Pago con Clip[\s\S]*Transferencia a BBVA/);
        const web=quote;
        const clienteDos=conv;
        const pedidoWeb=idPedidoPilotoClip(org,conv,web,3);
        const [speiWeb]=await sql`select referencia from comercial_cobro_spei where pedido_id=${pedidoWeb}`;
        expect(speiWeb?.referencia).toBeTruthy();
        expect((await enviar({action:'clip_estado',conversationId:'conv-circuito',cotizacionId:web})).status).toBe(404);

        quote=alterna;versionObjetivo=1;clipId=randomUUID();
        await turn(otroCliente(3,'general-proyecto','Quiero contratar el catálogo digital de $2,490.'));
        const pedidoCatalogo=idPedidoPilotoClip(org,conv,quote,1);
        const [speiCatalogo]=await sql`select referencia from comercial_cobro_spei where pedido_id=${pedidoCatalogo}`;
        expect(speiCatalogo?.referencia).toBeTruthy();
        phase='clip';
        await turn(otroCliente(3,'general-enlace-ambiguo','¿Puedes compartirme el enlace de pago?'));
        expect(calls.filter(c=>c.action==='clip_enlace').at(-1)?.code).toBe('seleccionar_pedido');
        await turn(otroCliente(3,'general-enlace-proyecto','¿Puedes compartirme el enlace de pago del catálogo digital?'));
        expect(calls.filter(c=>c.action==='clip_enlace').at(-1)?.status).toBe(200);
        phase='metodos';
        const comprobanteWeb=otroCliente(3,'general-recibo-web','Comprobante para '+speiWeb!.referencia);
        await turn({...comprobanteWeb,message:{...comprobanteWeb.message,attachments:[{type:'document',payload:{id:'recibo-dev'}}]}} as ReturnType<typeof envelope>);
        expect(checks.at(-1)?.respuesta).toMatch(/comprobante.*revisión/);
        expect(await sql`select id from comercial_comprobante where pedido_id=${pedidoWeb}`).toHaveLength(1);
        expect(await sql`select id from comercial_comprobante where pedido_id=${pedidoCatalogo}`).toHaveLength(0);

        await primeraEntrada(4,'cotizacion');
        const [propuestaNueva]=await sql`select id from comercial_cotizacion where organization_id=${org} and conversation_id=${conv}`;
        expect(propuestaNueva?.id).toBeTruthy();
        quote=propuestaNueva!.id;
        const cuarto=conv;
        const [avisoNuevo]=await sql`select id from comercial_evento where organization_id=${org} and cotizacion_id=${quote} and action='solicitar_aprobacion'`;
        expect(avisoNuevo?.id).toBeTruthy();
        await admin({action:'decidir',conversationId:cuarto,cotizacionId:quote,version:1,decision:'aprobar',motivo:'Proyecto general aprobado en DEV'});
        await prepararAvisosComerciales();
        await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second' where conversation_id=${cuarto}
          and request_key like 'comercial-aviso:%'`;
        await vi.waitFor(async()=>{
          await barrerEnviosWhatsAppZernio();
          const [avisoEnviado]=await sql`select status from message where conversation_id=${cuarto} and id in
            (select message_id from zernio_whatsapp_outbox where request_key like 'comercial-aviso:%')`;
          expect(avisoEnviado?.status).toBe('sent');
        },{timeout:5_000,interval:50});
        phase='reset_cliente';
        await turn(otroCliente(4,'cliente-sin-reset','/reset'));
        expect(resetInvocado).toBe(false);
        clipId=randomUUID();phase='contratacion';
        await turn(otroCliente(4,'general-folio','Acepto la propuesta con folio '+quote.slice(0,8)+'.'));
        expect(checks.at(-1)?.respuesta).toMatch(/Pago con Clip[\s\S]*Transferencia a BBVA/);
        const clienteTres=conv;
        const pedidoTercero=idPedidoPilotoClip(org,conv,quote,1);
        const [speiTercero]=await sql`select referencia from comercial_cobro_spei where pedido_id=${pedidoTercero}`;
        expect(new Set([refClienteOriginal,speiWeb!.referencia,speiCatalogo!.referencia,speiTercero!.referencia]).size).toBe(4);
        phase='metodos';
        const comprobanteTercero=otroCliente(4,'general-recibo-tercero','Comprobante para '+speiTercero!.referencia);
        await turn({...comprobanteTercero,message:{...comprobanteTercero.message,attachments:[{type:'document',payload:{id:'recibo-dev'}}]}} as ReturnType<typeof envelope>);
        expect(await sql`select id from comercial_comprobante where pedido_id=${pedidoTercero}`).toHaveLength(1);
        const [conteo]=await sql`select count(distinct q.conversation_id)::int as clientes, count(*)::int as pedidos,
          count(distinct c.importe)::int as importes
          from comercial_cobro_clip c join comercial_pedido p on p.id=c.pedido_id
          join comercial_cotizacion q on q.id=p.cotizacion_id where c.organization_id=${org}
          and q.conversation_id in ('conv-circuito',${clienteDos},${clienteTres})`;
        expect(conteo).toEqual({clientes:3,pedidos:4,importes:1});
        expect(clipPosts).toBe(4);

        const nuevas=[];
        for (const [i,conversationId] of [[3,clienteDos],[4,clienteTres]] as const) {
          conv=conversationId;
          const cotizacionId=await prepararProyecto('servicio adicional '+i,1);
          const entrada=otroCliente(i,'general-concurrente-'+i,'Acepto la propuesta con folio '+cotizacionId.slice(0,8)+'.');
          await inbound(entrada);
          const [origen]=await sql`select m.id as mensaje,d.id as despacho from message m join dispatch d
            on d.organization_id=m.organization_id and d.conversation_id=m.conversation_id and d.message_ids ? m.id
            where m.organization_id=${org} and m.wa_message_id=${entrada.message.platformMessageId}`;
          expect(origen?.despacho).toBeTruthy();
          await sql`update dispatch set status='entregado' where id=${origen!.despacho}`;
          nuevas.push({conversationId,cotizacionId,version:1,mensajeId:origen!.mensaje,dispatchId:origen!.despacho});
        }
        proveedorModo='concurrente';
        await Promise.all(nuevas.map(async ref=>{
          expect((await enviar({action:'aceptar',...ref})).status).toBe(200);
          expect((await enviar({action:'contratar',conversationId:ref.conversationId,cotizacionId:ref.cotizacionId,version:1})).status).toBe(200);
          const {version:_,...cobro}=ref;
          expect((await enviar({action:'clip_enlace_automatico',...cobro})).data.opcionesEnviadas).toEqual(['clip','spei']);
        }));
        expect(checkoutsConcurrentes.size).toBe(2);
        expect(clipPosts).toBe(6);
        conv=clienteTres;
        const cotizacionHistorica=await prepararProyecto('servicio histórico',1);
        const pedidoHistorico=randomUUID(), intentoHistorico=randomUUID(), clipHistorico=randomUUID();
        const urlHistorica='https://pago.clip.mx/'+clipHistorico;
        const mensajeHistorico='aceptacion-historica-'+randomUUID();
        await sql`insert into message(id,organization_id,conversation_id,direction,text)
          values(${mensajeHistorico},${org},${conv},'in','Acepto la propuesta de servicio histórico')`;
        await sql`update comercial_cotizacion set estado='aceptada',accepted_message_id=${mensajeHistorico} where id=${cotizacionHistorica}`;
        await sql`insert into comercial_pedido(id,organization_id,cotizacion_id,version)
          values(${pedidoHistorico},${org},${cotizacionHistorica},1)`;
        checkout={...checkout,metadata:{external_reference:pedidoHistorico},payment_request_id:clipHistorico,
          payment_request_url:urlHistorica,status:'CHECKOUT_COMPLETED',receipt_no:'clip04-historico',payment_type:'CARD',
          transaction_id:null,modified_at:new Date(++unix).toISOString()};
        await sql`insert into comercial_cobro_clip(organization_id,pedido_id,intento_id,importe,estado,clip_id,url)
          values(${org},${pedidoHistorico},${intentoHistorico},${q.snapshot.unico},'generado',${clipHistorico},${urlHistorica})`;
        const notificarHistorico=()=>fetch(origin+hook.pathname+'?intento='+intentoHistorico,{method:'POST',
          headers:{'content-type':'application/json'},body:JSON.stringify({...aviso('COMPLETED'),payment_request_id:clipHistorico})});
        expect((await notificarHistorico()).status).toBe(200);
        expect((await notificarHistorico()).status).toBe(200);
        expect((await sql`select estado from comercial_pedido where id=${pedidoHistorico}`)[0]?.estado).toBe('pagado');
        expect(clipPosts).toBe(6);

        quote=await prepararProyecto('servicio con checkout incierto',1);
        proveedorModo='incierto';phase='contratacion';
        await turn(otroCliente(4,'general-clip-incierto','Acepto la propuesta con folio '+quote.slice(0,8)+'.'));
        expect(checks.at(-1)?.respuesta).toMatch(/Transferencia a BBVA/);
        expect(checks.at(-1)?.respuesta).not.toMatch(/Pago con Clip/);
        const incierto=idPedidoPilotoClip(org,conv,quote,1);
        expect((await sql`select estado from comercial_cobro_clip where pedido_id=${incierto}`)[0]?.estado).toBe('incierto');
        const comandoIncierto=calls.filter(c=>c.action==='clip_enlace_automatico'&&c.status===200).at(-1)!.command as Record<string,unknown>;
        expect((await enviar(comandoIncierto)).status).toBe(200);
        expect(clipPosts).toBe(7);

        await sql`update conversation set is_test=true where id=${clienteTres}`;
        expect((await enviar({action:'clip_enlace',conversationId:clienteTres,cotizacionId:quote,mensajeId:'no',dispatchId:'no'})).status).toBe(404);
        await sql`update conversation set is_test=false where id=${clienteTres}`;
        await sql`insert into organization(id,name) values('otra-organizacion','Organización no autorizada')`;
        await sql`insert into contact(id,organization_id,wa_identity,name) values('extranjero','otra-organizacion','525500000010','Otro espacio DEV')`;
        await sql`insert into conversation(id,organization_id,contact_id) values('conv-extranjera','otra-organizacion','extranjero')`;
        expect((await enviar({action:'clip_enlace',conversationId:'conv-extranjera',cotizacionId:quote,mensajeId:'no',dispatchId:'no'})).status).toBe(404);
        expect({...process.env}).toEqual(entornoInicial);
        expect(clipPosts).toBe(7);
        process.env.ZERNIO_NEA_MEDIA_ENABLED='true';
        phase='multimedia';
        conv='';
        const menu=otroCliente(5,'luk-as01-menu','Mi menú de ejemplo');
        const adjunto={...menu,message:{...menu.message,
          attachments:[{type:'image',payload:{id:'menu-dev',filename:'menu.png'}}]}};
        await turn(adjunto);
        await inbound(adjunto);
        const [asset]=await sql`select m.id,a.file_name from message m join media_asset a on a.id=m.media_asset_id
          where m.organization_id=${org} and m.wa_message_id=${menu.message.platformMessageId}`;
        expect(asset?.file_name).toBe('menu.png');
        const otroHilo=await fetch(origin+'/api/bot/media/zernio.'+clienteTres+'.'+asset!.id,{headers:{'x-api-key':key}});
        expect(otroHilo.status).toBe(404);
        const sinLlave=await fetch(origin+'/api/bot/media/zernio.'+conv+'.'+asset!.id);
        expect(sinLlave.status).toBe(401);
        expect(await sql`select id from dispatch where message_ids ? ${asset!.id}`).toHaveLength(1);
        const formatos = [
          ['menu.jpg','image','data:image/jpeg;base64,'],
          ['productos.jpg','image','data:image/jpeg;base64,'],
          ['pedido.pdf','document','Tartaleta Cascabel'],
          ['escaneo.pdf','document','data:image/png;base64,'],
          ['pedido.docx','document','Bizcocho Centella'],
          ['pedido.xlsx','document','Macaron Lucero'],
          ['lista.csv','document','Galleta Verderon'],
          ['aviso.txt','document','Pedido Mirasol'],
          ['voz.ogg','audio','flanes de vainilla'],
        ] as const;
        phase='formatos_media';
        for (const [nombre,tipo,esperado] of formatos) {
          adjuntoEsperado=esperado;
          const prueba=otroCliente(5,'luk-as01-'+nombre,'');
          await turn({...prueba,message:{...prueba.message,attachments:[{type:tipo,payload:{id:'fixture-'+nombre.replace('.','_'),filename:nombre}}]}} as ReturnType<typeof envelope>);
        }
        expect(transcripciones).toBe(1);
        phase='continuidad_media';
        await turn(otroCliente(5,'luk-as01-continuidad','¿Cómo organizo el producto de la nota?'));
        phase='rechazo_cotizacion';
        const antes=calls.length;
        const cotizacionesAntes=await sql`select count(*)::int as n from comercial_cotizacion`;
        await turn(otroCliente(5,'luk-as01-respuesta','Sii por favor'));
        expect(calls.slice(antes).filter(c=>c.action==='preparar')).toHaveLength(0);
        expect(checks.at(-1)?.respuesta).not.toMatch(/quedó registrada|preparé la cotización/);
        expect(await sql`select count(*)::int as n from comercial_cotizacion`).toEqual(cotizacionesAntes);
        const productos=(await request('/api/comercial',undefined,true)).productos;
        const producto=productos.find((p:{id:string})=>p.id==='catalogo');
        const ficha={...producto,precioEstado:'aprobado',unico:249000,mensual:0,ficha:{familia:'comercio',incluyeIds:[]}};
        const borrador=await admin({action:'ficha_borrador',producto:ficha});
        let lectura=await request('/api/bot/comercial?conversationId='+conv);
        expect(lectura.fichas).toBeUndefined();
        expect(lectura.productos.find((p:{id:string})=>p.id==='catalogo').ficha).toBeUndefined();
        await admin({action:'ficha_publicar',productoId:'catalogo',revision:borrador.revision});
        lectura=await request('/api/bot/comercial?conversationId='+conv);
        expect(lectura.productos.find((p:{id:string})=>p.id==='catalogo')).toMatchObject({precioEstado:'aprobado',ficha:{familia:'comercio'}});
        expect(await sql`select data ? 'ficha' as ficha from comercial_catalogo where organization_id=${org} and id='catalogo'`)
          .toEqual([{ficha:false}]);
        phase='oferta_cotizacion';
        await turn(otroCliente(5,'luk-as01-alcance','Quiero un catálogo para mis postres.'));
        phase='cotizacion_confirmada';
        const confirmacion=otroCliente(5,'luk-as01-valida','Sii por favor');
        await turn(confirmacion);
        await inbound(confirmacion);
        const nuevasConfirmadas=await sql`select q.id,q.estado,v.snapshot from comercial_cotizacion q join comercial_version v
          on v.organization_id=q.organization_id and v.cotizacion_id=q.id and v.version=q.version
          where q.organization_id=${org} and q.conversation_id=${conv}`;
        expect(nuevasConfirmadas).toMatchObject([{estado:'pendiente',snapshot:{unico:249000,requiereAprobacion:true}}]);
        await admin({action:'decidir',conversationId:conv,cotizacionId:nuevasConfirmadas[0]!.id,version:1,
          decision:'aprobar',motivo:'Alta estándar y alcance cotejados en DEV'});
        const publicado=await admin({action:'ficha_borrador',producto:{...ficha,unico:260000}});
        await admin({action:'ficha_publicar',productoId:'catalogo',revision:publicado.revision});
        const conservadas=await sql`select snapshot from comercial_version where organization_id=${org} and cotizacion_id=${nuevasConfirmadas[0]!.id}`;
        expect(conservadas).toMatchObject([{snapshot:{unico:249000}}]);
        await sql`update media_asset set created_at=now()-interval '8 days' where id=(select media_asset_id from message where id=${asset!.id})`;
        expect(await purgarAdjuntosZernio(new Date())).toBe(1);
        const vencido=await fetch(origin+'/api/bot/media/zernio.'+conv+'.'+asset!.id,{headers:{'x-api-key':key}});
        expect(vencido.status).toBe(404);
        expect(await purgarAdjuntosZernio(new Date())).toBe(0);
        const consumo=await fetch('http://127.0.0.1:55549/fixture/consumo',{method:'POST'});
        expect(await consumo.json()).toEqual({admitidos:2,aislado:true});
        expect(await sql`select motivo from nea_circuito.consumo_comercial where not admitido`).toEqual([{motivo:'organizacion'}]);
        expect((await fetch('http://127.0.0.1:55549/fixture/politica/alto',{method:'POST'})).status).toBe(200);
        phase='presupuesto_normal';
        await turn(otroCliente(5,'luk-as01-uso','¿Qué incluye mi catálogo de postres?'));
        expect(await sql`select count(*)::int as n from nea_circuito.consumo_comercial where
          costo_proveedor_usd=0.0002 and costo_estimado_usd>0 and tokens_proveedor=10`).toEqual([{n:1}]);
        expect((await fetch('http://127.0.0.1:55549/fixture/politica/agotado',{method:'POST'})).status).toBe(200);
        phase='presupuesto_agotado';
        await turn(otroCliente(5,'luk-as01-limite','¿Qué más puedo incluir?'));
        expect(modelStep).toBe(0);
        expect(checks.at(-1)?.respuesta).toMatch(/límite de atención/);
        report.lukAs01={multimedia:'imagen con pie, binario aislado, retención y un despacho',
          respuestaSinEvidencia:'el intento sin evidencia no llega a Vocero y no crea cotización',
          valida:'una cotización tras oferta inequívoca, sin consentimiento de aviso implícito',
          moto:'dos publicaciones, borrador invisible al bot y snapshot anterior intacto',
          consumo:'concurrencia, aislamiento, costos informados y estimados, y bloqueo antes de llamar al modelo'};
        report.general={clientes:3,nuevosSinAltaPrevia:2,ofertasCompletas:6,clipPosts,cobrosConcurrentes:2,importeCompartido:true,
          entornoFijo:true,listaActivaSinClientesNuevos:true,resetBloqueado:true,checkoutInciertoSinRecreacion:true,conciliacionHistorica:true};
        report.estado='LISTO';
        return;
      }
      async function contratarAdicional(caso:string) {
        quote=randomUUID();
        await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado,aprobada_version)
          select ${quote},organization_id,conversation_id,contact_id,version,'aprobada',aprobada_version from comercial_cotizacion where id=${origenCotizacion}`;
        await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot)
          select ${randomUUID()},organization_id,${quote},version,snapshot from comercial_version where cotizacion_id=${origenCotizacion}`;
        const pedido=idPedidoPilotoClip(org,conv,quote,1);
        process.env.CLIP_CHECKOUT_PILOT_ORDER_ID=pedido;
        phase='contratacion';
        await turn(envelope(caso,'Confirmo que acepto la propuesta aprobada de mi lavandería.'));
        return pedido;
      }
      process.env.COMERCIAL_SPEI_BBVA_ENABLED='false';
      clipId=randomUUID();
      const soloClip=await contratarAdicional('solo-clip');
      expect(checks.at(-1)?.respuesta).toMatch(/Pago con Clip/);
      expect(checks.at(-1)?.respuesta).not.toMatch(/BBVA/);
      const hookSolo=new URL(String(checkout.webhook_url));
      checkout={...checkout,status:'CHECKOUT_COMPLETED',receipt_no:'clip-primero',payment_type:'CARD',modified_at:new Date(++unix).toISOString()};
      const pagoClip=await fetch(origin+hookSolo.pathname+hookSolo.search,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(aviso('COMPLETED'))});
      expect(pagoClip.status).toBe(200);
      expect((await sql`select estado from comercial_pedido where id=${soloClip}`)[0]?.estado).toBe('pagado');
      await barrerEnviosWhatsAppZernio();
      expect((await sql`select j.status from comercial_aviso_pago a join zernio_whatsapp_outbox j on a.job_id=j.id
        where a.pedido_id=${soloClip} and a.tipo='liquidado'`)[0]?.status).toBe('completado');

      process.env.COMERCIAL_SPEI_BBVA_ENABLED='true';
      delete process.env.CLIP_CHECKOUT_API_KEY;
      await contratarAdicional('credenciales-incompletas');
      expect(checks.at(-1)?.respuesta).toMatch(/Transferencia a BBVA/);
      expect(checks.at(-1)?.respuesta).not.toMatch(/Pago con Clip/);
      expect(clipPosts).toBe(2);
      process.env.CLIP_CHECKOUT_API_KEY='local-api';
      proveedorModo='incierto';
      const incierto=await contratarAdicional('clip-incierto');
      expect(checks.at(-1)?.respuesta).toMatch(/Transferencia a BBVA/);
      expect((await sql`select estado from comercial_cobro_clip where pedido_id=${incierto}`)[0]?.estado).toBe('incierto');
      const ultima=calls.filter(c=>c.action==='clip_enlace_automatico'&&c.status===200).at(-1)!.command as Record<string,unknown>;
      expect((await enviar(ultima)).status).toBe(200);
      expect(clipPosts).toBe(3);
      proveedorModo='normal';clipId=randomUUID();
      const clipPrimero=await contratarAdicional('clip-primero');
      const hookPrimero=new URL(String(checkout.webhook_url));
      checkout={...checkout,status:'CHECKOUT_COMPLETED',receipt_no:'clip-con-doble',payment_type:'CARD',modified_at:new Date(++unix).toISOString()};
      expect((await fetch(origin+hookPrimero.pathname+hookPrimero.search,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify(aviso('COMPLETED'))})).status).toBe(200);
      const tarde=await enviar({action:'spei_confirmar',cotizacionId:quote,version:1,importe:q.snapshot.unico,
        evidenciaBanco:'Abono tardío sintético',verificadoEnBBVA:true,operacionBanco:'OP-TARDIA-DEV'},true);
      expect(tarde.data).toMatchObject({estado:'pagado',aplicado:0,excedente:q.snapshot.unico});
      expect(await sql`select id from comercial_ingreso where pedido_id=${clipPrimero}`).toHaveLength(2);
      expect(clipPosts).toBe(4);
      report.metodos={clipPosts,ingresos:3,avisosLiquidacionBanco:1,excedente:q.snapshot.unico,clipSolo:true,speiSolo:true,excedenteAmbosOrdenes:true};
      report.estado='LISTO';
      return;
    }
    if(automatico){
      expect(state.pedidos[0].id).toBe(previsto);
      expect(calls.filter(c=>c.action==='clip_enlace_automatico'&&c.status===200)).toHaveLength(1);
      expect(calls.filter(c=>c.action==='clip_enlace')).toHaveLength(0);
      expect(clipPosts).toBe(1);
      const [job]=await sql`select status,attempts from zernio_whatsapp_outbox where request_key like 'comercial-clip:%'`;
      expect(job).toEqual({status:'pendiente',attempts:1});
      await sql`update zernio_whatsapp_outbox set not_before=clock_timestamp()-interval '1 second' where request_key like 'comercial-clip:%'`;
      await barrerEnviosWhatsAppZernio();
      const [retry]=await sql`select status,attempts from zernio_whatsapp_outbox where request_key like 'comercial-clip:%'`;
      expect(retry).toEqual({status:'completado',attempts:2});
      report.clipAutomatico={pedidoPendiente:true,posts:clipPosts,enviosLogicos:1,intentosZernio:2};
    }
    expect(state.pedidos[0]).toMatchObject({cotizacion_id:quote,version:1,estado:'pendiente',enlace:null,evidencia:null});
    expect(state.cotizaciones).toHaveLength(3);
    expect(state.cotizaciones.filter((q:{id:string;version:number})=>previousIds.includes(q.id)).every((q:{version:number})=>q.version===1)).toBe(true);
    const consent=state.eventos.filter((e:{action:string;cotizacion_id:string;data:{mensajeAvisoId?:string}})=>e.action==='solicitar_aprobacion'&&e.cotizacion_id===quote&&e.data.mensajeAvisoId);expect(consent).toHaveLength(1);
    const [source]=await sql`select id from message where wa_message_id='wamid-cotizar'`;expect(consent[0].data.mensajeAvisoId).toBe(source!.id);expect(consent[0].data.version).toBe(1);
    if(pruebaClip){
      const post=(path:string, body:unknown, apiKey=key)=>fetch(origin+path,{method:'POST',headers:{'content-type':'application/json','x-api-key':apiKey},body:JSON.stringify(body)});
      const aviso=(extra:Record<string,unknown>={})=>({id:randomUUID(),api_version:'1.0',payment_request_id:clipId,
        resource:'CHECKOUT',resource_status:'COMPLETED',attempts:1,sent_date:new Date().toISOString(),...extra});
      if(!automatico) expect((await post('/api/webhooks/clip',aviso())).status).toBe(404);
      const previousBase=baseOriginal;
      activarClip();
      delete process.env.CLIP_CHECKOUT_PILOT_CONVERSATION_ID;
      delete process.env.CLIP_CHECKOUT_PILOT_ORDER_ID;
      const consulta='/api/bot/comercial?conversationId='+conv;
      expect((await request(consulta)).clipDisponible).toBeUndefined();
      const desautorizado={action:'clip_enlace',conversationId:conv,cotizacionId:quote,mensajeId:'sin-despacho',dispatchId:'sin-despacho',requestKey:'sin-piloto'};
      expect((await post('/api/bot/comercial',desautorizado)).status).toBe(403);
      process.env.CLIP_CHECKOUT_PILOT_CONVERSATION_ID=conv;
      process.env.CLIP_CHECKOUT_PILOT_ORDER_ID=state.pedidos[0].id;
      expect((await request(consulta)).clipDisponible).toBe(true);
      phase='clip';
      // La URL pública de Clip es sintética; el arnés sigue usando loopback.

      await turn(envelope('clip-pedir','Por favor mándame el enlace de Clip para pagar mi pedido.'));
      expect(clipPosts,JSON.stringify(calls.filter(c=>c.action==='clip_enlace'))).toBe(1);
      expect(checkout.amount).toBe(q.snapshot.unico/100);
      expect(checkout.metadata).toEqual({external_reference:state.pedidos[0].id});
      const callback=new URL(String(checkout.webhook_url));
      const hook=callback.pathname+callback.search;
      const [send]=await sql`select j.status,m.text from zernio_whatsapp_outbox j join message m on m.id=j.message_id
        where j.request_key like 'comercial-clip:%'`;
      expect(send).toMatchObject({status:'completado',text:expect.stringContaining(urlPago)});
      expect(await sql`select id from message where text like ${'%'+urlPago+'%'}`).toHaveLength(1);
      expect((await post(hook,{payment_request_id:clipId})).status).toBe(400);
      const enviadas=calls.filter(c=>c.action==='clip_enlace' && c.status===200);
      const command=enviadas[0]!.command as Record<string,unknown>;
      if(automatico){
        const auto=calls.find(c=>c.action==='clip_enlace_automatico'&&c.status===200)!.command as Record<string,unknown>;
        expect((await post('/api/bot/comercial',{...command,action:'clip_enlace_automatico'})).status).toBe(403);
        await sql`update conversation set last_inbound_at=clock_timestamp()-interval '25 hours' where id=${conv}`;
        expect((await post('/api/bot/comercial',auto)).status).toBe(422);
        await sql`update conversation set last_inbound_at=clock_timestamp()-interval '1 minute' where id=${conv}`;
        expect((await post('/api/bot/comercial',{...auto,conversationId:'otro-hilo'})).status).toBe(403);
        expect((await post('/api/bot/comercial',auto)).status).toBe(200);
      }
      const repeats=await Promise.all([post('/api/bot/comercial',{...command,requestKey:'concurrent-1'}),post('/api/bot/comercial',{...command,requestKey:'concurrent-2'})]);
      expect(repeats.map(r=>r.status)).toEqual([200,200]);
      expect(clipPosts).toBe(1);
      expect((await post('/api/bot/comercial',{...command,requestKey:'other',conversationId:'otro-hilo'})).status).toBe(403);
      expect((await post('/api/bot/comercial',command,'incorrecta')).status).toBe(401);
      async function estado(estadoClip:string, pedido='pendiente') {
        const [actual]=await sql`select cc.estado,cc.metodo,cc.incidencia,p.estado as pedido from comercial_cobro_clip cc
          join comercial_pedido p on p.id=cc.pedido_id where cc.clip_id=${clipId}`;
        expect(actual).toMatchObject({estado:estadoClip,pedido});
        return actual!;
      }
      function cambiar(status:string, extra:Record<string,unknown>={}) {
        unix+=1000;
        checkout={...checkout,status,modified_at:new Date(unix).toISOString(),...extra};
      }
      const monto=checkout.amount;
      cambiar('CHECKOUT_PENDING',{payment_type:'CASH'});
      const pending=aviso({resource_status:'PENDING',barcode:'descartar',customer_email:'synthetic@example.invalid'});
      expect((await post(hook,pending)).status).toBe(200);
      expect(await estado('en_verificacion')).toMatchObject({metodo:'CASH'});
      expect((await post(hook,pending)).status).toBe(200);
      cambiar('CHECKOUT_PENDING',{payment_type:null});
      expect((await post(hook,aviso({resource_status:'PENDING'}))).status).toBe(200);
      await estado('en_verificacion'); // intento rechazado, enlace aún activo
      cambiar('CHECKOUT_EXPIRED');
      expect((await post(hook,aviso({resource_status:'EXPIRED'}))).status).toBe(200);
      await estado('vencido');
      cambiar('CHECKOUT_CANCELLED');
      expect((await post(hook,aviso({resource_status:'CANCELED'}))).status).toBe(200);
      await estado('cancelado');
      cambiar('CHECKOUT_COMPLETED',{receipt_no:'clip-local',transaction_id:pagoId,amount:Number(monto)+1});
      expect((await post(hook,aviso())).status).toBe(503);
      cambiar('CHECKOUT_COMPLETED',{amount:monto,metadata:{external_reference:'pedido-no-coincide'}});
      expect((await post(hook,aviso())).status).toBe(503);
      cambiar('CHECKOUT_COMPLETED',{metadata:{external_reference:state.pedidos[0].id},currency:'USD'});
      expect((await post(hook,aviso())).status).toBe(503);
      cambiar('CHECKOUT_COMPLETED',{currency:'MXN',payment_request_id:randomUUID()});
      expect((await post(hook,aviso())).status).toBe(503);
      cambiar('CHECKOUT_COMPLETED',{payment_request_id:clipId});
      consultaFalla=true;expect((await post(hook,aviso())).status).toBe(503);
      await estado('cancelado');
      consultaFalla=false;
      const completion=aviso({transaction_id:pagoId});
      const confirmed=await Promise.all([post(hook,completion),post(hook,completion)]);
      expect(confirmed.map(x=>x.status)).toEqual([200,200]);
      expect(await estado('pagado','pagado')).toMatchObject({metodo:'CARD'});
      const completado={...checkout};
      cambiar('CHECKOUT_PENDING');
      expect((await post(hook,pending)).status).toBe(200);
      await estado('pagado','pagado');
      checkout=completado;
      phase='clip_estado';
      await turn(envelope('clip-consultar','¿Me confirmas si se registró mi pago de Clip?'));
      expect(calls.some(c=>c.action==='clip_estado'&&c.status===200)).toBe(true);
      pagoEstado='disputed';
      expect((await post(hook,aviso({resource:'REFUND',resource_status:'CREATED',transaction_id:refundId}))).status).toBe(200);
      expect(await estado('pagado','pagado')).toMatchObject({incidencia:'disputa'});
      pagoEstado='approved';
      expect((await post(hook,aviso({resource:'REFUND',resource_status:'APPROVED',transaction_id:refundId}))).status).toBe(200);
      expect(await estado('pagado','pagado')).toMatchObject({incidencia:'reembolsado'});
      process.env.APP_BASE_URL=previousBase;
      state=await request('/api/comercial?conversationId='+conv,undefined,true);
      expect(state.pedidos[0].clip).toMatchObject({estado:'pagado',incidencia:'reembolsado',recibo:'clip-local',transaccion_id:pagoId,url:null});
      expect(state.pedidos).toHaveLength(1);expect(state.cotizaciones).toHaveLength(3);
      expect(state.cotizaciones.find((item:{id:string})=>item.id===quote).snapshot).toEqual(q.snapshot);
      expect((await sql`select count(*)::int as n from comercial_evento where cotizacion_id=${quote} and action='clip_verificacion' and data->>'estado'='pagado' and data->>'incidencia' is null`)[0]!.n).toBe(1);
      expect(JSON.stringify(state.pedidos[0].clip)).not.toMatch(/barcode|customer_email|local-secret|campo descartado/);
      report.clip={posts:clipPosts,gets:clipGets,envios:sends.filter(s=>String(s.requestKey).startsWith('comercial-clip:')).length,
        estado:state.pedidos[0].clip.estado,incidencia:state.pedidos[0].clip.incidencia};

      // Pedidos sintéticos adicionales para probar un rechazo HTTP definitivo y el POST sin respuesta.
      process.env.APP_BASE_URL=appPublica;
      for (const [modo, esperado] of [['rechazo','creacion_rechazada'],['incierto','incierto']] as const) {
        const cotizacionId=randomUUID(), pedidoId=automatico?idPedidoPilotoClip(org,conv,cotizacionId,1):randomUUID();
        await sql`insert into comercial_cotizacion(id,organization_id,conversation_id,contact_id,version,estado,aprobada_version,accepted_message_id)
          select ${cotizacionId},organization_id,conversation_id,contact_id,version,estado,aprobada_version,accepted_message_id
          from comercial_cotizacion where id=${quote}`;
        await sql`insert into comercial_version(id,organization_id,cotizacion_id,version,snapshot)
          select ${randomUUID()},organization_id,${cotizacionId},version,snapshot from comercial_version where cotizacion_id=${quote}`;
        await sql`insert into comercial_pedido(id,organization_id,cotizacion_id,version) values(${pedidoId},${org},${cotizacionId},1)`;
        proveedorModo=modo;
        const anteriores=clipPosts;
        const origen=automatico?calls.find(c=>c.action==='clip_enlace_automatico'&&c.status===200)!.command as Record<string,unknown>:command;
        const body={...origen,cotizacionId,requestKey:'creacion-'+modo};
        expect((await post('/api/bot/comercial',body)).status).toBe(403);
        expect(clipPosts).toBe(anteriores);
        process.env.CLIP_CHECKOUT_PILOT_ORDER_ID=pedidoId;
        if(automatico && modo==='rechazo'){
          await sql`update comercial_version set snapshot=jsonb_set(snapshot,'{unico}','null'::jsonb) where cotizacion_id=${cotizacionId}`;
          const invalido=await post('/api/bot/comercial',body);
          expect(invalido.status).toBe(422);
          expect((await invalido.json()).error.code).toBe('clip_importe_no_disponible');
          await sql`update comercial_version set snapshot=jsonb_set(snapshot,'{unico}',to_jsonb(${q.snapshot.unico}::int)) where cotizacion_id=${cotizacionId}`;
          expect(clipPosts).toBe(anteriores);
        }
        expect(await (await post('/api/bot/comercial',body)).json()).toMatchObject({estado:esperado,estadoPedido:'pendiente'});
        expect(await (await post('/api/bot/comercial',{...body,requestKey:'reintentar-'+modo})).json()).toMatchObject({estado:esperado});
        expect(clipPosts).toBe(anteriores+1);
        if(modo==='incierto'){
          const callback=new URL(String(checkout.webhook_url));
          const evento=aviso({payment_request_id:huérfano,resource_status:'CREATED'});
          delete process.env.CLIP_CHECKOUT_PILOT_CONVERSATION_ID;
          delete process.env.CLIP_CHECKOUT_PILOT_ORDER_ID;
          expect((await post(callback.pathname+callback.search,evento)).status).toBe(200);
          const [recuperado]=await sql`select clip_id,estado,job_id from comercial_cobro_clip where pedido_id=${pedidoId}`;
          expect(recuperado).toEqual({clip_id:huérfano,estado:'generado',job_id:null});
        }
      }
      report.clipRecuperacion={rechazo:'creacion_rechazada',sinRespuesta:'recuperado por webhook',reintentosConNuevoPost:0};
      process.env.APP_BASE_URL=previousBase;
    }
    report.organizationId=org;report.conversationId=conv;report.cotizaciones=state.cotizaciones;report.consentimientos=consent;report.pedidos=state.pedidos;
    report.mensajes=await sql`select id,direction,text,status,wa_message_id from message order by created_at`;
    report.despachos=await sql`select id,status,message_ids,attempts from dispatch order by created_at`;
    report.nea=await sql`select dispatch_id,state from nea_circuito.dispatch_inbox`;
    report.outbox=await sql`select id,message_id,request_key,status,attempts from zernio_whatsapp_outbox`;
    report.eventos=await sql`select id,cotizacion_id,action,data from comercial_evento where cotizacion_id=${quote} order by created_at`;
    report.webhooks=await sql`select id,status,attempts,payload->>'id' as provider_event from webhook_event order by created_at`;
    expect(await sql`select id from nea_circuito.pending_send where delivered_at is null and abandoned_at is null`).toHaveLength(0);
    expect(await sql`select id from message where ai_generated`).toHaveLength(pruebaClip?6:3);
    expect(report.despachos).toHaveLength(pruebaClip?5:3);expect(report.nea).toHaveLength(pruebaClip?5:3);expect(sends).toHaveLength(pruebaClip?7:4);
    expect(sends.every(s=>s.attempts===(automatico&&String(s.requestKey).startsWith('comercial-clip:')?2:1))).toBe(true);
    expect(calls.filter(c=>c.status===422)).toHaveLength(automatico?2:0);
    expect(calls.filter(c=>c.action==='responder'&&c.status!==200)).toHaveLength(0);
    report.duplicados={cotizacionesNuevas:state.cotizaciones.length-2,consentimientos:consent.length,pedidos:state.pedidos.length,avisos:jobs.length,detectados:0};
    report.estado='LISTO';
    console.log(JSON.stringify({estado:report.estado,duplicados:report.duplicados,pedidos:state.pedidos.map((p:{estado:string})=>p.estado)}));
  }catch(e){report.error=String(e);console.error(childLog);throw e;}
  finally{
    writeFileSync(process.env.CIRCUITO_REPORT!,JSON.stringify(report,null,2)+'\n');
    detenerWorker();detenerBarrido();detenerEnviosWhatsAppZernio();
    if(child&&child.exitCode===null){child.kill();await new Promise(r=>child!.once('exit',r));}
    await new Promise<void>(r=>server.close(()=>r()));vi.unstubAllGlobals();await sql.end();
  }
},120000);
