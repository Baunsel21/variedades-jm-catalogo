# Wompi, WhatsApp y costos de modelos para Sirevya

El checkout Wompi actual no garantiza un pago PSE cuando la persona elige “PSE” en Sirevya. La opción electrónica lleva al checkout Web alojado; Wompi muestra allí los medios habilitados para esa compra. En el código se mantiene este flujo y no se cambia el checkout.

## Qué permite seleccionar Wompi

En Sirevya, `buildOrderPayload()` normaliza tanto “Wompi” como “PSE” al mismo método electrónico y crea el formulario Web Checkout de Wompi. Seleccionar PSE en la tienda no fuerza que Wompi abra una transacción PSE. El parámetro `payment-method` documentado para Web Checkout corresponde a los campos de referencia antifraude `reference-one`, `reference-two` y `reference-three`; no selecciona el medio de pago. [1]

La API directa de Wompi sí requiere datos específicos del método en `payment_method` y `payment_method_type`. Una futura integración PSE separado tendría que cambiar el flujo alojado, proteger los datos de pago, verificar la elegibilidad del comercio y probar en Sandbox cómo mantiene reservas, referencias, retornos y webhooks. No se ejecutaron pagos ni se cambió esa lógica. [2]

## Tarifas publicadas por Meta para Colombia

La rate card oficial COP consultada está vigente desde el 1 de octubre de 2026. Meta cobra por mensaje empresarial entregado según categoría y país. Los mensajes que envía el cliente al negocio no generan un cargo de Meta. El nivel gratuito descrito para mensajes de servicio es de 1.000 por número empresarial cada mes; no se acumula. [3]

| Categoría | Tarifa de lista vigente al 25-dic-2026 (COP por mensaje) | Vigente desde 1-ene-2027 (COP por mensaje) |
|---|---:|---:|
| Marketing | 46,0227 | 46,0227 |
| Utility | 2,9455 | 7,3638 |
| Authentication | 2,9455 | 7,3638 |
| Authentication-International | No disponible para Colombia en la tabla | No disponible para Colombia en la tabla |
| Service | 2,9455 tras el nivel gratuito mensual | 7,3638 tras el nivel gratuito mensual |

El costo de 1.000 mensajes de servicio adicionales después del nivel gratuito es COP 2.945,50 con la tarifa vigente y COP 7.363,80 desde el 1 de enero de 2027. El costo de 1.000 mensajes Marketing es COP 46.022,70. Son cálculos sobre las tarifas de lista; no incluyen impuestos ni descuentos por volumen.

Fuera de la ventana de atención de 24 horas iniciada por un mensaje del cliente, las respuestas requieren plantillas aprobadas. El rate card indica que Colombia subirá tarifas de Utility, Authentication y Service el 1 de enero de 2027; Marketing no aparece entre las categorías colombianas con ajuste de esa fecha. La cuenta debe tener método de pago para que continúe la entrega de mensajes de servicio que entren a la fase facturable. [3]

Meta Business Agent aparece como una opción distinta, a USD 2 por millón de tokens. La estimación oficial de 20.000–25.000 tokens por mensaje equivale a USD 0,04–0,05. No es el precio de un modelo externo conectado por API y no fue seleccionado ni activado. [3]

## Precios de modelos de IA externos

La comparación usa tarifas de lista publicadas el 25 de diciembre de 2026. El ejemplo calcula 1.000 interacciones con 2.000 tokens de entrada y 500 tokens de salida por interacción. No incluye los cargos separados de Meta, BSP, impuestos, tipo de cambio, almacenamiento ni alojamiento.

| Proveedor / modelo | Entrada por millón de tokens | Salida por millón de tokens | 1.000 interacciones del ejemplo |
|---|---:|---:|---:|
| OpenAI `gpt-6-luna` Standard | USD 0,10 | USD 0,50 | USD 0,45 |
| Anthropic Claude Haiku 5.5, prompt de hasta 100.000 tokens | USD 0,10 | USD 0,50 | USD 0,45 |
| Google Gemini 3.1 Flash-Lite Paid | USD 0,25 | USD 1,50 | USD 1,25 |

Entre estos tres precios comparados, OpenAI `gpt-6-luna` y Anthropic Haiku 5.5 empatan como las opciones de menor costo de tokens para el ejemplo. Haiku 5.5 sube de tarifa cuando el prompt supera 100.000 tokens. El nivel gratuito de Gemini puede usar el contenido para mejorar productos, por lo que no se recomienda para mensajes reales de clientes que puedan contener datos personales. [4] [5] [6]

El cálculo por interacción es ilustrativo. El precio real depende del texto de contexto, longitud de respuestas, volumen, descuentos, modelo y tarifas vigentes al activar. Ningún proveedor ni modelo se llamó, contrató o configuró para esta preparación.

## Decisiones pendientes antes de activar WhatsApp

1. Verificar de nuevo la rate card COP efectiva, el nivel gratuito y el requisito de pago de Meta. La tarifa de servicio para Colombia cambia el 1 de enero de 2027. [3]
2. Elegir entre conexión directa a Meta y un BSP luego de revisar sus condiciones, precios adicionales, tratamiento de datos y requisitos del negocio.
3. Fijar proveedor, modelo y límite mensual de IA tras revisar retención, región, DPA y uso del contenido. La menor tarifa por tokens no resuelve por sí sola privacidad ni calidad.
4. Probar con mensajes sintéticos o un número de prueba autorizado. No enviar conversaciones reales ni plantillas pagadas sin autorización.
5. Para PSE separado, crear un diseño Wompi compatible y probarlo primero en Sandbox. Esta documentación no sustituye ni modifica reservas, checkout, retornos o webhooks actuales.

## Referencias

[1]: https://docs.wompi.co/docs/colombia/widget-checkout-web/ "Wompi Web Checkout Colombia"
[2]: https://docs.wompi.co/docs/colombia/metodos-de-pago/ "Métodos de pago Wompi Colombia"
[3]: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing "Precios de WhatsApp Business Platform y rate cards"
[4]: https://developers.openai.com/api/docs/pricing "Precios de OpenAI API"
[5]: https://ai.google.dev/gemini-api/docs/pricing "Precios de Gemini API"
[6]: https://docs.anthropic.com/en/docs/about-claude/pricing "Precios de Anthropic Claude"
