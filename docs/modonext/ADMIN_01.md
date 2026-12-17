# ADMIN-01 · Lukas Administrador y pendientes operativos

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
