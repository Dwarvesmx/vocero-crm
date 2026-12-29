// Puente local stdio. Nunca admite una URL, credencial o ruta desde tools/call.
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

import {tools, rutinas} from './vocero-registro.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
export const digest=x=>sha(JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v));
export const requireThat=(ok,reason)=>{if(!ok)throw new Error(reason)};
export function config(key,org){
  return Buffer.from(JSON.stringify({token:sha(key),org:org||undefined,permisos:tools.map(t=>t.name).filter(n=>n!=='lote'&&!Object.hasOwn(rutinas,n))})).toString('base64url');
}
export function cliente(url,key,pack){
  async function api(c){
    const r=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},
      body:JSON.stringify(c),redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!r.ok){
      const code=(await r.json().catch(()=>null))?.error?.code??'';
      throw new Error('HTTP '+r.status+(/^[a-z_]+$/.test(code)?' '+code:''));
    }
    const value=await r.json();
    if(value?.outcome && value.outcome!=='saved')throw new Error('demo_'+value.outcome);
    return value;
  }
  async function cambio(c){
    requireThat(['borrador','publicar'].includes(c.op),'operacion_no_permitida');
    const id=c.op==='publicar'?c.id:c.producto.id;
    const r=await api(c);
    const [v]=await api({op:'catalogo',id});
    requireThat(v?.id===id&&r.producto===id&&v.ultima===r.revision&&
      (c.op==='publicar'?v.publicada===c.revision&&r.publicada:
        digest(v.historial[0].data)===digest(c.producto)&&!r.publicada),'lectura_no_coincide');
    return r;
  }
  async function lote(ops){
    requireThat(Array.isArray(ops)&&ops.length&&ops.every(c=>c&&tools.some(t=>t.name===c.op&&t.name!=='lote'&&!Object.hasOwn(rutinas,t.name))),'lote_invalido');
    const hechas=[];
    for(const c of ops){
      try {hechas.push(await (['borrador','publicar'].includes(c.op)?cambio(c):api(c)))}
      catch(e){throw new Error('indice_'+hechas.length+' '+e.message)}
    }
    return hechas;
  }
  return async(name,args)=>{
    const spec=tools.find(t=>t.name===name);
    requireThat(spec&&Object.keys(args).every(k=>Object.hasOwn(spec.inputSchema.properties,k)),'argumentos_invalidos');
    if(name==='lote')return lote(args.operaciones);
    if(Object.hasOwn(rutinas,name))return rutinas[name]({pack,api,lote,args});
    if(['borrador','publicar'].includes(name))return cambio({...args,op:name});
    return api({...args,op:name});
  };
}

export function servir(call){
  const send=(id,result,error)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...(error?{error}:{result})})+'\n');
  let cola=Promise.resolve();
  createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{
    cola=cola.then(async()=>{
      let x;
      try{x=JSON.parse(line)}catch{return send(null,null,{code:-32700,message:'JSON inválido'})}
      if(!x||!Object.hasOwn(x,'id'))return;
      const {id,method,params}=x;
      if(method==='initialize')return send(id,{protocolVersion:['2025-11-25','2025-06-18','2025-03-26','2024-11-05'].includes(params?.protocolVersion)?params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'vocero',version:'1.0.0'}});
      if(method==='ping')return send(id,{});
      if(method==='tools/list')return send(id,{tools});
      if(method!=='tools/call')return send(id,null,{code:-32601,message:'Método desconocido'});
      try{send(id,{content:[{type:'text',text:JSON.stringify(await call(params.name,params.arguments??{}))}]})}
      catch(e){send(id,{isError:true,content:[{type:'text',text:/^(?:indice_\d+ )?(HTTP \d{3}|[a-z_]+)(?:[a-z0-9_ -]*)$/i.test(e.message)?e.message:'Fallo de operación'}]})}
    });
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const dir=join(process.env.LOCALAPPDATA,'ModoNext','Vocero');
  const pack=dir;
  const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const r=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop';$s=Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'ModoNext/Vocero/servicio.dpapi')|ConvertTo-SecureString;[System.Net.NetworkCredential]::new('',$s).Password"],{encoding:'utf8',windowsHide:true,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toLowerCase()!=='psmodulepath'))});
  const key=r.stdout?.trim();
  requireThat(r.status===0&&/^[a-f0-9]{64}$/.test(key),'identidad_no_disponible');
  if(process.argv[2]==='--configurar')writeFileSync(join(dir,'VOCERO_CODEX_V1.txt'),config(key,process.argv[3]));
  else servir(cliente('https://crm.modonext.tech/api/operaciones',key,pack));
}
