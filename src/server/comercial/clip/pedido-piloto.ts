import { createHash } from "node:crypto";

/** Referencia reservable antes de contratar una única versión del piloto. */
export function idPedidoPilotoClip(organizacion: string, conversacion: string, cotizacion: string, version: number) {
  const id = createHash("sha256")
    .update(JSON.stringify(["modonext:clip-pedido-v1", organizacion, conversacion, cotizacion, version]))
    .digest().subarray(0, 16);
  id[6] = (id[6]! & 0x0f) | 0x80;
  id[8] = (id[8]! & 0x3f) | 0x80;
  const hex = id.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
