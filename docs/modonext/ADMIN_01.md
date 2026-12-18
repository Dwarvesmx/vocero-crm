# ADMIN-01 · Lukas Administrador y pendientes operativos

## Alertas de WhatsApp · corrección de saturación

18 de diciembre de 2026 · PROBADO en DEV. El worker anterior encolaba hasta ocho mensajes genéricos por pasada y usaba una identidad por evento y destinatario. Distintas gestiones y distintos umbrales podían converger en el mismo minuto. La correspondencia de cada entrega histórica con su trabajo requiere el outbox.

- Una salida por lote de organización, miembro y conversación de WhatsApp. Los eventos no críticos se acumulan hasta 60 s desde el primer elegible. El barrido periódico añade su intervalo habitual. Crítica o ventana vencida habilitan salida en el siguiente barrido. Dentro del lote prevalece el hito de mayor prioridad de cada gestión. El texto muestra los conteos, hasta tres referencias, estado, motivo y acción. Las cotizaciones usan la versión vigente y sus importes acreditados. El enlace HTTPS lleva a Pendientes y exige sesión y rol.
- El evento `admin_alerta_lote` vincula las alertas, el outbox y las que seguían vigentes justo antes del transporte. El worker comprueba rol, preferencias, destinatario, cuenta, ventana y estado comercial. Un 429 explícito usa el reintento existente. Una respuesta externa incierta conserva la evidencia para conciliación. Los trabajos legados pendientes y seguros se sustituyen con motivo trazable. La corrección conserva `0051_avisos_administrativos.sql` y el journal, sin cambios de configuración.
- Fuera de la ventana del destinatario, el texto libre queda en Vocero. Se puede enviar la plantilla de utilidad sin parámetros ya autorizada si está configurada. Mostrar un resumen dinámico fuera de ventana requiere aprobación de Meta y una configuración adicional específica. Se conservan los avisos comerciales, los umbrales y el presupuesto independiente de ADMIN-01.
- Antes de revertir a un binario anterior, el propietario puede pausar solo las alertas administrativas por WhatsApp con `ADMIN_ALERTAS_WHATSAPP_ENABLED=false` mediante el procedimiento autorizado y esperar el redeploy. Cotejar los trabajos `admin-alerta-wa:%` pendientes y en procesamiento. Conciliar los inciertos con Zernio. El binario anterior desconoce los lotes. Conservar sus eventos, mensajes, estados y migración 0051.

La candidata Vocero `2.7.0-luk-as02.rc.24-c6775a6` se publicó para Linux/amd64. La verificación adicional sobre el mismo código confirmó la plantilla sin parámetros y el aislamiento de dos organizaciones en el arnés. La corrección en WhatsApp real espera el redeploy manual y el piloto. [Pareja y digests](README.md).

## Alcance de esta fase

Vocero mantiene estados, memoria, expedientes, permisos, programación, comunicaciones y auditoría. El asistente comercial y el administrativo tienen propósitos y contextos separados. El centro de pendientes y las alertas internas son deterministas; funcionan con la BD y el worker de Vocero aunque Nea o el proveedor de modelos no estén disponibles.

Esta fase retoma el trabajo archivado de `feature/admin-01` (Vocero `d91454b428a1d768b383c67c4c697b268589bcbb`, Nea `f6a40567b4217b1824ee982b9681d6da01549054`). El antecedente ya documenta vinculación y revocación de WhatsApp, retos, permisos y confirmación fuera del modelo. El nuevo acceso empieza en Vocero y no activa ni porta esa implementación de WhatsApp. El identificador telefónico nunca autentica a un administrador.

## Centro de pendientes

En **Comercial → Pendientes administrativos**, un propietario o administrador ve consultas y cotizaciones abiertas, contrataciones sin pedido, pagos o comprobantes pendientes, citas, seguimientos, entregas bloqueadas, despachos o envíos fallidos, conversaciones sin respuesta, webhooks agotados y tareas de su equipo. La agenda y los cobros se leen de los registros de sus módulos. La pantalla consulta el estado actual y pone una sola fila por consulta o cotización. El historial conserva alertas y cierres sin convertirlas en estados de los objetos de origen. Las tareas humanas se crean o resuelven en esta pantalla con rol verificado e idempotencia; no son acciones del asistente consultivo.

El compromiso de WhatsApp y la antigüedad se calculan por separado. La antigüedad parte del registro, incluso después de un nuevo entrante. En revisión sigue siendo una gestión abierta. Una salida nunca extiende la ventana.

| Hito | Reloj | Acción interna |
|---|---|---|
| Nueva gestión | Registro | Evento en la misma transacción para consultas nuevas y cotizaciones pendientes. |
| Recordatorio | Desde el registro | A las 12 h por defecto, si sigue abierta. |
| Urgencia | Último mensaje del cliente | A las 20 h por defecto, con indicación para revisar novedades autorizadas. |
| Crítica | Último mensaje del cliente | A las 22 h por defecto; si hay una resolución o aprobación comunicable, su entrega sigue el outbox existente. |
| Ventana vencida | Último mensaje del cliente | A las 24 h. Se registra el vencimiento y se conserva el pendiente. |

Los hitos de registro se deduplican por gestión. Los de ventana usan además el entrante que originó ese episodio. El barrido existente reconstruye hitos vencidos de gestiones abiertas al recuperar el servicio y registra cierres por resolución, cancelación o cambio de ventana. Dos procesos no duplican la alerta. La siguiente pasada revisa cancelaciones y cambios de ventana. La vista prioriza cada gestión con su estado actual y agrupa el trabajo operativo fuera del historial. Cada alerta queda dirigida a los roles `owner/admin` de esa organización y disponible en la vista interna. No se habilitan correos, WhatsApp administrativos o mensajes automáticos de recordatorio por este centro.

## Continuidad y alcance de comunicaciones

- Entregar una respuesta que el cliente pidió es un propósito puntual. Asesor registra la evidencia original solo para el objeto, cuenta y canal permitidos, utilizando los contratos de aviso vigentes. Si esa autorización ya está acreditada, aprovecha la evidencia existente. El registro de una consulta, el silencio y una cotización solicitada sin petición de aviso no autorizan otros mensajes.
- Una resolución o cotización aprobada con permiso vigente usa el mecanismo existente de entrega. Vocero revalida objeto, versión, destinatario, pausas, revocación y ventana antes del envío. Un aviso de aprobación que fue bloqueado exclusivamente por ventana cerrada puede volver a la cola si se reabre con un entrante real y nunca tuvo un trabajo de entrega. Los trabajos ya registrados conservan su estado y sus reglas de conciliación; no se copian.
- Los hitos de 20 y 22 h señalan que conviene evaluar si hay una novedad pertinente. Una gestión abierta sin resolución ni avance autorizado no genera un mensaje de espera. Los seguimientos comerciales de 2 y 18 h conservan su propio permiso y reloj y no se disparan por una alerta interna.
- Recuperación de clientes y promociones son finalidades separadas. Requieren permiso aplicable. Fuera de las 24 h, se requiere plantilla aprobada para el uso previsto; crear un evento interno no reinicia la ventana. [Meta](https://business.whatsapp.com/policy/preview?lang=es_LA) · [Zernio](https://docs.zernio.com/platforms/whatsapp/inbox)

## Primer canal de Lukas Administrador

El contexto consultivo funciona en el panel de Vocero y a través de `GET /api/admin/consulta` con sesión autenticada Better Auth y membresía vigente `owner/admin`. Permite buscar por nombre, consultar expedientes por identificador de contacto de la organización y obtener pendientes. No devuelve historiales de mensajes, archivos, credenciales, cuentas de cobro ni comprobantes binarios. El registro de auditoría conserva actor, organización, canal y clase de consulta. La consulta no acepta un identificador de organización del solicitante. La clave comercial de Nea y los perfiles de clientes no otorgan acceso a esta ruta.

Perfil separado `admin-consulta-v1`, identidad Lukas Administrador, permiso `lectura_operativa`, canal Vocero, inferencias apagadas y presupuesto efectivo de USD 0. Hay opciones separadas para registrar modelo y proveedor de una futura fase. El módulo no los usa para llamadas ni hereda la configuración de Lukas Asesor. Poner un valor en esos campos no activa inferencias.

Evolución progresiva:

1. **Consulta y supervisión.** Ampliar filtros y resúmenes deterministas; supervisar ventas, agenda, estados de pago, alertas e incidencias. Evaluar un modelo administrativo independiente con cuota explícita solo si mejora la lectura de esos hechos.
2. **Gestión interna.** Agregar capacidades separadas para tareas, clientes, expedientes y agenda bajo roles propios. Una decisión de operación y su auditoría corresponden a Vocero.
3. **Coordinación y análisis.** Añadir informes, detección de oportunidades y revisión de calidad de Lukas Asesor. Cotejar salidas con evidencias de Vocero.
4. **Comunicaciones y otros canales.** Portar la vinculación aprobada y verificaciones del antecedente cuando corresponda, con sesión revocable, alcance por rol, confirmación externa al modelo y outbox. Mantener independientes la comunicación, aceptación, contratación y cobro.

## Configuración y procedimiento

| Variable de Vocero | Valor inicial |
|---|---|
| `ADMIN_ALERTAS_ENABLED` | `true` para activar registro y barrido. Apagado por defecto. |
| `ADMIN_ALERTA_HORAS_INTERMEDIA` | `12` horas desde registro. |
| `ADMIN_ALERTA_HORA_URGENCIA` | `20` horas desde último entrante. |
| `ADMIN_ALERTA_HORA_CRITICA` | `22` horas desde último entrante. |
| `LUKAS_ADMIN_CONSULTA_ENABLED` | `true` para habilitar la consulta del asistente. Apagado por defecto. |
| `LUKAS_ADMIN_MODELO`, `LUKAS_ADMIN_PROVEEDOR` | Opcionales, sin efecto de ejecución en esta fase. |

Conservar las credenciales, cuotas y controles efectivos del Asesor. En Nea no se requieren variables nuevas. Después del redeploy manual de Vocero y Nea, comprobar health, dar de alta una consulta de prueba autorizada y cotejar la vista como administrador. Para anticipar umbrales usar el laboratorio y su reloj controlado. El administrador puede activar el perfil humanizado desde **Agente → Comportamiento → Instrucciones** tras respaldar el texto guardado; la imagen modifica el chasis, no sobrescribe el perfil. Tono sugerido: «Amigable, alegre y cordial. Español natural de México. Responde con empatía y enfócate en lo que ayuda a avanzar.»

En reversión, deshabilitar las dos banderas para detener el barrido y la consulta del asistente. Si se revierten los binarios, aplicar primero Nea `2.0.2-luk-as02.rc.21-ac8400a` y luego Vocero `2.7.0-luk-as02.rc.20-fb6b2db`. Restaurar el perfil desde el respaldo copiado antes de guardarlo. No borrar eventos, tareas ni alertas: usan el esquema comercial existente. El registro de una alerta no cancela ni retira un trabajo de transporte ya iniciado.

## Límites de alcance

Centro interno y consulta inicial sin modelo. La recuperación tras reinicio procesa gestiones abiertas a partir del estado persistido, sin reconstruir todos los hitos de ventanas antiguas que ya quedaron reemplazadas antes de observarlas. La pantalla presenta listas operativas acotadas y el historial reciente; reportes históricos, notificaciones externas al equipo y reglas por integrante quedan para evolución. El primer clasificador de oportunidad desatendida es un entrante comercial sin respuesta acreditada; no diagnostica pérdida de negocio. No se ejecutaron pruebas pagadas ni se aceptó el piloto por WhatsApp real en esta fase.

## Primera versión ejecutiva coordinada

**Vocero** conserva la autorización, los datos y las operaciones. El espacio **Comercial → Pendientes administrativos → Lukas Administrador** añade resumen, búsqueda por proyecto, conversación, tareas editables, responsables, recordatorios y notas personales o vinculadas. Los extractos de conversaciones se recuperan solo si se selecciona el cliente. Las notas, recordatorios y turnos personales se filtran por usuario y organización. El historiador comercial excluye los eventos internos con ámbito administrativo. El resumen muestra el tamaño de la vista, no representa un conteo exhaustivo.

**Nea** recibe por HMAC administrativo aparte una solicitud y un contexto limitado. Su perfil ejecutivo está en `app/admin_ejecutivo.py`. Usa la cuenta y el modelo que autorice el propietario. El contrato devuelve texto y uso, sin facultad de escribir en Vocero. El servidor requiere una clave ajena al Asesor y rechaza repeticiones y cuerpos vencidos. Se admite OpenAI u OpenRouter con el adaptador existente de Chat Completions. No hay elección comercial aprobada para ADMIN-01: se puede comparar precisión de resumen, abstención, latencia y costo en un piloto separado. Los turnos guardan latencia, bytes de contexto, tokens comunicados y reserva. Las reservas se contabilizan aunque el resultado externo sea incierto. Si falla Nea o el presupuesto es insuficiente, la pantalla y los procesos programados siguen en Vocero y la conversación entrega el resumen determinista con el estado de la interpretación.

| Nivel | Autoridad efectiva |
|---|---|
| 1 · Consulta | Sesión Better Auth, `owner/admin`, ámbito de organización. Notas e historial personales limitados al usuario. |
| 2 · Operación reversible | Formularios de Vocero. Alta, edición, asignación a un miembro administrador, recordatorio, resolución y nota. El servidor verifica pertenencia y audita. |
| 3 · Comunicación | El operador autenticado prepara y confirma un borrador inmutable durante 15 minutos. Vocero valida el destinatario, la evidencia vigente de acompañamiento, el canal, el ámbito y la ventana antes de encolar y de invocar el transporte. Cerrar el navegador no detiene el outbox. |
| 4 · Operación sensible | El perfil ejecutivo carece de herramientas de contratación, cobro, permisos, credenciales, borrado o infraestructura. Los mecanismos y confirmaciones de cada módulo siguen vigentes. |

### Notificaciones y prevención de vencimiento

Las alertas administrativas reutilizan el outbox de Zernio. El mensaje administrativo es genérico, sin importe, cliente ni datos de cuenta. El propietario acredita fuera de banda que el hilo de Vocero está controlado por el miembro administrativo y vincula esa ruta explícitamente en Coolify. El miembro activa su preferencia desde su sesión y puede revocarla. Esta ruta permite recibir avisos, jamás concede identidad ni acceso administrativo desde WhatsApp. La prioridad y el horario se configuran por usuario, en la zona de negocio. La prioridad crítica precede en el barrido a la urgente. El panel separa encolado, aceptación, entrega, lectura e incertidumbre según evidencia transportada. El procesador conserva un error ambiguo como incierto y no reenvía automáticamente.

La actualización preventiva de cliente requiere revisión administrativa explícita, permiso de acompañamiento vigente y ventana abierta. Se genera solo una por contacto y episodio. Una respuesta o un aviso reciente bloquean el recordatorio redundante. Una revisión resuelta, nueva entrada, revocación o pausa invalida la salida antes del despacho. El texto refleja el estado sin prometer una fecha ni extender la ventana. Los avisos de resolución y aprobación siguen su flujo existente. Las alertas internas y recordatorios de tarea no dependen del reloj WhatsApp.

### Configuración adicional de la candidata

| Aplicación | Configuración | Uso |
|---|---|---|
| Vocero | `ADMIN_ALERTAS_ENABLED`, `LUKAS_ADMIN_CONSULTA_ENABLED` | Banderas base. Activar para el piloto. |
| Vocero | `ADMIN_ALERTA_HORAS_INTERMEDIA=12`, `ADMIN_ALERTA_HORA_URGENCIA=20`, `ADMIN_ALERTA_HORA_CRITICA=22` | Valores predeterminados. El vencimiento deriva de 24 h. |
| Vocero | `ADMIN_AVISO_PREVENTIVO_ENABLED=true`, `ADMIN_AVISO_PREVENTIVO_HORA=22` | Opcional. El criterio de elegibilidad y los demás controles siguen activos. |
| Vocero | `ADMIN_ALERTAS_WHATSAPP_ENABLED=true`, `ADMIN_ALERTAS_WHATSAPP_RUTAS` | Opcional. Arreglo JSON con `organizacion`, `usuario`, `hilo`, y opcionalmente `plantilla: { nombre, idioma }`. Una ruta por miembro y conversación. Usar solo hilos Zernio verificados y destinatarios que pidieron estos avisos. La plantilla de utilidad debe estar aprobada, sin parámetros y con texto genérico. |
| Vocero | `LUKAS_ADMIN_COMUNICACION_ENABLED=true` | Opcional. Borrador y confirmación de comunicaciones puntuales dentro de la ventana y con permiso aplicable. |
| Ambos | `LUKAS_ADMIN_AI_SECRET` | Secreto independiente compartido de 32 caracteres o más. No reutilizar el del despacho comercial. |
| Vocero | `LUKAS_ADMIN_AI_PRESUPUESTO_DIARIO_USD`, `LUKAS_ADMIN_AI_USD_MILLON_ENTRADA`, `LUKAS_ADMIN_AI_USD_MILLON_SALIDA`, `LUKAS_ADMIN_AI_TURNOS_DIARIOS` | Opcionales. Sin todos los valores positivos la interpretación sigue apagada. Verificar las tarifas y reservar por bytes y salida máxima. Día UTC para la cuota. |
| Nea | `LUKAS_ADMIN_PROVEEDOR`, `LUKAS_ADMIN_MODELO`, `LUKAS_ADMIN_AI_KEY` | Usar proveedor `openai` u `openrouter`, identificador confirmado y clave exclusiva con límite efectivo del proveedor. No usar la credencial ni el presupuesto del Asesor. |

No se declaran obsoletas variables del Asesor. No hubo consumo de modelo real ni envíos externos. Solo se acredita el canal Zernio de laboratorio. Correo electrónico y Web Push requieren una integración autorizada y siguen pendientes. La vinculación interactiva y revocable de WhatsApp administrativo permanece en la rama histórica. Los recordatorios se ven en el panel. La notificación de recordatorios por WhatsApp requiere la preferencia para todas las prioridades y una ruta verificada.

### Compatibilidad, piloto y reversión

La migración `0051_avisos_administrativos.sql` amplía el control para permitir mensajes salientes con ámbito administrativo. Así no comparten el alcance del historial comercial. Conserva todas las filas, estados y guardas previas. Realizar copia según el procedimiento habitual, desplegar Vocero antes de Nea y comprobar health y journal. La activación se hace al confirmar destinatario, costo y configuración en el piloto. Usar una conversación de prueba para petición de revisión, aviso con permiso, tarea y recordatorio, alerta administrativa, confirmación autorizada y entrega. En el mismo piloto, comparar naturalidad del Asesor, evidencia del aviso, entrada posterior y cancelación. Mantener los plazos de producción.

Para revertir tras activar envíos, apagar las banderas de WhatsApp administrativo, preventivos y comunicación y aplicar esa configuración con la misma imagen candidata de Vocero. Mantener temporalmente operativo el worker de Zernio para que los trabajos pendientes se cancelen. Antes de volver a una imagen anterior, comprobar que los prefijos `admin-alerta-wa:`, `comercial-preventivo:` y `comercial-respuesta-admin:` no conservan trabajos pendientes o en procesamiento. Conciliar los resultados inciertos. Después volver a Nea anterior y luego a Vocero anterior. Conservar 0051 y los registros, incluidos trabajos ya aceptados. El perfil guardado del Asesor se restaura desde el respaldo hecho antes de aplicarlo. Mantener Coolify Read y el redeploy manual.

### Cobertura y dependencias

| Área | Entrega | Aceptación pendiente |
|---|---|---|
| Calidad comercial y ACK | Chasis y perfil final. Canales y comprobaciones comerciales anteriores. | Conversación semántica real de la refaccionaria y recepción WhatsApp. |
| Alertas | Panel, WhatsApp Zernio, programación 12/20/22/24, revocación y recibos. | Destinatario real verificado, ventana o plantilla autorizada. Correo, Web Push, acuse de lectura interno y escalamiento entre responsables por turno. |
| Prevención | Revisión acreditada, alcance vigente, control de episodios y verificación antes de transporte. | Prueba real y políticas específicas de la cuenta. No programa plantillas preventivas. |
| Ejecutivo y productividad | Resumen, proyectos, notas, tareas, responsables, recordatorios, chat e historial. | Calibrar el modelo y revisar retención. Análisis financiero, supervisión automática avanzada y documentos de administración quedan en el mapa futuro. |
| Comunicación | Borrador, confirmación y trazabilidad por WhatsApp para la consulta. | Plan de vinculación del asistente interactivo y evaluación semántica real. |

### Evidencia de DEV y criterios de activación

- `node scripts/test-comercial-isolated.mjs --admin-pendientes --admin-ui`: 9 casos PostgreSQL, migración 0050→0051, reejecución y migrador anterior con fila previa conservada. Chrome con Better Auth real comprueba rechazo sin sesión, conversación de respaldo, alta y resolución de una tarea. El recorrido comercial de pantalla verifica catálogo, aprobación, contratación y cobro sintéticos.
- `node scripts/test-comercial-isolated.mjs --clip-general`: circuito Vocero–Nea, proveedor y ACK Zernio simulados, protección de aceptación, Clip, SPEI y adjuntos. Desde este worktree se señalan `NEA_COMERCIAL_PATH=../nea-moto01-operativo` y el Python del entorno de pruebas de Nea.
- `node scripts/test-comercial-isolated.mjs --luk-as02-documentos`: recepción de adjuntos y recuperación autorizada del original.
- `pytest -q tests/test_admin_ejecutivo.py tests/test_profile.py tests/test_turn.py tests/test_comercial_runtime.py`: 75 aprobadas. El caso ejecutivo demuestra autenticación con secreto separado, expiración y repetición rechazada sin usar el modelo comercial. TypeScript también pasó.
- Gasto adicional USD 0. El circuito mide latencia y uso de pruebas; no se extrapolan costo, calidad semántica, CPU ni memoria de producción a partir de servicios simulados. Pendiente verificar la recepción real y el modelo administrativo que apruebe el propietario.

## Interfaz administrativa y desplazamiento

El contenido de Lukas Administrador llegó a medir 1,461 px dentro de un área de 796 px con `overflow: hidden` en AppShell. Pendientes utilizaba la misma estructura. Ambas rutas tienen ahora su propio desplazamiento. El contrato de AppShell para Bandeja y los demás módulos conserva el recorte global.

El menú principal ofrece Lukas Administrador cuando el módulo está habilitado y la sesión tiene rol de propietario o administrador. La ruta presenta áreas independientes para conversación, resumen, pendientes, tareas, notas, búsqueda, comunicaciones habilitadas y preferencias. La conversación conserva el editor separado del historial, con navegación a turnos anteriores y distinción visible entre respuestas del modelo y respuestas deterministas de Vocero.

El resumen distingue el total de gestiones y cotizaciones pendientes de los conteos de una muestra operativa. Pendientes permite filtrar y agrupar los registros de su vista por cliente, proyecto, tipo, prioridad, estado, antigüedad y ventana de WhatsApp. El responsable corresponde a las tareas. Se conserva el alcance existente de hasta 100 gestiones en la vista. Las cotizaciones permanecen como registros individuales. La ventana de WhatsApp tiene un indicador independiente del estado de la cotización.

Ejecutar el recorrido autenticado con `node scripts/test-comercial-isolated.mjs --admin-pendientes --admin-ui`. El navegador usa una base descartable, historial sintético y un Nea local indisponible. El teclado se representa reduciendo la altura de la ventana con foco en el editor. La prueba de teclado físico queda para el teléfono del operador.

Aplicar la candidata manualmente solo a Vocero tras verificar etiqueta y commit por health. No se requieren migraciones ni variables nuevas. Para revertir, volver a Vocero `2.7.0-luk-as02.rc.22-bade230`; Nea conserva `2.0.2-luk-as02.rc.23-388d70a`. Al tratarse de un cambio de interfaz y consulta, el outbox conserva su formato y las reglas de envío.
