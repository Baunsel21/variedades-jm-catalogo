# Sirevya — módulos independientes de catálogo y control administrativo

Fecha: 8 de diciembre de 2026

## Alcance y estado

Este paquete añade dos herramientas autocontenidas para integrar después en las páginas existentes. No modifica sandbox/index.html, index.html, admin.html, storefront-homepage.js, storefront-homepage-admin.js, checkout, pagos, inventario, Supabase, R2 ni secretos.

Los módulos están listos en archivos nuevos; todavía no están conectados al HTML, por lo que no aparecen en la página hasta que Manus realice los puntos de integración indicados más abajo.

## 1. Catálogo público — filtro de rango de precio COP

Archivos:
- sandbox/catalog-price-filter.js
- sandbox/catalog-price-filter.css
- tests/catalog_price_filter_module_regression.mjs

Qué añade:
- Precio mínimo y máximo, o cualquiera de los dos por separado.
- Límites inclusivos en pesos colombianos enteros.
- Usa el precio público efectivo, por lo que puede recibir productPublicUnitPrice(product) y respetar promociones vigentes.
- Valida valores negativos, decimales, notación exponencial y rangos invertidos.
- Si el rango está temporalmente inválido, no oculta productos mientras el comprador corrige los valores.
- Botón para quitar el rango, estado accesible aria-live y estilo rubí/blanco.
- No guarda preferencias en localStorage, no llama Supabase y no cambia el estado de stock.

Integración requerida por Manus:
1. Cargar catalog-price-filter.css después de storefront-ruby.css.
2. Cargar catalog-price-filter.js como script clásico después del módulo del catálogo, antes de cerrar body.
3. Crear una instancia con el productPublicUnitPrice que ya usa la tienda y render como callback de cambio.
4. Montar el control dentro del #filterPanel existente.
5. Añadir la condición if (!sirevyaPriceFilter.matches(p)) return false; dentro del predicado de productos.filter, después de los filtros existentes de disponibilidad, comerciales, favoritos, texto/categoría y variante.

Ejemplo de integración (usar en el ámbito donde ya existen render y productPublicUnitPrice):

    const sirevyaPriceFilter = window.SirevyaCatalogPriceFilter.create({
      getPrice: product => productPublicUnitPrice(product),
      onChange: () => render()
    });
    sirevyaPriceFilter.mount(document.getElementById('filterPanel'));

La instancia devuelta por mount expone matches(product), getRange(), setRange(), clear() y destroy().

No reemplazar el panel actual ni su lógica de filtros. La nueva condición es aditiva.

## 2. Administrador — salud y calidad del catálogo

Nota de coexistencia: el administrador existente ya incluye la herramienta «Importación CSV · vista previa». Este paquete no crea otro importador ni reemplaza ese flujo; añade un control de calidad del catálogo como herramienta complementaria.

Archivos:
- admin/catalog-health-panel.js
- admin/catalog-health-panel.css
- tests/admin_catalog_health_module_regression.mjs

Qué añade:
- Porcentaje de registros sin incidencias detectadas.
- Alertas de nombre vacío, referencia/SKU ausente o duplicado, precio no válido, categoría ausente y fotografía principal ausente.
- Resumen de productos en stock, agotados y stock no verificable.
- Filtro de incidencias y botón opcional para abrir el producto usando la acción que ya tenga el administrador.
- Adaptadores para que Manus conecte el modelo real de productos, su cálculo de stock y el resolvedor actual de imágenes.

Integración requerida por Manus:
1. Cargar el CSS y JS en el administrador Sandbox solo después de verificar la sesión y el rol administrativo.
2. Crear un contenedor propio (por ejemplo #catalogHealthPanel) en la sección administrativa de catálogo.
3. Montarlo cuando la lista real de productos esté cargada.

Ejemplo de integración (sustituir openExistingProductEditor por la función real del panel):

    const catalogHealthController = window.SirevyaCatalogHealth.mount(
      document.getElementById('catalogHealthPanel'), {
        products: productos,
        getStock: product => productStockTotal(product),
        getImageUrls: product => productImages(product),
        getPrice: product => product.sale_price,
        onOpenProduct: product => openExistingProductEditor(product.id)
      }
    );

Después de recargar el catálogo en el administrador, llamar:

    catalogHealthController.refresh(productos);

Este módulo es de solo lectura. No contiene llamadas de red, Supabase, almacenamiento del navegador ni operaciones de escritura. No crea ni cambia productos, precios, fotografías, stock, SKU o categorías. Los campos y adaptadores deben verificarse con el HTML privado y el modelo de producto que Manus esté usando antes de montarlo.

## 3. Validación

Workflow independiente: .github/workflows/catalog-admin-toolkit-check.yml

Ejecuta:
- node --check para los dos módulos.
- tests/catalog_price_filter_module_regression.mjs.
- tests/admin_catalog_health_module_regression.mjs.

El workflow tiene permisos contents: read, no despliega y no requiere secretos.

## 4. Reglas de integración

- No copiar estos archivos dentro de admin.html o sandbox/index.html; cargarlos como módulos externos.
- No renombrar los globales SirevyaCatalogPriceFilter y SirevyaCatalogHealth sin actualizar las pruebas.
- No duplicar el sistema actual de búsqueda, variantes, disponibilidad, promociones, favoritos o categorías.
- El filtro de precio debe combinarse con los predicados existentes, no sustituirlos.
- La auditoría debe consumir la misma función confiable de stock y el mismo resolvedor de imágenes que el administrador ya utiliza.
- La auditoría debe ejecutarse solo para administradores autenticados; no cargarla en la tienda pública.
- Conservar el tema #7b1730 rubí, superficies blancas y texto carbón.
- No fusionar ni desplegar a Producción como parte de esta integración.

## Para Manus

Revisar esta guía y los cuatro módulos/pruebas. Integrar los dos scripts externos en el lugar apropiado de las páginas que ya está trabajando, hacer la unión con los callbacks reales del proyecto y entregar evidencia E2E en Sandbox. Mantener separados los archivos nuevos y evitar reescribir la lógica ya existente.


## Evidencia de validación

HEAD de código final de los dos módulos: 247187a145e17496c54bdf45f8a0928ffeaf7ceb.

- GitHub Actions PR run #48002968436 — SUCCESS (primera integración de ambos módulos).\n- GitHub Actions push run #48003137164 — SUCCESS (hardening de filas malformadas y estado vacío del catálogo).
- Sintaxis Node 22 de ambos módulos — PASS.
- Prueba del rango COP — PASS.
- Prueba de auditoría de catálogo, SKU duplicados, adaptadores, filas malformadas e inmutabilidad — PASS.

La validación cubre los módulos aislados. No sustituye la prueba E2E después de conectarlos a los HTML privados y públicos que Manus está preparando.


## Estado de integración del filtro (8 dic 2026)

El módulo ya no está solo aislado: la rama final de PR #169 incorpora `sandbox/catalog-price-filter-integration.js` al builder del Preview. El adaptador monta el filtro dentro del panel existente del catálogo Sandbox, usa `productPublicUnitPrice` para respetar promociones, compone `productMatchesCommercialFilters` sin reescribir `render()` y solicita render tras cada cambio. La prueba `tests/catalog_price_filter_integration_regression.mjs` cubre montaje, promoción, rango válido/inválido y limpieza.

El montaje queda limitado al Preview aislado con marcador explícito Sandbox. La página pública/Producción no carga este adaptador. Para integrar el control en la tienda comercial después, Manus deberá hacer una conexión deliberada y validada con el catálogo autorizado, no copiar automáticamente el script del Preview.


## Revisión complementaria de salud del catálogo y filtro COP — 9 dic 2026

Se agregaron correcciones de borde en una rama auxiliar apilada sobre PR #187, sin tocar el HTML ni los builders que Manus está utilizando:

### Panel de salud
- `aria-labelledby` ahora referencia un ID real del título.
- Los títulos usan IDs únicos por instancia del panel.
- La extracción de metadatos de imágenes revisa todos los alias soportados; un `url` vacío no oculta `image_path` o `src`.
- JSON-like malformado o demasiado grande se clasifica como referencia inválida, no como una ruta relativa válida.
- Las referencias cíclicas se cortan mediante `WeakSet`, evitando que una fila malformada interrumpa el análisis completo.

### Filtro COP
- El precio admite solo números o cadenas de dígitos enteros; booleanos, arrays y objetos ya no se convierten accidentalmente en un importe mediante `Number(...)`.
- El método público `setRange()` sincroniza los campos de una instancia ya montada.
- El método público `clear()` limpia ambos inputs, actualiza el estado accesible y notifica al renderizador.

### Evidencia
- GitHub Actions push run #48310274072 — SUCCESS para las pruebas del panel de salud.
- GitHub Actions push run #48310654166 — SUCCESS para filtro COP, módulo de salud e integración Sandbox autenticada.
- No se ejecutaron escrituras remotas, migraciones, pagos ni despliegues.


### Lista de incidencias en catálogos grandes y filas defectuosas
- La lista del panel muestra hasta 100 productos inicialmente y ofrece «Mostrar más productos» en bloques de hasta 100. No oculta silenciosamente las incidencias posteriores.
- Los filtros de incidencias vuelven al límite inicial para que la navegación sea predecible.
- La extracción de identidad de producto ahora aísla getters defectuosos: una fila con `id`/ `product_id` que arroje una excepción queda como identidad no disponible y no interrumpe toda la auditoría.

**CI final:** GitHub Actions push run #48311184921 — SUCCESS. Los tres pasos (filtro COP, módulo de salud y integración autenticada Sandbox) pasaron.


El API del filtro COP también trata un rango externo `null` como estado vacío válido, en vez de lanzar una excepción. La regresión automatizada incluye este caso. Validación más reciente: GitHub Actions run #48311415517 — SUCCESS.


### Integridad de datos URI de imagen

Las referencias `data:image/*;base64` ya no se aceptan solo por su forma textual. El auditor decodifica el prefijo Base64 localmente y comprueba la firma binaria correspondiente al MIME declarado (PNG, JPEG, WebP, GIF o AVIF). No descarga el recurso ni ejecuta contenido. Se agregaron regresiones para Base64 malformado y para un MIME JPEG que contiene bytes PNG.

**CI:** GitHub Actions run #48311846547 — SUCCESS.


### Reintento de carga del adaptador administrativo
Si el archivo JS del panel de salud falla por una caída transitoria, el adaptador ahora elimina el elemento `script` fallido y restablece la promesa de recursos para permitir un nuevo intento en la siguiente actualización autenticada del inventario. La hoja de estilos no se duplica durante el reintento.

Se añadió `tests/admin_catalog_health_resource_retry_regression.mjs`, que simula el primer fallo, dispara una segunda carga, evalúa el módulo real y confirma que el panel se monte.

**CI:** GitHub Actions run #48312296551 — SUCCESS; sintaxis, filtro COP, módulo read-only, integración autenticada y reintento de recursos pasaron.


El adaptador Sandbox del filtro COP valida ahora tanto `sale_price` como el precio público/promocional efectivo sin coerción de booleanos, arreglos u objetos a números. El workflow también hace `node --check` de `sandbox/catalog-price-filter-integration.js` y observa ese archivo en sus rutas de activación.


### Optimización del panel y tolerancia a fallos del editor
- El análisis del catálogo ahora se recalcula solo cuando se monta o se reciben productos nuevos mediante `refresh()`. Cambiar el filtro de incidencias o pulsar «Mostrar más» reutiliza el informe ya calculado; esto evita recorrer dos veces todo el catálogo al paginar una lista grande.
- La regresión del catálogo de 105 incidencias verifica que filtros/paginación no incrementan el número de lecturas de precio y que `refresh()` sí procesa el nuevo conjunto de productos.
- El botón «Revisar producto» encapsula la excepción que pueda lanzar el callback del editor anfitrión; una navegación fallida no interrumpe el panel ni el resto de la vista.

**CI:** GitHub Actions run #48314612394 — SUCCESS (sintaxis, filtro COP, salud read-only, integración autenticada y recuperación de recursos).


### Exportación local de incidencias a CSV
El panel de salud incorpora el control **Exportar CSV**, que descarga las incidencias del filtro seleccionado para su revisión en hojas de cálculo. El archivo incluye nombre, referencia/SKU, descripción, código de incidencia y severidad; no exporta URLs de medios ni datos internos de sesión.

La serialización aplica comillas CSV, duplicación de comillas internas, CRLF y BOM UTF-8. Los valores que podrían interpretarse como fórmulas de hoja de cálculo (incluidos prefijos precedidos por espacios o controles) se neutralizan con apóstrofo. La descarga usa Blob y una URL temporal del navegador, que se revoca después; no hace llamadas de red, no consulta Supabase y no escribe datos.

Se añadió `tests/admin_catalog_health_csv_export_regression.mjs` para comprobar BOM, encabezados incluso con catálogo vacío, CRLF, comillas/saltos de línea, neutralización de fórmulas, filtrado y contrato read-only. El control tiene estilos accesibles de foco/estado deshabilitado y un mensaje `aria-live` que confirma la generación o explica por qué no pudo descargarse.


### Validación estricta de precios y stock del catálogo
La auditoría ya no convierte implícitamente booleanos, arrays u objetos a números. Los precios y las cantidades se aceptan solo como enteros seguros o cadenas compuestas por dígitos; valores mal tipados quedan como precio inválido o stock desconocido. Esto evita interpretar `true` como COP 1 o como una unidad de inventario.

Se añadieron regresiones para precios booleanos/array/object, stock booleano de producto y variante, y cadenas numéricas válidas. La vista distingue stock desconocido del stock real; no inventa cantidades.


### Revisión de colores y combinaciones de variantes
La auditoría read-only ahora informa dos incidencias nuevas:
- `invalid_variant_hex`: una variante tiene un HEX presente pero malformado (por ejemplo, `rgb(...)`, un color CSS o una longitud incorrecta). Un HEX vacío sigue siendo opcional.
- `duplicate_variant`: dos variantes comparten la misma combinación normalizada de color/talla. La comparación ignora mayúsculas, acentos y espacios externos; el alias legado “Sin color” se normaliza al color vacío.

Las regresiones incluyen un duplicado “Azul petróleo”/“AZUL PETROLEO” en la misma talla, un valor CSS inválido y variantes válidas del mismo color en tallas diferentes. La auditoría solo señala; no cambia variantes ni inventario.


### Detalle accionable para errores de variantes
Las incidencias `invalid_variant_hex` y `duplicate_variant` incluyen ahora detalle concreto:
- HEX inválido: color, talla y valor guardado que no cumple `#RRGGBB`.
- Combinación duplicada: color/talla normalizados y números de filas de variante que colisionan.

El panel muestra el detalle bajo el nombre del producto y la exportación CSV añade la columna `Detalle`, para que el administrador sepa qué combinación corregir sin abrir una a una todas las variantes. La prueba cubre texto exacto de variante, exportación del detalle y la cabecera CSV extendida. La auditoría sigue siendo read-only.


### Tolerancia a metadatos de variante malformados
La auditoría aísla fallos de acceso a la lista de variantes o a los campos `color`, `size` y `color_hex`. Una fila ilegible ya no interrumpe el análisis del resto del catálogo; se registra como `malformed_variant_metadata` con número de fila y descripción del fallo. El stock de esa estructura se conserva como desconocido, no se calcula a partir de datos incompletos. El detalle también se exporta a CSV.
