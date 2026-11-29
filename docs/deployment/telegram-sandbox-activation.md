# Activación de notificaciones Telegram en Sandbox (`xfrxvpzmderenmudegqt`)

Esta guía es un complemento operativo de `telegram-automatic-outbox-runbook.md`, aplicable **solo a Sandbox**. No autoriza ni describe cambios en Producción (`hnlbbtnfmbnbkcgegufa`). Ningún paso se ha ejecutado: cada uno requiere una autorización explícita del responsable. La guía no contiene ni debe contener valores secretos.

## Estado verificado (lectura de catálogo y nombres de secretos, 29-11-2026)

| Elemento | Estado en Sandbox |
| --- | --- |
| `pg_cron` | instalado (1.6.4) |
| `pg_net` | instalado (0.20.4) |
| `supabase_vault` | instalado (0.3.2) |
| `http` | no instalado (no es necesario) |
| `orders`, `web_orders`, `inventory_reservations`, `products` | existen |
| `inventory_movements` | **no existe**. La migración lo trata como opcional; la regresión `telegram_optional_inventory_movements_regression` lo cubre. |
| `sirevya_telegram_outbox`, `sirevya_telegram_notification_settings` | no existen |
| Vault `sirevya_telegram_dispatch_secret`, `sirevya_telegram_project_url` | ambos nombres ausentes en la consulta de solo lectura a `vault.decrypted_secrets` del proyecto Sandbox. El primero lo generará la migración base; el segundo debe provisionarse antes del scheduler. |
| Edge Function `telegram-dispatch` | no desplegada |
| Secretos Edge `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | ausentes en la lista de secretos del proyecto Sandbox `xfrxvpzmderenmudegqt`; ambos nombres sí aparecen en Production `hnlbbtnfmbnbkcgegufa` (actualizados el 8 de noviembre). El usuario informa que se configuraron y probaron previamente. No copiar, recrear ni rotar desde Production; el worker Sandbox no puede acceder a secretos de otro proyecto. |
| Secretos Edge Wompi `WOMPI_PRIVATE_KEY_TEST`, `WOMPI_INTEGRITY_SECRET_TEST`, `WOMPI_EVENT_SECRET_TEST` | los tres nombres están presentes en Sandbox. No son credenciales Telegram ni sustituyen los secretos de Telegram. |
| Secreto Edge `SIREVYA_ADMIN_URL` | no hay evidencia histórica; opcional: si falta, se omite el enlace al pedido. |

## Contrato migración ↔ worker (comprobado)

- El worker (`supabase/functions/telegram-dispatch/core.mjs`) lee solo `SUPABASE_URL`, `SUPABASE_SECRET_KEY`/`SUPABASE_SECRET_KEYS` o `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` y `SIREVYA_ADMIN_URL` (opcional; si falta, se omite el botón **Abrir pedido**).
- `20261109055100_telegram_notification_scheduler.sql` falla de forma segura (`Telegram dispatch Vault secrets are missing; no schedule was created`) si no existen los dos secretos Vault, y no crea el cron. Por tanto, `sirevya_telegram_project_url` debe existir **antes** de aplicar el scheduler.
- El worker rechaza el despacho si la URL de Vault no coincide con su `SUPABASE_URL`, lo que impide que Sandbox apunte a Producción.

## Pasos exactos (cada uno con autorización)

1. **Copia de seguridad / punto de restauración de Sandbox** según el procedimiento habitual.
2. **Aplicar la migración base** `20261109055000_telegram_notification_outbox.sql` en Sandbox con el flujo de migraciones aprobado. Esto crea las tablas, los triggers observadores (no encolan nada mientras `enabled=false`, porque la función de encolado retorna sin insertar), las RPC y el secreto aleatorio `sirevya_telegram_dispatch_secret`. `enabled=false` y `dispatcher_ready=false` quedan como valores iniciales.
3. **Provisionar en el Vault de Sandbox** el secreto `sirevya_telegram_project_url` con el valor exacto `https://xfrxvpzmderenmudegqt.supabase.co` (por ejemplo, desde el editor SQL del panel con `vault.create_secret`). No imprimir ni copiar el valor del secreto de dispatch.
4. **Aplicar el scheduler** `20261109055100_telegram_notification_scheduler.sql`. Así se registra el tick por minuto, que no hace nada mientras `enabled=false`.
5. **Decidir sobre el payload profesional** `20261111010000_telegram_notifications_professional_payload.sql`. Este payload envía al chat el nombre, teléfono, dirección y productos (PII). Solo se aplica tras la revisión de privacidad y de destinatarios. Si no se aprueba, se omite.
6. **Secretos Edge Telegram:** la inspección de nombres confirmó que `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` no están en Edge Secrets de Sandbox, aunque sí aparecen en Production. No se pueden reutilizar directamente entre proyectos. No rotarlos ni duplicarlos en Production; para habilitar el worker Sandbox, el responsable debe provisionar en Sandbox las credenciales existentes desde su fuente segura original. `SIREVYA_ADMIN_URL` es opcional; configurarlo solo si se confirma la URL HTTPS exacta del panel admin Sandbox terminada en `/admin.html`. Nunca usar el panel de Producción.
7. **Desplegar solo `telegram-dispatch`** en Sandbox con `verify_jwt=false`, usando el comando del runbook principal con `SUPABASE_PROJECT_REF=xfrxvpzmderenmudegqt`. Antes, hay que comprobar con `supabase functions deploy --help` que la versión de la CLI acepta `--remote`. Los workflows del repositorio usan `--project-ref` con la CLI que tienen fijada.
8. **Verificar sin enviar**: confirmar que la función está `ACTIVE`, que `verify_jwt=false` y que el SHA es el esperado. Después, consultar el estado como admin: `scheduler_ready` debe ser `true`.
9. **Marcar el dispatcher como listo** con `set_sirevya_telegram_dispatcher_ready(true)`, ejecutado solo con `service_role` y por el canal de release.
10. **Activar el toggle** desde la consola admin. Como solo funciona en `https://sirevya.com.co`, hay que confirmar que esa consola apunta al proyecto Sandbox. Validar después con un evento sintético autorizado y comprobar `sirevya_telegram_outbox`: debe haber filas `sent` y ningún `last_error_code`.

## Reversión en Sandbox

`set_sirevya_telegram_dispatcher_ready(false)` también apaga el toggle; un lote que ya estaba en curso puede terminar. Si hace falta retirar el cron, hay que darlo de baja con `cron.unschedule` sobre el job `sirevya-telegram-dispatch`. Las tablas del outbox se conservan para auditoría.
