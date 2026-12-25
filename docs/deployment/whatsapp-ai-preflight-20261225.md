# Base del bot oficial de WhatsApp con IA

## Estado

Esta rama prepara contratos y código aislado; **WhatsApp no está conectado**. No se han solicitado ni guardado número, token, phone-number-id, business-account-id, VAPID ni credenciales de modelo. El endpoint heredado `whatsapp-reserve-order` permanece retirado y no debe restaurarse.

## Flujo previsto

1. Meta Cloud API entrega el webhook a una Edge Function.
2. La función valida `X-Hub-Signature-256` con un secreto externo y responde el challenge únicamente con el token configurado fuera del repositorio.
3. El evento se registra en inbox con una clave única del proveedor; reintentos del proveedor no duplican conversaciones.
4. Un worker toma mensajes con lease y escribe respuestas en outbox, también con deduplicación.
5. El clasificador IA opera en modo fail-closed: catálogo, disponibilidad y políticas se consultan desde fuentes autorizadas; si hay incertidumbre, se deriva a atención humana.
6. El envío a Meta solo se habilita cuando existan aprobación de Meta, número verificado, secretos y una prueba autorizada.

## Intenciones mínimas

- bienvenida y horario de atención;
- catálogo, variantes y disponibilidad real;
- precios y métodos de pago ya soportados por Wompi/COD;
- envíos, cambios, devoluciones y cuidado de prendas;
- estado de una solicitud sin exponer PII innecesaria;
- transferencia a humano.

El bot no debe confirmar inventario, precio, plazo, composición, dirección legal ni pedido si la fuente no lo respalda. No debe crear reservas ni pedidos desde esta base.

## Alternativas y costos futuros

- **Meta WhatsApp Cloud API:** normalmente no exige un servidor de pago propio, pero requiere Business Manager, número/verificación, plantillas y tarifas de conversación según país/categoría.
- **Proveedor BSP:** simplifica operación, pero añade suscripción o margen y no se activa en esta etapa.
- **Modelo IA:** se puede usar un modelo económico compatible con API, un modelo local o reglas/FAQ sin IA. Cualquiera requiere decisión, límites de presupuesto y protección de datos antes de activarse.

No se contrata ni activa ninguna alternativa aquí. Antes de producción se deben comparar precios vigentes, retención de datos, región, DPA, límites y mecanismo de salida.

## Pendientes de autorización

1. Cuenta Meta Business y aprobación de la app.
2. Número oficial y verificaciones.
3. Secretos en Vault/secret manager, nunca en frontend o Git.
4. Proveedor/modelo IA y presupuesto máximo.
5. Política de retención y consentimiento.
6. Chat de prueba autorizado y runbook de apagado.
