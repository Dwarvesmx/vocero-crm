import { describe, expect, it } from "vitest";
import { calcular, type Producto } from "@/server/comercial/contracts";
import { confirmaPreparacion } from "@/server/comercial/intencion-cotizacion";

const base: Producto = { id:"menu",nombre:"Menú",descripcion:"Menú web",tipo:"producto",
  caracteristicas:["Catálogo de postres"],exclusiones:[],unico:10000,mensual:0,precioEstado:"aprobado",
  limites:{},compatibles:[],activo:true,condiciones:"Precio de prueba" };
const extra: Producto = { ...base,id:"fotos",nombre:"Fotos",tipo:"extra",unico:4000,compatibles:["menu"],
  ficha:{familia:"contenido",incluyeIds:[],independiente:{unico:6000,mensual:0},
    promocion:{nombre:"Fotos semana de prueba",descuento:1000,desde:"2026-11-29T00:00:00Z",hasta:"2026-11-30T00:00:00Z",condiciones:"Revisión administrativa"}} };

describe("fichas MOTO-01",()=>{
  it("distingue precio independiente, preferencial y vigencia sin modificar los datos del catálogo",()=>{
    const vinculada={conceptos:[{productoId:"menu",cantidad:1},{productoId:"fotos",cantidad:1,baseId:"menu"}]};
    const sola={conceptos:[{productoId:"fotos",cantidad:1}]};
    expect(calcular(vinculada,[base,extra],new Date("2026-11-29T12:00:00Z")))
      .toMatchObject({unico:13000,requiereAprobacion:true});
    expect(calcular(vinculada,[base,extra],new Date("2026-11-30T00:00:00Z")).unico).toBe(14000);
    expect(calcular(sola,[base,extra],new Date("2026-11-30T00:00:00Z")).unico).toBe(6000);
    expect(extra.unico).toBe(4000);
  });
  it("impide cobrar otra vez una prestación incluida",()=>{
    const paquete={...base,ficha:{familia:"comercio" as const,incluyeIds:["fotos"]}};
    expect(()=>calcular({conceptos:[{productoId:"menu",cantidad:1},{productoId:"fotos",cantidad:1,baseId:"menu"}]},
      [paquete,extra])).toThrow("prestacion_ya_incluida");
  });
  it("distingue autorización contextual de avisos, contratación y opciones mezcladas",()=>{
    const oferta="¿Quieres que te prepare una cotización para tu catálogo de postres?";
    expect(confirmaPreparacion("Sii por favor",oferta)).toBe(true);
    expect(confirmaPreparacion("No, por favor",oferta)).toBe(false);
    expect(confirmaPreparacion("Sí","¿Quieres que te prepare una cotización o que te avise?")).toBe(false);
    expect(confirmaPreparacion("Sí","¿Te aviso cuando se apruebe la cotización?")).toBe(false);
    expect(confirmaPreparacion("Sí",oferta+" ¿Y quieres pagar?")).toBe(false);
  });
});
