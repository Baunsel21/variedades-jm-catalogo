# Estado de historiales de migración Supabase — 26-dic-2026

Esta revisión consultó los historiales remotos mediante lectura de metadatos y comparó cada entorno con su directorio local correcto. No ejecutó SQL ni reparó historiales.

## Proyectos remotos

| Entorno | Proyecto | Estado | PostgreSQL | Registros de migración |
|---|---|---|---:|---:|
| Producción | `hnlbbtnfmbnbkcgegufa` | ACTIVE_HEALTHY | 17.6.1 | 101 |
| Sandbox | `xfrxvpzmderenmudegqt` | ACTIVE_HEALTHY | 17.11.0 | 109 |

## Producción

Directorio local: `supabase/migrations`.

- Archivos locales con versión: 109.
- Registros remotos: 101.
- Coincidencia exacta de prefijo de 14 dígitos: 17.
- 54 registros remotos tienen un nombre descriptivo equivalente a un archivo local, pero con una versión distinta.
- Hay dos colisiones de versión dentro del directorio local:
  - `20261114010000_admin_suppliers_expenses.sql` y `20261114010000_web_order_tracking_and_change_log.sql`.
  - `20261210180000_enable_editorial_homepage_carousel.sql` y `20261210180000_public_catalog_readonly_seo_rpc.sql`.

No asumir que una migración local con nombre similar sea idéntica a la versión remota. El timestamp es la identidad con la que Supabase compara el historial. Tampoco se debe renombrar una migración ya aplicada sin comprobar su contenido histórico y el estado de cada proyecto.

En la rama de continuación se añadieron las migraciones locales `20261227025902_20261226110000_whatsapp_ai_human_manual_reply.sql`, `20261227025905_20261226120000_whatsapp_ai_customer_opt_out.sql`, `20261227025912_20261226130000_whatsapp_ai_inbox_enqueue_ordering.sql` y `20261227025915_20261226140000_whatsapp_ai_handoff_admin_push.sql`. Ninguna debe aplicarse a un entorno remoto hasta completar la reconciliación. El prefijo `20261226110000` se dejó único tras corregir una colisión local previa.

## Sandbox

Directorio local correcto: `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations`. El archivo `supabase/config.toml` de ese workdir fija el project ref de Sandbox.

- Archivos locales con versión: 101.
- Registros remotos: 109.
- Coincidencia exacta de prefijo de 14 dígitos: 94.
- Hay 2 registros remotos cuyo nombre coincide con un archivo local, pero el timestamp difiere:
  - Remoto `20261204211508` / `sandbox_restore_public_coupon_settings_rpc`; archivo local `20261204000400_sandbox_restore_public_coupon_settings_rpc.sql`.
  - Remoto `20261213195831` / `remove_favorites_from_homepage_default`; archivo local `20261213210000_remove_favorites_from_homepage_default.sql`.
- Hay 15 versiones remotas sin archivo local con el mismo prefijo y 7 archivos locales cuyo prefijo no aparece en el historial remoto.
- Los manifiestos del repositorio enumeran 97 archivos como aplicados y 4 como pendientes. Aunque esos manifiestos suman los 101 archivos locales, no coinciden por versión con los 109 registros remotos.
- Tres entradas incluidas como aplicadas en el manifiesto no aparecen en remoto bajo ese timestamp: presentación de portada, opciones de categorías y eliminación del bloque Favoritos. El historial remoto contiene versiones próximas o con nombres similares, pero deben reconciliarse con el SQL original antes de corregir el manifiesto.
- Entre las versiones remotas que no tienen archivo local hay migraciones de Wompi, además de cambios de portada, promociones, ACL y backup del administrador. Esas migraciones protegidas no se inspeccionaron ni se modificarán.

## Corrección respecto al informe inicial

La primera comparación de Sandbox utilizó por error `supabase/migrations`, que es el directorio de Producción. La cifra correcta para Sandbox se calculó después usando su workdir aislado. No es correcto afirmar que Sandbox solo tenía una coincidencia exacta: la cifra correcta es 94 de 109.

## Decisión segura

**No ejecutar `supabase db push`, `supabase migration up`, `supabase migration repair`, ni aplicar el directorio completo en ninguno de los proyectos.** La carpeta de Sandbox también carece de algunos archivos que figuran en su historial remoto; la carpeta de Producción tiene versiones históricas renombradas y dos colisiones.

Antes de desplegar cualquier SQL:
1. Recuperar cada migración histórica no protegida desde su commit/artefacto original, sin inferir el contenido por el nombre.
2. Comparar el SHA/contenido de cada archivo con su versión realmente aplicada.
3. Reconciliar manifiestos y timestamps con un plan explícito por proyecto.
4. Mantener fuera del alcance todos los cambios y pruebas de Wompi.
5. Probar las migraciones nuevas en PostgreSQL 17 scratch con fixtures sintéticos, sin datos ni servicios remotos.

## WhatsApp

La consulta de funciones Edge y tablas no encontró tablas ni funciones `whatsapp-ai` desplegadas en Producción o Sandbox. Las migraciones nuevas de bot permanecen en GitHub, sin aplicación remota. La respuesta humana, el bot, la outbox y el scheduler no deben declararse operativos hasta que su secuencia de migración se valide y despliegue de forma aislada.

No se aplicaron migraciones ni SQL remoto, no se desplegaron Edge Functions, no se alteraron datos, pedidos, inventario, secretos, configuración de pagos o buckets.


## Actualización de reconciliación por proyecto — 27-dic-2026

Esta sección supersede los recuentos y el estado WhatsApp del corte 26-dic anterior.

| Entorno | Registros remotos actuales | Archivos SQL activos locales | Alcance de trazabilidad fijado |
|---|---:|---:|---|
| Producción | 118 | 111 | 24 fuentes exactas cubiertas por regresión; no es paridad completa |
| Sandbox | 126 | 122 (118 aplicadas en el workdir seguro + 4 pendientes locales) | 24 fuentes exactas cubiertas por regresión; 8 versiones remotas excluidas explícitamente |

### Sandbox: 8 versiones remotas excluidas del workdir seguro

El manifiesto `tests/fixtures/sandbox_migration_history.manifest` enumera 118 fuentes aplicadas permitidas en el workdir aislado. No representa por sí solo todas las filas remotas: `tests/fixtures/sandbox_excluded_applied_migrations.manifest` registra las 8 versiones restantes que completan las 126 filas remotas:

- Seis versiones relacionadas con Wompi/checkout/reservas quedan protegidas y fuera de cualquier modificación o replay.
- Dos migraciones temporales de bootstrap de secretos (`20261227032507` y `20261227032528`) se preservan como SQL histórico bajo `docs/deployment/applied-migration-sources/`; no están en el glob activo de Supabase CLI. El RPC temporal ya no existe y el helper Edge de bootstrap quedó desactivado.

La regresión `tests/sandbox_migration_isolation_regression.mjs` comprueba 118 fuentes aplicadas del workdir + 4 pendientes + 8 versiones excluidas, sin que las excluidas entren en el directorio activo.

### Fuentes y estado de WhatsApp

- Las fuentes exactas de 15 migraciones WhatsApp/Push/seguridad de catálogo se encuentran en los directorios versionados específicos de Producción y Sandbox; las pruebas de huellas fijan 24 fuentes totales por entorno (9 fuentes históricas anteriores + 15 nuevas).
- Los dos SQL de bootstrap temporal se archivan y se verifican por huella en una tercera prueba; no se ejecutan ni se reponen.
- Las seis Edge Functions de WhatsApp/Push están desplegadas en ambos proyectos, pero el canal no está conectado: no se confirmaron credenciales Meta, no hay jobs `pg_cron` de WhatsApp/Push y las colas están vacías. No se enviaron mensajes.
- `ADMIN_PUSH_ENABLED` en Vault de Producción se dejó en `false`; no hay suscripciones Push. El helper de bootstrap Push responde `401` sin JWT y ya no puede escribir secretos.

### Decisión operativa

La reconciliación de fuentes históricas sigue siendo parcial. No ejecutar `supabase db push`, `migration up` ni `migration repair` hasta cotejar individualmente las fuentes restantes por entorno. El helper `scripts/supabase-sandbox-migrations.sh --apply` ahora falla de forma cerrada mientras `sandbox_pending_migrations.manifest` contenga cualquier pendiente; `--check` sigue siendo solo lectura. Esto impide que las dos migraciones Wompi Sandbox pendientes o cualquier candidato no reconciliado entren en un `db push` masivo. Los cambios de este corte no modificaron Wompi, PSE, checkout, reservas, pedidos, pagos ni inventario.
