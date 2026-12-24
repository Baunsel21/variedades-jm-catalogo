# Archivo histórico de seguimiento de PR #234

> Este archivo conserva un handoff de una fase anterior. Sus checks abiertos describen aquel trabajo y no son el backlog actual de `main`. El estado vigente de infraestructura, pruebas y pendientes se entrega en el informe de cierre de Fase B. La arquitectura vigente es GitHub Actions/Pages, Supabase y Cloudflare R2; Vercel no forma parte de ella.

## Tarjetas, portada y navegación

- [x] Las tarjetas de catálogo, secciones editoriales y relacionados muestran exclusivamente foto, nombre y precio. Se quitaron etiquetas comerciales y referencia/SKU visible; se conservaron metadatos, filtros, promociones, stock y alertas en la ficha. Dos productos por fila móvil y composición aprobada intactas.
- [x] Conservar hero alto, fotos desktop/móvil configurables, Nuestras Colecciones 1+2 y Más vendidos/Promociones/Ofertas cuando están configurados. No sustituir fotos reales por muestras sin rotular: `/sandbox/` mantiene datos reales; `/sandbox/diseno/` utiliza seis muestras aisladas explícitas.
- [x] Mantener el menú exclusivo de categorías de #237 y su filtro independiente. Integrar de #243 solo Escape con retorno de foco y cierre por clic exterior; no repetir menú ni toggle. Los overlays de detalle/galería/carrito/checkout conservan prioridad.
- [x] No recuperar favoritos personales, carrito en tarjeta ni navegación inferior.

## Carrito y checkout

- [x] Integrar de #238 el rechazo con `false` al superar el stock por variante: no guardar, renderizar ni anunciar éxito de una adición rechazada. Conservar su fixture y regresión sintética en el workflow único.
- [x] Carrito fullscreen, cantidades y eliminación conservados. Las miniaturas de carrito y checkout usan la fotografía de la combinación color/talla seleccionada, no la foto genérica o de otra talla.
- [x] Cédula y datos obligatorios conservados. Integrar #244: políticas solo en footer, sin párrafo redundante arriba del checkout. Tarifas/reglas comerciales aprobadas no modificadas.
- [x] Prueba focalizada en 360/390/430/1440: tarjetas, fotos por talla, rechazo de máximo sin éxito, subtotal, fullscreen, campos obligatorios, envío ficticio de ciudad y Cali, footer, Escape/clic exterior. Cero errores y cero intentos de escritura remota. Configuración de envío/contraentrega añadida solamente al adaptador sintético; submit/pagos siguen bloqueados en el build de revisión.

## Administrador Sandbox

- [x] Añadir al editor existente un panel para ordenar referencias de fotos existentes y elegir principal conservando la anterior. Cliente fijado a `xfrxvpzmderenmudegqt`, misma sesión persistida del editor, RPC admin antes de habilitar, filtros RLS precisos, guardas de sesión/producto/editor y readback obligatorio; error parcial no muestra éxito.
- [x] Regresión del módulo real con adapter en memoria: orden, conservación de principal, rollback parcial, sesión incorrecta, carreras, rechazo de referencias Production y markers del builder. Módulo y admin HTTP 200 en Preview.
- [ ] Verificar esas operaciones con sesión admin activa y fotos adicionales reales adecuadas. Falta de `product_images`, permisos RLS o límite de lectura bloquea edición explícitamente; no se aplica ninguna migración. Las pruebas locales no se declaran persistencia remota.
- [ ] Subida/reemplazo/eliminación de archivos de producto y validación real de variantes/tallas/colores/precios siguen pendientes. Esta herramienta nueva no ofrece operaciones Storage/R2 ni finge su terminación.
- [ ] Asociar las nuevas fotos editoriales y tres colecciones al contenido remoto mediante sesión del propietario; faltan categorías reales Lencería/Bodys y contenido comercial apropiado. No crear inventario o descuentos ficticios.

## Ramas, CI y Preview

- [x] Commit incremental `77fbd9771c600eea25b8e56e88423ec24e0d0861` enviado normalmente a la rama existente. Cuatro worktrees separados preservan heads de #238/#242/#243/#244 y sus historiales mediante merges normales; no force-push ni rebase destructivo.
- [x] #242 conserva CSS/workflow históricos sin enlazar la capa antigua que contradice hero/mosaico final; su test verifica estilos activos. #243 conserva la propuesta histórica sin duplicar CSS, con handlers útiles integrados selectivamente. #244 conserva políticas y footer; #245 se mantiene independiente por su alcance comercial raíz, y su aporte útil se porta al módulo Sandbox separado.
- [x] Corregir fallo real de CI en instalación de fuentes de Ubuntu 26.04: fijar únicamente el job de navegador a Ubuntu 24.04. No ocultar el fallo inicial; comprobar los checks del SHA nuevo.
- [ ] Enviar actualización final de las cuatro ramas dependientes, comprobar checks del SHA final y guardar checkpoint interno de Preview. PR #234 y relacionadas deben seguir abiertas/Draft; no publicar ni fusionar PRs automáticamente.

## Pendientes del propietario y restricciones

- [ ] Wompi/PSE: prueba Sandbox autorizada de creación/reserva/firma/webhook/conciliación/recuperación y compra aprobada; sin pagos reales.
- [ ] Telegram: credenciales/permisos y cuenta Sandbox autorizada para despliegue controlado y entrega real, deduplicación y errores. No cambiar secretos sin autorización.
- [ ] Android físico: validar en dispositivo real; Chromium responsive no lo sustituye.
- [x] Preservar cambios ajenos, PNG originales, dist, migraciones y archivos no rastreados. No modificar Production, inventario/pedidos reales, DNS, secretos ni configuración de pagos. `auto_publish=false`.
