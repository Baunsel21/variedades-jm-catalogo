# Informe técnico: cuatro integraciones para la siguiente etapa

Las cuatro áreas cuentan con interfaces documentadas, pero cada una impone controles distintos: webhooks y ventanas de atención en WhatsApp; secretos, esquemas y límites por modelo para IA; permisos y entrega no garantizada en Web Push; y verificación de transacción y contratos dispares en Wompi. Este informe resume requisitos y límites, y no acredita implementaciones, activaciones ni transacciones de Sirevya.

## WhatsApp Business API

La Cloud API envía mensajes por Graph API y recibe mensajes y estados mediante webhooks. En producción, el endpoint debe ser público y HTTPS/TLS; la verificación GET compara un `verify_token` y devuelve el `challenge`, mientras que el POST valida `X-Hub-Signature-256` con HMAC-SHA256 y el *app secret*. Meta reintenta eventos fallidos hasta siete días; puede duplicarlos o entregarlos fuera de orden, y no ofrece recuperación histórica de webhooks. [1] [2]

Una respuesta de envío con `wamid` confirma que Meta aceptó la solicitud, no que la entregó; la entrega se comprueba con los webhooks de estado. La ventana de atención es de 24 horas desde el último mensaje o llamada del usuario. Fuera de ella solo se permiten plantillas aprobadas, y se exige opt-in. La política también exige una vía clara y directa para escalar a una persona. [3] [4] [5]

La puesta en producción requiere activos empresariales de WhatsApp, número habilitado, permisos y token de usuario del sistema. Los mensajes facturables requieren un método de pago configurado. Desde el 1 de octubre de 2026, cada número empresarial tiene 1.000 mensajes de servicio entregados gratuitos al mes; después se cobra según categoría y mercado del destinatario. Sin país, volumen y categorías no puede estimarse el coste. [6] [7]

## Adaptadores de modelos IA

La clave del proveedor es una credencial de servidor: no debe exponerse al navegador ni al cliente móvil. La Edge Function debe autenticar y autorizar al usuario, y leer las claves desde secretos de servidor. [8] [9] [10]

Los adaptadores deben traducir un contrato común sin asumir equivalencia entre proveedores. OpenAI Responses y Anthropic Messages usan campos distintos para JSON Schema y límites de salida; ambos restringen el alcance del esquema, por lo que la aplicación debe validar la respuesta y manejar rechazos o salidas incompletas. Los máximos también dependen del modelo. [11] [12]

Supabase fija un máximo de inactividad de 150 segundos; el máximo de duración total es 150 segundos en Free y 400 en Pro o superior, con dos segundos de CPU por worker. La llamada externa debe tener un plazo menor; procesos más largos requieren un flujo asíncrono. [13] La retención también varía: OpenAI conserva por defecto registros de supervisión de abuso hasta 30 días, mientras que Anthropic no retiene por defecto el contenido conversacional, con una excepción de 30 días para ciertos modelos cubiertos salvo elegibilidad para ZDR. [14] [15]

## Web Push

Web Push requiere un origen seguro —normalmente HTTPS—, un Service Worker activo, permiso de notificaciones y una suscripción iniciada por el usuario. El endpoint de la suscripción y su secreto `auth` son datos sensibles. La clave privada VAPID se mantiene en el servidor; su JWT debe incluir la audiencia del servicio Push y vencer en un máximo de 24 horas. [16] [17]

El TTL limita cuánto tiempo puede conservarse un mensaje, y una respuesta `201 Created` solo confirma que el servicio Push lo aceptó. `Topic` puede reemplazar un mensaje pendiente, pero no da entrega exactamente una vez. La documentación general indica que el Service Worker puede ejecutarse sin la página abierta; para Chrome de escritorio completamente cerrado no debe prometerse recepción sin validar versión y sistema operativo. [18] [19] [20] [21]

En Supabase, `pg_net` es beta y sus tablas no registradas no sobreviven a una caída no limpia; no sirve por sí solo como cola durable de negocio. Una outbox persistente o Supabase Queues básica son alternativas documentadas para conservar el trabajo. [22] [23]

## Métodos de pago Wompi

En Web Checkout alojado, `payment-method` se documenta para referencias auxiliares de PSE, no como selector que fuerce tarjeta, Nequi o PSE. La selección explícita del método está documentada en la API directa `POST /v1/transactions`, mediante `payment_method.type` (`CARD`, `NEQUI` o `PSE`) y sujeta a que el comercio tenga habilitado el método. [24] [25] [26]

El Checkout alojado requiere llave pública, moneda COP, monto entero en centavos, referencia única y firma de integridad calculada en servidor. La API directa usa llave privada Bearer en backend. La guía específica de aceptación pide enviar `acceptance_token` y `accept_personal_auth` tras mostrar los documentos y recoger aceptación, aunque la tabla de transacciones solo enumera el primero; ese contrato debe confirmarse antes de fijar el body. [24] [25] [27]

Nequi requiere un celular colombiano de 10 dígitos y aprobación desde la app. PSE requiere seleccionar una entidad bancaria, recopilar los datos indicados por Wompi y redirigir al usuario a la autenticación bancaria. Una transacción creada empieza en `PENDING`: el retorno del navegador no confirma el pago. La confirmación debe basarse en webhook verificado o consulta backend; los webhooks requieren HTTP 200 y Wompi reintenta entregas fallidas. [25] [26] [28]

El Plan Avanzado publica una comisión de 2,65% + COP 700 + IVA por transacción exitosa; las tarifas dependen del plan y la página no separa una comisión para cada uno de PSE, Nequi y tarjeta. [29]

## Preguntas pendientes

- **WhatsApp:** país, volumen y categorías para calcular cargos; activos, número, permisos y política operativa de atención humana.
- **IA:** proveedor y modelo, presupuesto, volumen, latencia, capacidades necesarias y requisitos de privacidad o retención.
- **Web Push:** navegadores, versiones y sistemas operativos objetivo; TTL, consentimiento, retención y necesidad de cola durable.
- **Wompi:** enum y obligatoriedad de `payment_method_type`, tipos de documento PSE y contrato vigente de los dos tokens de aceptación; plan comercial aplicable.

## References

[1]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint "Create a webhook endpoint"
[2]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview "WhatsApp webhooks"
[3]: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages "Service messages"
[4]: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview "Template fundamentals"
[5]: https://business.whatsapp.com/policy "WhatsApp Business Messaging Policy"
[6]: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing "Pricing on the WhatsApp Business Platform"
[7]: https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens "Access Tokens Guide"
[8]: https://developers.openai.com/api/docs/guides/api-keys "API keys and service accounts"
[9]: https://supabase.com/docs/guides/functions/auth "Securing Edge Functions"
[10]: https://supabase.com/docs/guides/functions/secrets "Environment variables"
[11]: https://platform.openai.com/docs/guides/structured-outputs "Structured model outputs"
[12]: https://platform.claude.com/docs/en/build-with-claude/structured-outputs "Structured outputs"
[13]: https://supabase.com/docs/guides/functions/limits "Edge Functions limits"
[14]: https://platform.openai.com/docs/guides/your-data "Data controls in the OpenAI platform"
[15]: https://platform.claude.com/docs/en/manage-claude/api-and-data-retention "API and data retention"
[16]: https://developer.mozilla.org/en-US/docs/Web/API/Push_API "Push API - MDN Web Docs"
[17]: https://www.rfc-editor.org/rfc/rfc8292.html "RFC 8292: Voluntary Application Server Identification VAPID for Web Push"
[18]: https://www.rfc-editor.org/rfc/rfc8030.html "RFC 8030: Generic Event Delivery Using HTTP Push"
[19]: https://web.dev/articles/push-notifications-overview "Push notifications overview web.dev"
[20]: https://developer.chrome.com/blog/push-notifications-on-the-open-web "Push Notifications on the Open Web Chrome for Developers"
[21]: https://www.rfc-editor.org/rfc/rfc8291.html "RFC 8291: Message Encryption for Web Push"
[22]: https://supabase.com/docs/guides/database/extensions/pg_net "pg_net: Async Networking Supabase Docs"
[23]: https://supabase.com/docs/guides/queues "Supabase Queues Supabase Docs"
[24]: https://docs.wompi.co/docs/colombia/widget-checkout-web/ "Widget & Checkout Web"
[25]: https://docs.wompi.co/docs/colombia/transacciones/ "Transacciones"
[26]: https://docs.wompi.co/docs/colombia/metodos-de-pago/ "Métodos de pago"
[27]: https://docs.wompi.co/docs/colombia/tokens-de-aceptacion/ "Tokens de aceptación"
[28]: https://docs.wompi.co/docs/colombia/eventos/ "Eventos"
[29]: https://wompi.co/es/co/planes-tarifas/ "Planes y Tarifas"
