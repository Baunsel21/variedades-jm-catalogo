# Sirevya — Runbook de velocidad del storefront (TTFB, LCP e imágenes)

Estado: **preparado, no aplicado**. Nada de este documento se ha ejecutado en Producción. Requiere autorización expresa del propietario antes de cada paso marcado como externo.

## 1. Diagnóstico medido (27-dic-2026)

| Medición | Valor | Método |
|---|---|---|
| Dominio servido por | GitHub Pages + Fastly (`server: GitHub.com`, `x-served-by: cache-sin-wsap…`, `185.199.111.153`) | `curl -I https://sirevya.com.co/` |
| HTML de la portada | 671 868 B (≈160 KB brotli), `cache-control: max-age=600` | `curl` |
| TTFB desde 9 nodos (check-host.net) | BR 2,46 s · ID 1,13 · JP 1,17 · IL 0,89 · RU 0,93 · NL 0,68 · UK 0,54 · SG 0,53 · CA 0,50 (total de descarga, sin caché de cliente) | check-host.net |
| Tiempo de respuesta en el POP (`x-timer VS0`) | ≈0,47 s (MISS en Fastly) | cabecera |
| Cloudflare delante del dominio | **No** (sin `cf-ray`, sin `cf-cache-status`) | cabeceras |

Conclusión: no hay un cuello de botella de base de datos en el TTFB. La demora viene de (a) no haber caché de borde propia ni HTTP/3/Early Hints delante de GitHub Pages, (b) el peso del HTML, que viaja entero en cada visita sin caché (600 s) y (c) la latencia internacional hacia el POP de Fastly más cercano.

## 2. Cambio externo 1 — Cloudflare delante de sirevya.com.co

Requiere cambiar los *nameservers* del dominio en el registrador (acción del propietario). Procedimiento seguro:

1. Añadir el sitio en Cloudflare (plan gratuito basta para caché; Early Hints requiere el plan gratuito actual también disponible). Importar los registros DNS existentes.
2. Verificar que `sirevya.com.co` y `www` apuntan a `Baunsel21.github.io` con proxy **naranja** (activado).
3. Reglas de caché (Cache Rules):
   - `http.request.uri.path eq "/" or starts_with(http.request.uri.path, "/assets/") or http.request.uri.path contains ".css" or http.request.uri.path contains ".js"` → Edge TTL 4 h, Browser TTL respeta origen.
   - Excluir `/admin*`, `/sandbox*` y cualquier ruta de pago del caché.
4. Activar *Early Hints* y *HTTP/3*. No activar "Cache Everything" global sin excluir el panel.
5. Cambiar los nameservers en el registrador **solo** tras verificar en el panel que todos los registros (MX, TXT, CNAME) existen.
6. Medir antes/después con `tests/storefront_performance_audit.py --url https://sirevya.com.co/`.
7. Rollback: restaurar los nameservers anteriores en el registrador (propagación 1–24 h).

No se toca: pagos, Wompi, checkout, Supabase ni secretos.

## 3. Cambio externo 2 — worker de imágenes con variantes (preparado en `infra/cloudflare/image-worker.mjs`)

Hoy el worker `sirevya-images.variedadesjm99.workers.dev` devuelve siempre el JPEG original (1080×1440, mediana 108,9 KB, 18,2 MB las 90 fotos) ignorando `?w=` y `/cdn-cgi/image/`. Las tarjetas muestran la foto en ~200×270 px.

La tienda ya envía `srcset` con `?v=2&w=320|480|560|720` y `sizes="(max-width:600px) 50vw, (max-width:1100px) 33vw, 300px"`. Mientras el worker actual no soporta `w`, esas URLs devuelven exactamente los mismos bytes que hoy, así que no hay regresión ni URLs rotas.

Estimación local (Pillow, WebP q82, mismas 90 fotos): mediana 16,6 KB a 320 px y 30,1 KB a 480 px. En móvil de 2 columnas el navegador elige 480–560 → **≈72 % menos bytes por tarjeta**, sin pérdida visible (se sirve al tamaño de pantalla, no recortado).

**Corrección técnica aplicada en la rama de preparación:** el Worker ya no solicita la URL del propio hostname (que podía provocar recursión/error 9403). Obtiene el objeto desde R2 y pasa `object.body` directamente a `env.IMAGES.input(...).transform(...).output(...)`. El binding Images admite streams de hasta 20 MB; el Worker rechaza objetos mayores con 413. El ejemplo Wrangler declara `[images] binding = "IMAGES"` y `[cache] enabled = true`. Documentación oficial: https://developers.cloudflare.com/images/optimization/binding/ (Images binding acepta bytes/streams desde R2; cachear explícitamente es recomendado; transformaciones se facturan por combinación única fuente/parámetros/mes).

Pasos (todos externos, requieren autorización expresa; NO ejecutar aún):

1. Confirmar en Cloudflare el nombre exacto del bucket R2 existente, sin crear ni migrar buckets.
2. Confirmar disponibilidad, plan y precio vigente del producto Images/Images binding en la cuenta. No asumir el precio antiguo de Image Resizing por zona: son interfaces y modelos de cobro distintos.
3. Preparar un entorno Worker de desarrollo/preview separado del worker público. Configurar `IMAGE_BUCKET` con el bucket existente y `IMAGES` binding. Para probar la API completa localmente, Cloudflare documenta `remote = true` en `[images]`; esto usa el servicio remoto y puede generar cargos de transformación. Solicitar aprobación antes de esa prueba.
4. Ejecutar `node tests/image_worker_variants_regression.mjs`, `npx wrangler deploy --dry-run` (si Wrangler está disponible) y `npx wrangler dev` con Images binding simulado/local. No usar `wrangler deploy` contra el worker público.

   Dry-run verificado el 28-12-2026 con wrangler 4.177.0: copiar `image-worker.mjs` y `image-worker.wrangler.toml.example` a un directorio temporal como `wrangler.toml` (bucket ficticio), y desde ahí `npx wrangler@4 deploy --dry-run --outdir out --config wrangler.toml` muestra los bindings `IMAGE_BUCKET` (R2) e `IMAGES` y termina con "--dry-run: exiting now". Un `--config` con otro nombre (p. ej. `wrangler.toml.tmp`) falla con "Missing entry-point" sin avisar. Regresión: `tests/image_worker_wrangler_config_regression.mjs`.

   Datos que debe aportar el propietario antes de desplegar: nombre exacto del bucket R2 existente (sustituye `REEMPLAZAR_CON_EL_BUCKET_ACTUAL`), cuenta de Cloudflare, token de R2/Workers con permiso mínimo para ese worker, y la decisión de usar `sirevya-images.workers.dev` o un dominio propio con el DNS correspondiente. Ninguno se cambió.
5. Antes de cualquier despliegue real, verificar en preview: URL original intacta; variante 320/480; AVIF, WebP y JPEG; segunda llamada cache hit; CORS para ambos dominios permitidos y ausencia para origen ajeno; `?w=99999` 400, ruta inválida 404, POST 405, falta de binding 503, imagen >20 MB 413 y error de transformación 502 sin caché.
6. Medir de nuevo `tests/storefront_performance_audit.py` en preview.
7. Despliegue público y rollback solo con autorización específica del propietario. No modificar DNS, R2 originals, bucket, configuración de dominio ni worker actual durante la preparación.

Sin este despliegue no se pierde nada: la tienda funciona igual y sin errores en consola.

## 4. No se recomienda

- Renderizado bajo demanda del `#grid`: medido en 44 ms de CPU (×4), no es el cuello de botella y arriesga SEO y navegación.
- Recompresión masiva de originales: cambiaría la calidad de la ficha de producto.
