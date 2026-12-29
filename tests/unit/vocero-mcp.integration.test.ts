import {it,expect} from "vitest";
import {randomBytes} from "node:crypto";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {readFileSync} from "node:fs";
import {getSql} from "@/lib/db";
import {POST} from "@/app/api/operaciones/route";
import {cliente,config} from "../../scripts/vocero-mcp.mjs";
import catalogo from "@/server/comercial/catalogo-v3.json";

it.skipIf(process.env.COMERCIAL_TEST!=="1")("VOC-MCP-01 HTTP, delegación, versiones, aislamiento y revocación",async()=>{
  const sql=getSql();
  const [d]=await sql`select current_setting('data_directory') as dir`;
  if(!String(d!.dir).replaceAll("\\","/").includes("/tmp/comercial-pg-"))throw Error("Clúster inesperado");
  const server=createServer(async(req,res)=>{
    const partes=[];
    for await(const b of req)partes.push(b);
    const r=await POST(new Request("http://127.0.0.1/api/operaciones",{method:"POST",headers:{authorization:req.headers.authorization??""},body:Buffer.concat(partes)}));
    res.writeHead(r.status);res.end(await r.text());
  });
  await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
  try{
    const addr=server.address();
    if(!addr||typeof addr==="string")throw Error();
    const url="http://127.0.0.1:"+addr.port;
    const key=randomBytes(32).toString("hex");
    const producto={...catalogo[0],condiciones:"Importe de referencia",id:"prueba",unico:null,mensual:null,precioEstado:"pendiente",ficha:{familia:"presencia_digital",incluyeIds:[],politicaRevision:"obligatoria"}};
    const editado={...producto,nombre:"Actualizado"};
    const pack={faltantes:[producto],alternativaSoloSiDifiere:producto};
    const policy=JSON.parse(Buffer.from(config(key),"base64url").toString());
    const activar=()=>{process.env.VOCERO_CODEX_V1=Buffer.from(JSON.stringify(policy)).toString("base64url")};
    const api=cliente(url,key,pack);
    await sql`insert into organization(id,name) values('comercial-test','Sintético'),('otra','Ajena')`;
    await sql`insert into agent_profile(id,organization_id) values('perfil','comercial-test')`;
    await sql`insert into kb_entry(id,organization_id,kind,content) values('texto','comercial-test','block','base'),('ajeno','otra','block','privado')`;
    await expect(api("catalogo",{})).rejects.toThrow("401");
    activar();
    await expect(cliente(url,"a".repeat(64),pack)("catalogo",{})).rejects.toThrow("401");
    await expect(api("diagnostico",{})).resolves.toMatchObject({organizationId:"comercial-test"});
    // Dos arranques del transporte real contra la API aislada. Solo clave sintética en entorno aislado.
    for(let i=0;i<2;i++){
      const child=spawn(process.execPath,["--input-type=module","-e",
        `import {servir,cliente} from './scripts/vocero-mcp.mjs';
         servir(cliente('${url}',process.env.VOC_TEST));`],
        {windowsHide:true,env:{NODE_ENV:"test",SystemRoot:process.env.SystemRoot,VOC_TEST:key}});
      let salida="";
      child.stdout.on("data",b=>{salida+=b});
      const closed=once(child,"close");
      child.stdin.end([{id:1,method:"initialize",params:{protocolVersion:"2025-06-18"}},
        {id:2,method:"tools/list"},{id:3,method:"tools/call",params:{name:"diagnostico",arguments:{}}}]
        .map(m=>JSON.stringify({jsonrpc:"2.0",...m})).join("\n")+"\n");
      expect((await closed)[0]).toBe(0);
      const respuestas=salida.trim().split("\n").map(s=>JSON.parse(s));
      expect(respuestas[1].result.tools).toHaveLength(15);
      expect(JSON.parse(respuestas[2].result.content[0].text).organizationId).toBe("comercial-test");
    }
    await expect(api("catalogo",{organizationId:"otra"})).rejects.toThrow();
    const alta={op:"borrador",producto,base:0};
    const operaciones=[alta,{op:"publicar",id:producto.id,revision:1}];
    await expect(api("lote",{operaciones})).resolves.toHaveLength(2);
    await expect(api("lote",{operaciones})).resolves.toHaveLength(2);
    await expect(api("borrador",{base:0,producto:editado})).rejects.toThrow("409");
    await expect(api("lote",{operaciones:[{op:"contratar"}]})).rejects.toThrow();
    await expect(api("borrador",{base:1,producto:editado})).resolves.toMatchObject({revision:2});
    policy.permisos=policy.permisos.filter((x:string)=>x!=="publicar");activar();
    await expect(api("publicar",{id:"prueba",revision:2})).rejects.toThrow("403");
    policy.permisos.push("publicar");activar();
    await api("publicar",{id:"prueba",revision:2});
    expect((await api("catalogo",{id:"prueba"}))[0].historial).toHaveLength(2);
    expect(await sql`select id from comercial_evento where actor='admin:svc-vocero-codex-v1'`).toHaveLength(4);
    const nuevoPrecio={...editado,precioEstado:"aprobado",unico:9900,mensual:0};
    await api("borrador",{base:2,producto:nuevoPrecio});
    await expect(api("publicar",{id:"prueba",revision:3})).rejects.toThrow("403");
    expect((await api("catalogo",{}))[0].publicada).toBe(2);
    policy.org="otra";activar();
    expect(await api("catalogo",{})).toEqual([]);
    delete policy.org;activar();
    await sql`insert into contact(id,organization_id,wa_identity,name) values('a','otra','otro','Árbol'),('b','comercial-test','local','Árbol')`;
    const [contactos,etapas,automatizacion]=await api("lote",{operaciones:[{op:"contactos",q:"arbol"},{op:"embudo"},{op:"automatizaciones"}]});
    expect(contactos).toHaveLength(1);
    expect(contactos[0].id).toBe("b");
    expect(etapas).toHaveLength(0);
    expect(automatizacion.activo).toBe(false);
    const agente=await api("agente",{});
    expect(agente.entradas).toHaveLength(1);
    await api("perfil_editar",{version:agente.perfil.version,cambios:{tone:"Cordial"}});
    await expect(api("perfil_editar",{version:agente.perfil.version,cambios:{enabled:true}})).rejects.toThrow("422");
    await api("conocimiento_editar",{version:agente.entradas[0].version,id:"texto",contenido:"Cambio"});
    expect((await api("agente",{})).entradas[0].dato.content).toBe("Cambio");
    expect(await api("demos",{})).toEqual([]);
    expect(await api("comercial",{})).toMatchObject({cotizaciones:[]});
    await sql`insert into demo_space(id,organization_id,name,commercial_name,sector) values('demo','comercial-test','Demo','Prueba','Servicios')`;
    const comando={action:"publishProfile",id:"demo",expectedGeneration:1,profile:{name:"Prueba",tone:"Breve",instructions:"Ejemplo",escalationRules:"",greeting:"Hola",role:"ventas",tools:[]}};
    expect(await api("demo_perfil",{comando})).toMatchObject({outcome:"saved",generation:2});
    await expect(api("demo_perfil",{comando})).rejects.toThrow("demo_conflict");
    await expect(api("demo_perfil",{comando:{action:"status",id:"demo",expectedGeneration:2,status:"active"}})).rejects.toThrow("403");
    if(process.env.VOC_PRUEBA_LOTE){
      const privado=JSON.parse(readFileSync(process.env.VOC_PRUEBA_LOTE,"utf8"));
      const {comercialEjecutar}=await import("@/server/comercial/service");
      const {comandoSchema}=await import("@/server/comercial/contracts");
      const owner={organizationId:"otra",role:"owner",userId:"prueba-local"};
      const cfg=JSON.parse(Buffer.from(config(key),"base64url").toString());
      process.env.VOCERO_CODEX_V1=Buffer.from(JSON.stringify({...cfg,org:"otra"})).toString("base64url");
      for(const p of catalogo.slice(0,49))await sql`insert into comercial_catalogo(organization_id,id,data) values('otra',${p.id},${JSON.stringify(p)}::jsonb)`;
      for(const id of privado.conservar){
        const producto={...catalogo[0],id,ficha:{familia:"contenido",incluyeIds:["web","catalogo","citas"].includes(id)?["extra-12"]:[]}};
        await comercialEjecutar(owner,comandoSchema.parse({action:"ficha_borrador",producto,requestKey:"b-"+id}));
        await comercialEjecutar(owner,comandoSchema.parse({action:"ficha_publicar",productoId:id,revision:1,requestKey:"p-"+id}));
      }
      await comercialEjecutar(owner,comandoSchema.parse({action:"ficha_borrador",producto:privado.alternativaSoloSiDifiere,requestKey:"form"}));
      const op=cliente(url,key,privado);
      expect(await op("moto01",{})).toMatchObject({guardar:35});
      expect(await op("moto01",{aplicar:true})).toMatchObject({publicadas:65,activas:54});
      expect(await op("moto01",{})).toMatchObject({guardar:0,publicar:0});
    }
    delete process.env.VOCERO_CODEX_V1;
    await expect(api("catalogo",{})).rejects.toThrow("401");
  }finally{server.close();await sql.end()}
},90000);
