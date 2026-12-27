# Avisos del navegador para el administrador

## Avisos locales actuales

El panel incluye un botón opt-in para avisos locales. Solo una cuenta administrativa autorizada puede activarlos y Chrome solicita permiso tras ese clic explícito. Desactivar el botón detiene el sondeo y retira la preferencia local. No se envían mensajes ni se altera la integración de Telegram.

Con el permiso concedido y la página del administrador abierta, se consultan cada 60 segundos como máximo 20 pedidos contraentrega y 20 pagos Wompi, usando RPC administrativas paginadas. Cada ciclo vuelve a validar la autorización. No se llama a `cargarPedidos()` ni se descarga el historial completo; los avisos no modifican pedidos, inventario o pagos. Si la consulta falla, se muestra un error y no se interpreta como una lista vacía.

La notificación y la deduplicación usan únicamente el origen (Wompi o contraentrega) y un identificador corto. En `localStorage` se guardan solo la preferencia y hashes SHA-256 de los identificadores, hasta 100 deduplicados; no se guardan nombres, teléfonos, direcciones, correos ni respuestas completas de RPC. Estas claves son `sirevya-admin-notification-enabled-v1` y `sirevya-admin-notification-dedupe-v1`.

Es una función **best-effort**, no un canal garantizado: la página debe permanecer abierta y autorizada. Cada consulta solo revisa las primeras 20 filas por fuente; una ráfaga mayor entre sondeos puede superar lo que este mecanismo detecta. Con Chrome cerrado, no llega una notificación local. Si el navegador no concede permisos o no dispone de `crypto.subtle`, el aviso se desactiva o falla de forma cerrada.

## Push: código preparado localmente, no disponible en el sitio

El service worker contiene handlers para Push que solo muestran un aviso genérico y abren `/admin.html`. El código local puede iniciar el consentimiento y crear una suscripción con `pushManager.subscribe` únicamente tras una acción explícita del administrador, autorización y una respuesta de configuración válida de la Edge Function. En el estado actual de esta rama, el gate `ADMIN_PUSH_ENABLED` está apagado/no configurado, no hay claves VAPID ni suscripciones reales y la migración `20261227025833_20261225011000_admin_push_subscriptions_encrypted.sql`, la migración `20261225013000_admin_push_dispatch.sql.local-only` y las Edge Functions siguen siendo cambios locales no desplegados.

Para disponibilidad real todavía se requieren publicar/aplicar con autorización, HTTPS y registro correcto del service worker, secretos VAPID y de cifrado, scheduler para invocar el dispatcher y pruebas de entrega. El código local conserva la revocación y el control de expiración, pero no se configuró un scheduler ni se hicieron pruebas contra un push service. Por tanto, **Push no está disponible para administradores en el sitio actual**. La entrega con Chrome cerrado dependería además del navegador, el sistema operativo y el servicio Push; no se garantiza.

## Validación

Las regresiones locales cubren el opt-in, la desactivación, la deduplicación, la autorización, los límites de consulta, el resumen sin datos personales, el manejo de errores y el contrato inactivo de Push. No son pruebas de entrega real en Chrome, Push real, RPC remotas ni cambios en Production/Sandbox.
