# Activación de notificaciones Telegram en Sandbox (`xfrxvpzmderenmudegqt`)

Esta guía es un complemento operativo de `telegram-automatic-outbox-runbook.md`, aplicable **solo a Sandbox**. No autoriza ni describe cambios en Producción (`hnlbbtnfmbnbkcgegufa`). El 29-11-2026 se aplicó en Sandbox la base outbox y una migración correctiva pequeña; los toggles siguen desactivados, no hay filas de outbox, cron ni worker, y Producción no se modificó. La guía no contiene ni debe contener valores secretos.


## Revalidación de estado (lectura de catálogo, 2026-11-30)

Comprobación adicional de solo lectura en Sandbox: `sirevya_telegram_notification_settings` mantiene `enabled=false` y `dispatcher_ready=false`; `sirevya_telegram_outbox` contiene 0 filas; existen ambos nombres de secreto Vault (`sirevya_telegram_dispatch_secret` y `sirevya_telegram_project_url`) sin leer ni exponer sus valores; no existe el cron `sirevya-telegram-dispatch`; no aparece una Edge Function `telegram-dispatch` desplegada. Los triggers de captura están instalados en `orders`, `web_orders`, `web_order_tracking`, `inventory_reservations` y `products`. Como el toggle sigue apagado, esta comprobación no generó ni envió notificaciones.

La existencia de los nombres Vault no demuestra que existan `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` en Edge Function Secrets: la última inspección visual documentada de esos dos nombres fue el 29-11-2026 y los encontró ausentes en Sandbox. Antes de cualquier activación, volver a verificar únicamente los nombres en Edge Function Secrets del proyecto Sandbox, sin mostrar ni copiar valores por chat.

## Estado verificado (lectura de catálogo y nombres de secretos, 29-11-2026)

| Elemento | Estado en Sandbox |
| --- | --- |
| `pg_cron` | instalado (1.6.4) |
| `pg_net` | instalado (0.20.4) |
| `supabase_vault` | instalado (0.3.2) |
| `http` | no instalado (no es necesario) |
| `orders`, `web_orders`, `inventory_reservations`, `products` | existen |
| `inventory_movements` | **no existe**. La migración lo trata como opcional; la regresión `telegram_optional_inventory_movements_regression` lo cubre. |
| `sirevya_telegram_outbox`, `sirevya_telegram_notification_settings` | existen en Sandbox; `enabled=false`, `dispatcher_ready=false`, outbox con 0 filas |
| Migraciones base/fix Telegram | aplicadas en Sandbox el 29-11-2026; helper verificado con `p_source_table` |
| Vault `sirevya_telegram_dispatch_secret` | existe; generado automáticamente por la migración base. Su valor no se consultó ni se registra. |
| Vault `sirevya_telegram_project_url` | configurado en Sandbox con `https://xfrxvpzmderenmudegqt.supabase.co`; coincidencia verificada mediante un booleano, sin mostrar el valor. |
| Edge Function `telegram-dispatch` | no desplegada |
| Cron `sirevya-telegram-dispatch` | no instalado |
| Secretos Edge `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | última comprobación visual del 29-11-2026: ausentes en Sandbox y presentes en Production. El worker Sandbox no puede leer secretos de otro proyecto; provisionar en Edge Function Secrets de Sandbox las credenciales existentes desde su fuente segura original, sin crear otro bot ni copiar desde Production. |
| Secretos Edge Wompi `WOMPI_PRIVATE_KEY_TEST`, `WOMPI_INTEGRITY_SECRET_TEST`, `WOMPI_EVENT_SECRET_TEST` | los tres nombres están presentes en Sandbox. No son credenciales Telegram ni sustituyen los secretos de Telegram. |
| Secreto Edge `SIREVYA_ADMIN_URL` | no hay evidencia histórica; opcional: si falta, se omite el enlace al pedido. |

## Contrato migración ↔ worker (comprobado)

- El worker (`supabase/functions/telegram-dispatch/core.mjs`) lee solo `SUPABASE_URL`, `SUPABASE_SECRET_KEY`/`SUPABASE_SECRET_KEYS` o `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` y `SIREVYA_ADMIN_URL` (opcional; si falta, se omite el botón **Abrir pedido**).
- `20261109055100_telegram_notification_scheduler.sql` falla de forma segura (`Telegram dispatch Vault secrets are missing; no schedule was created`) si no existen los dos secretos Vault, y no crea el cron. Por tanto, `sirevya_telegram_project_url` debe existir **antes** de aplicar el scheduler.
- El worker rechaza el despacho si la URL de Vault no coincide con su `SUPABASE_URL`, lo que impide que Sandbox apunte a Producción.

## Workdir exclusivo de Sandbox

La migración correctiva `20261129222307_sandbox_telegram_enqueue_source_table_fix_20261129.sql` está bajo `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/`, fuera del directorio estándar `supabase/migrations/`. El `config.toml` de ese workdir fija `project_id = "xfrxvpzmderenmudegqt"`; no moverla a la ruta estándar ni usar un `db push` desde la raíz.

`bash scripts/supabase-sandbox-migrations.sh --check` valida localmente el workdir sin conectarse a la base. La migración correctiva ya está aplicada en Sandbox y no debe ejecutarse otra vez por rutina. Una aplicación futura expresamente autorizada requiere que `SUPABASE_PROJECT_REF` y `SIREVYA_SANDBOX_MIGRATIONS_CONFIRM` sean exactamente `xfrxvpzmderenmudegqt`, y ejecutar el mismo script con `--apply`; el script fija además el destino remoto y el workdir a Sandbox. El historial remoto `supabase_migrations.schema_migrations` se conserva.

## Pasos exactos (cada uno con autorización)

1. **Copia de seguridad / punto de restauración de Sandbox** según el procedimiento habitual.
2. **Hecho en Sandbox:** se aplicaron `20261109055000_telegram_notification_outbox.sql` y `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129222307_sandbox_telegram_enqueue_source_table_fix_20261129.sql`. Se verificó que el helper usa `p_source_table`, que ambos toggles siguen `false`, que el outbox contiene 0 filas y que no se creó cron. La prueba aislada `run_telegram_outbox_local.sh` pasó tras incluir la migración correctiva.
3. **Hecho en Sandbox:** `sirevya_telegram_project_url` se creó en el Vault con `https://xfrxvpzmderenmudegqt.supabase.co`; se verificó la coincidencia exacta sin devolver el valor. El secreto dispatcher existente no se modificó ni se leyó.
4. **No aplicar todavía** el scheduler `20261109055100_telegram_notification_scheduler.sql`: faltan `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` en Edge Secrets de Sandbox, y el worker aún no está desplegado. El cron permanece ausente.
5. **Decidir sobre el payload profesional** `20261111010000_telegram_notifications_professional_payload.sql`. Este payload envía al chat el nombre, teléfono, dirección y productos (PII). Solo se aplica tras la revisión de privacidad y de destinatarios. Si no se aprueba, se omite.
6. **Secretos Edge Telegram (pendiente):** la última inspección de nombres confirmó que `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` no están en Edge Function Secrets de Sandbox, aunque sí aparecen en Production. En Supabase Dashboard, confirma primero el project ID `xfrxvpzmderenmudegqt`, abre **Edge Functions → Secrets** y agrega los dos nombres usando las credenciales existentes desde su fuente segura original. Si ya aparecen, déjalos intactos; no crees otro bot, no regeneres ni copies desde Production. Después verifica solo los nombres en el mismo proyecto, sin abrir los valores. `SIREVYA_ADMIN_URL` es opcional; configurarlo solo si se confirma la URL HTTPS exacta del panel admin Sandbox terminada en `/admin.html`. Nunca usar el panel de Producción.
7. **Desplegar solo `telegram-dispatch`** en Sandbox con `verify_jwt=false`, usando el comando del runbook principal con `SUPABASE_PROJECT_REF=xfrxvpzmderenmudegqt`. Antes, hay que comprobar con `supabase functions deploy --help` que la versión de la CLI acepta `--remote`. Los workflows del repositorio usan `--project-ref` con la CLI que tienen fijada.
8. **Verificar sin enviar**: confirmar que la función está `ACTIVE`, que `verify_jwt=false` y que el SHA es el esperado. Después, consultar el estado como admin: `scheduler_ready` debe ser `true`.
9. **Marcar el dispatcher como listo** con `set_sirevya_telegram_dispatcher_ready(true)`, ejecutado solo con `service_role` y por el canal de release.
10. **Activar el toggle** desde la consola admin. Como solo funciona en `https://sirevya.com.co`, hay que confirmar que esa consola apunta al proyecto Sandbox. Validar después con un evento sintético autorizado y comprobar `sirevya_telegram_outbox`: debe haber filas `sent` y ningún `last_error_code`.

## Reversión en Sandbox

`set_sirevya_telegram_dispatcher_ready(false)` también apaga el toggle; un lote que ya estaba en curso puede terminar. Si hace falta retirar el cron, hay que darlo de baja con `cron.unschedule` sobre el job `sirevya-telegram-dispatch`. Las tablas del outbox se conservan para auditoría.
