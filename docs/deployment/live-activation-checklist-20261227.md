# Sirevya — estado real y lista de activación externa (27-dic-2026)

Este documento es la referencia operativa actual para WhatsApp, Push y seguimiento. Los preflight históricos anteriores describen snapshots previos y no deben usarse como estado vigente.

## WhatsApp: estado comprobado

- Las seis Edge Functions están desplegadas y activas tanto en Producción como en Sandbox: whatsapp-ai-webhook, whatsapp-ai-worker, whatsapp-ai-dispatcher, whatsapp-ai-human-queue, whatsapp-handoff-push-dispatcher y admin-push-subscriptions.
- verify_jwt=false no significa que acepten peticiones anónimas. Se probaron endpoints sin credenciales en ambos proyectos: worker, dispatcher, cola humana, dispatcher Push y suscripciones administrativas devolvieron HTTP 401. El webhook también devolvió HTTP 401 ante un POST sin firma válida. No se escribió en tablas ni se envió nada a Meta.
- Los secretos de Vault de Producción incluyen las claves internas de worker/dispatcher y cifrado de WhatsApp. No aparecen allí WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID ni claves de proveedor IA. Sandbox no tiene secretos WhatsApp/Push en Vault.
- Importante: los secretos de Vault y las variables de entorno de Edge Functions son almacenes distintos. La consulta de Vault no demuestra qué variables están cargadas en el runtime Edge; el inventario de variables Edge no está disponible mediante las herramientas de solo lectura usadas en este cierre. Por tanto, no se declara configurado el runtime de Meta.
- No hay jobs pg_cron de WhatsApp o Push en ninguno de los dos proyectos. No se despachan automáticamente outbox, handoffs ni purgas.
- No se detectaron filas en inbox/outbox/handoff/recibos/opt-out ni mensajes enviados en esta validación. El canal sigue desconectado.

### Verificación adicional del 27-dic-2026 (solo lectura)

- Las ocho tablas `whatsapp_ai_*` (consent_events, conversations, human_handoff_queue, inbox, opt_outs, outbox, provider_status_receipts, sender_leases) existen en Producción y tienen 0 filas. No existe `whatsapp_messages`.
- Las 31 RPC `whatsapp_ai_*` de Producción tienen `md5(pg_get_functiondef)` idéntico a las construidas desde `supabase/migrations/*whatsapp*` en un PostgreSQL 17 local. Ninguna concede EXECUTE a anon o authenticated. Los 10 SQL y 2 scratch regressions pasan localmente; la suite scratch de handoff-push solo se ejecuta en runners GitHub.
- El código desplegado de `whatsapp-ai-webhook` (index.ts, `_shared/whatsapp-crypto.ts`, `whatsapp-ai/webhook-core.mjs`) es idéntico byte a byte al repositorio.
- `pg_cron` de Producción solo tiene liberar-reservas-inventario, sirevya-telegram-dispatch, sirevya-cron-history-retention y wompi-production-inbox-reconciler.
- Plantilla de scheduler lista pero NO aplicada: `docs/deployment/whatsapp-ai-scheduler-template-20261227.sql` (fuera de `supabase/migrations`, sintaxis validada en PG17 scratch). Requiere aprobación expresa para ejecutarse en Producción.
- Corrección en PR: `core.mjs` insertaba la secuencia literal `\n` (barra + n) en lugar de un salto de línea en las fichas de producto y enlaces de flow_steps, visible en el texto de WhatsApp. Ya está corregida en la rama `fix/whatsapp-ai-reply-newlines-20261227`; para que llegue a Producción hay que redeployar `whatsapp-ai-worker` con esa rama tras aprobación.

## Activación Meta — requiere acción del propietario de la cuenta

Usar primero una app Meta y un número de prueba, nunca el número comercial hasta completar pruebas. No pegar secretos en ChatGPT, GitHub, Manus, documentos ni chats.

1. En Meta for Developers, crear/seleccionar la app Business, vincular WhatsApp Business Account y un número de prueba. Obtener el Phone Number ID y un token de acceso del sistema con los permisos necesarios para mensajería/administración de WhatsApp Business.
2. Configurar el webhook con esta URL de Producción:
   https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-ai-webhook
   Crear un WHATSAPP_VERIFY_TOKEN aleatorio y guardarlo como secreto Edge. Introducir el mismo valor en el campo de verificación de Meta. Suscribir el campo messages y comprobar el challenge GET.
3. Guardar como secretos de Edge (nunca en HTML ni repositorio): WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_GRAPH_API_VERSION, WHATSAPP_PSEUDONYM_KEY, WHATSAPP_DATA_ENCRYPTION_KEY, WHATSAPP_WORKER_TOKEN, WHATSAPP_DISPATCHER_TOKEN y WHATSAPP_SENDER_ENABLED=false. Conservar SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY únicamente como secretos de servidor.
4. Mantener WHATSAPP_SENDER_ENABLED=false. Probar primero verificación de webhook y recepción de un mensaje de prueba, confirmar inbox cifrado, deduplicación y opt-out. Solo tras la revisión del propietario y una prueba aislada, autorizar el envío de respuestas desde el número de prueba. No activar mensajes proactivos ni plantillas de marketing por inferencia.
5. Configurar un scheduler autenticado y supervisado para worker, dispatcher y purgas. Usar tokens separados; no invocar workers con service-role en el navegador. Comprobar que una ejecución fallida no deja leases bloqueados y que las métricas/alertas permiten detectar backlog.
6. Hacer prueba de ida y vuelta con un número de prueba autorizado: mensaje entrante, respuesta determinista, handoff humano, respuesta manual, STOP y recibo sent/delivered/read/failed. La aceptación HTTP de Meta no equivale a entrega. No usar clientes reales ni pedidos reales para esta prueba.

### Lo mínimo que debe aportar el propietario (nada más)

1. Meta: App Business, WhatsApp Business Account y número de prueba aprobado por Meta; Phone Number ID; token de sistema con permisos de mensajería; App Secret; versión de Graph API elegida.
2. Valores aleatorios propios para WHATSAPP_VERIFY_TOKEN (el mismo en Meta y en Edge Secrets), WHATSAPP_WORKER_TOKEN, WHATSAPP_DISPATCHER_TOKEN y ADMIN_PUSH_WORKER_TOKEN (cada token también en Vault si se usa la plantilla de scheduler).
3. Un número de prueba autorizado para la prueba de ida y vuelta.
4. Decisión explícita por fases: (a) verificación de webhook, (b) recepción con WHATSAPP_SENDER_ENABLED=false, (c) envío desde el número de prueba, (d) scheduler de Producción, (e) Push, (f) IA.

## IA opcional

La IA no es requisito para que funcione el bot determinista. No habilitarla hasta aprobar proveedor, modelo, coste, minimización de PII, retención, consentimiento y revisión de respuestas. No hay prueba de una clave OpenAI/Anthropic activa y no se debe asumir que está configurada.

## Push

- Las funciones de suscripción y despacho están desplegadas; los endpoints administrativos rechazan solicitudes sin JWT.
- ADMIN_PUSH_ENABLED permanece en false en Vault de Producción. No hay suscripciones ni eventos Push pendientes.
- Aunque existen claves VAPID en Vault, no se ha demostrado que las variables equivalentes estén cargadas en el runtime Edge ni que un scheduler invoque el dispatcher. No activar Push hasta probar opt-in real del administrador, una suscripción de prueba y entrega en un dispositivo controlado.
- Mantener Push separado de las notificaciones de pedidos existentes y enviar solo el payload genérico de handoff.

## Seguimiento de pedidos

- La migración 20261114010000_web_order_tracking_and_change_log figura aplicada en Producción (versión 20261112015220) y Sandbox (versión 20261129031849). El Git blob SHA calculado sobre schema_migrations.statements en ambos proyectos coincide exactamente con el SHA del archivo local supabase/migrations/20261112015220_20261114010000_web_order_tracking_and_change_log.sql: 74aebc7058dab639dfe6fb416c245bff8062b5b4.
- El panel admin.html contiene las tres RPC y el diálogo de guía/historial. Las dos tablas existen y tienen RLS habilitado en ambos proyectos; las tres RPC permiten EXECUTE a authenticated, no a anon ni service_role.
- En la última consulta ambos proyectos tenían cero filas de web_orders, cero guías y cero eventos de historial. Por tanto, no existe un pedido web existente con el que probar la experiencia autenticada. No se inventó ni se creó uno.
- No hay integración automática con transportadora. El administrador debe introducir transportadora, guía y URL HTTPS manualmente.

## Límites y autorizaciones que siguen vigentes

- No tocar Wompi, PSE, checkout, reservas, webhooks de pago, cotizaciones ni sus migraciones.
- No crear pedidos o clientes ficticios en Producción; no borrar datos reales.
- No activar Meta, IA, Push, scheduler ni costes externos sin consentimiento explícito del propietario.
- No modificar Edge Functions desplegadas en Producción ni secretos sin aprobación; el fix de `core.mjs` se despliega solo tras aprobación.
- No ejecutar db push ni migration repair mientras queden fuentes históricas pendientes.
- Los cuatro HTML históricos de recuperación Wompi que están en un bucket público de Sandbox no se han movido ni borrado. El bucket también contiene un WebP legítimo. Se necesita una autorización específica para retirar o trasladar exactamente esos cuatro HTML, sin tocar la imagen ni otros objetos.

## Qué significa “terminado”

El repositorio y los esquemas pueden quedar técnicamente preparados, y las pruebas sintéticas pueden pasar, pero no se declara 100 % operativo hasta completar la conexión real de Meta, scheduler, prueba de mensajería con número de prueba, prueba Push controlada (si se desea) y prueba autenticada de tracking con un pedido válido. La conexión Meta y el pedido de prueba no se pueden fabricar desde este repositorio.


## Historial de ventas del panel administrativo

- La paginación de historial y sus RPC auxiliares están presentes en Producción; Sandbox no tiene actualmente las funciones `admin_*sales_history*` ni sus helpers.
- El hardening ya se aplicó y se verificó en los dos entornos: Producción registró la versión remota `20261229062118` y Sandbox `20261229062252`. En Producción, `_admin_sales_history_page_candidates` y `_admin_sales_history_source_records` quedaron con `search_path=pg_catalog, public`, continúan como `SECURITY INVOKER` y no tienen EXECUTE para `anon`, `authenticated` ni `service_role`. En Sandbox, `is_store_admin()` quedó con `search_path=pg_catalog, public, pg_temp`.
- Los archivos fuente con esos identificadores remotos y los manifiestos Sandbox se sincronizan en PR #415. No se realizó ninguna sincronización global de migraciones ni se tocó Wompi.


## Hardening de funciones administrativas

- La revisión de las RPC administrativas `SECURITY DEFINER` ejecutables por `authenticated` encontró comprobaciones explícitas de identidad: algunas usan `is_store_admin()` y otras comparan `auth.uid()` con `store_settings.admin_user_id`. Las variantes de listar/eliminar/guardar combos y configuración de contraentrega revisadas comprueban esa identidad antes de devolver o cambiar datos.
- La advertencia de `function_search_path_mutable` en Producción se resolvió al fijar el search_path de los dos helpers internos de historial. Sandbox también recibió el ajuste de `is_store_admin()`. La verificación confirmó los valores remotos indicados arriba.
- Supabase Auth sigue reportando `Leaked Password Protection Disabled` en ambos proyectos. Esta opción no se modificó: requiere activación desde Authentication → Settings del Dashboard, con revisión del impacto en registro y cambio de contraseña.
- Los avisos restantes de `SECURITY DEFINER` incluyen RPC públicas de catálogo, cotización y creación de pedidos contraentrega, además de wrappers administrativos. No se revocaron permisos genéricos porque romperían flujos existentes; requieren revisión individual y pruebas específicas antes de modificar grants.
