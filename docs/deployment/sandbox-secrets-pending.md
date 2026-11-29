# Secretos pendientes: Sandbox de Sirevya

Esta guía solo se refiere al proyecto Supabase Sandbox `xfrxvpzmderenmudegqt`. No configura ni autoriza cambios en Producción. No registrar valores en Git, tickets, logs ni chat.

## Recuperación excepcional Wompi

Secreto requerido por Edge Function `admin-wompi-exceptional-recovery-sandbox`:

- `WOMPI_PRIVATE_KEY_TEST`: el nombre está presente en Edge Function Secrets del proyecto Sandbox `xfrxvpzmderenmudegqt` (confirmado visualmente el 29-11-2026). También están presentes `WOMPI_INTEGRITY_SECRET_TEST` y `WOMPI_EVENT_SECRET_TEST`. No se leyeron valores; por ello no se verificó el prefijo del valor, que la función valida en servidor antes de usarlo. Los nombres sin sufijo `TEST` también existen en ambos proyectos y no deben confundirse con las credenciales de prueba.

Configurarla en Supabase Dashboard → proyecto `xfrxvpzmderenmudegqt` → Edge Functions → Secrets (o configuración de secretos del proyecto Edge). No pegar ni guardar su valor en este repositorio. La Function solo la usa en servidor para `GET https://sandbox.wompi.co/v1/transactions/{transaction_id}` y no debe sustituirse por una llave `prv_prod_`.

La verificación de solo lectura de nombres se realizó en la URL del Dashboard cuyo project ID es `xfrxvpzmderenmudegqt`; Production es `hnlbbtnfmbnbkcgegufa`. La etiqueta visual `main PRODUCTION` es el nombre/etiqueta de la rama y no sustituye la comprobación del project ID. Las funciones temporales de consulta disponibles están cerradas (`410`); la función excepcional activa consulta Wompi y luego invoca la RPC de recuperación en la misma petición. Por eso no se invocó: aún no hay una ruta activa que permita verificar una transacción sin riesgo de modificar el pedido. El pedido `SBX-3086EB92C2A246DCAB8FB4058717DA11` permanece sin recuperar.

## Telegram (PR #141)

Secretos/valores requeridos por Sandbox:

- Vault `sirevya_telegram_dispatch_secret`: lo genera automáticamente la migración base `20261109055000_telegram_notification_outbox.sql`; no inventar ni copiar manualmente.
- Vault `sirevya_telegram_project_url`: valor específico `https://xfrxvpzmderenmudegqt.supabase.co`; introducirlo en el Vault de Sandbox **antes** de aplicar la migración scheduler `20261109055100_telegram_notification_scheduler.sql`.
- Edge secret `TELEGRAM_BOT_TOKEN`: credencial del bot de pruebas elegida por el responsable.
- Edge secret `TELEGRAM_CHAT_ID`: identificador del chat de pruebas.
- Edge secret `SIREVYA_ADMIN_URL`: URL HTTPS exacta del panel administrativo Sandbox, finalizada en `/admin.html`. No se ha verificado un dominio admin separado; omitirlo hace que el worker no agregue el enlace de administración.

Los nombres/campos previos se documentan; los valores privados del bot/chat deben obtenerse del responsable. No activar `enabled` o `dispatcher_ready` hasta aplicar las migraciones, desplegar/validar `telegram-dispatch` en Sandbox y confirmar el endpoint admin correspondiente.
