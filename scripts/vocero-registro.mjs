import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// Las rutinas locales orquestan capacidades ya autorizadas por el servidor.
export const rutinas={
  async moto01({pack,api,lote,args}){
    const datos=typeof pack==='string'?JSON.parse(readFileSync(join(pack,'moto01.json'),'utf8')):pack;
    if(!datos)throw new Error('paquete_ausente');
    return (await import('./moto01.mjs')).moto(datos,api,lote,args.aplicar===true);
  }
};
const str={type:'string'}, obj={type:'object'}, num={type:'integer'}, bool={type:'boolean'};
export const tools=[];
function tool(name,description,properties={},required=[],readOnlyHint=true){
  tools.push({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint}});
}
tool('diagnostico','Comprueba autenticación, organización y permisos.');
tool('catalogo','Lista el catálogo comercial. Indicar id para ver la ficha y su historial.',{id:str,historial:bool});
tool('borrador','Crea o edita una ficha delegada. Base es la última revisión, cero si no existe.',{producto:obj,base:num},['producto','base'],false);
tool('publicar','Publica la revisión exacta delegada.',{id:str,revision:num},['id','revision'],false);
tool('lote','Ejecuta en orden operaciones con op y argumentos. Verifica cada ficha y detiene el lote ante error.',{operaciones:{type:'array',items:obj}},['operaciones'],false);
tool('moto01','Concilia el paquete privado. Solo escribe si aplicar es true.',{aplicar:bool},[],false);
tool('contactos','Busca clientes y prospectos por nombre, teléfono o etapa sin exportar notas ni teléfonos.',{q:str,etapa:str});
tool('embudo','Consulta etapas de prospectos y clientes.');
tool('automatizaciones','Configuración de seguimiento comercial y activación del agente.');
tool('comercial','Consulta folios, proyectos, versiones y consultas comerciales.',{id:str});
tool('demos','Consulta espacios y diagnóstico de Demo Center.',{id:str});
tool('demo_perfil','Publica perfil de demo con publishProfile y expectedGeneration.',{comando:obj},['comando'],false);
tool('agente','Perfil y bloques de conocimiento. Espacio opcional para conocimiento de demo.',{espacio:str});
tool('perfil_editar','Actualiza texto del agente con versión leída.',{version:str,cambios:obj},['version','cambios'],false);
tool('conocimiento_editar','Actualiza un bloque manual con versión leída.',{version:str,id:str,espacio:str,contenido:str},['version','id','contenido'],false);
