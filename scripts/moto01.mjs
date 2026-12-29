import { digest, requireThat } from './vocero-mcp.mjs';
export async function moto(pack,api,lote,aplicar){
    const fichas=p=>[...p.faltantes,p.alternativaSoloSiDifiere];
    const lista=fichas(pack);
    const keys=[...pack.conservar,...lista.map(p=>p.id)].sort();
    requireThat(keys.length===65&&new Set(keys).size===65&&pack.conservar.length===30,'paquete_invalido');
    function plan(rows){
      requireThat(digest(rows.map(x=>x.id).sort())===digest(keys),'inventario_distinto');
      const pendientes=[],publicar=[];
      for(const row of rows){
        if(pack.conservar.includes(row.id)){
          requireThat(row.publicada>0&&row.ultima===row.publicada,'estado_protegido_'+row.id);
          continue;
        }
        const producto=lista.find(p=>p.id===row.id),form=row.id==='extra-15';
        const base=form?1:0;
        if(row.ultima===base&&!row.publicada){
          const original=form?row.historial[0].data:row.producto;
          requireThat(original.id===row.id&&original.tipo===producto.tipo&&original.activo&&
            original.precioEstado===producto.precioEstado.replace('aprobado','pendiente')&&
            digest(original.compatibles.filter(k=>keys.includes(k)).sort())===digest([...producto.compatibles].sort())&&
            (producto.precioEstado!=='orientativo'||(producto.unico===original.unico&&producto.mensual===original.mensual)),
            'base_distinta_'+row.id);
          if(form)requireThat(original.unico===null&&original.mensual===null&&/490/.test(original.condiciones)&&
            /690/.test(original.condiciones)&&!original.ficha.promocion&&!original.ficha.independiente,'revisar_FORM_01');
          pendientes.push({op:'borrador',producto,base});
        }else{
          requireThat(row.ultima===base+1&&digest(row.historial[0].data)===digest(producto),'version_distinta_'+row.id);
          if(row.publicada===row.ultima){
            requireThat(digest(row.producto)===digest({...producto,ficha:{...producto.ficha,version:row.ultima}}),'vigencia_distinta_'+row.id);
            continue;
          }
          requireThat(!row.publicada,'publicacion_ajena');
        }
        publicar.push({op:'publicar',id:row.id,revision:base+1});
      }
      return {pendientes,publicar};
    }
    const read=()=>api({op:'catalogo',historial:true});
    const antes=await read(), inicial=plan(antes);
    const protegidas=rows=>digest(rows.filter(r=>pack.conservar.includes(r.id)));
    const comprobar=rows=>{requireThat(protegidas(rows)===protegidas(antes),'cambio_externo');return plan(rows)};
    if(!aplicar)return {guardar:inicial.pendientes.length,publicar:inicial.publicar.length,conservar:30};
    if(inicial.pendientes.length)await lote(inicial.pendientes);
    const paso=comprobar(await read());
    requireThat(!paso.pendientes.length,'borradores_pendientes');
    if(paso.publicar.length)await lote(paso.publicar);
    const fin=await read();
    requireThat(!comprobar(fin).publicar.length,'publicaciones_pendientes');
    return {publicadas:fin.length,activas:fin.filter(p=>p.activo).length,conservadas:30};
  }
