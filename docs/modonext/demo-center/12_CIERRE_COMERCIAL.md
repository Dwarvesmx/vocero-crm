# Cierre comercial del Demo Center · 19 de diciembre de 2026

La versión de partida verificada por health es Vocero RC.25 `38bc351` y Nea RC.25 `ad15ec6`. El portal `/demos` responde HTTP 200. La portada sin invitación no mostró NOVA ni Casa Horizonte. Falta comprobar desde el panel protegido los espacios, perfiles publicados, conocimiento, políticas y saldos vigentes. La oferta por WhatsApp requiere elegibilidad individual y el portal web requiere invitación.

## Configuración de las experiencias

| Espacio | Perfil | Conocimiento autorizado y ficticio |
|---|---|---|
| Pizza Nova | NOVA. Asistente de menú y pedidos simulados. Presenta la simulación al inicio. | Pepperoni $189, Hawaiana $199, Mexicana $219 con jalapeño y Galáctica $245 con champiñón, aceituna y mozzarella. Precios en MXN. Reutilizar el conocimiento existente y contrastarlo con estos datos de la prueba anterior. |
| Casa Horizonte | Horizonte. Asistente inmobiliario de una cartera ficticia. Pregunta tipo de inmueble y presupuesto antes de recomendar. | Caso de prueba: una casa de dos habitaciones con patio y un departamento de una habitación. Sin domicilios, propietarios, disponibilidad, precios o condiciones de financiamiento reales. |

Si faltan registros, el propietario puede publicar cada perfil y cargar su bloque de conocimiento desde Demo Center. Los perfiles deben responder con el conocimiento de su espacio, identificar los datos ficticios y limitar pedidos, visitas o cotizaciones a la simulación. Usar perfiles independientes y comprobar que el conocimiento de Lukas queda fuera. Preservar cualquier versión vigente acreditada. El acceso web se concede con una invitación revocable por espacio. El piloto de WhatsApp conserva su autorización individual. Verificar límites positivos y vigentes por organización, espacio y sesión antes de emitir invitaciones. El catálogo público solo presenta espacios con controles de publicación y vigencia y excluye los deshabilitados por política.

## Modelo, despliegue y reversión

PUBLICADO en GHCR para Linux/amd64. Vocero `54c0b6a29594abc67a77526e8a276657455beadc`, imagen `ghcr.io/dwarvesmx/vocero-crm@sha256:07a3d8708dc9c9b40324a6e7c95e56f509436df7d685e8e3372c0651840dad4a`. La revisión OCI coincide con el commit. [GitHub Actions](https://github.com/Dwarvesmx/vocero-crm/actions/runs/50570546051).

`DEMO_OPENROUTER_MODEL` fija un modelo exclusivo de Demo Center en Vocero. El valor vacío mantiene el comportamiento de RC.25. Con valor explícito, el simulador muestra el modelo efectivo y la cotización de la reserva usa ese modelo. Se reutiliza la credencial existente y la contabilidad de Demo Center. Seleccionar un modelo de OpenRouter acreditado en el catálogo de precios y compatible con las reservas. La vía comercial conserva su configuración de IA.

El propietario realiza el redeploy manual de la candidata de Vocero con Nea RC.25 y confirma ambos commits por health. No se requiere una migración para este cambio. Para revertir, retirar `DEMO_OPENROUTER_MODEL` y volver a la imagen `ghcr.io/dwarvesmx/vocero-crm@sha256:653f6526893f3b6b232bddfc1dd603633ea54c69d23b47ea582d82042681374b`. Volver a verificar Vocero `38bc351` y Nea `ad15ec6` por health.

## Aceptación real pendiente

En el piloto supervisado, abrir ambas invitaciones y comprobar que cada asistente responde con su propio conocimiento. Cerrar, confirmar la revocación o el estado final y comprobar el enlace de contacto con ModoNext. El propietario realiza el recorrido WhatsApp con el participante permitido. Verificar oferta, consentimiento, inicio, uso, cierre, entrega conciliada y restitución comercial antes de continuar con Lukas. Un `thread_busy` requiere corroborar despachos y confirmaciones. Un ACK incierto conserva la cuarentena. RC.25 no incorpora el evento proactivo `commercial.resume` de la rama anterior. El retorno ordinario debe comprobarse con un mensaje comercial posterior, una vez restituida la ruta.

El CRM inmobiliario GH Master Broker dispone de paquete web independiente y verificador de archivos. Su uso en una experiencia empresarial requiere comprobar el control de acceso del recurso de demo existente y los datos a publicar. Ver el expediente de publicación del CRM inmobiliario en el Registro Maestro. Para incorporar nuevos sectores, reutilizar perfiles, bloques de conocimiento e invitaciones por espacio. La evolución de organizaciones reales y el consumidor demo multiorganización quedan como trabajo independiente.

## Evidencia local

- Portal con PostgreSQL nuevo y proveedor controlado, 3/3. Se probaron NOVA y Casa Horizonte con contenido independiente, invitaciones, cuotas, cierre y selección en Chromium móvil y escritorio. El primer intento usó un clúster sintético antiguo y falló al crear invitaciones. En el clúster nuevo, la suite web pasó con la bandera de WhatsApp apagada, según el alcance del contrato que evalúa.
- WhatsApp de Vocero con PostgreSQL descartable, webhook firmado y transporte controlado, 3/3. Nea RC.25, 4/4 casos focalizados de oferta. El arnés integrado de Vocero usa la sonda de Nea del checkout de Demo Center. No acredita un turno real de la pareja RC.25 con Zernio.
- Estado del modelo y ruta web, 8/8. Typecheck y `git diff --check` aprobados. Sin consumo facturable.
- Coolify Read rechazó la consulta por permisos. Falta inspección del panel protegido para confirmar disponibilidad y configuración de las dos demos en el VPS.
- En RC.25, `/demos` devolvió HTTP 200 con formulario de invitación y enlace a ModoNext. La API web sin token devolvió HTTP 404.

## Políticas de renovación

PUBLICADO para Linux/amd64. Coolify puede usar `ghcr.io/dwarvesmx/vocero-crm:sha-055d5e0`. Digest verificado `sha256:f959bd8692ba5cfa3823419d4465609a0887714de0a6a960e2e465758475b703`. La revisión OCI corresponde a `055d5e09a0cc155351cd3284cec64efa3bd2376d`. [GitHub Actions](https://github.com/Dwarvesmx/vocero-crm/actions/runs/50587423496).

La migración aditiva `0052_demo_periodos_renovables` corrige el bloqueo confirmado al vencer las ventanas del 12 de noviembre. Deshabilita las políticas ya vencidas y conserva los importes y el historial. Las políticas habilitadas conservan su ventana inicial y pasan a renovación mensual al concluirla. El administrador puede configurar la renovación diaria, semanal o mensual en UTC para cada organización y espacio. Las semanas comienzan el lunes.

Los límites opcionales de visitante se aplican sobre el teléfono verificado de WhatsApp incluso si se vuelve a emitir su autorización. Cada política permite elegir un periodo de visitante o usar el propio. La invitación web anónima identifica una sesión y usa el presupuesto por sesión junto con el global y el del espacio. Los pilotos admiten un vencimiento opcional para nuevos accesos. El tiempo máximo y la inactividad de una sesión conservan su propio plazo.

Las operaciones abiertas conservan su reserva al cambiar de periodo. Los cargos liquidados cuentan por el periodo del intento, o de la creación cuando el intento no tiene fecha. La renovación consulta el historial y no lo reinicia. El monto de cada política se conserva durante la migración.

PROBADO en PostgreSQL descartable con la candidata `055d5e0`. La regresión focalizada cubrió renovación de sesiones, aislamiento de visitantes, rechazo por una reserva de un periodo anterior y transición de políticas vigentes y vencidas con montos intactos. Una sonda con autorización y ruta sintéticas verificó el rechazo por presupuesto semanal del visitante y la reserva admitida después del cambio de semana, sin invocar al proveedor. Los tres recorridos de WhatsApp existentes pasaron durante la comprobación de la misma lógica. TypeScript y `git diff --check` aprobados.

Antes del redeploy manual, verificar el respaldo recuperable de Vocero. La imagen aplica 0052 al arrancar. Después, abrir Límites globales y Límites de NOVA. Revisar los importes que ya estaban autorizados, escoger los periodos y habilitar expresamente las políticas vencidas que correspondan. El aviso general de WhatsApp remite al estado de cada espacio. Para reversión, recuperar la imagen `54c0b6a` por su digest anterior y conservar 0052 y el libro de consumo. Esa versión vuelve a interpretar las ventanas históricas. Una política con ventana histórica vencida seguirá fuera de servicio bajo la versión anterior.

## Acceso comercial heredado e invitaciones de Lukas

- Base de la candidata: Vocero `055d5e0` y Nea RC.25 `ad15ec6`. Los endpoints de salud reportaron ambos commits verificados. Coolify Read denegó el acceso a los logs de ambos servicios. Sin las trazas de las 02:31 y 03:09 del 20 de diciembre, el origen exacto de ambos rechazos queda pendiente. En RC.25 se comprobó en código que una reserva local de demostraciones podía impedir que la oferta llegara al catálogo de Vocero. El patrón directo también podía omitir una petición con palabras faltantes. La ruta de herramientas recibe instrucciones para interpretar el turno con su historial y registrar el resultado de la consulta sin incluir mensajes ni teléfonos.
- Vocero resuelve la política de acceso y exige política global operativa. Un espacio sin personalización hereda la política global. Una política explícita del espacio sigue aplicando junto con la global, incluida una política deshabilitada. La migración 0053 es aditiva. Las políticas de acceso existentes y los presupuestos se conservan. El valor inicial del acceso global es supervisado. El administrador puede habilitar el acceso automático para espacios publicados y fijar un tope por sesión global dentro del presupuesto autorizado. El modo de participante único sigue limitando WhatsApp y bloquea invitaciones web automáticas del piloto.
- Lukas puede emitir una invitación web privada desde un despacho comercial autenticado y un contacto comprobado. La invitación caduca en 24 horas. La duración y la inactividad se calculan al enviar el primer mensaje, bajo el bloqueo de la organización. Los reintentos comparten el enlace de la misma invitación y las ofertas pendientes quedan fuera de las cuotas de sesiones. Los enlaces automáticos web y el canal WhatsApp consumen el mismo límite de visitante cuando comparten la identidad verificada. El procesamiento económico, los límites y las reservas de demos se autorizan en Vocero.
- WhatsApp conserva consentimiento, separación por generación, conciliación y restitución condicionada a confirmaciones verificables. La vigencia del enlace deja de recortar la duración de una sesión aceptada. La restitución vuelve a admitir mensajes nuevos de Lukas tras el corte y depende de que la entrega se pueda conciliar con seguridad.
- El portal adapta el contraste al tema activo, usa nombres comerciales y muestra por separado la vigencia del enlace y el plazo de la sesión.

### Despliegue manual y reversión

1. Verificar respaldo recuperable, entorno de Vocero, restricciones del piloto y referencias activas de ambos servicios. Confirmar que `APP_BASE_URL` apunta al dominio público de Vocero para los enlaces de invitación.
2. Aplicar 0053 solo en la base de Vocero mediante el migrador oficial del proyecto y publicar en Coolify la imagen candidata de Vocero. Verificar salud y commit. El cliente anterior de Nea conserva el contrato de WhatsApp.
3. Publicar en Coolify la candidata de Nea después de Vocero y verificar salud y commit. La selección web requiere el endpoint de la nueva versión de Vocero. Revisar en Demo Center la política efectiva y el presupuesto autorizado antes de elegir acceso automático. Las políticas vencidas no se habilitan solas.
4. Para revertir, volver primero a la imagen de Nea RC.25 y después a la imagen de Vocero `ghcr.io/dwarvesmx/vocero-crm:sha-055d5e0`. Mantener la migración aditiva y los registros. Revisar las invitaciones nuevas antes de la reversión si hay sesiones en curso.
5. Aceptación pendiente en WhatsApp con el piloto autorizado. Verificar oferta contextual, consentimiento, cierre y que el siguiente mensaje comercial vuelva a Lukas dentro de una ventana de atención vigente. La aceptación real y las pruebas facturables requieren autorización específica.

**Verificación focalizada en DEV:** PostgreSQL descartable 4/4, incluido inicio de sesión web con una sola generación, y Nea 5/5 con CRM y modelo simulados. Se probaron la herencia, restricciones del piloto, revocación, cierre, conciliación y restitución. Sin inferencias facturables.

**Etiquetas de la candidata:** `ghcr.io/dwarvesmx/vocero-crm:2.7.0-demo-center.comercial.1` y `ghcr.io/dwarvesmx/nea-agent:2.0.2-demo-center.comercial.1`. Antes de revertir Vocero, revocar desde Demo Center los enlaces automáticos de la candidata que sigan activos. La imagen anterior carece de las nuevas comprobaciones de admisión web.

## 22 de diciembre de 2026 · Recepción comercial de WhatsApp

Health de producción respondió HTTP 200 con commits verificados `8590390` y `beef836`. El portal dinámico de producción respondió HTTP 200 y mostró el catálogo de WhatsApp, cuya consulta usa `demo_space_access`. La vista 0053 está disponible. Falta cotejar el asiento exacto del migrador en PostgreSQL productivo. Coolify Read denegó los logs de ambos servicios. Los tres eventos de las 02:16, 03:51 y 04:09 de Ciudad de México quedan pendientes de correlación con Zernio y la cola.

La comparación con `055d5e0` encontró un `JOIN demo_space_access` añadido al filtro comercial del worker en `resolverIngresoComercialWhatsApp()`. La condición referencia `p`, un alias ausente en esa consulta. PostgreSQL rechaza la sentencia antes de evaluar las filas. El registro de PostgreSQL del caso reproducido en DEV mostró «falta una entrada para la tabla p en la cláusula FROM». Afecta a cualquier entrante comercial de Zernio que llegue a ese worker, incluso en un hilo que nunca haya tenido una demo. El webhook puede quedar guardado y devolver 200. La excepción detiene el worker antes de insertar `message`, actualizar `last_inbound_at` o crear el despacho para Nea. El rechazo ocurre con la vista 0053 instalada. Nea no participa en ese punto del recorrido.

Se retira únicamente el JOIN sobrante del camino comercial. El JOIN legítimo que evalúa la política de una demo activa sigue en su consulta. El filtro comercial continúa comprobando contacto, cuenta, hilo y corte de restitución para rutas con historial demo. Las sesiones bloqueadas no pasan al historial comercial. Sin migración nueva ni cambios en Nea.

### Cotejo productivo de solo lectura

En `psql` de la base de Vocero, sustituir los tres marcadores por los IDs de los eventos `message.received` de Zernio. La consulta solo muestra el estado técnico de los tres turnos y la presencia de la migración. La columna `error_ingesta` es booleana. No se devuelven cuerpos, identificadores ni datos de contacto.

```sql
BEGIN READ ONLY;
SELECT to_regclass('public.demo_space_access') IS NOT NULL AS vista_0053,
       EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1797790000000) AS migracion_0053;

WITH eventos (hora_cdmx, id_proveedor) AS (
  VALUES ('02:16', 'ID_ZERNIO_0216'), ('03:51', 'ID_ZERNIO_0351'), ('04:09', 'ID_ZERNIO_0409')
)
SELECT e.hora_cdmx, w.status AS webhook, w.attempts, w.payload->>'result' AS resultado_selector,
       w.last_error = 'No se pudo procesar el evento de Zernio' AS error_ingesta,
       m.scope_kind AS mensaje, d.status AS despacho, o.status AS salida
FROM eventos e
LEFT JOIN webhook_event w ON w.fuente = 'zernio_whatsapp'
  AND w.payload->>'event' = 'message.received' AND w.payload->>'id' = e.id_proveedor
  AND w.created_at >= timestamp '2026-12-22 08:00:00'
  AND w.created_at < timestamp '2026-12-22 11:00:00'
LEFT JOIN message m ON m.organization_id = w.organization_id
  AND m.wa_message_id = w.payload->'message'->>'platformMessageId' AND m.direction = 'in'
LEFT JOIN dispatch d ON d.organization_id = m.organization_id AND d.conversation_id = m.conversation_id
  AND d.message_ids ? m.id
LEFT JOIN zernio_whatsapp_outbox o ON o.organization_id = d.organization_id AND o.source_dispatch_id = d.id
ORDER BY e.hora_cdmx;
ROLLBACK;
```

Si urge recuperar el servicio mientras se publica el parche, aplicar la reversión anterior a ambas imágenes y conservar 0053. Revisar primero si quedaron invitaciones web automáticas activas y revocarlas si corresponde. Una vez publicado el parche, actualizar únicamente Vocero si Nea sigue en `beef836`. Los eventos pendientes siguen el mecanismo normal de reintentos. Cualquier evento agotado se debe evaluar individualmente después de verificar el circuito actual. La aceptación requiere un mensaje nuevo real, su entrada en la bandeja y la respuesta de Lukas.

**Verificación focalizada en DEV:** el evento firmado llegó con HTTP 200 y quedó `pendiente` en `8590390`. Con el parche se persistió como comercial, se actualizó `last_inbound_at` y se creó un despacho. Pasaron los cinco casos del circuito aislado de WhatsApp y TypeScript. Candidata para Coolify: `ghcr.io/dwarvesmx/vocero-crm:2.7.0-demo-center.comercial.2`. Aceptación real pendiente.
