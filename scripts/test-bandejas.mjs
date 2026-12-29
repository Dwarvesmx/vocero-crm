import assert from "node:assert/strict";
import { resolve } from "node:path";

function muestra() {
  const fecha="2026-12-28T18:00:00Z";
  const largo="Coordinación de entregas y revisión de materiales. ".repeat(14)+"X".repeat(160);
  const serie=(n,crear)=>Array.from({length:n},(_,i)=>crear(i+1));
  const productos=serie(49,i=>({
    nombre:"Sitio profesional "+i,id:"web-"+i,descripcion:largo,tipo:"producto",
    caracteristicas:[],exclusiones:[],unico:149900,mensual:0,precioEstado:i===4?"pendiente":"aprobado",
    limites:{},compatibles:[],activo:true,condiciones:"Incluye cinco secciones."
  }));
  const cotizaciones=serie(32,i=>({
    id:"cot-"+i,folio:"MX"+(1000+i),version:2,estado:i===1?"pendiente":i===2?"aprobada":"aceptada",
    conversation_id:"ui-conv",contact_id:"ui-contact",createdAtUtc:fecha,
    snapshot:{especial:"Taller del Norte "+i+" · "+largo,condiciones:"Entrega en cinco días.",
      unico:i===1?null:149900,mensual:i===2?25000:0,subtotalUnico:i===1?0:149900,
      conceptos:i===1?[]:[{producto:productos[0],productoId:"web-1",cantidad:1}],
      pendientes:i===1?[{descripcion:"Integración",solicitud:largo,estado:"pendiente",unico:null,mensual:null}]:[]}
  }));
  return {productos,cotizaciones,eventos:[],versiones:[],
    fichas:productos.slice(0,35).map(p=>({producto_id:p.id,revision:1,data:p,publicada_at:null})),
    consultas:serie(25,i=>({id:"consulta-"+i,cliente:"Estudio Rivera",proyecto:"Campaña de invierno "+i,
      tipo:"alcance",consulta:largo,presupuesto:"MXN 5,000",creadaEn:fecha,estado:i===25?"resuelta":"pendiente",
      informacionNueva:true,respuesta:"Respuesta de la primera revisión",ampliaciones:["Ajuste de alcance "+largo],
      materialesVinculados:2,conversationId:"ui-conv",revision:2})),
    pedidos:cotizaciones.slice(2).map(q=>({id:"pedido-"+q.id,cotizacion_id:q.id,version:2,estado:"en_verificacion",
      importeCobro:149900,spei:{importe:149900,referencia:"REF"+q.folio,adjunto_id:"muestra"}})),
    verificacion:[{id:"recibo",pedido_id:"pedido-cot-3",cliente:"Estudio Rivera",asset_id:"muestra",
      estado:"recibido",importe:149900,importe_declarado:null,created_at:fecha,referencia:"REFMX1003"}]};
}

export async function probarBandejas(context,origin,soloRevisiones=false) {
  assert.equal(origin,"http://127.0.0.1:55547");
  const datos=muestra();
  if(soloRevisiones){
    for(const i of [0,1]){
      const data=datos.productos[i];
      datos.fichas.push({producto_id:data.id,data,revision:2,publicada_at:"2026-12-01"});
    }
    datos.fichas.push({producto_id:"web-1",data:datos.productos[0],revision:3,publicada_at:null});
  }
  for(const width of [360,390,1440]){
    const tema=width===390?"noche":"menta";
    await context.addCookies([{url:origin,name:"vocero-apariencia",value:encodeURIComponent(JSON.stringify({
      tema,letra:"urbanist",tamano:"normal",densidad:"normal"}))}]);
    const page=await context.newPage();
    const errores=[];
    page.on("pageerror",e=>errores.push(e.message));
    page.setDefaultTimeout(10000);
    const height=width===1440?960:820;
    await page.setViewportSize({width,height});
    const cdp=await context.newCDPSession(page);
    if(width<500)await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true});
    const panel=page.getByRole("region",{name:"Panel comercial"});
    const boton=name=>panel.getByRole("button",{name,exact:typeof name==="string"});
    const abrir=name=>boton(name).click();
    const foto=async nombre=>{
      await panel.evaluate(el=>el.scrollTop=0);
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),nombre+" desborda");
      if(width<500) await page.screenshot({path:resolve("../tmp/moto01-bandejas",nombre+"-"+width+".png"),animations:"disabled"});
    };
    async function final(){
      const caja=await panel.boundingBox();

      if(width<500 && await panel.evaluate(el=>el.scrollHeight>el.clientHeight)){
        const x=Math.floor(width/2);
        const touch=(type,y)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:y?[{x,y}]:[]});
        await touch("touchStart",600);
        for(const y of [550,500,450,400,350])await touch("touchMove",y);
        await touch("touchEnd");
        await page.waitForFunction(()=>document.querySelector('[aria-label="Panel comercial"]').scrollTop>0);
      }
      await panel.evaluate(el=>el.scrollTop=el.scrollHeight);
      const medidas=await panel.evaluate(el=>[el.scrollHeight-el.clientHeight-el.scrollTop,el.scrollWidth-el.clientWidth]);
      assert.ok(medidas.every(n=>n<=1)&&caja.y+caja.height<=height+1,JSON.stringify({medidas,caja}));
    }
    let fase="carga",continuar;
    const pausa=new Promise(ok=>continuar=ok);
    await page.route("**/api/comercial",async route=>{
      assert.equal(route.request().method(),"GET");
      if(fase==="carga"){await pausa;return route.abort();}
      await route.fulfill({json:fase==="vacia"?{...datos,productos:[],fichas:[]}:datos});
    });
    await page.route("**/api/contacts?archived=true",route=>route.fulfill({json:{contacts:[{id:"ui-contact",name:"Estudio Rivera"}]}}));
    await page.goto(origin+"/comercial",{waitUntil:"domcontentloaded",timeout:60000});
    await panel.getByText(/Cargando información/).waitFor();
    continuar();
    await panel.getByRole("alert").waitFor();
    assert.equal(await panel.getByText(/0 de 0 conceptos/).count(),0);
    fase="vacia";
    await abrir("Catálogo y extras");
    await abrir("Reintentar");
    await panel.getByText("El catálogo está vacío.").waitFor();
    fase="lista";
    await page.reload({waitUntil:"domcontentloaded"});
    if(soloRevisiones){
      await boton("Nueva cotización").waitFor();
      await abrir("Catálogo y extras");
      await abrir("Revisiones");
      const region=page.getByRole("region",{name:"Revisiones de fichas comerciales"});
      const filas=region.getByRole("listitem");
      assert.equal(await filas.count(),49);
      await foto("agrupadas");await final();
      await abrir("Publicados · 2");
      assert.equal(await filas.count(),2);
      assert.equal(await boton(/Aprobar y publicar/).count(),1);
      await abrir("Pendientes · 34");
      assert.equal(await filas.count(),34);
      const buscar=region.getByRole("searchbox");
      await buscar.fill("web-1");
      const primera=filas.first();
      await primera.getByText("Historial (3)").click();
      await primera.getByText(/v1 · Borrador anterior/).click();
      await primera.getByText("Revisar versión anterior").waitFor();
      await foto("historial");
      await abrir("Aprobar y publicar v3");
      await boton("Confirmar publicación").waitFor();
      await abrir("Cancelar");
      await primera.getByRole("button",{name:"Revisar ficha",exact:true}).click();
      await abrir("Cerrar");
      assert.equal(await buscar.inputValue(),"web-1");
      await buscar.clear();
      await abrir("Sin ficha · 14");
      assert.equal(await filas.count(),14);
      await filas.first().getByRole("button",{name:"Preparar ficha"}).click();
      assert.equal(await panel.getByLabel("Código comercial",{exact:true}).inputValue(),"web-36");
      await abrir("Cerrar");
      assert.deepEqual(errores,[]);
      await page.close();
      console.log("Revisiones agrupadas",width,tema);
      continue;
    }
    await boton(/Abrir cotización MX1001/).waitFor();
    assert.equal(await page.locator("html").getAttribute("data-tema"),tema);
    await boton(/Abrir cotización MX1001/).getByText("Precio pendiente",{exact:true}).waitFor();
    await boton(/Abrir cotización MX1002/).getByText(/Total aprobado.*1,499/).waitFor();
    await boton(/Abrir cotización MX1002/).getByText("Estudio Rivera").waitFor();
    await foto("cotizaciones");await final();
    const pos=await panel.evaluate(el=>el.scrollTop);
    await abrir(/Abrir cotización MX1032/);
    await abrir("Volver a cotizaciones");
    assert.ok(Math.abs(await panel.evaluate(el=>el.scrollTop)-pos)<3);
    const buscar=panel.getByRole("searchbox");
    await buscar.fill("MX1002");
    await panel.getByLabel("Estado de la cotización").selectOption("aprobada");
    await abrir(/Abrir cotización MX1002/);
    await foto("cotizacion");
    await panel.getByText("Descripción completa",{exact:true}).click();
    await panel.getByText(/Taller del Norte 2 ·/).filter({visible:true}).waitFor();
    await final();
    await abrir(/Modificar cotización MX1002/);
    const editor=panel.getByRole("region",{name:/Editor de cotización/});
    await editor.getByText("Condiciones y alcance",{exact:true}).click();
    await editor.getByRole("textbox",{name:"Condiciones generales",exact:true}).fill("Borrador conservado");
    await abrir("Volver a cotizaciones");
    assert.equal(await buscar.inputValue(),"MX1002");
    assert.equal(await panel.getByLabel("Estado de la cotización").inputValue(),"aprobada");
    await abrir(/Abrir cotización MX1002/);
    await abrir(/Modificar cotización MX1002/);
    assert.equal(await editor.getByRole("textbox",{name:"Condiciones generales",exact:true}).inputValue(),"Borrador conservado");
    await abrir("Catálogo y extras");
    await buscar.fill("inexistente");
    await panel.getByText("No hay conceptos que coincidan.").waitFor();
    await buscar.clear();await foto("catalogo");await final();
    await abrir("Revisiones");await foto("revisiones");await final();
    await buscar.fill("web-35");
    await abrir("Revisar ficha");
    await foto("ficha");await final();
    await abrir("Cerrar");
    await abrir(/Consultas internas/);
    assert.equal(await boton(/Abrir consulta/).count(),24);
    await foto("consultas");await final();
    await boton(/Abrir consulta/).first().click();
    await panel.getByText(/Ampliación ·/).waitFor();
    await panel.getByText("Solicitud principal").click();
    await panel.getByText("Respuesta anterior",{exact:true}).waitFor();
    await panel.getByText("Solicitud principal").click();
    await foto("consulta");await final();
    const campo=panel.getByLabel("Respuesta para el prospecto");
    await campo.fill("Revisar materiales");
    await page.setViewportSize({width,height:460});
    await boton("Guardar resolución").scrollIntoViewIfNeeded();
    assert.ok((await boton("Guardar resolución").boundingBox()).y<460);
    await page.setViewportSize({width,height});
    await abrir("Volver a consultas");
    await boton(/Abrir consulta/).nth(1).click();assert.equal(await campo.inputValue(),"");
    await abrir("Volver a consultas");await boton(/Abrir consulta/).first().click();
    assert.equal(await campo.inputValue(),"Revisar materiales");
    await abrir("Volver a consultas");
    await panel.getByRole("checkbox").uncheck();
    assert.equal(await boton(/Abrir consulta/).count(),25);
    await abrir("Contrataciones y pagos");
    await foto("pagos");await final();
    await panel.getByText(/Pagos por verificar/).click();
    await abrir("Abrir expediente");
    await panel.getByText(/Concepto REFMX1003/).waitFor();
    await foto("pago");await final();
    assert.ok(await boton("Registrar incidencia").isVisible());
    if(width===360){
      await page.route("**/api/comercial?pedidoId=pedido-cot-3",route=>route.fulfill({
        json:{...datos,pedidos:[datos.pedidos[0]],cotizaciones:[datos.cotizaciones[2]],consultas:[]}
      }));
      page.once("dialog",dialog=>dialog.accept());
      await page.goto(origin+"/comercial?pedido=pedido-cot-3",{waitUntil:"domcontentloaded"});
      await panel.getByText(/Concepto REFMX1003/).waitFor();
      await abrir("Volver a pagos");
      await boton(/Abrir contratación MX1032/).waitFor();
    }
    assert.deepEqual(errores,[]);
    await page.close();
    console.log("Bandejas verificadas",width,tema);
  }
}
