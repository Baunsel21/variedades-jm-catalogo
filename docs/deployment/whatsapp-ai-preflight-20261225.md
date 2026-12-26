# Preflight local de WhatsApp e IA

## Estado actual

WhatsApp sigue desconectado. No se guardaron tokens, número telefónico, `phone-number-id`, VAPID ni claves de modelo. No se enviaron mensajes. Ninguna Edge Function ni migración de esta etapa se desplegó o aplicó. El endpoint heredado `whatsapp-reserve-order` permanece retirado.

El worker de respuestas usa reglas comerciales deterministas. El adaptador de IA OpenAI/Anthropic es opcional y permanece desactivado si faltan las variables explícitas del servidor. El modelo solo puede seleccionar hasta tres IDs de productos presentes y disponibles en el catálogo; no redacta precios, disponibilidad ni prosa comercial libre.

## Componentes locales preparados

1. `whatsapp-ai-webhook` verifica el challenge y `X-Hub-Signature-256`, limita el cuerpo a 1 MB, cifra inbox/remitente y deduplica por ID de mensaje de Meta.
2. `whatsapp-ai-worker` usa lease y reintentos limitados, carga el catálogo y la guía de talla bajo demanda, guarda respuesta/destinatario cifrados y no crea pedidos, reservas, pagos ni cambios de inventario.
3. `whatsapp-ai-dispatcher` prepara el POST a Meta, pero exige `WHATSAPP_SENDER_ENABLED=true`, token interno separado y credenciales del servidor. Sin toda la configuración sale antes de reclamar la outbox.
4. Una respuesta HTTP 429 puede reintentarse con `Retry-After`. Un timeout, pérdida de conexión o 5xx se pone en cuarentena porque Meta no documenta una garantía de idempotencia para `POST /messages`. `biz_opaque_callback_data` sirve para correlación, no para evitar duplicados remotos.
5. Un HTTP 2xx con `wamid` registra `accepted`. Eso significa que Meta aceptó la solicitud, no que el destinatario recibió o leyó el mensaje. El webhook todavía no procesa eventos de estado `sent`, `delivered`, `read` o `failed`.
6. La migración local crea una cola humana con mensaje y teléfono cifrados. La función `whatsapp-ai-human-queue` vuelve a verificar JWT y `is_store_admin()` antes de listar, asignar o resolver. El panel presenta esos datos solo a la sesión admin. Resolver borra el contenido cifrado. No hay acción para enviar una respuesta manual desde el código.
7. El contenido de la conversación/outbox vence en la ventana de atención de 24 horas; los registros expirados se borran cuando corre la purga. Los handoffs expiran a los 30 días y los resueltos se purgan después de siete días. No hay scheduler configurado, así que esas funciones aún requieren una ejecución programada antes de activar el servicio.

## Conducta comercial y privacidad

El motor puede responder preguntas generales, recomendar productos disponibles, consultar precios y variantes, y leer la guía de talla bajo demanda. No confirma pedidos, inventario reservado ni pagos. No consulta el estado de compras con datos personales. Si no puede verificar una respuesta o el cliente pide una persona, crea el handoff cifrado y contesta con una respuesta determinista.

La solicitud opcional al modelo bloquea patrones obvios de correo, teléfono y tarjeta, pero no puede detectar de forma fiable nombres, direcciones u otra PII en texto libre. Aunque el gate IA permanece apagado y no hubo llamadas externas, antes de habilitar `WHATSAPP_AI_ENABLED` se debe ampliar y validar la minimización de datos de conversación.

Las claves de Meta, del proveedor de IA y de cifrado deben almacenarse como secretos del servidor; nunca en HTML, JavaScript público, Git ni registros. La IA no está obligada a activarse para operar el bot. Revisa el [informe local de fuentes y costos](sirevya-next-stage-research-20261225.md) antes de seleccionar proveedor, estimar gasto o activar conversaciones.

## Secretos que serían necesarios para una activación futura

- Webhook y worker: `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_WORKER_TOKEN`, `WHATSAPP_DATA_ENCRYPTION_KEY`, `WHATSAPP_PSEUDONYM_KEY`, `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`.
- Envío: `WHATSAPP_SENDER_ENABLED`, `WHATSAPP_DISPATCHER_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` y `WHATSAPP_GRAPH_API_VERSION`.
- IA opcional: `WHATSAPP_AI_ENABLED`, `WHATSAPP_AI_PROVIDER`, `WHATSAPP_AI_MODEL` y la clave del proveedor elegido (`OPENAI_API_KEY` o `ANTHROPIC_API_KEY`).

No se solicitaron ni configuraron esos secretos. Antes de activarlos todavía se requiere autorizar el costo, confirmar opt-in y plantillas cuando apliquen, revisar retención/privacidad, verificar contratos y permisos del entorno, y configurar un scheduler para despachar y purgar.

## Validación sintética

Los scripts `tests/whatsapp_ai_conversation_regression.mjs`, `tests/whatsapp_ai_integration_contract_regression.mjs`, `tests/whatsapp_ai_provider_adapter_regression.mjs` y `tests/whatsapp_ai_dispatch_core_regression.mjs` cubren reglas, catálogo, firma/deduplicación, contratos de proveedores y respuestas falsas del transporte.

Estas pruebas no conectan con Meta, Supabase remoto ni proveedores de IA. Tampoco prueban entrega real, plantillas aprobadas, ejecución de SQL contra una instancia local ni estado de entrega del destinatario. La cola humana y sus permisos aún requieren prueba local de migración y autorización.

## Cierre técnico y fuentes oficiales (2026-12-26)

El sender productivo sigue desactivado. No hay secretos de Meta ni de IA configurados, no se hizo ninguna llamada a Meta/proveedores, no se enviaron mensajes y no se desplegó esta etapa. El catálogo, inventario y pedidos no se modifican por el worker.

Correcciones locales preparadas en esta rama: las preguntas de talla usan `lastProductId` de la conversación para recuperar el contexto/guía del artículo previo, también si la pregunta contiene palabras residuales como «¿Qué talla me queda?». Si el texto nombra otro producto, ese resultado explícito prevalece; el fallback solo acepta productos con disponibilidad actual. La asignación humana usa compare-and-set de `open` a `assigned`, por lo que una segunda llamada concurrente no reemplaza al primer administrador. Pruebas sintéticas cubren estos contratos. La cola continúa limitada a 50 casos y todavía no tiene paginación.

Pendiente de código/esquema: el webhook valida firma, pero ignora `statuses[]` de Meta. La tabla outbox tiene el estado del proveedor, pero los permisos revocan el DML REST directo de `service_role` y no existe una RPC segura para aplicar esos recibos. Antes de añadirlo hace falta una migración/RPC `SECURITY DEFINER` idempotente, restringida a `service_role`, con orden temporal/progresión para no degradar `read` o `failed`; luego se requeriría regresión SQL aislada y despliegue coordinado. El handler actual responde `200` a esos eventos y los descarta, así que no hay confirmación local de entrega/lectura.

También falta un registro explícito de opt-in y baja antes de cualquier comunicación proactiva. La caducidad/purga depende de scheduler, que no está configurado. Ninguna de esas rutas debe activarse por inferencia ni sin autorización de costos y consentimiento.

Fuentes oficiales verificadas el 2026-12-26:

- [Meta Cloud API: inicio](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started), actualizada el 18-dic-2026: requiere aplicación Meta y cuenta de mensajería/WhatsApp Business; para el token de sistema y webhooks aplican permisos como `whatsapp_business_messaging` y `whatsapp_business_management`; también requiere número/ID y token válidos. No se obtuvo ni inventó ninguna credencial.
- [Meta Webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), actualizada el 4-dic-2026: los webhooks cubren mensajes entrantes y estados de salientes; pueden duplicarse, retrasarse y llegar fuera de orden. Si falla la entrega, Meta reintenta hasta siete días; el consumidor debe ser idempotente y conservar la progresión de estado sin retrocesos.
- [Precios de WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), actualizada el 15-dic-2026: el cobro depende de mensajes empresariales entregados, categoría y mercado; los mensajes del usuario al negocio no se cobran. No se calculó una tarifa vigente exacta en COP para Sirevya, ni hubo costo en esta tarea. No se debe describir el canal saliente como gratuito.

### Límite de la prueba de guardado de portada en Sandbox

La prueba sintética de esta etapa llamó a la RPC legacy que realmente existe en Sandbox (`admin_save_homepage_config(jsonb)` y `admin_get_homepage_config()`), dentro de `BEGIN`/`ROLLBACK`. Usó los dos productos sintéticos ya existentes y una variante temporal de la portada; verificó usuario no administrador, guardado/relectura, varias secciones y rechazo de un UUID bien formado pero inexistente. La huella JSON y `updated_at` quedaron idénticos tras el rollback. Sandbox no tiene `admin_get_homepage_config_v2()` ni el contrato vigente de Producción; por eso esta prueba no sustituye una ejecución local de la migración/RPC de Producción ni demuestra un guardado de Producción.
