# Preflight local de WhatsApp e IA

## Estado actual

WhatsApp sigue desconectado. No se guardaron tokens, número telefónico, `phone-number-id`, VAPID ni claves de modelo. No se enviaron mensajes. Ninguna Edge Function ni migración de esta etapa se desplegó o aplicó. El endpoint heredado `whatsapp-reserve-order` permanece retirado.

El worker de respuestas usa reglas comerciales deterministas. El adaptador de IA OpenAI/Anthropic es opcional y permanece desactivado si faltan las variables explícitas del servidor. El modelo solo puede seleccionar hasta tres IDs de productos presentes y disponibles en el catálogo; no redacta precios, disponibilidad ni prosa comercial libre.

## Componentes locales preparados

1. `whatsapp-ai-webhook` verifica el challenge y `X-Hub-Signature-256`, limita el cuerpo a 1 MB, cifra inbox/remitente y deduplica por ID de mensaje de Meta.
2. `whatsapp-ai-worker` usa lease y reintentos limitados, carga el catálogo y la guía de talla bajo demanda, guarda respuesta/destinatario cifrados y no crea pedidos, reservas, pagos ni cambios de inventario.
3. `whatsapp-ai-dispatcher` prepara el POST a Meta, pero exige `WHATSAPP_SENDER_ENABLED=true`, token interno separado y credenciales del servidor. Sin toda la configuración sale antes de reclamar la outbox.
4. Una respuesta HTTP 429 puede reintentarse con `Retry-After`. Un timeout, pérdida de conexión o 5xx se pone en cuarentena porque Meta no documenta una garantía de idempotencia para `POST /messages`. `biz_opaque_callback_data` sirve para correlación, no para evitar duplicados remotos.
5. Un HTTP 2xx con `wamid` registra `accepted`. Eso significa que Meta aceptó la solicitud, no que el destinatario recibió o leyó el mensaje. La nueva ruta local interpreta `statuses[]` (`sent`, `delivered`, `read`, `failed`) mediante una RPC idempotente; aún no está desplegada ni conectada a Meta.
6. La migración local crea una cola humana con mensaje y teléfono cifrados. La función `whatsapp-ai-human-queue` vuelve a verificar JWT y `is_store_admin()` antes de listar, asignar o resolver. El panel presenta esos datos solo a la sesión admin. Resolver borra el contenido cifrado. El administrador que tomó/asignó una solicitud puede encolar una respuesta manual cifrada desde el panel, únicamente si la conversación sigue dentro de la ventana de 24 horas; la RPC vuelve a comprobar asignación, estado de handoff y vigencia bajo bloqueo. Esa ventana se calcula desde el timestamp original del mensaje recibido de Meta, no desde la hora en que el worker terminó de procesarlo. La respuesta entra en la outbox y no llama directamente a Meta. Cada intento conserva una clave idempotente mientras el texto no cambie; los reintentos de la misma respuesta no crean una segunda salida, y editar el texto genera una clave nueva. El sender sigue apagado y no se afirma envío ni entrega. La cola usa paginación keyset de 50 solicitudes y conserva el `bigint` como cadena para no perder precisión. Los IDs de respuesta manual son idempotentes por administrador/solicitud/contenido; cambiar el texto crea una clave nueva.
7. El contenido de la conversación/outbox vence en la ventana de atención de 24 horas; los registros expirados se borran cuando corre la purga. Los handoffs expiran a los 30 días y los resueltos se purgan después de siete días. No hay scheduler configurado, así que esas funciones aún requieren una ejecución programada antes de activar el servicio.
8. Los eventos `image`, `video`, `audio`, `document`, `sticker`, `location` y otros tipos no legibles no se descargan ni se consultan en Meta. El worker prepara una respuesta determinista y un handoff cifrado con una etiqueta genérica; no copia captions, IDs ni URLs del medio. El manejo no adjunta archivos ni notifica a un destinatario administrativo.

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

Los scripts de conversación, catálogo, firma, proveedor, dispatcher, parser de estados y contrato de integración cubren datos sintéticos y transporte falso. `tests/whatsapp_ai_provider_status_webhook_regression.mjs` comprueba 237 estados completos en dos lotes (200+37); `tests/whatsapp_ai_provider_status_receipts_regression.sql` comprueba RPC individual/batch, idempotencia, límite 200, rechazo sin escrituras parciales, estados fuera de orden, destinatario HMAC, llegada antes de guardar el wamid, monotonicidad del código de error y ACL en PostgreSQL scratch.

Estas pruebas no conectan con Meta, Supabase remoto ni proveedores de IA, ni demuestran entrega real o plantillas aprobadas. El 26-dic-2026 la migración de recibos y la regresión SQL sí se ejecutaron en un clúster nativo PostgreSQL 16.16, privado y temporal, con datos sintéticos; el runner confirmó su limpieza. Esta prueba no valida PostgreSQL 17 ni sustituye una revisión/despliegue remoto.

## Cierre técnico y fuentes oficiales (2026-12-26)

El sender productivo sigue desactivado. No hay secretos de Meta ni de IA configurados, no se hizo ninguna llamada a Meta/proveedores, no se enviaron mensajes y no se desplegó esta etapa. El catálogo, inventario y pedidos no se modifican por el worker.

Correcciones locales preparadas en esta rama: las preguntas de talla usan `lastProductId` de la conversación para recuperar el contexto/guía del artículo previo, también si la pregunta contiene palabras residuales como «¿Qué talla me queda?». Si el texto nombra otro producto, ese resultado explícito prevalece; el fallback solo acepta productos con disponibilidad actual. La asignación humana usa compare-and-set de `open` a `assigned`, por lo que una segunda llamada concurrente no reemplaza al primer administrador. La cola está paginada por cursor keyset y no carga todos los casos de una vez. El worker conserva la fecha de actividad más reciente (`max(last_activity_at, timestamp del evento)`) para que una entrega retrasada de Meta no acorte la ventana de atención. Pruebas sintéticas cubren estos contratos.

Nueva preparación local para `statuses[]`: la migración `20261226090000_whatsapp_provider_status_receipts.sql` conserva solo ID Meta, hash HMAC del destinatario, estado normalizado, fecha y código de error seguro con su propia fecha; no guarda el teléfono ni el payload original. La tabla queda privada por RLS y sin DML directo, y solo `service_role` puede llamar las RPC `SECURITY DEFINER`. El webhook no trunca eventos: procesa todos los estados válidos en lotes de hasta 200; cada lote se valida completo antes de escribir. Los recibos se deduplican, los estados conservan una jerarquía monotónica, los eventos que llegan antes de guardar el `wamid` quedan pendientes y se aplican al aceptarse la outbox. El scratch PG16 pasó; no se aplicó la migración ni se desplegó el webhook en servicios remotos.

Ahora hay una baja persistente por remitente HMAC: `STOP`, `BAJA`, `UNSUBSCRIBE` y frases exactas equivalentes registran la supresión sin almacenar el número en claro. Se encola una única confirmación dentro de la ventana iniciada por ese mensaje. Los mensajes posteriores se procesan sin respuesta, las salidas normales nuevas se rechazan y las salidas antiguas pendientes se ponen en cuarentena y se borran antes del envío. Las respuestas manuales también quedan sujetas al guard de la outbox. La reactivación después de una baja aún no está implementada: requiere un flujo administrativo que registre nuevo consentimiento verificable. Sigue faltando un registro explícito de opt-in por categoría/versión antes de cualquier comunicación proactiva. La caducidad/purga depende de scheduler, que no está configurado. Ninguna ruta proactiva debe activarse por inferencia ni sin autorización de costos y consentimiento.

La migración local `20261226120000_whatsapp_ai_customer_opt_out.sql` agrega `whatsapp_ai_opt_outs`, el trigger que bloquea outbox después de baja, la confirmación única, la supresión silenciosa de mensajes posteriores y el segundo control inmediatamente antes de la petición a Meta. Su prueba sintética PostgreSQL 17 está preparada en `tests/run_whatsapp_ai_opt_out_scratch.sh` y `tests/whatsapp_ai_opt_out_scratch_regression.sql`; todavía no se ha ejecutado en Actions ni en un clúster local en esta sesión. La reactivación automática no se ofrece y el sender permanece apagado.

Fuentes oficiales verificadas el 2026-12-26:

- [Meta Cloud API: inicio](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started), actualizada el 18-dic-2026: requiere aplicación Meta y cuenta de mensajería/WhatsApp Business; para el token de sistema y webhooks aplican permisos como `whatsapp_business_messaging` y `whatsapp_business_management`; también requiere número/ID y token válidos. No se obtuvo ni inventó ninguna credencial.
- [Meta Webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), actualizada el 4-dic-2026: los webhooks cubren mensajes entrantes y estados de salientes; pueden duplicarse, retrasarse y llegar fuera de orden. Si falla la entrega, Meta reintenta hasta siete días; el consumidor debe ser idempotente y conservar la progresión de estado sin retrocesos.
- [Precios de WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), actualizada el 15-dic-2026: el cobro depende de mensajes empresariales entregados, categoría y mercado; los mensajes del usuario al negocio no se cobran. No se calculó una tarifa vigente exacta en COP para Sirevya, ni hubo costo en esta tarea. No se debe describir el canal saliente como gratuito.

### Límite de la prueba de guardado de portada en Sandbox

La prueba sintética de esta etapa llamó a la RPC legacy que realmente existe en Sandbox (`admin_save_homepage_config(jsonb)` y `admin_get_homepage_config()`), dentro de `BEGIN`/`ROLLBACK`. Usó los dos productos sintéticos ya existentes y una variante temporal de la portada; verificó usuario no administrador, guardado/relectura, varias secciones y rechazo de un UUID bien formado pero inexistente. La huella JSON y `updated_at` quedaron idénticos tras el rollback. Sandbox no tiene `admin_get_homepage_config_v2()` ni el contrato vigente de Producción; por eso esta prueba no sustituye una ejecución local de la migración/RPC de Producción ni demuestra un guardado de Producción.
