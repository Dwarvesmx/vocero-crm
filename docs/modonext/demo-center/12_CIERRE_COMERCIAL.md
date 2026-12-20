# Cierre comercial del Demo Center · 19 de diciembre de 2026

La versión de partida verificada por health es Vocero RC.25 `38bc351` y Nea RC.25 `ad15ec6`. El portal `/demos` responde HTTP 200. La portada sin invitación no mostró NOVA ni Casa Horizonte. Falta comprobar desde el panel protegido los espacios, perfiles publicados, conocimiento, políticas y saldos vigentes. La oferta por WhatsApp requiere elegibilidad individual y el portal web requiere invitación.

## Configuración de las experiencias

| Espacio | Perfil | Conocimiento autorizado y ficticio |
|---|---|---|
| Pizza Nova | NOVA. Asistente de menú y pedidos simulados. Presenta la simulación al inicio. | Pepperoni $189, Hawaiana $199, Mexicana $219 con jalapeño y Galáctica $245 con champiñón, aceituna y mozzarella. Precios en MXN. Reutilizar el conocimiento existente y contrastarlo con estos datos de la prueba anterior. |
| Casa Horizonte | Horizonte. Asistente inmobiliario de una cartera ficticia. Pregunta tipo de inmueble y presupuesto antes de recomendar. | Caso de prueba: una casa de dos habitaciones con patio y un departamento de una habitación. Sin domicilios, propietarios, disponibilidad, precios o condiciones de financiamiento reales. |

Si faltan registros, el propietario puede publicar cada perfil y cargar su bloque de conocimiento desde Demo Center. Los perfiles deben responder con el conocimiento de su espacio, identificar los datos ficticios y limitar pedidos, visitas o cotizaciones a la simulación. Usar perfiles independientes y comprobar que el conocimiento de Lukas queda fuera. Preservar cualquier versión vigente acreditada. El acceso web se concede con una invitación revocable por espacio. El piloto de WhatsApp conserva su autorización individual. Verificar límites positivos y vigentes por organización, espacio y sesión antes de emitir invitaciones. El catálogo público solo presenta espacios con controles de publicación y vigencia y excluye los deshabilitados por política.

## Modelo, despliegue y reversión

`DEMO_OPENROUTER_MODEL` fija un modelo exclusivo de Demo Center en Vocero. El valor vacío mantiene el comportamiento de RC.25. Con valor explícito, el simulador muestra el modelo efectivo y la cotización de la reserva usa ese modelo. Se reutiliza la credencial existente y la contabilidad de Demo Center. Seleccionar un modelo de OpenRouter acreditado en el catálogo de precios y compatible con las reservas. La vía comercial conserva su configuración de IA.

El propietario realiza el redeploy manual de la candidata de Vocero con Nea RC.25 y confirma ambos commits por health. No se requiere una migración para este cambio. Para revertir, retirar `DEMO_OPENROUTER_MODEL` y volver a la imagen `ghcr.io/dwarvesmx/vocero-crm@sha256:653f6526893f3b6b232bddfc1dd603633ea54c69d23b47ea582d82042681374b`. Volver a verificar Vocero `38bc351` y Nea `ad15ec6` por health.

## Aceptación real pendiente

En el piloto supervisado, abrir ambas invitaciones y comprobar que cada asistente responde con su propio conocimiento. Cerrar, confirmar la revocación o el estado final y comprobar el enlace de contacto con ModoNext. El propietario realiza el recorrido WhatsApp con el participante permitido. Verificar oferta, consentimiento, inicio, uso, cierre, entrega conciliada y restitución comercial antes de continuar con Lukas. Un `thread_busy` requiere corroborar despachos y confirmaciones. Un ACK incierto conserva la cuarentena. RC.25 no incorpora el evento proactivo `commercial.resume` de la rama anterior. El retorno ordinario debe comprobarse con un mensaje comercial posterior, una vez restituida la ruta.

El CRM inmobiliario GH Master Broker dispone de paquete web independiente y verificador de archivos. Su uso en una experiencia empresarial requiere comprobar el control de acceso del recurso de demo existente y los datos a publicar. Ver el expediente de publicación del CRM inmobiliario en el Registro Maestro. Para incorporar nuevos sectores, reutilizar perfiles, bloques de conocimiento e invitaciones por espacio. La evolución de organizaciones reales y el consumidor demo multiorganización quedan como trabajo independiente.
