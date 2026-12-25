# Avisos del navegador para el administrador

## Avisos locales actuales

El panel incluye un botón opt-in para avisos locales. Solo una cuenta administrativa autorizada puede activarlos y Chrome solicita permiso tras ese clic explícito. Desactivar el botón detiene el sondeo y retira la preferencia local. No se envían mensajes ni se altera la integración de Telegram.

Con el permiso concedido y la página del administrador abierta, se consultan cada 60 segundos como máximo 20 pedidos contraentrega y 20 pagos Wompi, usando RPC administrativas paginadas. Cada ciclo vuelve a validar la autorización. No se llama a `cargarPedidos()` ni se descarga el historial completo; los avisos no modifican pedidos, inventario o pagos. Si la consulta falla, se muestra un error y no se interpreta como una lista vacía.

La notificación y la deduplicación usan únicamente el origen (Wompi o contraentrega) y un identificador corto. En `localStorage` se guardan solo la preferencia y hashes SHA-256 de los identificadores, hasta 100 deduplicados; no se guardan nombres, teléfonos, direcciones, correos ni respuestas completas de RPC. Estas claves son `sirevya-admin-notification-enabled-v1` y `sirevya-admin-notification-dedupe-v1`.

Es una función **best-effort**, no un canal garantizado: la página debe permanecer abierta y autorizada. Cada consulta solo revisa las primeras 20 filas por fuente; una ráfaga mayor entre sondeos puede superar lo que este mecanismo detecta. Con Chrome cerrado, no llega una notificación local. Si el navegador no concede permisos o no dispone de `crypto.subtle`, el aviso se desactiva o falla de forma cerrada.

## Push: solo preparación, no activo

El service worker contiene handlers para un futuro Push que solo mostrarían un aviso genérico y abrirían `/admin.html`. El código no crea una suscripción con `pushManager.subscribe`, no solicita permiso para Push y no envía eventos. La migración `20261225011000_admin_push_subscriptions_encrypted.sql` propone una tabla privada para suscripciones cifradas, pero permanece local y sin ejecutar.

Para Push real todavía se necesitarían HTTPS y el registro correcto del service worker, consentimiento y suscripción por dispositivo, llaves VAPID guardadas fuera del repositorio, una Edge Function/dispatcher autenticado, control de expiración/revocación y pruebas de entrega. Nada de esto está configurado. Por tanto, **Push no funciona actualmente**, en particular con Chrome cerrado.

## Validación

Las regresiones locales cubren el opt-in, la desactivación, la deduplicación, la autorización, los límites de consulta, el resumen sin datos personales, el manejo de errores y el contrato inactivo de Push. No son pruebas de entrega real en Chrome, Push real, RPC remotas ni cambios en Production/Sandbox.
