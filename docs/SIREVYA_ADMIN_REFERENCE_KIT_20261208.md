# Sirevya — kit visual independiente para el administrador

Fecha: 8 de diciembre de 2026

## Objetivo

Entregar a Manus un sistema visual reutilizable que acerque el administrador a la referencia aprobada: menú lateral oscuro, vino rubí activo, superficies blancas, fondos blush, formularios ordenados, vista previa de portada, filas ordenables de secciones e interacción responsive.

## Archivos

- \`admin/catalog-admin-reference.css\`: estilos namespaced.
- \`tests/admin_reference_css_regression.mjs\`: controles de contrato visual.
- \`.github/workflows/admin-reference-css-check.yml\`: verificación aislada.

En la rama unificada, la integración se realizó en admin.html con un cambio visual acotado: se carga el CSS namespaced y la clase legacy se activa únicamente después de validar sesión y rol. No se cambia la autenticación ni la persistencia.

## Integración aplicada

La rama unificada carga este CSS desde `admin.html`. La clase `sirevya-admin-reference-legacy` se añade solo después de que `startApp()` confirma la sesión y `is_store_admin()`; `lockAdminPanel()` la retira al cerrar o invalidar la sesión.

El editor de portada renderizado por `storefront-homepage-admin.js` hereda los mismos tokens rubí/blush (`--primary`, `--surface`, `--border`, `--text`) y recibe reglas namespaced para tarjetas, formularios, cargas, vista previa y estados móviles; su lógica de persistencia y validación no se duplica.

El panel de salud también está montado dentro de Inventario. Es de solo lectura, analiza el array `productos` ya cargado por el administrador y abre `editarProducto()` al revisar una incidencia; no realiza consultas propias ni cambia registros.

## Integración segura

Para el `admin.html` legacy que ya tiene `.sidebar`, `.navbtn`, `.main`, `.topbar` y `.content`, hay un atajo de compatibilidad: cargar el CSS y añadir `sirevya-admin-reference-legacy` a `body` **solo después** de que la guardia de autenticación existente haya validado la sesión/rol. Eso recolorea la estructura existente sin cambiar markup ni listeners. Para una estructura nueva, usar `.sirevya-admin-reference` y sus clases de layout.

1. En la rama unificada de Manus, añadir \`<link rel="stylesheet" href="./catalog-admin-reference.css">\` dentro del HTML administrativo Sandbox después de la hoja actual del administrador. Ajustar la ruta final al lugar real en que se copie el archivo; no usar una URL pública de producción.
2. Envolver únicamente el layout visual autenticado existente en \`.sirevya-admin-reference\`. Mantener la comprobación de sesión/rol actual como guardia; el CSS no es control de acceso.
3. Aplicar las clases a los elementos existentes, reutilizando los callbacks actuales para abrir secciones, cambiar imagen, reordenar, activar/desactivar y guardar.
4. No duplicar controles, importadores, formularios ni listeners. No escribir una segunda implementación de persistencia.
5. Para navegación móvil, el contenedor puede alternar \`.is-sidebar-open\`; el botón existente conserva su handler y el overlay puede llamar al mismo cierre que ya usa el panel.

## Esqueleto de integración ilustrativo

Adaptar la estructura a los nodos reales del administrador; no pegarla como reemplazo de \`admin.html\`.

    <div class="sirevya-admin-reference">
      <aside class="sirevya-admin-sidebar">
        <a class="sirevya-admin-brand"><strong>Sirevya</strong><span>Panel Administrativo</span></a>
        <nav class="sirevya-admin-nav">
          <!-- Conservar aquí los enlaces y callbacks actuales -->
          <a class="sirevya-admin-nav-link is-active" aria-current="page">Portada (Hero)</a>
        </nav>
        <div class="sirevya-admin-sidebar-spacer"></div>
        <!-- Cierre de sesión existente -->
      </aside>
      <main class="sirevya-admin-content">
        <header class="sirevya-admin-page-header">
          <div><h1>Configuración de Portada</h1><p>Personaliza la experiencia de inicio</p></div>
        </header>
        <!-- Vista previa y formulario existentes dentro de sirevya-admin-card -->
        <!-- Botón Guardar existente dentro de sirevya-admin-savebar -->
      </main>
    </div>

## Componentes incluidos

- Sidebar y navegación active/hover, navegación secundaria y pie de sesión.
- Encabezado de página y breadcrumb.
- Cards blancas, grid de formulario, inputs/select/textarea con focus visible.
- Editor de hero de dos columnas, preview de imagen y acciones de carga.
- Dropzone visual, barra de acciones de imagen, botón separado de eliminar y cuadrícula de medios.
- Layout de configuración con preview sticky de 16:9 y copia de ejemplo.
- Lista visual de secciones con handle para reusar el ordenamiento ya existente.
- Switch visual que representa el estado aria-checked que el controlador actual ya administra.
- Barra sticky de acciones Guardar/Cancelar.
- Estados visuales success/error; el texto y la verdad del estado vienen del controlador actual.
- Breakpoint de menú drawer y contenido móvil, reduced motion.

## Reglas

- Todos los selectores están namespaced dentro de \`.sirevya-admin-reference\`; no cambian botones, formularios, inputs o navegación globales.
- La clase \`.is-active\`/atributo \`aria-current\` describen la ruta activa; no cambian permisos.
- El switch requiere \`aria-checked\` actualizado por la lógica real, no solo CSS.
- No agregar atributo de estado de guardado hasta recibir respuesta real del backend.
- El preview no debe cargar ni copiar productos, precios, stock, fotos privadas ni datos personales de Producción.
- Conservar el sistema real de autenticación, subida R2, guardado y confirmación de errores.
- No habilitar la ruta pública al panel administrativo.

## Validación

El workflow de esta rama revisa presencia de las clases requeridas, tokens rubí/blush, breakpoints, focus visible, reduced motion y que los estilos de componentes sigan namespaced. No prueba el HTML privado ni la persistencia; eso se valida una vez que Manus asocie las clases a sus nodos reales.
