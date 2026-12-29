# Información legal publicada y datos que debe aportar el propietario (28-12-2026)

Revisión de las páginas públicas de Sirevya. No se inventó ningún dato legal; solo se cambió una frase de `informacion-pagos.html` que no correspondía al checkout real.

## 1. Lo que ya está publicado (verificado en el repositorio)

| Página | Contenido relevante |
| --- | --- |
| `index.html` (modal de privacidad) | Responsable: Sirevya; ciudad: Cali, Colombia; teléfono +57 324 368 3383 (actualizado en #406); correo sirevya99@gmail.com. Datos recolectados, finalidades, cookies |
| `politica-privacidad.html` | Incluye un aviso de que, antes de usarla como aviso legal definitivo, el titular debe completar y verificar la razón social o nombre legal y su identificación |
| `condiciones-compra.html` | Cotización y disponibilidad antes de crear el pedido COD o iniciar Wompi; pagos en línea vía Wompi; COD solo para ciudades permitidas |
| `envios-entregas.html` | La tarifa se muestra en el resumen de compra; no promete plazos ni tarifas no confirmadas |
| `cambios-devoluciones.html` | Distingue novedad del producto, garantía legal, derecho de retracto y cambios comerciales |
| `informacion-pagos.html` | **Corregido:** decía que se podía "elegir la opción PSE" en el checkout, pero el checkout solo tiene Wompi y Contra entrega. Ahora explica que PSE aparece dentro de Wompi solo si está habilitado |
| `cuidado-prendas.html`, `preguntas-frecuentes.html` | Guías generales |

## 2. Datos que faltan (solo el propietario puede aportarlos)

| Campo | Dónde | Por qué |
| --- | --- | --- |
| Razón social o nombre legal completo y tipo de persona (natural o jurídica) | Modal de privacidad (`Responsable:`), `politica-privacidad.html`, pie de páginas | Ley 1581/2012 y Decreto 1377/2013 exigen identificar al responsable |
| Identificación del responsable (cédula o NIT con dígito de verificación) | Las mismas páginas | Identificar al responsable |
| Régimen tributario (no responsable de IVA / régimen común) y si expide factura electrónica | `condiciones-compra.html`, facturas | Ley 1480 art. 24 (información clara) |
| Dirección física o de notificaciones y, si aplica, datos de contacto de la persona encargada de datos | Política de privacidad | Atención de PQRS y habeas data |
| Correo dedicado o procedimiento para reclamos de datos personales | Política de privacidad | Derechos ARCO |
| Procedimiento de reclamación ante la SIC y referencia a sus canales | `cambios-devoluciones.html` o condiciones | Ley 1480 art. 50 |
| Política concreta de retracto (plazo, costo de devolución, condiciones del producto) | `cambios-devoluciones.html` | Ley 1480 art. 47 |
| Datos legales del comercio en Wompi (titular de la cuenta) | Panel de Wompi | Requisito del proveedor de pagos |

Mientras falten, las páginas mantienen el aviso existente en `politica-privacidad.html` y no presentan datos ficticios.

## 3. Pruebas

`tests/public_information_and_payment_contract_regression.mjs` (PASS): la página de pagos no sugiere un selector PSE y los métodos del checkout son exactamente Wompi y Contra entrega.
