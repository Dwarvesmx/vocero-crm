# CLIP-07 · Cobros comerciales por organización

## Estado

2026-11-24 · PROBADO en DEV sobre Vocero `bf4cb9f` y Nea `15d5ae1`. El operador reportó esas versiones de CLIP-06 en producción y 48 migraciones hasta 0047. La evidencia de esta revisión corresponde al laboratorio local.

## Flujo

1. Vocero conserva la cotización y la versión aprobada. El aviso de aprobación, su consentimiento, la aceptación y la liquidación siguen siendo eventos independientes.
2. En modo organización, Vocero acredita la aceptación contra el mensaje entrante más reciente del hilo comercial, su despacho autenticado y la versión vigente. Exige una decisión explícita y un referente inequívoco. Usa proyecto, versión, importe o folio para distinguir candidatas. Los folios técnicos solo ayudan a verificar la referencia cuando se mencionan, sin pedir UUID al cliente. Una respuesta breve requiere el contexto del aviso anterior acreditado.
3. Vocero genera el identificador del pedido con la función determinista existente. Conserva identificadores de pedidos previos y reutiliza la fila de cada cotización. Lukas encola una oferta única con las vías disponibles desde la contratación en el mismo turno.
4. Clip toma el importe en MXN de la versión aceptada. SPEI mantiene la referencia única persistida para el mismo pedido. Se conservan los controles de concurrencia, reserva, resultado incierto, conciliación y cobros históricos de CLIP-06.
5. Para consultar o recuperar un cobro, el backend valida el pedido contra el despacho y el mensaje real. Si hay varios pedidos, exige una referencia o proyecto inequívoco. Para SPEI verifica también el adjunto, el hilo, la huella y la evidencia. Ante un comprobante ambiguo, Lukas pide reenviarlo con la referencia o el servicio en el mismo mensaje. El primer archivo permanece en el historial del hilo.
6. La recepción conserva la deuda pendiente. Vocero presenta el comprobante a administración y encola los avisos existentes. Un pago confirmado mediante Clip autenticado o conciliación BBVA por un administrador autorizado liquida el saldo hasta lo debido. Los abonos tardíos, parciales o adicionales conservan sus propios ingresos y evidencia.

El aislamiento incluye organización y contacto, canal y cuenta WhatsApp, despacho, intervención humana, ventana y rutas de demostración. Los estados financieros, las rutas de administrador y los webhooks autenticados conservan sus contratos.

## Atención de números nuevos

Antes del cierre, Zernio y Vocero recibían y despachaban el mensaje aunque el número fuera nuevo. Nea lo descartaba antes de cargar contexto si `ALLOWED_WA_IDS` tenía entradas y el remitente quedaba fuera. Eso impedía tanto la respuesta como las herramientas de ese turno. La lista no autorizaba el webhook, no comprobaba roles administrativos y no era consultada por el worker de seguimiento.

Vocero incluye la capacidad `atencionComercialGeneral` en el despacho firmado si el ámbito es comercial, el hilo pertenece a WhatsApp con cuenta Zernio habilitada, la conversación no es de prueba y los flags y la organización de ModoNext coinciden. Nea autentica y persiste el despacho, y solo omite la lista para esa capacidad, el canal WhatsApp y el ID configurado en `CRM_ORGANIZATION` de la instancia propia. Conserva el cotejo de conversación, la ventana, las pausas, la firma, la deduplicación y el aislamiento de demostraciones.

`ALLOWED_WA_IDS` conserva el filtro heredado de atención para turnos fuera de ese alcance. Vacía, la lista se interpreta como un conjunto vacío y ese filtro heredado permite cualquier remitente sujeto a los demás controles. La transición conserva su valor actual. Para `/reset`, además de la admisión heredada, sigue haciendo falta `TESTER_WA_IDS`. Una entrada vacía de testers deshabilita el comando. Las herramientas financieras y administrativas siguen sujetas a autenticación, organización y rol. Recibir avisos administrativos sigue siendo una configuración del equipo, independiente de los clientes comerciales.

## Configuración de transición

| Variable o control | Uso |
|---|---|
| `COMERCIAL_COBROS_ALCANCE=organizacion` | Activa el modo general cuando ambos identificadores de organización coinciden. Sin el valor exacto se conserva el alcance de piloto de CLIP-06. |
| `COMERCIAL_BOT_ORG_ID` y `CLIP_CHECKOUT_ORG_ID` | Deben identificar la misma organización autorizada de ModoNext. Un desajuste en modo general impide usar los IDs antiguos como vía de acceso. |
| `COMERCIAL_V1_ENABLED=true`, `COMERCIAL_BOT_ENABLED=true`, `CLIP_CHECKOUT_ENABLED=true` y `COMERCIAL_METODOS_PAGO_ENABLED=true` | Valores de operación en Vocero para atender y ofrecer Clip. Conservar `CLIP_CHECKOUT_API_KEY` y `CLIP_CHECKOUT_SECRET_KEY` en el backend. Si Clip se suspende, la atención general conserva el alcance por organización. |
| `ZERNIO_WHATSAPP_ENABLED=true`, `ZERNIO_NEA_DISPATCH_ENABLED=true`, `ZERNIO_NEA_AUTO_ENABLED=true` y `ZERNIO_NEA_RESPONSE_ID_ENABLED=true` | Valores de operación en Vocero para ingesta, despacho y respuesta automática de WhatsApp. Conservar `APP_BASE_URL` pública HTTPS y `BRAIN_DISPATCH_URL` de Nea con `/vocero/dispatch`. |
| `CLIP_CHECKOUT_METODOS_VERIFICADOS` | Controla los métodos incluidos en Checkout. Mantener únicamente métodos verificados con la cuenta. El operador informó un cambio pendiente a `debit,credit,cash`. Crédito y OXXO requieren verificación real antes de ofrecerlos. |
| `COMERCIAL_SPEI_BBVA_ENABLED=true`, `COMERCIAL_SPEI_BBVA_BENEFICIARIO`, `COMERCIAL_SPEI_BBVA_CLABE`, `COMERCIAL_SPEI_BBVA_INSTRUCCIONES` | Habilitar SPEI con los datos autorizados de ModoNext. Vocero comprueba presencia, formato BBVA y dígito verificador. Titularidad y cuenta autorizada requieren comprobación del operador. |
| `COMERCIAL_ADMIN_WHATSAPP_DESTINATARIOS` | JSON existente con `usuario`, `conversacion` y `telefono`. Vocero revalida membresía administrativa, organización, contacto y ruta en cada envío. |
| `COMERCIAL_WHATSAPP_PLANTILLA_ADMIN`, `COMERCIAL_WHATSAPP_PLANTILLA_PAGO`, `COMERCIAL_WHATSAPP_PLANTILLA_IDIOMA` | Nombres e idioma efectivos. Vocero comprueba cuenta, nombre, idioma, categoría UTILITY, estado APPROVED y parámetros posicionales del cuerpo. |
| `COMERCIAL_WHATSAPP_CLIENTES_AUTORIZADOS` | Compatibilidad del piloto fuera de ventana. En modo general la autorización proviene del mensaje entrante persistido del cliente, sin configurar IDs por conversación. |
| `CLIP_CHECKOUT_PILOT_CONVERSATION_ID` y `CLIP_CHECKOUT_PILOT_ORDER_ID` | Ignorados en modo general. Conservarlos durante la transición para una posible reversión al piloto. |
| `CRM_ORGANIZATION` de Nea | Configurar exactamente el mismo ID que `COMERCIAL_BOT_ORG_ID` y `CLIP_CHECKOUT_ORG_ID`. Usar la instancia propia `VOCERO_MODE=` (vacío). |
| `NEA_COMERCIAL_V1_ENABLED=true` y `NEA_DURABLE_RESPONSE_IDS=true` | Valores de operación en Nea para herramientas comerciales y respuestas identificadas. Conservar `CRM_BASE_URL` de Vocero y la correspondencia de `CRM_BOT_API_KEY` de Nea con `BOT_API_KEY` de Vocero. |
| `ALLOWED_WA_IDS` y `TESTER_WA_IDS` de Nea | Conservar valores actuales. La atención WhatsApp general admite números nuevos por el despacho firmado. Los listados solo se mantienen para sus funciones heredadas y de pruebas. |

### Consentimiento y plantillas

El cliente puede registrar autorización desde su propio hilo con “Autorizo a ModoNext a enviarme avisos de pago por WhatsApp” y revocarla con “No quiero recibir avisos de pago por WhatsApp”. Vocero utiliza el último de esos mensajes comerciales entrantes como evidencia. La autorización de avisos de cotización sigue su contrato independiente. Una ventana cerrada sin permiso o plantilla compatible conserva el aviso pendiente según la política de la cola.

`modonext_pago_revision` (`es_MX`) espera cuatro variables posicionales en el cuerpo, en el orden asunto, referencia, importe y URL del expediente autenticado. `modonext_pago_confirmado` (`es_MX`) espera una variable en el cuerpo para el importe. Revisar el significado de los espacios en la plantilla aprobada. El código comprueba estructura, orden numérico y cantidad, y deja pendiente una plantilla incompatible. El último estado real informado fue Pending. [Contrato de Zernio](https://docs.zernio.com/platforms/whatsapp/templates).

## Migraciones y compatibilidad

Sin migración adicional. Se preservan 0045, 0046 y 0047. Las cotizaciones, pedidos, enlaces, referencias, comprobantes, ingresos y trabajos conservan sus relaciones e identificadores. Un Checkout anterior puede conciliarse con el webhook y las consultas existentes aun si se vuelve al alcance de piloto para nuevas ofertas. Mantener las credenciales, la organización y la capacidad de conciliación autenticada para los pendientes.

## Pruebas en DEV

- `node scripts/test-comercial-isolated.mjs --clip-general` aprobado con el entorno fijo desde el primer turno. Se usó una lista de teléfonos real para el proceso Nea, con un solo número distinto de los dos nuevos. Ambos entraron por el webhook firmado y se crearon automáticamente. Uno solicitó su cotización por WhatsApp, recibió el aviso de aprobación y contrató con Clip y BBVA. Se probaron seis ofertas completas y dos simultáneas entre clientes distintos, además de cotizaciones ambiguas, referencia por versión y folio, dos proyectos de un cliente, comprobantes separados, alertas administrativas, pagos parciales, exceso y eventos tardíos. También se probaron un hilo de otra organización, un despacho firmado de otro canal, un despacho heredado sin la capacidad, una conversación de prueba y `/reset` rechazado para el cliente fuera de la lista.
- Se conservaron las regresiones anteriores `--clip-metodos` y `--clip-auto` de CLIP-06 y CLIP-04. El circuito general cubre reintentos del despacho, rechazo temporal de Zernio, plantilla de pago incompatible y el consentimiento del cliente fuera de ventana. Un séptimo checkout simulado perdió el ACK de Clip. El reintento conservó el estado incierto, mantuvo SPEI disponible y no hizo otro POST. Un pedido histórico con cobro Clip sin oferta combinada se concilió por webhook y consulta autenticada en modo general sin recrear el enlace.
- Nea, 60 pruebas focalizadas de despacho, filtros y contratos comerciales. Vocero, 35 pruebas del contrato firmado. TypeScript y ESLint focalizado aprobados.
- PostgreSQL 16 descartable, simulación del modelo, Clip y Zernio. El journal del laboratorio conserva 48 entradas, la fila previa y el comportamiento compatible del migrador anterior.
- Evidencia sintética del laboratorio en `tmp/evidencia-clip-07.json` del workspace del starter, fuera de los repositorios.

## Archivos

| Área | Archivos |
|---|---|
| Contratos, elegibilidad y pedido | `src/server/comercial/{aceptacion,contracts,metodos-pago,service}.ts` y `src/server/comercial/clip/cobro.ts` |
| Admisión y despacho firmado | `src/server/brains/{contract,deliver}.ts` de Vocero y `app/{config,dispatch,turn}.py` de Nea |
| Comprobantes y avisos | `src/server/comercial/{spei,notificaciones-pago}.ts` y `src/server/zernio/whatsapp-{ingesta,envio,outbox}.ts` |
| Lukas | `app/comercial_v1.py` de Nea |
| Validación | `scripts/test-comercial-isolated.mjs`, `tests/unit/lukas-circuito.integration.test.ts` y `tests/lukas_circuito_server.py` de Nea |

## Publicación, activación y reversión

1. Con autorización de publicación, revisar los cambios de los dos repositorios y usar `imagen.yml`, el workflow que publica por tags Git `v*`. Preparar `v2.7.0-clip07.<commit>` de Vocero y `v2.0.2-clip07.<commit>` de Nea. Verificar ambos workflows en `success`, `linux/amd64`, revisión OCI, digest y tag exacto por commit. Registrar las referencias de las dos imágenes juntas. Los tags definitivos se conocerán después de crear los commits de publicación autorizados.
2. Con autorización de despliegue, registrar la configuración e imágenes vigentes, confirmar la organización y validar los proveedores. Preparar todas las variables en una sola transición. Actualizar primero Nea con `CRM_ORGANIZATION` y conservar `ALLOWED_WA_IDS`. Comprobar `/health` y el despacho heredado. La imagen nueva todavía aplica el filtro anterior con Vocero CLIP-06.
3. Actualizar Vocero con `COMERCIAL_COBROS_ALCANCE=organizacion` y la configuración anterior de pagos y Zernio. Comprobar `/api/health`, `commitVerified: true` en ambas aplicaciones, los commits esperados, el journal de 48 migraciones y la coincidencia de los tres IDs de organización. Confirmar el despacho autorizado y la conciliación de pendientes. Cualquier mensaje, enlace o cobro real de prueba requiere autorización independiente.
4. Si se necesita revertir, limitar primero el alcance en Vocero con los IDs del piloto conservados o recuperar Vocero `2.7.0-clip06.bf4cb9f`. Nea nueva acepta ese despacho sin la capacidad adicional, con la lista heredada. Recuperar Nea `2.0.2-clip06.15d5ae1` si hace falta. Mantener los registros, credenciales, conciliación autenticada y esquema 0047. Revisar ofertas pendientes del periodo general antes de revertir, ya que el worker de CLIP-06 opera con el piloto. [Referencia de CLIP-06](CLIP_06.md).
