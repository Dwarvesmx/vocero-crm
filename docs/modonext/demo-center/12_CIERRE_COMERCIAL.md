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

## Consolidación de la experiencia comercial · 22 de diciembre de 2026

El propietario reportó restablecida la recepción tras reconectar Zernio con Meta. En Vocero `3e5b228` y Nea `beef836` acreditó oferta e inicio autónomos de NOVA Pizza Nova, consulta de productos, pedido simulado de 478 MXN y retorno de Lukas con contexto comercial. Esa evidencia corresponde a la pareja desplegada antes de esta consolidación.

- Lukas puede remitir a Vocero una aceptación o un rechazo expresado de forma natural. El CRM exige un solo mensaje entrante firmado, el despacho de origen de la conversación, la oferta vigente y la asociación comprobada con el contacto, la cuenta y el hilo. La oferta debe ser el último mensaje comercial saliente. Las frases históricas siguen como vías compatibles.
- En una demo por WhatsApp, la generación ya reservada distingue seguir atendiendo, terminar o pedir otra experiencia. Un cierre exige la liquidación de la operación y la ruta vigente. El mensaje de presentación usa el nombre publicado del asistente y el nombre comercial. Cerrar en dos canales sigue la conciliación existente.
- La restitución reutiliza el protocolo firmado `commercial.resume` y la cola comercial. Vocero recupera mensajes auténticos de la generación bloqueada y verifica la ruta y la ventana antes del turno. Nea usa el historial comercial y entrega el seguimiento con identidad de respuesta estable. El seguimiento solo solicita texto para el cliente. Una petición de otra demo pasa como una señal explícita, separada del historial ficticio.
- Se mantienen configuración, renovación y montos vigentes, revocación, catálogo e invitaciones privadas. Las reglas aplican a los espacios publicados. Para Casa Horizonte, reutilizar el perfil Horizonte, el espacio y el bloque ficticio descritos en la tabla de configuración de este expediente. La prueba acreditada consta en [portal comercial](10_PORTAL_COMERCIAL.md). La activación productiva de Casa Horizonte queda pendiente de verificar en el panel.
- La desconexión de Zernio, las alertas administrativas y la evaluación de v1 a v2 antes del 7 de marzo de 2027 quedan como tres trabajos independientes. Esta intervención conserva la configuración de Zernio y App Purificadora.

### Instalación y reversión de la consolidación

1. El propietario actualiza primero Nea. La versión acepta el despacho comercial ordinario y `commercial.resume`. Verificar el commit activo.
2. Actualizar Vocero y verificar el commit activo. Se reutilizan la cola comercial, su campo de contexto y la migración 0053. Los accesos y presupuestos actuales continúan aplicándose.
3. La aceptación productiva requiere una oferta real seguida de aceptación o rechazo natural, presentación de NOVA, consulta o pedido simulado, cierre natural y regreso de Lukas sin escribir otro mensaje. Conservar el registro de conciliación.
4. Para revertir, volver primero a Vocero `2.7.0-demo-center.comercial.2` y luego a Nea `2.0.2-demo-center.comercial.1`. Si existen despachos de reanudación activos, terminar su procesamiento bajo la pareja compatible antes de revertir Nea. Mantener el historial, la contabilidad y las sesiones.

**Pruebas locales focalizadas.** Vocero 5/5 en PostgreSQL descartable y Nea 9/9 con CRM y modelo simulados. Se comprobó aceptación natural, rechazo de despachos antiguos y repetidos, cierre natural con liquidación, conservación de cuarentena incierta, reanudación con y sin mensajes y ausencia de generación para una ruta obsoleta. Sin pruebas facturables nuevas.

**Tags de la candidata.** `ghcr.io/dwarvesmx/vocero-crm:2.7.0-demo-center.comercial.3` y `ghcr.io/dwarvesmx/nea-agent:2.0.2-demo-center.comercial.2`. Aceptación real pendiente para esta pareja.

## Presupuesto global para la operación comercial ordinaria

La migración aditiva 0054 crea una vista para el flujo comercial y conserva la vista 0053 para reversión. Un espacio activo con perfil publicado aparece por defecto en el catálogo de Lukas. Las selecciones explícitas de modo privado o deshabilitado conservan su efecto. La política general de presupuesto determina si la ejecución está disponible. La publicación permanece visible cuando esa política se pausa.

Las nuevas sesiones comerciales web y WhatsApp usan únicamente el saldo global autorizado. Se conservan el periodo de ese saldo, las reservas previas, los importes liquidados y las operaciones inciertas. Los límites históricos de espacio, visitante, sesión, mensajes, llamadas, concurrencia, duración e inactividad se omiten en el acceso comercial. Las excepciones de presupuesto no se suman al saldo comercial. Las modalidades privadas y el simulador conservan las reglas anteriores.

El vínculo firmado o el enlace privado autorizan el acceso. Se respetan los bloqueos expresos, la revocación, la pausa de atención humana y el aislamiento entre sesiones. Las invitaciones conservan su caducidad de seguridad. Una sesión comercial iniciada tiene fechas de vencimiento nulas. Se mantiene la ventana de envío de WhatsApp y el contexto físico del modelo. El historial de generación conserva instrucciones, conocimiento del espacio y mensaje actual, recortando los turnos más antiguos al alcanzar la capacidad del proveedor.

### Casa Horizonte · 06:04 CDMX del 22 de diciembre

El propietario confirma espacio activo, perfil publicado y conocimiento autorizado de Amarea Narella, con información técnica, preguntas frecuentes, terrenos de referencia y promociones de diciembre. La intervención conserva esos registros. La plantilla ficticia de DEV es evidencia del aislamiento de la infraestructura y queda fuera de los datos de producción.

Health devolvió commits verificados `3e5b228` y `beef836` al investigar. Coolify Read rechazó las lecturas de logs. En 0053, la vista anterior podía excluir Casa Horizonte por política, monto global, política particular o ausencia de presupuesto por sesión. La ruta de oferta aplicaba además elegibilidad y límites por visitante. La causa concreta del turno sigue pendiente hasta cotejar el ID de Zernio y el resultado de `offer_demo`. Esta consulta de solo lectura distingue el estado efectivo actual de 0053, con independencia de lo que ocurrió a las 06:04. Ejecutarla en el PostgreSQL de Vocero.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT p.status AS espacio, v.id IS NOT NULL AS perfil_publicado,
       a.policy AS politica_0053, a.ready AS disponible_0053,
       g.operational AS politica_global_vigente, g.budget_micro_usd > 0 AS presupuesto_global_positivo,
       s.id IS NOT NULL AS politica_particular, s.operational AS politica_particular_vigente,
       COALESCE(s.session_budget_micro_usd, g.session_budget_micro_usd, 0) > 0 AS presupuesto_por_sesion_0053
FROM demo_space p
JOIN demo_space_access a ON (a.organization_id,a.space_id)=(p.organization_id,p.id)
LEFT JOIN demo_profile_version v ON (v.organization_id,v.space_id,v.id)=(p.organization_id,p.id,p.current_profile_version_id)
LEFT JOIN demo_limits_effective g ON g.organization_id=p.organization_id AND g.space_id IS NULL
LEFT JOIN demo_limits_effective s ON s.organization_id=p.organization_id AND s.space_id=p.id
WHERE lower(p.commercial_name)='casa horizonte' OR lower(p.name)='casa horizonte';
ROLLBACK;
```

### Despliegue manual y reversión

Actualizar primero Nea para que acepte las fechas nulas y luego Vocero mediante su despliegue normal, que ejecuta 0054. Registrar las referencias de imagen ejecutadas antes del cambio. La migración no cambia montos ni datos de los espacios. La aceptación real debe probar Casa Horizonte con su conocimiento de Amarea Narella y debe comprobar oferta, aceptación y retorno posterior a Lukas.

Para revertir a una versión anterior, cerrar primero las sesiones comerciales activas sin vencimiento desde la versión compatible y dejar que finalice la conciliación. Comprobar igualmente las invitaciones automáticas nuevas que sigan pendientes y revocarlas si corresponde. Revertir Vocero primero y Nea después. Mantener 0054 y el historial. Las versiones anteriores conservan la vista 0053, pero su contrato de sesión requería fechas.

**Verificación en DEV.** PostgreSQL aislado 5/5, Nea 20/20 y TypeScript aprobado. Se comprobó que el mismo visitante genera en dos espacios, incluido uno nuevo sin política ni registro individual, con cuotas particulares en cero. Una reducción del saldo global de la base de prueba bloqueó el siguiente consumo. El circuito firmado de WhatsApp con Nea verificó sesión comercial sin fechas y el retorno conversacional acreditado. Sin inferencias facturables.

**Tags de la candidata.** `ghcr.io/dwarvesmx/vocero-crm:2.7.0-demo-center.comercial.4` y `ghcr.io/dwarvesmx/nea-agent:2.0.2-demo-center.comercial.3`.

## Casa Horizonte · retorno proactivo del 23 de diciembre

El propietario acreditó por WhatsApp la oferta, el consentimiento natural, las respuestas con el conocimiento de Amarea Narella y el aviso de cierre de las 19:26 CDMX. A las 19:29 todavía esperaba la respuesta de Lukas. Health confirmó `87e9b1d` y `a570b41`. Coolify Read denegó los logs de ambos servicios. El aviso visible no acredita el estado persistido de su confirmación ni que el retorno se haya despachado.

### Corrección probada en DEV

- PostgreSQL aislado reprodujo dos bloqueos. El despacho que Nea usa para confirmar el consentimiento natural puede quedar entregado sin traza de salida comercial. La restitución lo trataba como trabajo pendiente. Después de restituir, la autorización final de Zernio rechazaba la salida sin un nuevo entrante posterior al corte, incluso con un despacho de reanudación válido.
- La restitución reconoce exclusivamente el consentimiento de esa sesión respaldado por el webhook firmado de la misma identidad, cuenta e hilo. Sigue esperando la conciliación de las salidas y cualquier otro trabajo pendiente o incierto. El sobre lleva solo los mensajes reales registrados para la reanudación. El consentimiento previo sigue disponible en el historial comercial.
- El envío proactivo requiere un despacho `commercial.resume` de la sesión, cuenta, hilo y generación vigentes. Mantiene la ventana de WhatsApp, las restricciones de atención humana, la idempotencia y los controles existentes. Una nueva conversación comercial puede sustituir el retorno sin mensajes.
- Lukas pide una opinión y relaciona el siguiente paso con una necesidad conocida. Horizonte cierra sin solicitar seguimiento si el prospecto se despide inequívocamente o pide terminar el contacto. Nea respeta esa intención también si aparece en un mensaje pendiente.
- Vocero 2/2 en PostgreSQL aislado con webhook firmado y transporte simulado. Se verificaron conciliación, bloqueo por un despacho ajeno, restitución, reanudación sin nuevo entrante, un único envío y despedida sin retorno. Nea 1/1 con modelo y transporte simulados para una despedida recibida durante la transición. TypeScript aprobado. La causa exacta del turno real sigue pendiente de las filas del cierre y del despacho.

### Redeploy manual y reversión

Primero Nea `ghcr.io/dwarvesmx/nea-agent:2.0.2-demo-center.comercial.4` y luego Vocero `ghcr.io/dwarvesmx/vocero-crm:2.7.0-demo-center.comercial.6`. Confirmar los commits en health después de cada redeploy. El cambio no requiere migraciones ni ajustes de variables. Para revertir, volver a Vocero `2.7.0-demo-center.comercial.5` y Nea `2.0.2-demo-center.comercial.3`.

La aceptación real consiste en cerrar Casa Horizonte por WhatsApp y medir el tiempo desde el aviso hasta la respuesta proactiva de Lukas, sin enviar otro mensaje. Para la variante de despedida explícita, comprobar que se restituya la ruta comercial sin generar un seguimiento.

### Cotejo productivo del cierre y del despacho

En el PostgreSQL de Vocero, esta consulta de solo lectura acota la búsqueda al cierre de Casa Horizonte. El intervalo UTC corresponde a las 19:25–19:30 CDMX. Devuelve estados y referencias técnicas, sin cuerpos ni identificadores de contacto. Si aparece más de una sesión, cotejar el identificador del aviso con la entrega en Zernio.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
WITH casos AS (
  SELECT s.*, l.phone_lookup, l.account_ref, l.thread_ref
  FROM demo_session s
  JOIN demo_space p ON (p.organization_id,p.id)=(s.organization_id,s.space_id)
  JOIN demo_whatsapp_link l ON (l.organization_id,l.external_session_id)=(s.organization_id,s.id)
  WHERE lower(p.commercial_name)='casa horizonte'
    AND s.ended_at >= timestamptz '2026-12-24 01:25:00+00'
    AND s.ended_at < timestamptz '2026-12-24 01:31:00+00'
)
SELECT s.id AS sesion, s.state AS sesion_estado, s.ended_at, r.mode AS ruta, r.blocked_reason,
       r.generation-s.route_generation AS diferencia_generacion,
       fin.status AS cola_cierre, aviso.status AS confirmacion_cierre, aviso.wa_message_id AS id_aviso_zernio,
       d.id AS reanudacion, d.status AS despacho, d.attempts AS intentos, d.last_error AS error_despacho,
       salida.status AS cola_respuesta, respuesta.status AS confirmacion_respuesta,
       (SELECT count(*) FROM zernio_whatsapp_outbox q JOIN message m
           ON (m.organization_id,m.id)=(q.organization_id,q.message_id)
         WHERE q.organization_id=s.organization_id AND q.conversation_id=s.conversation_id
           AND (q.status IN ('pendiente','procesando','retenido','iniciado','incierto')
             OR (q.status='completado' AND m.status NOT IN ('delivered','read','failed')))) AS salidas_por_conciliar,
       (SELECT count(*) FROM dispatch x
          WHERE x.organization_id=s.organization_id AND x.conversation_id=s.conversation_id
            AND x.scope_kind='commercial' AND x.status='entregado' AND x.commercial_trace_generation IS NULL
            AND x.updated_at >= (s.ended_at AT TIME ZONE 'UTC') - interval '24 hours'
            AND x.updated_at < (s.ended_at AT TIME ZONE 'UTC') + interval '3 minutes') AS despachos_sin_traza_al_cierre,
       (SELECT count(*) FROM demo_identity_binding b
          JOIN webhook_event w ON w.organization_id=b.organization_id AND w.fuente='zernio_whatsapp'
            AND w.payload->>'id'=b.evidence_ref
          JOIN message m ON m.organization_id=s.organization_id AND m.conversation_id=s.conversation_id
            AND m.wa_message_id=w.payload->'message'->>'platformMessageId'
          JOIN dispatch x ON x.organization_id=m.organization_id AND x.conversation_id=m.conversation_id
            AND x.message_ids ? m.id
          WHERE (b.organization_id,b.space_id,b.authorization_id)=(s.organization_id,s.space_id,s.authorization_id)
            AND b.account_ref=s.account_ref AND b.evidence_type='signed_whatsapp_consent'
            AND x.scope_kind='commercial' AND x.status='entregado' AND x.commercial_trace_generation IS NULL
            AND x.updated_at >= (s.ended_at AT TIME ZONE 'UTC') - interval '24 hours') AS consentimientos_sin_traza
FROM casos s
LEFT JOIN demo_identity_route r ON r.organization_id=s.organization_id AND r.channel='whatsapp' AND r.identity_lookup=s.phone_lookup
LEFT JOIN zernio_whatsapp_outbox fin ON fin.organization_id=s.organization_id AND fin.request_key='demo-notice:'||s.id||':ended'
LEFT JOIN message aviso ON (aviso.organization_id,aviso.id)=(fin.organization_id,fin.message_id)
LEFT JOIN dispatch d ON d.organization_id=s.organization_id AND d.id='resume:'||s.id
LEFT JOIN zernio_whatsapp_outbox salida ON salida.organization_id=s.organization_id AND salida.source_dispatch_id=d.id
LEFT JOIN message respuesta ON (respuesta.organization_id,respuesta.id)=(salida.organization_id,salida.message_id)
ORDER BY s.ended_at;
ROLLBACK;
```

Si el despacho aparece como entregado, ese estado indica que Nea acusó recibo. En el PostgreSQL de Nea, cotejar la recepción y la respuesta durable con los estados técnicos siguientes.

```sql
\prompt 'ID resume: de Vocero: ' reanudacion
BEGIN READ ONLY;
SELECT state, available_at, updated_at FROM dispatch_inbox WHERE dispatch_id=:'reanudacion';
SELECT count(*) AS envios_durables FROM pending_send WHERE dispatch_id=:'reanudacion';
ROLLBACK;
```

### Demora de restitución confirmada en producción

La consulta de solo lectura ejecutada en el terminal existente de Vocero confirmó la lectura del aviso a las 02:01:18 UTC del 24 de diciembre. La restitución y creación de `commercial.resume` ocurrieron a las 01:06:36.392697 UTC del 25 de diciembre, después de 23 h 5 min 27.377 s. El despacho tardó 140 ms en llegar a Nea desde su creación.

Vocero seguía contando como pendiente un despacho comercial entregado a las 01:06:35.254 UTC del día anterior. Era el consentimiento firmado que había iniciado la primera demo sin generar una salida comercial. Su vínculo fue sustituido y quedó revocado al iniciar la segunda demo. La exclusión anterior cubría solo la sesión actual. La restitución ocurrió 1.139 s después de vencer las 24 horas de ese despacho.

La corrección permite acreditar ese consentimiento anterior con el webhook firmado, el mensaje y el aviso histórico de inicio del mismo contacto, cuenta, hilo y conversación. La comprobación se utiliza únicamente para determinar si queda trabajo comercial pendiente. La revocación y los controles de autorización, conciliación, despedida e idempotencia conservan su efecto.

Regresión focalizada en PostgreSQL aislado: dos demostraciones consecutivas con consentimiento firmado. Antes del cambio, la segunda quedaba bloqueada por el consentimiento de la primera. Después del cambio, la segunda restituye la ruta al recibir la confirmación, sin esperar al vencimiento, conserva el bloqueo por un despacho comercial ajeno y genera una única salida en el transporte simulado. ESLint focalizado aprobado.

Redeploy manual solo de Vocero, imagen `ghcr.io/dwarvesmx/vocero-crm:2.7.0-demo-center.comercial.7`. Conservar Nea `8071aeb`. Sin migraciones ni cambios de configuración. Reversión a Vocero `2.7.0-demo-center.comercial.6`. La aceptación real consiste en cerrar dos demos consecutivas y comprobar el retorno tras confirmar el segundo aviso, sin otro mensaje.
