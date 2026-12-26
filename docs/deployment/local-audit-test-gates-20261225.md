# Gates locales de seguridad y validación — 25 de diciembre de 2026

## R2: el navegador no debe borrar objetos

El panel conserva los objetos R2: `deleteOrphanedAdminProductImageIfUnreferenced` devuelve `atomic-delete-unavailable` después de revisar las referencias; `deleteSingleProductImageFromR2` y `deleteProductImagesFromR2` también se detienen con esa causa. No existe DELETE físico desde el navegador. La UI afirma que se quitó una referencia solo después de la confirmación correspondiente de Supabase y comunica por separado que el objeto R2 se conserva y la limpieza está pendiente. Tras quitar un producto, se informa la baja de la fila y se deja pendiente la limpieza de sus objetos.

La importación CSV v2 coloca imágenes en staging. Si la RPC rechaza el lote, se interrumpe o el resultado es incierto, la UI conserva el registro local mientras la limpieza física no esté confirmada e informa que los objetos R2 permanecen. Un lote confirmado mantiene sus imágenes como parte del catálogo, no como staging huérfano. La prueba `tests/admin_size_guide_image_cleanup_regression.mjs` cubre las etiquetas de estados y el bloqueo de borrado con mocks y referencias sintéticas; `tests/admin_r2_upload_compensation_regression.mjs` cubre los mensajes de compensación y la condición de limpieza del journal CSV.

La revisión paginada no evita por sí sola la carrera entre Supabase y R2. Una referencia nueva puede aparecer después del último `SELECT` y antes de un `DELETE` HTTP. Por eso no se debe restaurar el borrado desde el navegador ni tratar un escaneo sin coincidencias como autorización de borrado. El efecto operativo es que algunas fotos pueden quedar como objetos huérfanos cuando se borra el producto o se cambia una imagen.

Para habilitar limpieza en el futuro hace falta una operación backend autenticada que registre cada solicitud de borrado de forma durable e idempotente, coordine el estado de referencias con el proveedor, y permita reintentos y conciliación de resultados inciertos. Una transacción PostgreSQL no abarca una llamada HTTP a Cloudflare R2; el backend debe resolver explícitamente esa frontera. Hasta entonces, se deben conservar los objetos y documentar los huérfanos, no eliminarlos en lote.

`tests/admin_r2_upload_compensation_regression.mjs` y `tests/admin_size_guide_image_cleanup_regression.mjs` son pruebas de código con transporte y datos simulados. No prueban acceso al bucket, existencia de objetos ni borrado real en R2. En esta revisión no se ejecutaron pruebas ni servicios, y no se realizó ninguna operación real de carga, lectura o borrado en R2.

## PostgreSQL 16 y PostgreSQL 17

PostgreSQL 16.16 nativo está disponible en este equipo. En scratch local pasaron la regresión de fencing Push —incluida una espera superior a 60 segundos y una carrera real de dos sesiones— y la regresión Telegram fail-open. Los datos fueron sintéticos; los clusters, bases y temporales se eliminaron al terminar. La prueba Push no invocó `web-push`. La prueba Telegram no ejecutó scheduler, red ni mensajería.

PostgreSQL 17 nativo no está instalado en este equipo. No se instaló ningún paquete ni se inició una instancia alternativa. Los runners que requieren PG17 abortan antes de crear un cluster si no encuentran los binarios adecuados. Por tanto, PostgreSQL 17 no está validado localmente.

La suite de infraestructura comprueba de forma estática los 15 runners de Actions protegidos por el guard, los 9 runners globales deshabilitados y la clasificación de cada runner PostgreSQL detectado. Una prueba local con `psql` simulado confirma que el guard rechaza ejecuciones fuera de CI antes de conectarse y que solo acepta las dos contraseñas sintéticas declaradas por los workflows. Esto no sustituye ejecutar el servicio PostgreSQL 17 efímero de GitHub Actions.

Para la validación PG17 pendiente, se requiere un entorno temporal que aporte los binarios PostgreSQL 17 nativos y C.UTF-8, o la ejecución autorizada del workflow que usa el servicio `postgres:17`. El guard valida versión, host loopback, puerto, base, usuario, ruta de datos, listener e identificador del cluster. No se ejecutó ningún workflow ni Action durante esta revisión.

## Comandos y límites

`node scripts/validate.mjs --suite=contracts` ejecuta las regresiones de contratos y comportamiento que ya pertenecían al validador. `node scripts/validate.mjs --suite=infrastructure` ejecuta sintaxis shell, clasificación de runners y comprobaciones fail-closed. Sin argumento, `node scripts/validate.mjs` ejecuta ambas suites.

Los runners locales comparten `tests/scratch_postgres_isolation.sh`, que rechaza variables de conexión heredadas y verifica PGDATA, socket privado, versión y `system_identifier`. Las pruebas de runner no autorizan ejecutar Actions ni conectarse a Production, Supabase, Wompi, Telegram o R2 reales.

A la fecha de esta nota, no se modificaron Production ni Sandbox, no se ejecutaron migraciones remotas, no se hicieron despliegues ni publicaciones, no se enviaron mensajes o pagos y no se activaron servicios con costo. La validación de PostgreSQL 17 en Actions y cualquier comprobación contra R2 real siguen fuera de alcance.
