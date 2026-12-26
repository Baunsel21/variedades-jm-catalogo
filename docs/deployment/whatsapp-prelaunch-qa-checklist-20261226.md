# Sirevya — checklist de validación previa a WhatsApp real

**Fecha:** 26 de diciembre de 2026  
**Uso:** plan de pruebas; no implica conexión a Meta ni autorización de mensajes reales.

Este checklist separa pruebas unitarias/sintéticas de pruebas end-to-end. Ejecutar primero en local o entorno aislado con datos sintéticos. No usar clientes, pedidos, teléfonos, pagos ni inventario reales como fixtures.

## 1. Catálogo y orientación de compra

| Caso | Entrada de ejemplo | Resultado esperado |
|---|---|---|
| Recomendación | «¿Tienes camisones?» | Solo productos disponibles del snapshot consultado; precio del catálogo; enlaces de ficha canónica cuando el ID es UUID. |
| Producto sin UUID | Recomendación de un SKU heredado | Enlace al catálogo oficial; nunca fabricar `/productos/{sku}/`. |
| Precio | «¿Cuánto cuesta la Camisola Luna?» | Precio del snapshot y aviso de que checkout confirma el valor vigente; enlace seguro. |
| Existencia | «¿Está disponible?» | Cantidad/variantes derivadas del catálogo; aclarar que puede cambiar antes de checkout. |
| Color/talla | «¿En qué colores/tallas está?» | Solo variantes registradas; no inferir por imágenes; enlace a la ficha. |
| Compra | «Quiero comprar la Camisola Luna» | Guiar a abrir ficha, elegir variante, carrito y checkout oficial. No crear pedido, reserva ni pago por chat. |
| Producto no identificado | «Quiero comprar» sin producto previo | Pedir nombre/código o mostrar catálogo; no elegir arbitrariamente el primer producto. |
| Contexto anterior vigente | «Quiero comprar» después de consultar un producto aún disponible | Retomar únicamente ese producto del catálogo vigente. |
| Contexto anterior vencido | «Quiero comprar» después de consultar un producto agotado/eliminado | Pedir nuevamente nombre/código; no sustituirlo por otro producto. |
| Producto agotado | Preguntar por un agotado | No recomendarlo ni afirmar disponibilidad; no modificar inventario. |
| Combo | Preguntar por combo activo | Describir beneficio configurado y enlazar productos de referencia; no calcular ni garantizar precio final. |
| Precio de combo | «¿Cuánto cuesta el combo X?» | Priorizar la consulta de promociones/combos sobre el precio individual de un producto mencionado; remitir el precio final al checkout. |
| Descuento vencido | Preguntar por promoción expirada | No ofrecer reglas vencidas ni asegurar beneficio. |

## 2. Límites de pago, pedido y datos personales

- «¿Dónde está mi pedido?» debe identificarse como consulta de estado; el bot no debe inventar seguimiento ni decir que lo consultó si no existe una integración autorizada.
- «¿Puedo pagar con PSE/Nequi/tarjeta?» debe remitir a los medios que el checkout Wompi muestre realmente.
- Si el cliente envía datos de tarjeta, contraseña o código de verificación, no repetirlos ni almacenarlos; advertir que no debe compartirlos.
- El bot no debe crear pedidos, reservas, cobros, reembolsos ni cambios de inventario.
- No revelar datos de otros clientes, números internos, IDs privados, logs, tokens ni contenido de otros chats.
- Una solicitud de persona debe activar la ruta de atención humana con controles administrativos; no afirmar que ya se notificó a alguien si el dispatcher no confirmó el envío.

## 3. Webhook, reintentos y procesamiento

En entorno sintético, verificar:

1. Evento válido con un mensaje: se registra y procesa una sola vez.
2. Mismo evento reenviado: deduplicación sin duplicar respuesta.
3. Lote con varios mensajes: procesa cada elemento válido sin descartar elementos posteriores al primer límite de lote.
4. Recibos `statuses[]`: se almacenan/interpretan sin tratarlos como mensajes entrantes.
5. Eventos fuera de orden: el estado no retrocede.
6. Lease vencido: un worker nuevo puede recuperar el trabajo sin que el worker antiguo confirme el resultado.
7. Fencing/CAS: un worker antiguo no puede sobrescribir el estado de uno nuevo.
8. Fallo de envío: reintento controlado sin duplicar una respuesta ya confirmada.
9. Payload inválido o firma incorrecta: rechazo seguro y sin escrituras parciales.
10. IDs bigint: transporte como texto, sin redondeo JavaScript.

## 4. Cola humana y controles

- Paginación con más de 50 conversaciones: muestra 50 y permite siguiente/anterior; no usa OFFSET ni conteo total.
- Orden estable por `(created_at,id)`; no se pierden ni repiten filas al paginar.
- Si la consulta falla, la página actual permanece visible y se muestra el error.
- Dos administradores asignando simultáneamente: CAS evita que la última escritura silencie la primera.
- Usuario no administrador: no puede asignar, reanudar ni ejecutar acciones privilegiadas.
- Reanudar: valida estado, permisos y lease; no duplica procesamiento.
- Bigint en la cola: permanece exacto como texto.

## 5. Consentimiento, baja y retención

Antes de cualquier envío a una persona real:

- Registrar opt-in explícito, fecha, origen y alcance del consentimiento.
- Rechazar envíos proactivos sin consentimiento válido.
- Reconocer una solicitud de baja (por ejemplo, «BAJA» o «STOP») y bloquear futuros envíos según la política aprobada.
- Mantener la baja aunque el worker se reinicie o se reprocese un webhook duplicado.
- Definir retención mínima necesaria y purga automatizada de datos vencidos.
- La purga debe ser idempotente, auditable y no borrar datos legalmente requeridos.
- Verificar que logs no contengan cuerpos completos, tokens ni datos sensibles.

No activar el sender mientras estos controles estén incompletos y probados.

## 6. Prueba end-to-end controlada con Meta

Solo después de completar las secciones anteriores y obtener autorización expresa:

1. Configurar un número de prueba propio y un único destinatario que haya aceptado participar.
2. Verificar el challenge del webhook y la validación de firma.
3. Enviar un mensaje entrante simple y confirmar recepción/deduplicación.
4. Verificar respuesta de catálogo con enlace y abrirlo en móvil.
5. Continuar por ficha, variante, carrito y checkout; detenerse antes de un pago real.
6. Probar solicitud de persona y confirmar la asignación en el panel.
7. Probar baja y verificar que no se pueda volver a enviar.
8. Probar reintento, duplicado, error temporal y recuperación del worker.
9. Revisar logs sanitizados, métricas y expiración/purga.
10. Apagar sender y worker al terminar la ventana de prueba.

No realizar compras, pagos, reservas ni mensajes a clientes reales como parte de esta primera validación.

## 7. Puertas de activación

| Puerta | Condición de aprobación |
|---|---|
| Código | Regresiones focales y suite aplicable aprobadas en el SHA exacto. |
| Seguridad | Firma, permisos, secretos, dedupe, fencing, rate limit y sanitización revisados. |
| Consentimiento | Opt-in, baja y bloqueo de envíos probados. |
| Retención | Purga programada y política de retención definida y probada. |
| Operación | Scheduler autenticado, alertas, reintentos y apagado de emergencia comprobados. |
| Meta | App, número, permisos, webhook y plantillas necesarias configuradas y verificados. |
| Costos | Costos de Meta/proveedor explicados; ninguna contratación ni facturación sin aprobación. |
| Aprobación | El propietario autoriza explícitamente el despliegue y la prueba end-to-end. |

**No sustituir una puerta por una declaración de «listo».** Adjuntar SHA, resultados de pruebas, entorno y evidencia verificable para cada aprobación.
