# Secretos pendientes: Sandbox de Sirevya

Esta guía solo se refiere al proyecto Supabase Sandbox `xfrxvpzmderenmudegqt`. No configura ni autoriza cambios en Producción. No registrar valores en Git, tickets, logs ni chat.

## Recuperación excepcional Wompi

Secreto requerido por Edge Function `admin-wompi-exceptional-recovery-sandbox`:

- `WOMPI_PRIVATE_KEY_TEST`: el nombre está presente en Edge Function Secrets del proyecto Sandbox `xfrxvpzmderenmudegqt` (confirmado visualmente el 29-11-2026). También están presentes `WOMPI_INTEGRITY_SECRET_TEST` y `WOMPI_EVENT_SECRET_TEST`. No se leyeron valores; por ello no se verificó el prefijo del valor, que la función valida en servidor antes de usarlo. Los nombres sin sufijo `TEST` también existen en ambos proyectos y no deben confundirse con las credenciales de prueba.

No volver a crear, reemplazar ni rotar el secreto si el valor existente está vigente. El valor no se leyó. La función solo debe usarlo en servidor para `GET https://sandbox.wompi.co/v1/transactions/{transaction_id}` y valida que tenga prefijo `prv_test_`; no debe sustituirse por una llave `prv_prod_`.

La verificación visual de nombres se realizó en el Dashboard cuyo project ID es `xfrxvpzmderenmudegqt`; Production es `hnlbbtnfmbnbkcgegufa`. La etiqueta `main PRODUCTION` identifica la rama y no sustituye la comprobación del project ID. El 29-11-2026 se desplegó en Sandbox `admin-wompi-transaction-read-sandbox` v1 con `verify_jwt=true`: origen y proyecto fijados, comprobación de `is_store_admin()`, petición GET únicamente a Wompi Sandbox y respuesta sanitizada; no invoca recuperación ni escribe datos. La consulta real sigue pendiente porque esta sesión no dispone de un JWT de administrador de tienda invocable desde el origen permitido. No se leyó ni mostró el valor de la llave. El pedido `SBX-3086EB92C2A246DCAB8FB4058717DA11` permanece sin recuperar y no se ejecutó acción de recuperación.

## Telegram (PR #141)

Secretos/valores requeridos por Sandbox:

- Vault `sirevya_telegram_dispatch_secret`: lo genera automáticamente la migración base `20261109055000_telegram_notification_outbox.sql`; no inventar ni copiar manualmente.
- Vault `sirevya_telegram_project_url`: valor específico `https://xfrxvpzmderenmudegqt.supabase.co`; introducirlo en el Vault de Sandbox **antes** de aplicar la migración scheduler `20261109055100_telegram_notification_scheduler.sql`.
- Edge secret `TELEGRAM_BOT_TOKEN`: credencial del bot de pruebas elegida por el responsable.
- Edge secret `TELEGRAM_CHAT_ID`: identificador del chat de pruebas.
- Edge secret `SIREVYA_ADMIN_URL`: URL HTTPS exacta del panel administrativo Sandbox, finalizada en `/admin.html`. No se ha verificado un dominio admin separado; omitirlo hace que el worker no agregue el enlace de administración.

Los nombres/campos previos se documentan; los valores privados del bot/chat deben obtenerse del responsable. No activar `enabled` o `dispatcher_ready` hasta aplicar las migraciones, desplegar/validar `telegram-dispatch` en Sandbox y confirmar el endpoint admin correspondiente.
