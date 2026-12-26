# Sirevya — estado operativo de WhatsApp

**Corte documental:** 26 de diciembre de 2026  
**Base de esta nota:** head observado del PR #321, commit `0b3fbef86bb911e757ba28386919d7d3387e402b`.  
**Rama de documentación:** `docs/whatsapp-operational-status-pr321-20261226`.

Esta nota consolida el estado conocido para evitar repetir trabajo y distinguir implementación, pruebas sintéticas y conexión productiva. No habilita servicios ni autoriza despliegues.

## Estado resumido

| Área | Estado al corte | Lo que no debe suponerse |
|---|---|---|
| Webhook y recibos | Código y pruebas sintéticas para recepción, lotes, deduplicación y orden monotónico | No hay tráfico real de Meta verificado |
| Leases y procesamiento | Controles de lease, expiración y compare-and-set implementados y probados en scratch | No equivale a operación programada en producción |
| Cola humana | Paginación keyset: hasta 50 visibles, cursor `(created_at,id)`, detección de página siguiente | No significa que exista un administrador de WhatsApp conectado |
| Reanudación del bot | Reanudación atómica con validación administrativa y controles de lease | No activa por sí misma el bot ni el envío |
| Catálogo y variantes | Consultas diseñadas para reutilizar las fuentes/RPC públicas existentes | No hay catálogo paralelo ni conexión productiva confirmada |
| Combos y descuentos | Lectura saneada de reglas y pasos disponibles desde la RPC pública existente | El worker no calcula ni garantiza el precio final del checkout |
| IA | Desactivada | No existe conversación generativa real habilitada |
| Envíos | Sender/dispatcher productivo desactivado; el dispatcher existente cubre texto | No hay envío real confirmado; medios/fotos no están integrados |
| Pedidos y pagos | El bot no crea pedidos, reservas ni pagos | No consultar ni afirmar estados de pedidos |
| Meta | No conectada | No hay app/número/webhook productivo configurado y probado |
| Operación periódica | Pendiente | No asumir que worker/dispatcher se ejecutan automáticamente |

## Cola humana: comportamiento ya implementado

La implementación más reciente usa paginación keyset, solicita 51 filas para mostrar como máximo 50 y detectar si hay otra página. El cursor se compone de `(created_at,id)`; evita `OFFSET` y conteos totales. Los identificadores PostgreSQL `bigint` se transportan como texto para evitar pérdida de precisión en JavaScript. La interfaz permite anterior, siguiente y actualización. Si una consulta falla, conserva la página que ya estaba visible y presenta el error en lugar de mostrar una cola vacía.

Por tanto, cualquier documento anterior que describa la cola como «limitada a 50 sin paginación» debe actualizarse: el límite de 50 corresponde al tamaño de página, no al total de casos.

## Límites comerciales y de seguridad

- Las respuestas deben basarse en el snapshot de catálogo disponible y en las fuentes existentes de la tienda.
- No inventar precios, tallas, colores, cantidades, disponibilidad, promociones ni estados de pedidos.
- Las reglas de combos describen el beneficio configurado; la disponibilidad y el precio final deben ser validados por el catálogo/checkout vigente.
- Las operaciones administrativas requieren identidad y autorización; las acciones sensibles no se deben habilitar sin un número administrativo aprobado y controles comprobables.
- No registrar ni exponer tokens, secretos, payloads sensibles ni datos personales en logs.
- No enviar mensajes a clientes sin consentimiento/opt-in y autorización explícita.
- Mantener desactivados IA y envío productivo hasta completar las puertas de activación de este documento.
- No contratar proveedores, comprar créditos, habilitar facturación ni activar planes pagos sin aprobación expresa del propietario.

## Bloqueos para una prueba real de WhatsApp

1. Crear/configurar la app y cuenta empresarial de Meta, asociar un número de prueba/negocio y conceder permisos necesarios.
2. Registrar y verificar el webhook HTTPS en Meta.
3. Configurar los secretos requeridos de forma segura en el entorno autorizado. Nunca poner sus valores en Git, issues, logs ni documentación:
   - `WHATSAPP_VERIFY_TOKEN`
   - `WHATSAPP_APP_SECRET`
   - `WHATSAPP_DATA_ENCRYPTION_KEY`
   - `WHATSAPP_PSEUDONYM_KEY`
   - `WHATSAPP_ACCESS_TOKEN`
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `WHATSAPP_GRAPH_API_VERSION`
   - `WHATSAPP_DISPATCHER_TOKEN`
   - `WHATSAPP_WORKER_TOKEN`
4. Aprobar un único chat/número de prueba con opt-in explícito y acordar el contenido permitido.
5. Ejecutar una prueba end-to-end controlada de recepción, respuesta, reintento, duplicado, error y atención humana. No usar clientes reales como prueba inicial.
6. Definir invocación periódica autenticada del worker/dispatcher, sin exponer endpoints ni tokens.
7. Implementar y verificar consentimiento, baja y purga operativa programada antes de ampliar el uso.
8. Definir acceso administrativo autorizado antes de habilitar consultas sensibles.
9. Integrar soporte de fotos/medios si forma parte del alcance comercial requerido.

## Secuencia recomendada para terminar

1. Cerrar la corrección del editor y la protección de regresiones del PR #321; conservar el PR sin merge hasta autorización del propietario.
2. Integrar/publicar únicamente después de la decisión expresa del propietario.
3. Configurar Meta y secretos en entorno seguro, sin introducir gastos ni activar IA.
4. Validar primero un chat de prueba autorizado con respuestas deterministas y catálogo vigente.
5. Completar scheduler, consentimiento, baja, purga y controles administrativos.
6. Evaluar IA o servicios pagos solo después de presentar costos y obtener autorización explícita.

## Evidencia y límites de esta nota

El informe de cierre del PR #321 reporta suite local aprobada, scratch PostgreSQL 17.12 en GitHub Actions y ocho checks aprobados; el workflow de despliegue fue omitido. Esta nota no vuelve a ejecutar esas pruebas ni declara una conexión real. Los detalles de código descritos arriba corresponden al estado comunicado para el commit base indicado y deben contrastarse con cualquier commit posterior antes de activar el servicio.

**Regla de continuidad:** no repetir pruebas aprobadas sin un cambio que las justifique; no reescribir componentes que ya funcionan; corregir documentación obsoleta cuando cambie el comportamiento real; no fusionar, desplegar ni activar servicios sin autorización.


## Recorrido de compra: capacidad pendiente

La respuesta determinista actual de recomendación presenta nombres y precios del catálogo, pero no se debe presentar como un flujo de compra completo. En el código revisado no se observó una acción que cree un pedido, reserve inventario o inicie un pago desde WhatsApp; tampoco se observó un enlace de producto generado en esas respuestas.

Para completar la ayuda comercial sin duplicar el checkout:

1. La inspección del generador existente `scripts/generate_product_seo.mjs` confirma una ruta pública de ficha `/productos/{uuid}/` (`productPath` valida que el identificador sea UUID). El mismo generador conserva un enlace de respaldo al storefront con `/?producto={uuid}&categoria={categoría}`. No inventar slugs ni interpolar identificadores sin validarlos.
2. La respuesta del bot todavía no usa esos enlaces en la rama del PR #321. En la rama paralela `feat/whatsapp-product-links-20261226` se implementó una primera fase: recomendaciones, consultas de precio/disponibilidad/color/talla y combos incluyen la ficha canónica; los IDs que no sean UUID válidos usan solo el catálogo oficial. También se añadió la intención `purchase`, que guía a seleccionar variante, carrito y checkout oficial sin crear pedidos ni reservas. La intención no selecciona arbitrariamente el primer producto si el cliente no lo identifica: pide nombre/referencia y solo retoma un producto previo si sigue disponible. Se portó además una corrección posterior de Manus que prioriza preguntas de precio de combos sobre el precio individual, con regresión específica. La regresión `whatsapp_ai_conversation_regression.mjs` se amplió y ya forma parte de `scripts/validate-contracts.mjs`. Esta rama paralela todavía no está fusionada ni tiene CI ejecutado; falta ejecutar la suite y revisar integración.
3. Mantener selección de variante, validación final de stock, carrito, cálculo de envío, creación del pedido y pago en los flujos existentes de la tienda.
4. Si el cliente comparte una variante o pide cerrar la compra por chat, guiarlo al checkout oficial o derivar a una persona; no recoger datos financieros ni prometer reservas.
5. Solo estudiar creación/consulta de pedidos por WhatsApp después de definir autenticación, consentimiento, idempotencia y permisos administrativos, y de reutilizar las mismas operaciones seguras de la tienda.

El hallazgo de la ruta pública reduce la incertidumbre de implementación. La rama paralela ya incorpora los enlaces en el código, pero no demuestra todavía su funcionamiento desde WhatsApp ni en Producción. Es un avance de desarrollo aislado, no una regresión confirmada ni un cambio incluido en el PR #321.

## Integración pendiente entre ramas paralelas

Durante esta revisión, la rama de PR #321 avanzó respecto del commit base `b583c0b77f552852986881617f5d3119c0c7ed8c`. La rama paralela `feat/whatsapp-product-links-20261226` contiene 20 commits propios sobre esa base y modifica `core.mjs`, `recommendation.mjs` y `whatsapp_ai_conversation_regression.mjs`, que también son archivos tocados por la actualización posterior de PR #321. La comparación de ramas indica divergencia; no se debe fusionar, hacer cherry-pick ni abrir un PR de integración hasta recuperar el SHA exacto del head actual, revisar el diff del commit posterior de Manus y portar los enlaces/guía de compra encima de ese estado conservando sus cambios.

La rama de documentación es independiente y solo agrega/actualiza archivos bajo `docs/deployment/`; no cambia código ni despliega. Se añadió `whatsapp-prelaunch-qa-checklist-20261226.md` con escenarios de catálogo, compra, combos, seguridad, webhook, cola humana, consentimiento, baja, purga y puertas de activación.

## Último movimiento observado en PR #321

La rama de PR #321 avanzó hasta el commit `0b3fbef86bb911e757ba28386919d7d3387e402b` (`fix(pr321): restore homepage JSON drafts and route combo price queries`). Además de priorizar la intención de promoción cuando una pregunta combina precio y combo, el commit incorpora importación explícita de respaldo JSON del editor de portada: valida proyecto/usuario autenticados, tamaño máximo 2 MiB, sesión/generación, confirmación del usuario y respaldo local; no llama RPC ni guarda en Producción. Añade regresiones para archivo ajeno, cancelación y tamaño excesivo.

En la consulta de Actions para este SHA, SEO, galería, safety, hotfix Android, Wompi recovery y PostgreSQL 17 scratch terminaron correctamente. Dentro del workflow Sandbox, el job `wompi-scratch` también terminó correctamente; el job `regressions` seguía ejecutando validación cruzada y conservaba pruebas de navegación, Wompi y Telegram pendientes. No declarar la suite completa hasta que el run termine.
