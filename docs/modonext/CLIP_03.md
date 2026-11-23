# CLIP-03 · Publicación y piloto supervisado

El 23-11-2026 el operador confirmó que Clip Checkout Redirect V2 aceptó Basic, devolvió HTTP 200 tanto al crear como al consultar y reportó `CHECKOUT_CREATED` por $10.00 MXN. No observó diferencias de contrato. Ese enlace técnico queda fuera del piloto comercial.

## Despliegue manual de ModoNext

1. Confirmar en Coolify que las apps objetivo son `vocero-crm-270` y `nea-202`, ambas instaladas por imagen. Comprobar un respaldo actual recuperable de sus bases con el procedimiento existente y cotejar directamente el journal de Vocero. Mantener Coolify Operations deshabilitado y App Purificadora fuera del alcance.
2. En la base de Vocero, el journal previo esperado contiene 45 filas y una sola entrada 0044 con timestamp `1794834794854` y hash del SQL versionado. Si hay una divergencia o una 0045 previa, conciliar antes de seguir. Mantener Clip apagado y los dos IDs de piloto vacíos durante el cambio de imágenes.
3. En `vocero-crm-270`, abrir **General → Image → Tag**, colocar el tag de Vocero publicado para CLIP-03, guardar, revisar **Configuration Changes** y pulsar **Redeploy**. Dejar vacío el comando previo al despliegue. El contenedor aplica 0045 al arrancar. Esperar **Finished** y comprobar `/api/health`, commit esperado y `commitVerified: true`.
4. Releer el journal. Debe conservar 0044 y registrar 0045 una sola vez, con timestamp `1795262400000` y hash del SQL versionado. Si se verificó una base previa con 45 filas, el total esperado pasa a 46. En `nea-202`, repetir **General → Image → Tag → Save → Configuration Changes → Redeploy** con su tag de CLIP-03. Tras **Finished**, comprobar `/health`, commit esperado, `commitVerified: true`, modo estándar y DB `ok`.
5. Conservar las bases, volúmenes, redes, proxy, dominios y conexiones existentes. El healthcheck de Coolify sigue apagado. Comprobar lectura de Comercial, contrataciones y formulario de cobro manual con una sesión autorizada, sin crear cotizaciones ni registrar pagos como parte de este cotejo.

## Activación y comprobaciones sin crear enlaces

Configurar en Vocero `CLIP_CHECKOUT_ENABLED=true`, `CLIP_CHECKOUT_ORG_ID` con el ID de ModoNext, `CLIP_CHECKOUT_API_KEY` y `CLIP_CHECKOUT_SECRET_KEY` directamente en el backend, y `CLIP_CHECKOUT_METODOS_VERIFICADOS` con los métodos acreditados de la cuenta. Mantener vacíos `CLIP_CHECKOUT_PILOT_CONVERSATION_ID` y `CLIP_CHECKOUT_PILOT_ORDER_ID`. Reutilizar `APP_BASE_URL`, el circuito comercial y la configuración existente de Zernio. Aplicar mediante **Redeploy** y volver a comprobar el commit.

- `GET /clip/retorno` debe devolver HTTP 200. `POST /api/webhooks/clip` con `Content-Type: application/json` y cuerpo `{}` debe devolver HTTP 400 `clip_aviso_invalido`. La prueba usa el receptor de Vocero y no llama a Clip.
- Con los dos IDs vacíos, comprobar que la consulta comercial del bot omite `clipDisponible` y que el comando `clip_enlace` devuelve HTTP 403 `clip_piloto_no_autorizado`. Usar el acceso de servicio desde el entorno autorizado, con credenciales fuera de la consola y sin publicar identificadores del cliente. Verificar el rechazo antes de poblar ambos IDs. El webhook y la consulta administrativa siguen habilitados mientras Clip permanezca activo.

## Piloto y pausa

Antes de configurar los IDs, el operador debe autorizar la conversación exacta, el pedido legítimo, la cotización aceptada y su versión, el importe MXN y el medio permitido. Aplicar los dos IDs mediante Redeploy. Desde esa conversación y dentro de la ventana de WhatsApp, pedir una sola vez el enlace. Cotejar en el panel y mediante GET autenticado el ID, la referencia, el importe, la moneda y el estado. Verificar un solo enlace, un envío de Zernio y el pedido pendiente en Comercial.

El cargo requiere otra autorización expresa. Tras el pago, verificar el webhook auténtico, GET, recibo y cambio financiero único. Comprobar la respuesta de Lukas y, posteriormente, disponibilidad en Clip Cuenta. Ante rechazo, timeout o discrepancia, conservar la evidencia y conciliar antes de otra operación. El circuito no inicia reembolsos.

Para pausar creaciones y envíos, vaciar los dos IDs y aplicar **Redeploy**, conservando la bandera y las credenciales para los cobros abiertos. Cuando estén conciliados, apagar Clip y aplicar el cambio. Si se necesita revertir ambas imágenes, hacerlo en orden Nea y luego Vocero. Mantener el journal y los registros. La restauración de una base es una operación aparte.

| Aplicación | Tag previo comprobado | Digest OCI de reversión |
|---|---|---|
| Vocero | `2.7.0-aviso-comercial.fef9ba7` | `sha256:c185b94963ab3c1b2c02072c0519e7346c16c3db243d3d69b51dfb82fd91ec42` |
| Nea | `2.0.2-inc01-circuito.6d5385c` | `sha256:84c9688e93074edfebad45868fa30aa0d6c9761171f2d2f3a25fcf5e6bf63f18` |

### Cotejo de migración en la consola PostgreSQL autorizada

```sql
BEGIN READ ONLY;
SELECT count(*) AS total FROM drizzle.__drizzle_migrations;
SELECT created_at, hash, count(*) AS filas
FROM drizzle.__drizzle_migrations
WHERE created_at IN (1794834794854, 1795262400000)
GROUP BY created_at, hash
ORDER BY created_at;
SELECT to_regclass('public.comercial_cobro_clip') IS NOT NULL AS tabla_clip;
ROLLBACK;
```

| Migración | SHA-256 del SQL del repositorio |
|---|---|
| 0044 | `ae38579f6c428b98e9f322e616feb43013ea52cfad6d573223ccd0042639938a` |
| 0045 | `0a65d7e740a8a8f8a28c4629b57c62f2ba41222afc9a907cc8f69f4d59b80b51` |

Antes de desplegar se espera solo 0044 en el resultado por timestamp. Después deben aparecer ambas con una fila cada una, y `tabla_clip` debe ser verdadero.
