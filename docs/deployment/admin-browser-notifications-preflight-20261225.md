# Notificaciones del navegador para el administrador

`admin-notifications.js` contiene una base local, admin-only y best-effort. No se carga en el catálogo y no solicita permiso al cliente. El permiso solo se solicita si el administrador invoca explícitamente `requestAdminNotificationPermission()` desde una acción visible.

La deduplicación usa únicamente una clave local de evento (`sirevya-admin-notification-dedupe-v1`) y conserva como máximo los últimos 100 identificadores. No almacena nombres, teléfonos, direcciones, correos ni payloads de pedidos. `showAdminLocalNotification({id,title,body})` no muestra dos veces el mismo `id`.

Limitaciones actuales:

- es una base local para una sesión/navegador autorizado;
- no sustituye Push API ni VAPID;
- no garantiza entrega con navegador cerrado;
- no consulta pedidos ni modifica `cargarPedidos()`;
- requiere integración explícita en el panel después de validar el flujo de autenticación.

Para Push real se necesitarían HTTPS, registro de Service Worker, suscripción por dispositivo, VAPID en secretos externos, tabla de suscripciones con RLS y un dispatcher. No se activa aquí para evitar introducir persistencia, credenciales o tráfico adicional sin autorización.
