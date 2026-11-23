# CLIP-04 · Enlace al confirmar la contratación

**Alcance local.** Basado en Vocero `52786a2` y Nea `66064dd`. La operación confirmó esas versiones y la migración 0045 en producción. CLIP-04 conserva esa migración y las credenciales, variables y rutas de CLIP-03.

## Diagnóstico

`aceptar` valida el entrante y registra `accepted_message_id` en la cotización aprobada. `contratar` crea un único pedido por organización y cotización y conserva la versión aceptada. La cotización vincula la conversación y el contacto. CLIP-03 requería luego `comercial_enlace_cobro` y validaba que el entrante del despacho pidiera pagar o recibir el enlace. La contratación no disparaba esa herramienta. La instrucción de Lukas reflejaba ese contrato. El UUID aleatorio del pedido nuevo impedía seleccionar su ID exacto antes de la aceptación.

## Automatización y controles

- Antes de una contratación nueva, el operador puede autorizar el identificador previsible de una combinación exacta de organización, conversación, cotización y versión. Vocero asigna ese ID solo si coincide con ambas variables de piloto y con la organización habilitada. El resto de pedidos conserva el proceso ordinario. Cada versión de cotización tiene un ID previsto distinto.
- Tras el recibo de contratación, Nea consulta el enlace automáticamente solo si Vocero anuncia la capacidad para ese pedido y la aceptación se confirmó en el mismo turno. Vocero vuelve a comprobar el pedido y su versión, el mensaje de aceptación persistido y su pertenencia al despacho comercial. También comprueba las restricciones de WhatsApp, pausa de la IA, Zernio, condiciones definitivas y monto MXN. El mensaje de aceptación sustituye la petición adicional de enlace únicamente en esta operación.
- La reserva persistente por pedido protege contra reintentos y concurrencia. Un enlace vigente se reutiliza y la cola de Zernio usa la misma clave de envío. El recibo de contratación conserva su estado si falla Clip. La respuesta de Lukas distingue un envío en cola de un envío confirmado. El pedido sigue pendiente hasta la conciliación de Clip ya existente.
- Se mantiene la compatibilidad con CLIP-03. Nea anterior simplemente utiliza el recibo habitual. Nea nuevo habla con Vocero anterior sin invocar la operación adicional, porque el CRM anterior no anuncia la capacidad en el recibo. La ruta explícita de CLIP-03 sigue disponible para recuperar pedidos anteriores.

## Preparación de un pedido futuro autorizado

Desde el checkout de Vocero y con Node 22, calcular el ID con los cuatro valores aprobados por el operador. Los parámetros identifican registros comerciales, así que ejecutar en terminal privada. La salida es el único ID de pedido que se configuraría para esa combinación.

```powershell
$org = Read-Host 'ID de organización de ModoNext'
$conversacion = Read-Host 'ID de conversación autorizada'
$cotizacion = Read-Host 'ID de cotización aprobada'
$version = [int](Read-Host 'Versión aprobada')
node --experimental-strip-types --input-type=module -e 'import { idPedidoPilotoClip } from "./src/server/comercial/clip/pedido-piloto.ts"; const [org, conversacion, cotizacion, version] = process.argv.slice(1); console.log(idPedidoPilotoClip(org, conversacion, cotizacion, Number(version)));' -- $org $conversacion $cotizacion $version
```

Comprobar que la cotización aprobada corresponde al contacto, importe y versión esperados y que todavía carece de pedido. Solo con autorización posterior, configurar `CLIP_CHECKOUT_PILOT_CONVERSATION_ID` con esa conversación y `CLIP_CHECKOUT_PILOT_ORDER_ID` con el ID calculado. Si cambia la versión, volver a verificar el alcance antes de autorizar el nuevo ID. La selección de un pedido futuro no es una orden para cobrar.

## Recuperación de un pedido ya contratado

El pedido de demostración existente conserva su ID y cotización. Para reanudarlo después de una autorización explícita, mantener los IDs actuales si coinciden con ese pedido legítimo, revisar pago pendiente, ausencia de otro método en curso y ventana de 24 horas, y usar en esa conversación el flujo explícito de CLIP-03. Se valida y reutiliza cualquier enlace vigente. Si el POST quedó incierto, consultar el registro Clip, el webhook o el panel de Clip antes de intervenir. Si Zernio quedó en estado incierto, revisar la cola y el historial antes de cualquier reenvío. Un enlace vencido o cancelado conserva la reserva. Una interrupción entre `contratar` y el intento automático puede recuperarse por la misma vía explícita. Ningún pedido histórico se recorrió ni se procesó.

## Publicación futura

Con autorización explícita, publicar Vocero y Nea mediante el flujo de tags e imágenes ya documentado en [CLIP-03](CLIP_03.md). Desplegar Vocero primero y Nea después. Comprobar commits y salud. Mantener el alcance piloto restringido hasta que el operador apruebe un pedido futuro concreto. El primer piloto real debe comprobar que la aceptación y contratación bastan para encolar un enlace único, que Zernio lo entrega y que el pedido sigue pendiente. El pago requiere autorización separada.

## Pruebas y archivos

23-11-2026 · PROBADO en DEV con PostgreSQL 16 descartable, Clip, Zernio y decisiones del modelo simulados. Pasaron el circuito de aceptación y contratación automática (`node scripts/test-comercial-isolated.mjs --clip-auto`), la recuperación explícita de CLIP-03 (`--clip` con reporte independiente), 28 pruebas del runtime comercial de Nea, TypeScript y ESLint focalizado.

El circuito verificó un POST, un envío lógico y dos intentos Zernio con la misma clave tras un HTTP 503. Probó reintentos concurrentes y repetidos, reutilización del enlace, rechazo para otra conversación o pedido, evidencia de aceptación incorrecta, importe indefinido y ventana cerrada. El POST incierto quedó reservado sin segundo POST. Los estados y evidencias de Clip simulados mantuvieron el pedido pendiente hasta la confirmación válida. [Circuito automático](../../../tmp/evidencia-clip-04.json) · [Recuperación explícita](../../../tmp/evidencia-clip-04-recuperacion.json).

- Vocero. `src/server/comercial/{contracts,service}.ts`, `src/server/comercial/clip/{cobro,pedido-piloto}.ts`, `scripts/test-comercial-isolated.mjs` y `tests/unit/lukas-circuito.integration.test.ts`.
- Nea. `app/comercial_v1.py` y `tests/test_comercial_runtime.py`.
- Continuidad. Este documento, el índice local de ModoNext y los registros de estado del starter.

Pendientes en producción. Cotejar alcance y tiempo de respuesta con el pedido nuevo autorizado, observar entrega real de Zernio y verificar posteriormente un pago solo con autorización independiente. Una caída entre el recibo de contratación y el intento Clip requiere recuperación explícita.
