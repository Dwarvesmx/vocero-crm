import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// No carga .env, no conecta clústeres existentes ni usa credenciales reales.
if(process.argv.includes("--luk-as02-modelo") &&
  (process.env.COMERCIAL_REAL_MODEL_TEST!=="1" || !process.env.NEA_MODELO_ENV))
  throw Error("El ensayo LUK-AS02 requiere NEA_MODELO_ENV y COMERCIAL_REAL_MODEL_TEST=1");
const parent=resolve("../tmp");mkdirSync(parent,{recursive:true});
const dir=mkdtempSync(join(parent,"comercial-pg-")),data=join(dir,"data");
const password=randomBytes(24).toString("hex"),passfile=join(dir,"init-pw");
const bin=process.env.COMERCIAL_PG_BIN??"C:/Program Files/PostgreSQL/16/bin";
const env=Object.fromEntries(["SystemRoot","WINDIR","PATH","Path","TEMP","TMP","COMSPEC","USERPROFILE","LOCALAPPDATA","APPDATA","ProgramFiles"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const dsn=`postgres://comercial:${password}@127.0.0.1:55546/postgres`;
const general=process.argv.includes("--clip-general");
const metodos=process.argv.includes("--clip-metodos")||general;
const local={...env,DATABASE_URL:dsn,APP_BASE_URL:"http://127.0.0.1:55547",BETTER_AUTH_SECRET:"synthetic-commercial-test-secret-only",ENCRYPTION_KEY:Buffer.alloc(32).toString("base64"),META_WEBHOOK_VERIFY_TOKEN:"synthetic-commercial-test",COMERCIAL_TEST:"1",COMERCIAL_V1_ENABLED:"true",COMERCIAL_BOT_ENABLED:"true",COMERCIAL_BOT_ORG_ID:"comercial-test",BOT_API_KEY:"synthetic-commercial-test-bot-key",NEXT_TELEMETRY_DISABLED:"1",MEDIA_DIR:join(dir,"media"),WA_MOCK_ENABLED:"1",NEA_COMERCIAL_PATH:process.env.NEA_COMERCIAL_PATH??"../nea-comercial-v1",COMERCIAL_REAL_MODEL_TEST:process.env.COMERCIAL_REAL_MODEL_TEST??"0",COMERCIAL_REAL_MODEL:process.env.COMERCIAL_REAL_MODEL??"google/gemini-3-flash-preview",COMERCIAL_REAL_CASES:process.env.COMERCIAL_REAL_CASES??""};
function ejecutar(exe,args,vars=env){const r=spawnSync(exe,args,{env:vars,stdio:"inherit",windowsHide:true,timeout:600000});if(r.error)throw r.error;if(r.status!==0)throw Error(`Falló comando local (${r.status})`);}
function pg(exe,args){ejecutar(join(bin,exe+(process.platform==="win32"?".exe":"")),args);}
writeFileSync(passfile,password+"\n",{mode:0o600,flag:"wx"});
try{pg("initdb",["-D",data,"-U","comercial","-A","scram-sha-256","--encoding=UTF8","--pwfile",passfile]);}finally{unlinkSync(passfile);}
pg("pg_ctl",["start","-w","-D",data,"-o","-h 127.0.0.1 -p 55546","-l",join(dir,"postgres.log")]);
let app;
try{
 const sql=postgres(dsn,{max:1,onnotice(){},connection:{TimeZone:"UTC"}});
 try{
  const [d]=await sql`select current_setting('data_directory') as dir`;
  if(resolve(d.dir).toLowerCase()!==data.toLowerCase())throw Error("Clúster incorrecto");
  // Ensayar transición exacta desde journal de producción versionado, sin 0044 ajeno.
  const journal=JSON.parse(readFileSync("drizzle/meta/_journal.json","utf8"));
  const base=join(dir,"base");mkdirSync(join(base,"meta"),{recursive:true});
  const clip=process.argv.includes("--clip")||process.argv.includes("--clip-auto");
  const entries=journal.entries.filter(e=>e.idx<(process.argv.includes("--admin-pendientes")?51:metodos?47:clip?45:44));
  writeFileSync(join(base,"meta/_journal.json"),JSON.stringify({...journal,entries}));
  for(const e of entries)writeFileSync(join(base,e.tag+".sql"),readFileSync(join("drizzle",e.tag+".sql")));
  await migrate(drizzle(sql),{migrationsFolder:base});
  await sql`insert into organization(id,name) values('sentinela','Registro previo sintético')`;
  await migrate(drizzle(sql),{migrationsFolder:resolve("drizzle")});
  await migrate(drizzle(sql),{migrationsFolder:resolve("drizzle")});
  await migrate(drizzle(sql),{migrationsFolder:base}); // Migrador del código anterior: sin downgrade.
  const [count]=await sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
  const [sentinel]=await sql`select name from organization where id='sentinela'`;
  if(count.n!==journal.entries.length||sentinel.name!=="Registro previo sintético")throw Error("Migración no conserva base");
  console.log(`Última migración aplicada y reejecutada; journal ${count.n}, fila previa conservada.`);
 }finally{await sql.end();}
 if(process.argv.includes("--voc-mcp")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/vocero-mcp.integration.test.ts"],{...local,VOC_PRUEBA_LOTE:process.env.VOC_PRUEBA_LOTE??""});
 } else if(process.argv.includes("--luk-as02-modelo")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts","-t","Asesor: modelo autónomo real"],{
   ...local,COMERCIAL_REAL_CASES:"perfumes_luk_as02",COMERCIAL_REAL_MODEL:process.env.COMERCIAL_FOCAL ? process.env.COMERCIAL_REAL_MODEL : "z-ai/glm-5.3-flash",
   COMERCIAL_FOCAL:process.env.COMERCIAL_FOCAL??"",
   COMERCIAL_FOCAL_PROVIDER:process.env.COMERCIAL_FOCAL_PROVIDER??"",
   COMERCIAL_FOCAL_REASONING:process.env.COMERCIAL_FOCAL_REASONING??"",
   COMERCIAL_FOCAL_AMPLIADO:process.env.COMERCIAL_FOCAL_AMPLIADO??"",
   COMERCIAL_COMPARATIVA_REV:process.env.COMERCIAL_COMPARATIVA_REV??"",
   ...(process.env.COMERCIAL_FOCAL_AMPLIADO==="1" && {VOCERO_ECP_MAX_BYTES:"32768"}),
   NEA_COMERCIAL_PATH:resolve(process.env.NEA_COMERCIAL_PATH??"../nea-moto01-operativo"),
   CIRCUITO_PYTHON:resolve(process.env.CIRCUITO_PYTHON??"../nea-test-venv/Scripts/python.exe"),
   ...(process.env.NEA_MODELO_ENV && {NEA_MODELO_ENV:process.env.NEA_MODELO_ENV})});
 } else if(process.argv.includes("--luk-as02-distribuido")){
  ejecutar(resolve("../nea-test-venv/Scripts/python.exe"),["-m","pytest","-q","../nea-moto01-operativo/tests/test_pg_store.py","-k","dispatch_commit_duplicate_recovery_and_concurrent_owner or dispatch_queued_survives_new_store_instance"],{...local,TEST_DATABASE_URL:dsn,PYTHONPATH:resolve("../nea-moto01-operativo")});
 } else if(process.argv.includes("--luk-as02-limites")){
  ejecutar(resolve("../nea-test-venv/Scripts/python.exe"),["-m","pytest","-q","../nea-moto01-operativo/tests/test_consumo_luk_as02.py"],{...local,PYTHONPATH:resolve("../nea-moto01-operativo")});
 } else if(process.argv.includes("--luk-as02-decisiones")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts",
   "-t","LUK-AS02 decisión contextual|LUK-AS02 revoca"],local);
 } else if(process.argv.includes("--luk-as02-continuidad") || process.argv.includes("--luk-as02-agenda-voz") || process.argv.includes("--luk-as02-documentos") || process.argv.includes("--luk-as02-conocimiento")){
  const agendaVoz=process.argv.includes("--luk-as02-agenda-voz");
  const documentos=process.argv.includes("--luk-as02-documentos");
  const conocimiento=process.argv.includes("--luk-as02-conocimiento");
  if(!agendaVoz && !documentos && !conocimiento) ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts",
   "-t","LUK-AS02 pospone|LUK-AS02 revoca"],local);
  const origen=postgres(dsn,{max:1,onnotice(){}});
  try{await origen`create database vocero_zernio_test`;}finally{await origen.end();}
  const zernioDsn=dsn.replace("/postgres","/vocero_zernio_test");
  const zernio=postgres(zernioDsn,{max:1,onnotice(){}});
  try{await migrate(drizzle(zernio),{migrationsFolder:resolve("drizzle")});}finally{await zernio.end();}
  if(conocimiento) ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/kb-document-postgres.integration.test.ts"],{...local,
    DATABASE_URL:zernioDsn,MEDIA_DIR:join(dir,"kb-v1-test-media"),VOCERO_TEST_POSTGRES:"1",VOCERO_TEST_PGDATA:data});
  else ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/zernio-postgres.integration.test.ts",
   "-t",documentos ? "adjuntos extendidos del hilo" : "ingesta de texto|contrato bot conserva|retiene la pausa|conserva tres mensajes"+(agendaVoz ? "|Agenda persiste|voz comercial retenida" : "")],{...local,DATABASE_URL:zernioDsn,
    VOCERO_TEST_POSTGRES:"1",VOCERO_TEST_PGDATA:data});
 } else if(process.argv.includes("--admin-pendientes")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts",
   "-t","ADMIN-01 pendientes|INC-01 aviso durable|LUK-AS02 revoca avisos pendientes"],local);
 } else if(process.argv.includes("--luk-as02-cierre")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts","-t","ECP y bandeja|LUK-AS02 conserva"],local);
 } else if(process.argv.includes("--luk-as02")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts","-t","LUK-AS02|MOTO-01 política|MOTO-01 consulta solo versiones|INC-01|Negociación estable|Nuevo proyecto anunciado|precio aprobado y reintento"],local);
  ejecutar(resolve("../nea-test-venv/Scripts/python.exe"),["-m","pytest","-q","../nea-moto01-operativo/tests/test_consumo_luk_as02.py"],{...local,PYTHONPATH:resolve("../nea-moto01-operativo")});
 } else if(process.argv.includes("--moto-politica")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts","-t","MOTO-01 política|MOTO-01 consulta solo versiones"],local);
 } else if(process.argv.includes("--moto-refs")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts","-t","MOTO-01 consulta solo versiones"],local);
 } else if(process.argv.includes("--inc01-diagnostico")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts","-t","Diagnóstico focalizado INC-01"],local);
 } else if(process.argv.includes("--inc01")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts","-t","INC-01"],local);
 } else if(process.argv.includes("--circuit") || process.argv.includes("--clip") || process.argv.includes("--clip-auto") || metodos){
  const clip=process.argv.includes("--clip")||process.argv.includes("--clip-auto")||metodos;
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/lukas-circuito.integration.test.ts"],{...local,
   CLIP_TEST:clip?"1":"0",CLIP_AUTO_TEST:process.argv.includes("--clip-auto")?"1":"0",CLIP_METODOS_TEST:metodos?"1":"0",CLIP_GENERAL_TEST:general?"1":"0",
   ALLOWED_WA_IDS:"525500000001",TESTER_WA_IDS:general?"525500000009":"",
   NEA_COMERCIAL_PATH:process.env.NEA_COMERCIAL_PATH??"../nea-catalogo-consolidado",
   APP_BASE_URL:"http://127.0.0.1:55548",ZERNIO_BASE_URL:"http://127.0.0.1:55548/provider",
   OPENROUTER_MODEL:"z-ai/glm-5.3-flash",OPENROUTER_API_TOKEN:"synthetic-provider-only",
   OPENROUTER_BASE_URL:"http://127.0.0.1:55548/openrouter",
   BRAIN_DISPATCH_URL:"http://127.0.0.1:55549/vocero/dispatch",ZERNIO_WHATSAPP_ENABLED:"true",
   ZERNIO_NEA_DISPATCH_ENABLED:"true",ZERNIO_NEA_RESPONSE_ID_ENABLED:"true",ZERNIO_NEA_AUTO_ENABLED:"true",
   CIRCUITO_PYTHON:resolve(process.env.CIRCUITO_PYTHON??"../tmp/nea-test-venv/Scripts/python.exe"),
   CIRCUITO_REPORT:resolve(process.env.CIRCUITO_REPORT??(general?"../tmp/evidencia-clip-07.json":metodos?"../tmp/evidencia-clip-06-paralelo.json":process.argv.includes("--clip-auto")?"../tmp/evidencia-clip-04.json":clip?"../tmp/evidencia-clip-01.json":"../tmp/evidencia-lukas-circuito.json"))});
 } else if(!process.argv.includes("--ui-only") && !process.argv.includes("--luk-as02-ui") && !process.argv.includes("--admin-ui")){
  ejecutar(process.execPath,["node_modules/vitest/vitest.mjs","run","tests/unit/comercial-postgres.integration.test.ts","tests/unit/nav.test.ts"],local);
  ejecutar(process.execPath,["node_modules/typescript/bin/tsc","--noEmit"],local);
  ejecutar(process.execPath,["node_modules/eslint/bin/eslint.js","src/server/comercial","src/components/comercial","src/app/api/comercial","src/app/api/bot/comercial","src/app/(app)/comercial","tests/unit/comercial-postgres.integration.test.ts"],local);
 }
 if(process.argv.includes("--build"))ejecutar(process.execPath,["node_modules/next/dist/bin/next","build"],local);
 if(process.argv.includes("--browser") || process.argv.includes("--luk-as02-ui") || process.argv.includes("--admin-ui")){
  // Base nueva de UI, auth real. No comparte prospectos con los tests del dominio.
  const create=postgres(dsn,{max:1,onnotice(){}});
  await create`create database comercial_ui`;await create.end();
  const ui={...local,DATABASE_URL:dsn.replace("/postgres","/comercial_ui"),COMERCIAL_BOT_ORG_ID:"disabled-for-ui",
     ADMIN_EXEC_UI:process.argv.includes("--admin-ui")?"1":"0",LUKAS_ADMIN_CONSULTA_ENABLED:process.argv.includes("--admin-ui")?"true":"false",
     ...(process.argv.includes("--admin-ui") && {BRAIN_DISPATCH_URL:"http://127.0.0.1:55561/vocero/dispatch",
       LUKAS_ADMIN_AI_SECRET:"synthetic-admin-ui-separated-secret-only",LUKAS_ADMIN_AI_PRESUPUESTO_DIARIO_USD:"1",
       LUKAS_ADMIN_AI_USD_MILLON_ENTRADA:"1",LUKAS_ADMIN_AI_USD_MILLON_SALIDA:"1",LUKAS_ADMIN_AI_TURNOS_DIARIOS:"10"}),
     REVISIONES_UI:process.argv.includes("--revisiones-ui")?"1":"0",
     LUK_AS02_UI:process.argv.includes("--luk-as02-ui")?"1":"0",CLIP_TEST:process.argv.includes("--clip")?"1":"0",MOTO_ONLY:process.argv.includes("--moto-ui")?"1":"0"};
  const dbui=postgres(ui.DATABASE_URL,{max:1,onnotice(){},connection:{TimeZone:"UTC"}});
  try{await migrate(drizzle(dbui),{migrationsFolder:resolve("drizzle")});}finally{await dbui.end();}
  const logPath=join(dir,"next-local.log"),logFd=openSync(logPath,"a");
  app=spawn(process.execPath,["node_modules/next/dist/bin/next",process.argv.includes("--build")||process.argv.includes("--built")?"start":"dev","--hostname","127.0.0.1","--port","55547"],{env:ui,windowsHide:true,stdio:["ignore",logFd,logFd]});
  closeSync(logFd);
  let ready=false;
  for(let i=0;i<120;i++){if(app.exitCode!==null)throw Error("Next terminó antes de iniciar");try{const r=await fetch(local.APP_BASE_URL+"/login");if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
  if(!ready)throw Error("Next no inició");
  try{ejecutar(process.execPath,["scripts/test-comercial-browser.mjs"],ui);}catch(e){console.log(readFileSync(logPath,"utf8"));throw e;}
 }
 console.log("COMERCIAL V1: verificaciones solicitadas aprobadas; sin efectos externos.");
}finally{
 if(app){app.kill();await new Promise(r=>app.once("exit",r));}
 pg("pg_ctl",["stop","-w","-D",data,"-m","fast"]);
}
