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

Pasos (todos externos, requieren autorización):

1. En Cloudflare → R2: confirmar el bucket actual y su binding.
2. Habilitar *Image Resizing* en la zona (plan de pago, ≈5 USD/mes por 100 000 transformaciones únicas; cacheadas no se cobran de nuevo).
3. `wrangler deploy` con `image-worker.wrangler.toml.example` → reemplazar el nombre del bucket. Desplegar como versión nueva del worker `sirevya-images`.
4. Verificar:
   - `curl -I "<worker>/<ruta>"` → idéntico a hoy (content-type, 86400 s; `Vary: Origin` solo cuando llega un Origin permitido).
   - `curl -sI -H 'Accept: image/webp,*/*' "<worker>/<ruta>?v=2&w=480"` → `image/webp`, `x-sirevya-variant-cache: miss`; segunda llamada `hit`.
   - `curl -sI -H 'Accept: image/avif,image/webp,*/*' "...?w=480"` → `image/avif`, `miss` (representación distinta); sin `Accept` o con `image/jpeg` → `image/jpeg`.
   - `curl -sI -H 'Origin: https://sirevya.com.co' "...?w=480"` → `access-control-allow-origin: https://sirevya.com.co`, `Vary: Origin, Accept`; con `Origin: https://otro.example` no hay `access-control-allow-origin`.
   - `?w=99999` → 400; `../` → 404; `POST` → 405.
   - Caché: la clave incluye ruta, `v`, `w` y formato (`f=avif|webp|jpeg`); el formato se pide fijo a Image Resizing (sin `format: auto`), y `Access-Control-Allow-Origin` no se almacena (se aplica por petición). Un AVIF en caché no se sirve a un cliente sin soporte AVIF. Regresión: `node tests/image_worker_variants_regression.mjs`.
5. Medir de nuevo `tests/storefront_performance_audit.py`.
6. Rollback: `wrangler rollback` a la versión anterior (las URLs `?w=` vuelven a servir el original).

Sin este despliegue no se pierde nada: la tienda funciona igual y sin errores en consola.

## 4. No se recomienda

- Renderizado bajo demanda del `#grid`: medido en 44 ms de CPU (×4), no es el cuello de botella y arriesga SEO y navegación.
- Recompresión masiva de originales: cambiaría la calidad de la ficha de producto.
