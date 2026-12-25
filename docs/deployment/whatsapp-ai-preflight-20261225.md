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
