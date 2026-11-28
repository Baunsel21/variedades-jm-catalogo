# Wompi Sandbox: reconciliador de vencimientos

## Estado verificado

El proyecto Supabase Sandbox de Sirevya es `xfrxvpzmderenmudegqt`. La Edge Function `wompi-expiry-reconciler` está activa y su cron `wompi-expiry-reconciler-sandbox` la ejecuta cada minuto. Usa exclusivamente `WOMPI_PRIVATE_KEY_TEST`, la API `https://sandbox.wompi.co/v1` y el secreto de scheduler guardado en Vault.

El reconciliador procesa hasta 25 locks vencidos por ejecución. Para cada lock busca el último intento y protege los que no tienen `transaction_id`; solo consulta a Wompi cuando existe un ID asociado y el intento está marcado como ambiente `test` y moneda COP.

## Corrección de identidad requerida

Antes de resolver un intento, el reconciliador debe comprobar conjuntamente:

- El ID devuelto por Wompi coincide con el ID consultado.
- La referencia externa devuelta por Wompi coincide exactamente con `storefront_wompi_payment_attempts.wompi_reference`.
- Moneda COP e importe en centavos coinciden con el intento.
- El intento pertenece al ambiente `test`.
- La llamada se hace únicamente al endpoint Sandbox.

Una discrepancia debe dejar el intento sin resolver y sin liberar reserva. El cambio de código se versiona en `sandbox/functions/wompi-expiry-reconciler/index.ts` y se valida con `tests/wompi_expiry_reconciler_regression.mjs`.

## Despliegue

El workflow manual `Deploy Wompi expiry reconciler Sandbox` está limitado al proyecto `xfrxvpzmderenmudegqt` y a la rama `main`. Descarga de nuevo la función después del despliegue y compara el archivo remoto byte por byte con el commit desplegado.

Este reconciliador no debe copiarse a Producción ni adaptarse a llaves de producción como parte de esta corrección. Producción requiere diseño, revisión de datos y autorización independiente.

## Seguridad operativa

- No procesar intentos sin `transaction_id` por antigüedad solamente.
- No registrar secretos ni datos personales.
- No cambiar estados manualmente para limpiar pedidos antiguos.
- No habilitar pagos online en Producción para probar Sandbox.
- Los pedidos históricos ambiguos de Producción requieren revisión independiente en el panel de Wompi Producción.
