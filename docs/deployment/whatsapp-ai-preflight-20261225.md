# Preparación local del asistente de WhatsApp

## Estado

Esta rama prepara contratos y código aislado; **WhatsApp no está conectado**. No se solicitaron ni guardaron número, token, `phone-number-id`, `business-account-id`, VAPID ni credenciales de modelo. El endpoint heredado `whatsapp-reserve-order` permanece retirado y no debe restaurarse.

El motor actual es determinista y responde mediante reglas y FAQ verificadas. No invoca un modelo de IA. Las Edge Functions, migraciones y cambios de este trabajo siguen locales; no se desplegaron ni aplicaron. No se enviaron mensajes.

## Componentes preparados

1. La Edge Function `whatsapp-ai-webhook` verifica la firma `X-Hub-Signature-256` y el challenge GET con un secreto externo. Limita el cuerpo y procesa mensajes individualmente.
2. El evento se registra en una inbox con ID del proveedor para deduplicar reintentos. El contenido y el remitente se cifran con AES-GCM. El identificador interno del remitente se pseudonimiza con HMAC.
3. El worker toma mensajes con lease, consulta `get_public_catalog()` solo cuando la intención requiere catálogo y pide detalles/guía de talla bajo demanda.
4. El worker escribe la respuesta y destinatario cifrados en una outbox. Su respuesta declara `sender: disabled, model: disabled`; no existe dispatcher para enviar la outbox a Meta.
5. Las migraciones locales preparan cola, reintentos, expiración y consulta pública acotada de detalles. No se ejecutaron. La existencia y permisos remotos de `get_public_product_details_for_product` no se inspeccionaron.

## Intenciones y límites del motor

El motor puede saludar, recomendar productos disponibles, consultar precio, variante, existencia y guía de talla, responder preguntas generales de pago, envío, cuidado, cambios y privacidad, y abstenerse cuando no puede verificar una respuesta. Las preguntas de estado de pedido no consultan datos de clientes. El motor no confirma pagos ni crea pedidos, reservas, cobros o cambios de inventario.

La transferencia actual no crea una cola de operadores ni una tarea en el administrador. Solo informa el correo de atención y conserva una marca mínima de derivación. Antes de ofrecer atención humana se debe definir y verificar quién recibe y responde esos casos.

El catálogo se filtra por disponibilidad y sus datos pueden cambiar antes del checkout. Para pagos, el motor informa que el checkout Web de Wompi muestra los medios habilitados y que seleccionar PSE en el storefront no fuerza un pago PSE separado.

## Requisitos para una conexión real

1. Una cuenta WhatsApp Business, un número autorizado, una app Meta, el webhook verificado y las plantillas aprobadas que se necesiten.
2. Secretos configurados fuera del repositorio: `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_WORKER_TOKEN`, `WHATSAPP_DATA_ENCRYPTION_KEY` y `WHATSAPP_PSEUDONYM_KEY`, además de los secretos normales de Supabase. No compartirlos por chat ni ponerlos en frontend o Git.
3. Revisar los contratos y permisos reales, aplicar primero las migraciones a un entorno de prueba aislado y validar la consulta de detalles antes de conectar el webhook.
4. Configurar scheduler/worker y construir un dispatcher de salida que valide ventana de atención, plantillas, idempotencia, consentimiento, límites de gasto y respuestas de Meta.
5. Programar la purga. La función local de purga no tiene scheduler configurado. Definir también plazos de retención, aviso de privacidad, proceso de borrado y cola humana.
6. Usar mensajes sintéticos o un número de prueba autorizado. No enviar conversaciones reales ni plantillas pagadas sin aprobación.

## Costos

Las tarifas publicadas de Meta en COP, los cambios para Colombia desde el 1 de enero de 2027 y un ejemplo comparable de modelos están documentados en [Wompi, WhatsApp y costos de modelos](sirevya-external-research-20261225.md). No se seleccionó un proveedor, BSP o modelo y no se fijó ni comprometió presupuesto. Las tarifas deben reconfirmarse antes de activar.

## Pruebas sintéticas locales

```bash
node tests/whatsapp_ai_conversation_regression.mjs
node tests/whatsapp_ai_integration_contract_regression.mjs
```

Las pruebas cubren catálogo, stock por variante, preguntas de talla, FAQ, transferencia, firma, extracción por mensaje, cifrado y deduplicación. No prueban Meta real, entrega de mensajes, plantillas aprobadas, una cola humana, RPC remoto, migraciones aplicadas ni un modelo externo.
