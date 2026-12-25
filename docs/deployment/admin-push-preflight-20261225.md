# Preflight local de Web Push para Sirevya

## Estado

El código local prepara consentimiento explícito en el panel, cifrado de suscripciones, detección por trigger, outbox y dispatcher. Push permanece apagado. No se generaron claves VAPID, no se pidieron permisos del navegador, no se guardaron suscripciones y ninguna migración o Edge Function se desplegó o aplicó.

`sw.js` ya maneja un evento `push` y muestra un aviso genérico. El dispatcher devuelve antes de reclamar la outbox salvo que `ADMIN_PUSH_ENABLED=true` y estén presentes sus credenciales del servidor. No existe un scheduler configurado, así que la outbox no se enviaría automáticamente aunque se desplegara el código.

## Alta y protección

El control Push aparece en Admin → Pedidos. Al pulsarlo, primero consulta una configuración pública en la Edge Function. Solo después de confirmar que VAPID está configurado solicita el permiso del navegador. La suscripción se envía al servidor sobre HTTPS y la Edge Function verifica JWT y `is_store_admin()`.

La tabla vive en el esquema `private`, con RLS y sin grants a `anon` ni `authenticated`. El endpoint y las llaves `p256dh`/`auth` se cifran con AES-GCM antes de almacenarse. El dispatcher recibe datos descifrados únicamente en memoria y vuelve a comprobar que la cuenta guardada aún sea administradora antes de enviar. Revocar Push borra la suscripción registrada y desuscribe el navegador.

## Detección y no duplicación con Telegram

La migración coloca triggers `AFTER INSERT` en `public.web_orders` y `public.orders` solo si esas relaciones existen. El trigger solo reconoce `web_orders` con método COD/contraentrega y `orders` con `payment_method='wompi'`. Lee `id` y `payment_method` mediante `to_jsonb(NEW)`; no inventa columnas ni cambia filas, pagos o inventario.

La captura de Push es best-effort: errores de lectura de Telegram o escritura del outbox generan un `WARNING` con SQLSTATE y no revierten la creación del pedido.

El payload Push contiene únicamente `{"type":"sirevya-admin-order"}`. El ID del pedido no se incluye. La clave interna usa un hash para deduplicación. Antes de crear Push, el trigger revisa el `dedupe_key` real de Telegram (`web-order:<id>:created` o `order:<id>:created`). Los triggers Push empiezan por `zz_` para ejecutarse después de los triggers Telegram existentes. Si Telegram ya creó el aviso y su estado está `pending`, `processing` o `sent`, Push no genera un segundo aviso para ese pedido. Si Telegram está apagado y no encoló el evento, Push puede encolarlo.

Push solo observa inserciones nuevas. No rellena eventos históricos ni supervisa cambios de estado. Si el outbox Telegram no existe en el entorno, esa supresión cruzada no se puede aplicar; la migración actual contempla las relaciones en la rama pero esta condición debe verificarse en el entorno antes de activar.

Los avisos locales del administrador mantienen su opción existente. Mientras haya una suscripción Push en ese navegador, el controlador local deja de consultar pedidos para evitar duplicar las alertas locales.

## Despacho, reintentos y entrega

El outbox es durable y único por suscripción/evento. El dispatcher Edge reclama con `SKIP LOCKED`, aplica leases y hasta ocho intentos. Respuestas 429/408 y errores 5xx pueden reintentarse con backoff; endpoints 404/410 se revocan. El mismo `Topic` y el `tag` del Service Worker reducen notificaciones repetidas.

La expiración de 24 horas limita el claim/despacho, pero la migración actual no elimina físicamente filas expiradas o aceptadas. Antes de activar con volumen sostenido, falta acordar e implementar una purga/retención autorizada; no hay scheduler configurado.

Un 2xx confirma que el servicio Push aceptó el evento. No confirma que el dispositivo lo recibió. La entrega con pestaña cerrada depende de la suscripción y el push service. La entrega con Chrome completamente cerrado depende además del navegador, el sistema operativo y su configuración; no se promete.

## Secretos futuros

Para activar se necesitarían secretos del servidor: `ADMIN_PUSH_ENABLED`, `ADMIN_PUSH_WORKER_TOKEN`, `ADMIN_PUSH_VAPID_PUBLIC_KEY`, `ADMIN_PUSH_VAPID_PRIVATE_KEY`, `ADMIN_PUSH_VAPID_SUBJECT`, `ADMIN_PUSH_DATA_ENCRYPTION_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`. La clave privada VAPID y la clave AES no deben incluirse en el repositorio ni en el cliente.

No se configuró una tarea programada ni un webhook para invocar `admin-push-dispatcher`. Antes de activarla se requiere validar costos/cuotas del entorno, probar migraciones en una base local aislada y escoger un mecanismo confiable de ejecución. La función no usa `pg_net` como cola.

## Pruebas locales ejecutadas

`tests/admin_push_dispatch_core_regression.mjs` pasó con banderas apagadas, aceptación, endpoints caducados y backoff con datos sintéticos. `tests/admin_notifications_push_coexistence_regression.mjs` pasó comprobando que Push evita el sondeo de pedidos y que el aviso local conserva su comportamiento cuando Push no existe. `tests/whatsapp_ai_handoff_push_contract_regression.mjs` pasó en permisos, payload genérico, captura best-effort, detección y separación de Telegram. También pasó la regresión SQL scratch de permisos/RLS, suscripción cifrada, outbox y dedupe Telegram en PostgreSQL local 16.16.

Estas pruebas no registran dispositivos ni llaman servicios Push, Telegram, WhatsApp o Supabase. El navegador completamente cerrado, los permisos y la entrega en un push service real requieren una prueba futura autorizada.
