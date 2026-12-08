# Prueba física Android + R2 Sandbox — procedimiento pendiente

**Estado actual: NO EJECUTADA.** No se usó teléfono físico, no se cargó un objeto a R2 y no se desplegó el panel. Las pruebas Node y PostgreSQL son simulaciones/scratch, no sustituyen esta prueba.

## Precondiciones obligatorias

1. Debe estar aprobada y aplicada previamente la propuesta de protección en **Supabase Sandbox `xfrxvpzmderenmudegqt`** y el Worker **`sirevya-images-sandbox`** con binding únicamente al bucket `sirevya-sandbox-images`. La versión Worker observada antes de esta propuesta era `1012c5d4-4eb4-4cf9-9708-631910cc6da9`; no se ha actualizado.
2. Usar un Android físico y una sesión administrativa existente. La contraseña nunca se copia al chat.
3. Abrir el panel privado desde un origen seguro ya permitido por el Worker. No publicar `admin.sandbox-test.html` ni hacer el panel público. No usar un hostname LAN que el Worker no permita, ni debilitar CORS. Si el origen privado necesario no está allowlisted, detenerse y pedir que se apruebe un **origen exacto**, nunca wildcard.
4. Usar un producto de prueba Sandbox dedicado, no publicado/comercial, con cantidad cero o sin venta habilitada. Si no existe uno que pueda mantenerse oculto, no crear uno ni probar contra Producto Sandbox A/B: solicitar primero que se habilite/identifique un producto de prueba aislado.
5. Generar una clave/objeto único identificable, por ejemplo `products/<ID-TEST-DEDICADO>/gallery/android-r2-<UTC_TIMESTAMP>.webp`. No reutilizar rutas de productos comerciales ni sobrescribir objetos existentes. Todas las comprobaciones y referencias deben señalar el proyecto Sandbox.

## Secuencia en el teléfono

1. En el panel privado, abrir el producto de prueba y anotar de forma local (no en un chat público) su ID y cualquier foto de prueba existente.
2. Seleccionar una imagen no comercial desde **Galería**. Esperar a que termine la lectura; comprobar que la vista previa es correcta y que el archivo estable conserva tamaño mayor que cero antes de convertir.
3. Repetir seleccionando desde **Descargas**. Elegir el documento mediante el selector Android para que la prueba cubra una URI temporal del proveedor de archivos. Después de elegirlo, esperar y completar la conversión a WebP antes de comenzar la carga; confirmar que la URI original no se vuelve a leer tras perder su permiso temporal.
4. Guardar como una foto de variante y como una imagen de galería, cada una en una clave temporal única. Registrar el SHA-256/clave que responde el Worker y comprobar desde la interfaz administrativa que la referencia guardada coincide con la clave exacta.
5. Recargar el panel y el producto de prueba. Confirmar persistencia de ambas referencias y que las imágenes vuelven a aparecer. Abrir la URL pública de cada objeto en el endpoint Worker Sandbox y comprobar que entrega `image/webp`; no asumir que una respuesta HTTP de subida equivale a persistencia de referencia.
6. Probar reemplazo sin riesgo: partir de una foto de prueba previamente guardada, seleccionar otra imagen de prueba y completar el reemplazo. Si la lectura o la carga falla, la foto anterior debe seguir referenciada y visible; no aceptar un guardado que ponga el campo en blanco.
7. Intentar seleccionar un archivo de cero bytes: debe rechazarse antes de PUT, sin cambiar la referencia anterior ni crear objeto R2. Probar un archivo que resulte mayor de 15 MiB **después de convertirlo a WebP**: debe rechazarse y conservar la referencia anterior. El límite Worker es `15 * 1024 * 1024` bytes.
8. Las lecturas parciales, `FileReader` abortado/rechazado, timeout de RPC, R2 `HEAD`/`PUT` fallido y reintentos se cubren con las regresiones automatizadas; no se debe crear una referencia ni eliminar la foto anterior cuando el estado sea incierto. En el teléfono, repetir una selección normal y verificar que no se duplican las claves ni las filas.

## Verificación y limpieza segura

- **PASS físico** solo si los pasos 2–6 se completan en un Android real, el objeto se observa servido desde el Worker Sandbox, el producto de prueba persiste tras recarga y las referencias no cambian ante un fallo controlado. Capturar la versión de Android/navegador, hora UTC, clave temporal, respuesta Worker (sin token), SHA-256 y resultado de recarga.
- **PASS de límites** requiere que cero bytes y >15 MiB no produzcan PUT/R2 ni borren la referencia previa.
- No borrar el objeto ni el producto durante esta prueba. Cuando se autorice limpiar el recurso temporal, retirar primero la referencia desde el administrador autenticado y pedir al Worker el borrado protegido de **esa clave única**. Si la claim responde `referenced`, incompleta o error, conservar el objeto. No ejecutar borrado por prefijo si puede abarcar más claves que la temporal.
- Si no se cuenta con el teléfono o con un origen administrativo privado allowlisted, detener la prueba física y reportarla como **SKIP**, no como PASS.

## Estado de esta sesión

No hay teléfono Android físico conectado ni sesión de navegador móvil autenticada disponible en este entorno. Tampoco se desplegó la propuesta ni se realizó carga real a R2. Por eso el estado correcto es **SKIP — Android/R2 físico pendiente**; solo están aprobadas las simulaciones indicadas en el README.
