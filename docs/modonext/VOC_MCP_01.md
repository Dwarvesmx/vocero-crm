# VOC-MCP-01 · Operaciones de Vocero

El servidor local de Codex habla MCP por stdio. La API de Vocero recibe JSON por HTTPS en `POST /api/operaciones`. El servidor de producción decide el alcance. La identidad `svc-vocero-codex-v1` no recibe sesión, membresía administrativa ni llave de bot. El primer perfil de demo publicado por esta identidad registra un usuario técnico sin cuenta de acceso para la auditoría existente.

## Instalación y recuperación

1. Con Windows y Node 22 o posterior, ejecutar `./scripts/identidad-vocero.ps1` desde el fork. El argumento opcional `-Lote` copia un paquete privado para MOTO-01. El instalador reutiliza la clave protegida por DPAPI del usuario actual. Solo la rotación explícita con `-Rotar` la reemplaza.
2. En la aplicación Vocero, guardar como variable protegida de ejecución `VOCERO_CODEX_V1` el contenido de `%LOCALAPPDATA%\ModoNext\Vocero\VOCERO_CODEX_V1.txt` y desplegar la candidata. El archivo codifica en base64url la huella SHA-256 del token y la lista de capacidades. La organización por defecto es la ya configurada en `COMERCIAL_BOT_ORG_ID`. Para fijar otra al instalar, usar `-Organizacion` con su ID verificado. Una instalación queda ligada a una sola organización. Las herramientas no aceptan cambios de destino o permisos.
3. En cada proyecto autorizado, registrar en `.codex/config.toml` la misma entrada de proyecto `[mcp_servers.vocero]` con `command` igual a la ruta absoluta de Node y `args` con la ruta absoluta local de `vocero-mcp.mjs` del directorio anterior. Ningún secreto en el archivo de Codex. Validar con `codex mcp get vocero`, reiniciar la sesión e invocar `diagnostico`. Comprobar la organización antes de escribir.
4. Revocar retirando la variable y redesplegando Vocero. Para renovar o recuperar en otra máquina, regenerar con `-Rotar`, sustituir la variable, redesplegar y reiniciar el MCP. No restaurar una credencial comprometida. Restringir las capacidades al preparar el bloque de permisos antes de desplegar. Los cambios en el cliente local no amplían la autorización del servidor. No compartir la cuenta de Windows con proyectos no confiables.

## Capacidades

| Herramientas | Alcance |
|---|---|
| diagnostico, automatizaciones | Organización, capacidades, activación y seguimiento comercial. Sin secretos |
| contactos, embudo | Búsqueda de contactos y prospectos, etapa, prioridad y origen. Sin notas ni teléfonos de salida |
| catalogo, borrador, publicar | Lectura e historial, creación y edición sobre revisión base, publicación por revisión exacta |
| comercial | Folios, versiones, estados, proyectos y consultas internas |
| demos, demo_perfil | Espacios, diagnóstico y publicación de perfil con generación esperada. Sin permisos, presupuesto ni activación |
| agente, perfil_editar, conocimiento_editar | Texto del perfil principal y bloques manuales del agente o demo con control de versión. Sin cambio de herramientas, credenciales o interruptor |
| lote, moto01 | Rutinas locales. La primera admite operaciones ordenadas. La segunda concilia el paquete opcional y solo escribe con aplicar verdadero |

Las fichas usan las transacciones, auditoría y claves de reintento de Comercial. Una propuesta de precio puede guardarse como borrador. La publicación exige tarifa ya vigente y condiciones compatibles, cobertura incluida a cero o cotización pendiente con revisión obligatoria. La aprobación de tarifas nuevas queda en la interfaz administrativa. Los cambios de agente y demo usan versión o generación y rechazan escrituras obsoletas. La API registra actor, operación, objetivo y resultado. Las operaciones financieras, borrados y permisos no están expuestos.

Un lote no es una transacción global. Ante conflicto releer el estado antes de continuar desde el índice informado. Cada ficha escrita se relee. Para MOTO-01 ejecutar primero la vista previa y después aplicar. Verificar publicaciones, activos y ausencia de nuevas revisiones pendientes. El paquete y los datos comerciales reales permanecen fuera del fork.

## Extensión y pruebas

Añadir la descripción en `scripts/vocero-registro.mjs` y el contrato estricto y manejador del dominio siguiendo `src/server/operaciones/crm.ts`. Incorporarlos al despacho de la ruta y delegar el permiso al configurar. Las composiciones locales usan el registro de rutinas. MKC-01, MIC-01 y Studio quedan para cuando dispongan de operaciones de servicio autorizadas. No requieren otra identidad ni otro transporte.

Prueba aislada con `node scripts/test-comercial-isolated.mjs --voc-mcp`. La variable local opcional `VOC_PRUEBA_LOTE` agrega el ensayo con el paquete privado sobre una base sintética. No usa servicios de pago, navegador ni datos productivos. La reversión de la imagen no deshace publicaciones. Restaurar contenido con una nueva revisión del historial.
