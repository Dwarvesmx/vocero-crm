import { ComercialError, politicaRevisionDe, type Producto } from "./contracts";
import { resumen } from "../operaciones/identidad";

export type Delegacion = { base: number };

// Un borrador puede plantear un importe nuevo. Autorizarlo corresponde al administrador humano.
export function verificarPublicacion(p:Producto, catalogo:Producto[]) {
  const antes=catalogo.find(x=>x.id===p.id);
  const revision=politicaRevisionDe(p);
  const revisable=revision==="obligatoria" && !p.ficha?.independiente && !p.ficha?.promocion;
  if(revisable && p.precioEstado==="pendiente" && p.unico===null && p.mensual===null) return;
  if(!antes)throw new ComercialError("precio_no_autorizado",403);
  const tarifa=(x:Producto)=>[x.tipo,x.unico,x.mensual,x.precioEstado,x.ficha?.independiente,x.ficha?.promocion];
  if(resumen(tarifa(antes))===resumen(tarifa(p))){
    if(revisable && p.precioEstado==="orientativo")return;
    const alcance=(x:Producto)=>[x.compatibles,x.limites,x.ficha?.incluyeIds,politicaRevisionDe(x),x.activo];
    if(antes.ficha && resumen(alcance(antes))===resumen(alcance(p)))return;
  }
  // Cobertura ya incluida a cero. El motor impide cotizarla como línea separada.
  if(revisable && p.tipo==="extra" && antes.tipo==="extra" && antes.unico===0 && antes.mensual===0 &&
    p.unico===0 && p.mensual===0 && p.compatibles.length &&
    p.compatibles.every(id=>catalogo.some(x=>x.id===id && x.activo && x.ficha?.incluyeIds.includes(p.id))))return;
  throw new ComercialError("precio_no_autorizado",403);
}
