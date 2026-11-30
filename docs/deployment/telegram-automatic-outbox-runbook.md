# Telegram automático: outbox y despliegue seguro

## Estado de esta implementación

El código del esquema, el worker Edge y la interfaz admin pasa las pruebas sintéticas. La cifra histórica de 21 eventos `sent`, 0 `pending` y 0 `failed` corresponde a una observación read-only anterior y no debe interpretarse como estado vigente ni como prueba de que todos los entornos estén configurados. En la comprobación del proyecto Sandbox `xfrxvpzmderenmudegqt` del 29 de noviembre de 2026, las tablas `sirevya_telegram_outbox` y `sirevya_telegram_notification_settings`, la función `sirevya_telegram_schedule_tick()` y los secretos Vault `sirevya_telegram_dispatch_secret` / `sirevya_telegram_project_url` no existían; tampoco había cron de Telegram ni worker `telegram-dispatch` desplegado allí. Las tres migraciones Telegram candidatas no estaban aplicadas en Sandbox. Esta diferencia de estado por entorno obliga a verificar cada proyecto por separado antes de cualquier release. No se ha usado esta observación de Sandbox para inferir el estado actual de Producción.

El estado exacto del toggle y del marcador `dispatcher_ready` debe consultarse mediante `get_sirevya_telegram_notification_status()` con una sesión admin; no se infiere desde el contador agregado. El botón `telegram-test` y su función fija/manual permanecen separados. No se deben repetir migraciones ni aplicar DDL por el solo hecho de que una versión falte en `schema_migrations`: los objetos efectivos y el historial deben mantenerse reconciliados por separado.

La migración candidata `20261111010000_telegram_notifications_professional_payload.sql` agrega el formato profesional de pedidos. El mensaje sintético usa secciones móviles, método de pago normalizado (Wompi, PSE, Nequi o Contraentrega), estado legible, cliente, teléfono, ciudad, dirección, productos con variante/color/talla y cantidades, y resumen de subtotal, envío y total. El formatter no muestra SKU, UUID ni códigos internos. Esta variante sí transporta PII y líneas de compra al chat privado configurado; por eso no se aplica ni se activa en producción sin una decisión explícita de privacidad, revisión del chat y validación del backup/restore. La clave única `order:<id>:created` mantiene un único evento de creación en el outbox; la entrega externa continúa siendo at-least-once y los fallos quedan en `last_error_code`/`last_error_at` para reintento o recuperación.


### Revalidación Sandbox — 2026-11-30

La descripción anterior conserva el snapshot histórico del 29-11-2026; no debe leerse como estado vigente. La comprobación de solo lectura del 30-11-2026 confirma que en Sandbox ahora existen `sirevya_telegram_outbox` y `sirevya_telegram_notification_settings`, con `enabled=false`, `dispatcher_ready=false` y 0 filas de outbox. Existen los nombres de ambos secretos Vault (`sirevya_telegram_dispatch_secret` y `sirevya_telegram_project_url`), sin leer ni exponer sus valores. No existe el cron `sirevya-telegram-dispatch` ni aparece una Edge Function `telegram-dispatch` desplegada. Los triggers de captura están instalados; con el toggle apagado no generan notificaciones nuevas.

La última inspección visual documentada de `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` en Edge Function Secrets fue el 29-11-2026 y los encontró ausentes en Sandbox. Ese dato no se puede deducir de Vault ni de SQL: verificar únicamente los nombres en Edge Function Secrets de Sandbox antes de activar. No activar scheduler, worker ni toggle mientras falten esos secretos.

## Componentes

- `sirevya_telegram_outbox` conserva cada evento con clave única de deduplicación, estado, contador de intentos, lease y token de propiedad por claim, fecha del último error y código de error allowlisted. `complete`/`retry` exigen el token vigente y un lease no vencido. No concede acceso directo a roles de cliente.
- Antes de encolar, el scheduler adquiere atómicamente un lock global de 180 s. El body lleva un UUID de lock (no es un secreto); el worker compara la URL guardada en Vault con su `SUPABASE_URL`, y libera solo el lock con su UUID. Ticks solapados no lanzan otro lote; si el worker cae, el lock vence. El lease de cada fila (600 s) sigue protegiendo `claim`/`complete`/`retry`.
- Triggers observadores en `orders`, `web_orders`, `inventory_reservations`, `products` e `inventory_movements` capturan creación/cancelación, cambios de pago Wompi, cambios importantes de stock y transiciones de reservas. No sustituyen ni modifican las rutas existentes de pedidos, inventario o Wompi.
- Los valores numéricos entrantes se convierten fail-open; si un dato inesperado no se puede parsear, el payload omite el importe/cantidad en lugar de abortar la transacción de pedidos o inventario.
- Los payloads de notificación dependen de la migración habilitada: el formato base usa una allowlist reducida y excluye datos personales y líneas de compra; la migración profesional agrega deliberadamente nombre, teléfono, dirección y detalle de productos. Esta última transporta PII al chat privado y requiere revisión explícita de privacidad y destinatarios antes de activarse.
- `telegram-dispatch` reclama como máximo 5 filas secuenciales con lease de 600 s; su timeout de request pg_net es 120 s y el tiempo límite de cada RPC/envío es 8 s. Completa o programa el reintento con el `claim_token`. Las claves nuevas `sb_secret_*` se envían solamente mediante `apikey`; el JWT `service_role` legacy usa también `Authorization: Bearer`.
- La consola admin consulta estado/contadores y permite cambiar el toggle solo en `https://sirevya.com.co`, después de validar la sesión admin. La activación exige confirmación, scheduler listo y `dispatcher_ready=true`. Ese último marcador solo lo puede cambiar `service_role` mediante `set_sirevya_telegram_dispatcher_ready`; el usuario admin no puede saltarse el gate desde el navegador. `claim` y el tick revalidan en cada llamada `pg_cron`, `pg_net` y Vault, no solo el booleano guardado.

La entrega es at-least-once, no exactly-once: si Telegram acepta un mensaje y se pierde la confirmación de base de datos, una recuperación podría reenviarlo. La deduplicación evita duplicados al crear eventos; no puede eliminar esa ventana externa de confirmación.

Apagar el toggle impide nuevos claims; no cancela una llamada que ya reclamó un lote ni una petición pg_net que ya quedó encolada. Marcar el worker como no listo también apaga el toggle, pero una petición en curso puede terminar.

## Enlaces de administración por entorno

El worker no debe construir enlaces de pedidos con un dominio fijo. La URL de administración se configura por despliegue mediante `SIREVYA_ADMIN_URL`, con el valor HTTPS exacto terminado en `/admin.html` del mismo entorno. Si falta o no supera la validación, las notificaciones siguen enviándose, pero se omite el botón **Abrir pedido**. Esto evita que un worker Sandbox redirija al panel de Producción. No usar redirecciones, query strings ni credenciales en esta variable.

Ejemplo de forma (sustituir por el dominio real aprobado del entorno): `https://<dominio-del-entorno>/admin.html`. La configuración de Producción debe verificarse por separado; no se modifica ni se despliega desde este cambio.

## Configuración aislada de Vault por entorno

La migración base genera únicamente el secreto aleatorio `sirevya_telegram_dispatch_secret`. No crea `sirevya_telegram_project_url`: una URL fija dentro de una migración compartida podría dirigir Sandbox a Producción.

Antes de aplicar la migración del scheduler, un operador debe provisionar en el Vault del proyecto destino el secreto `sirevya_telegram_project_url` con la URL exacta de ese mismo proyecto. No reutilizar el valor de otro entorno, no guardar la URL de proyecto en el repositorio y no imprimir secretos en logs. El worker compara este valor con `SUPABASE_URL` y rechaza el despacho si no coinciden.

Para Sandbox, el valor debe ser `https://xfrxvpzmderenmudegqt.supabase.co`; para Producción, el valor sería distinto y requiere su propio procedimiento de release aprobado. Esta guía no autoriza cambios en Producción. No habilitar `enabled` ni marcar `dispatcher_ready` hasta completar la validación independiente del worker y de sus secretos Edge.

## Scheduler elegido y alternativa

La lectura de solo metadatos del proyecto (`hnlbbtnfmbnbkcgegufa`) confirmó `pg_cron` 1.6.4 y Vault 0.3.1 instalados. `pg_net` 0.20.4 está disponible pero no instalado. La migración candidata registra la extensión con `CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions`; sus funciones y la cola usan el namespace `net`. Verifica que el cron job y ambos secretos Vault existan antes de permitir activar el toggle. `scheduler_ready` se vuelve a comprobar en cada claim/tick para detener procesamiento si después se pierde el cron job, la extensión o los secretos.

`pg_net` no es la única posibilidad. Supabase también ofrece la extensión `http` (versión 1.6 disponible en el catálogo del proyecto, no instalada). Se puede invocar Edge desde `pg_cron` con `http_request` y un timeout corto, pero la llamada es síncrona: el job mantiene una conexión hasta recibir respuesta y los timeouts elevan un error SQL. No se eligió como ruta predeterminada porque `pg_net` es el patrón asíncrono documentado para invocar Edge Functions y evita retener la conexión cron durante todo el despacho. Usar `http` también requeriría instalar una extensión y pasar una validación de respaldo; no elimina ese gate.

La ruta candidata mantiene el secreto del dispatcher en Vault y nunca envía el service-role key dentro del header de `pg_net`. La petición pendiente se guarda temporalmente en `net.http_request_queue`; la migración revoca a `PUBLIC`, `anon` y `authenticated` el `USAGE` de schema `net`, las tablas/secuencias y el `EXECUTE` de todas las funciones del schema. Un usuario con login privilegiado directo a la base sigue pudiendo inspeccionar datos mientras están en cola; por ello el header contiene únicamente un secreto aleatorio y limitado a disparar el dispatcher. El payload no contiene PII.

## Gate de producción y secuencia

Antes de aplicar DDL o desplegar Edge en producción se requiere un respaldo restaurable validado y un entorno de validación aislado compatible con la restricción del proyecto. Esta condición aún no se ha satisfecho; por tanto, esta guía no autoriza ni implica aplicar cambios.

Cuando ese gate esté verificado, la secuencia prevista es:

1. Revisar en el proyecto real el esquema/extensiones, permisos y contratos de columnas inmediatamente antes de aplicar. No sustituir ni editar la función `wompi-webhook`.
2. Aplicar primero `20261109055000_telegram_notification_outbox.sql` y luego `20261109055100_telegram_notification_scheduler.sql` mediante el flujo de migración aprobado. La segunda instala `pg_net` si falta y programa un tick por minuto; el ajuste queda desactivado inicialmente.
3. El repositorio no versiona `supabase/config.toml`; no confíes en el comentario de `index.ts` para configurar JWT. Solo después de superar el gate, CLI v3 debe desplegar esta función individual con verificación JWT desactivada; `--no-verify-jwt` es obligatorio porque el scheduler autentica mediante el secreto server-to-server que el handler compara con Vault:
   ```sh
   export SUPABASE_PROJECT_REF="<project-ref-del-proyecto>"
   supabase functions deploy telegram-dispatch --no-verify-jwt --remote="$SUPABASE_PROJECT_REF" --yes
   ```
   No uses un `functions deploy` genérico ni despliegues otra función con esta opción. El gateway dejará invocar el endpoint sin JWT, así que el handler debe rechazar secreto ausente/incorrecto antes de cualquier RPC; las regresiones del worker cubren esa guarda. Mantén `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` solo en secretos Edge. Nunca copies secretos a Git, SQL de la migración, HTML ni logs.
   El worker exige el body exacto `{ action: "dispatch", lock_token: "<uuid>" }` y compara la URL de Vault con `SUPABASE_URL` antes de reclamar. Tras procesar el lote intenta liberar el lock global usando ese UUID; si cae o falla, el lease vence por sí solo. No reemplazar el token de dispatch por la service-role key.
4. Consultar estado como admin. `scheduler_ready` comprueba cron, pg_net y Vault. Confirmar por herramientas de despliegue que `telegram-dispatch` está `ACTIVE` en el SHA esperado, `verify_jwt=false`, y que reutiliza los secretos Telegram ya probados en el proyecto. Solo después, mediante el canal de release con `service_role`, ejecutar `set_sirevya_telegram_dispatcher_ready(true)`. El procedimiento no debe imprimir ni exportar valores secretos. Este booleano es una atestación operativa de release, no un health-check continuo del Edge Function; el RPC no verifica por sí solo SHA, configuración ni secretos del worker. Si se pausa/retira el worker o se rotan sus secretos, el release operator debe borrar la marca con `set_sirevya_telegram_dispatcher_ready(false)`, que apaga además el toggle. Sin el marcador, o si `scheduler_ready` deja de ser cierto, admin, cron y claim bloquean activación/envío.
5. Activar solo después del marcador y de la revisión del estado como admin. Si se desactiva, puede completarse el lote ya reclamado; comprobar que nuevas solicitudes cron cesan. Validar eventos con mecanismo sintético autorizado; no crear pedidos, pagos ni movimientos de inventario reales. La suite incluida crea una base PostgreSQL desechable con mocks que no hacen red y revierte los datos de negocio de prueba.

## Pruebas locales disponibles

Ejecutar `tests/run_telegram_outbox_local.sh` en un entorno Linux con PostgreSQL local y `sudo`. Crea una base efímera, instala temporalmente mocks SQL de `pg_cron`/`pg_net`, aplica cada migración dos veces, verifica eventos, privacidad, grants/RLS, token stale, lote/lease, gate de readiness, reintentos, dead-letter, ACL de esquema/funciones net y llamada scheduler mock; no contacta Supabase, Telegram ni otros destinos de red. El script elimina la base y los archivos de extensión falsos al terminar.
La cobertura actual añade: bloqueo de URL Supabase equivocada antes del claim, exclusión de ticks solapados, rechazo de token de lock antiguo, recuperación por vencimiento y parseo seguro de números inválidos. Los mocks no validan la instalación real de `pg_net` ni una ejecución Edge de producción.

También ejecutar `node tests/telegram_dispatch_deploy_config_regression.mjs`, `node tests/telegram_dispatch_worker_regression.mjs`, `node tests/telegram_admin_ui_regression.mjs`, `node tests/telegram_test_edge_regression.mjs` y `node scripts/validate.mjs` antes de revisión/publicación.

## Referencias oficiales

- Supabase, despliegue de Edge Functions: https://supabase.com/docs/guides/functions/deploy
- Supabase CLI, `functions deploy` flags: https://supabase.com/docs/reference/cli/supabase-functions-deploy
- Supabase, pg_net: https://supabase.com/docs/guides/database/extensions/pg_net
- Supabase, scheduled Edge Functions: https://supabase.com/docs/guides/functions/schedule-functions
- Supabase, extensión http: https://supabase.com/docs/guides/database/extensions/http
- pgsql-http upstream: https://github.com/pramsey/pgsql-http
