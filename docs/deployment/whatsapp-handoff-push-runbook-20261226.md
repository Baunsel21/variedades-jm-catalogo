# WhatsApp handoff Push — runbook de preparación

## Alcance

El aviso Push de handoff usa una tabla, RPCs y Edge Function separadas de la outbox/dispatcher de pedidos:

- Migración: `supabase/migrations/20261227025915_20261226140000_whatsapp_ai_handoff_admin_push.sql`.
- Edge Function: `whatsapp-handoff-push-dispatcher`.
- Service worker: `sw.js`, que muestra únicamente un aviso genérico y abre `/admin.html`.
- Suscripciones: reutiliza las suscripciones cifradas de administradores ya registradas en `private.admin_push_subscriptions`; no modifica esa tabla ni la outbox de pedidos.

El payload enviado al navegador contiene exclusivamente `{"type":"sirevya-whatsapp-handoff"}`. No lleva teléfono, texto, nombre, inbox_id, dirección, producto ni contenido multimedia.

## Precondiciones

No ejecutar hasta reconciliar el historial de migraciones por entorno y validar el paquete en PostgreSQL 17 scratch. La migración falla de forma cerrada si no existen la tabla de handoff, las suscripciones Push, `subscription_generation` o `public.is_store_admin()`.

Variables requeridas por el dispatcher:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ADMIN_PUSH_ENABLED` (debe permanecer `false` durante preparación)
- `ADMIN_PUSH_WORKER_TOKEN`
- `ADMIN_PUSH_VAPID_PUBLIC_KEY`
- `ADMIN_PUSH_VAPID_PRIVATE_KEY`
- `ADMIN_PUSH_VAPID_SUBJECT` (formato `mailto:...`)
- `ADMIN_PUSH_DATA_ENCRYPTION_KEY`

No generar ni cambiar estos secretos desde este runbook. No activar Push hasta que el administrador haya dado permiso desde el navegador.

## Orden de despliegue, cuando se autorice

1. Reconciliar y probar la migración en scratch; comprobar que la migración está alineada con el historial real del proyecto destino.
2. Aplicar únicamente la migración reconciliada después de que estén disponibles la tabla de suscripciones cifradas y la columna `subscription_generation`.
3. Desplegar `whatsapp-handoff-push-dispatcher` con la verificación JWT de plataforma desactivada únicamente si se conserva la autenticación Bearer interna por `ADMIN_PUSH_WORKER_TOKEN`; no exponer el endpoint a clientes.
4. Mantener `ADMIN_PUSH_ENABLED=false` hasta validar una suscripción de administrador de prueba y la notificación genérica en un dispositivo controlado.
5. Configurar un scheduler autenticado que invoque el endpoint. No existe un scheduler desplegado en esta rama; no afirmar que la cola se despacha automáticamente.
6. Activar Push solo tras consentimiento explícito del administrador y prueba de entrega. La respuesta del servicio Push significa aceptación por el servicio, no confirmación de que el dispositivo mostró la notificación.

## Seguridad y recuperación

- Un handoff nuevo crea eventos solo para suscripciones activas y no revocadas.
- El dispatcher valida el token interno, el flag, el sobre cifrado, el administrador actual y la generación de suscripción.
- Los leases tienen fencing UUID. Un resultado ambiguo del proveedor se pone en cuarentena; un lease vencido no se reenvía automáticamente para evitar duplicados.
- Los eventos vencen a las 24 horas y la purga es acotada.
- Los fallos de captura Push no revierten la creación del handoff.
- La cola de handoff sigue disponible en el administrador aunque Push esté apagado o no haya suscripciones.
- No se revocan suscripciones compartidas ni se cambia la entrega de notificaciones de pedidos.

## Validación local

El workflow manual `.github/workflows/whatsapp-push-local-regressions.yml` incluye:
- regresión estática del contrato de handoff/Push;
- PostgreSQL 17 scratch aislado para la migración nueva;
- comprobaciones de autorización de administrador, payload genérico, fencing, retry/quarantine, lease vencido y purga.

No se ejecutó este workflow durante esta etapa. No se aplicó la migración en Producción o Sandbox y no se enviaron notificaciones reales.


## Estado verificado — 27-dic-2026

La migración de suscripciones cifradas, la migración de handoff Push y la Edge Function whatsapp-handoff-push-dispatcher ya están desplegadas en Producción y Sandbox. La función responde 401 sin el token Bearer interno. ADMIN_PUSH_ENABLED permanece en false en Vault de Producción; no hay suscripciones ni eventos Push pendientes. Los nombres de claves VAPID existen en Vault de Producción, pero no se verificó que estén cargadas como secretos del runtime Edge. Sandbox no tiene estos secretos en Vault.

No hay jobs pg_cron de Push/WhatsApp en ninguno de los proyectos. Por tanto, la cola no se despacha automáticamente. El orden de despliegue anterior queda como historial; no volver a aplicar la migración. La activación sigue bloqueada hasta validar runtime Edge, scheduler, opt-in de administrador y entrega en un dispositivo de prueba. No se ha enviado ninguna notificación real.
