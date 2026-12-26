# Estado de historial de migraciones Supabase — 2026-12-26

## Resultado de lectura

Consulta realizada en modo de solo lectura mediante el historial de migraciones de Supabase y el directorio `supabase/migrations` de la rama `assist/sirevya-whatsapp-human-reply-20261226`.

| Entorno | Estado | PostgreSQL | Filas de historial remoto | Coincidencias exactas entre versión remota y prefijo local |
|---|---|---:|---:|---:|
| Producción (`hnlbbtnfmbnbkcgegufa`) | ACTIVE_HEALTHY | 17.6.1 | 101 | 17 |
| Sandbox (`xfrxvpzmderenmudegqt`) | ACTIVE_HEALTHY | 17.11.0 | 109 | 1 |

El directorio local contiene 106 archivos de migración con prefijo de 14 dígitos. En esta rama se encontraron dos grupos de versiones locales duplicadas que ya existían en la base de trabajo anterior:

- `20261114010000`: `admin_suppliers_expenses` y `web_order_tracking_and_change_log`.
- `20261210180000`: `enable_editorial_homepage_carousel` y `public_catalog_readonly_seo_rpc`.

La nueva migración de respuesta humana se dejó con el prefijo único `20261226110000`; el archivo previo con prefijo repetido `20261226100000` fue retirado de esta rama.

## Divergencia de versiones

Las versiones remotas y los prefijos locales no están alineados de forma general. En Producción se identificaron 54 entradas del historial cuyo nombre coincide con un archivo local, pero cuyo número de versión remoto es distinto del prefijo de ese archivo. En Sandbox se encontraron 2 casos de ese tipo. Por tanto, el nombre descriptivo parecido no demuestra que la migración local sea la misma versión registrada por Supabase.

La referencia de Supabase CLI explica que `migration list` compara los timestamps locales con las versiones de `supabase_migrations.schema_migrations`, no el nombre descriptivo del archivo: https://supabase.com/docs/reference/cli/supabase-migration-list

## Medida de seguridad

**No ejecutar `supabase db push`, `supabase migration up`, `supabase migration repair` ni aplicar el directorio completo a Producción o Sandbox hasta reconciliar cada archivo con su versión remota.** Una migración local que parezca pendiente podría ser una migración ya aplicada bajo otro timestamp. Reaplicarla podría alterar datos o contratos ya operativos.

No se renombró ninguna migración histórica ni se reparó el historial remoto durante esta consulta. No se ejecutaron SQL remotos, no se aplicaron migraciones, no se desplegaron Edge Functions y no se modificaron secretos, datos, pedidos, inventario ni configuraciones.

## WhatsApp

El historial remoto consultado no contiene las migraciones locales nuevas de WhatsApp del paquete actual, incluida la cola base y la nueva respuesta humana. Por tanto, esa funcionalidad permanece en preparación en GitHub y no se debe considerar desplegada ni operativa contra Meta.

Antes de desplegar WhatsApp, preparar una secuencia de migraciones específica para el entorno, reconciliada contra el historial real, y probarla en un PostgreSQL 17 temporal con datos sintéticos. No aplicar la migración de respuesta humana por separado mientras el historial general siga desalineado.
