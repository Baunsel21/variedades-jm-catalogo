# Sirevya — publicación aislada de Preview Sandbox

## Objetivo

Empaquetar la tienda de demostración que ya existe en PR #159 como un sitio estático cuyo origen independiente sea:

`https://sandbox-preview.sirevya-sandbox-preview.pages.dev`

No sirve el `index.html` de Producción ni publica el storefront comercial. El sitio conserva el marcador de entorno Sandbox y apunta únicamente al proyecto Supabase Sandbox.

## Qué se añadió

- `scripts/build_sandbox_preview.mjs`: copia únicamente el contenido público de `sandbox/` a `dist/sandbox-preview/`, convierte rutas `/sandbox/` en rutas raíz, ajusta el manifiesto PWA, excluye nombres privados y añade políticas de noindex/no-store.
- `tests/sandbox_preview_build_regression.mjs`: verifica aislamiento del proyecto, ausencia del dominio/ID de Producción, recursos visuales, rutas raíz, noindex y exclusión de HTML privado.
- `.github/workflows/sandbox-preview-deploy.yml`: CI de empaquetado en PR/push y despliegue exclusivamente manual al proyecto Cloudflare Pages `sirevya-sandbox-preview`, con alias de rama `sandbox-preview`.

## Cómo se activa

1. Revisar el artefacto `sirevya-sandbox-preview-site` generado por CI.
2. En GitHub Actions, ejecutar manualmente `Sirevya isolated Sandbox preview` seleccionando la rama `assist/sirevya-isolated-preview-build-20261208`.
3. El job de despliegue solo se habilita para esa rama exacta y solo usa el proyecto Pages `sirevya-sandbox-preview`.
4. El entorno GitHub `sandbox-preview` debe contener los secretos `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`, con permisos limitados a Pages del proyecto Sandbox. No imprimir sus valores.
5. La URL esperada de la rama `sandbox-preview` es `https://sandbox-preview.sirevya-sandbox-preview.pages.dev/?visual-demo=1`.

## Protecciones

- El workflow de PR no tiene permisos de escritura y no despliega.
- El deploy es `workflow_dispatch` únicamente y está condicionado a una rama exacta.
- El proyecto Pages está fijado literalmente a `sirevya-sandbox-preview`; no acepta un nombre configurable que pudiera apuntar a Producción.
- El empaquetador parte de `sandbox/`, nunca de la raíz del repositorio.
- Se excluyen nombres de archivos privados/admin/recovery/debug/secret, archivos .env, SQL y sourcemaps.
- Se mantiene `noindex,nofollow`, `X-Robots-Tag` y `robots.txt Disallow: /`.
- El manifiesto PWA tiene scope raíz solo dentro del dominio separado.
- No se modifica DNS, el proyecto Pages de Producción, el Worker, los secretos existentes ni ninguna base de datos.

## Importante

El deploy requiere que los secretos existan en el entorno GitHub `sandbox-preview`. Si no existen, CI igual compila y publica el artefacto descargable, y el job manual se detiene con un mensaje claro. El origen debe permanecer incluido en la allowlist CORS exacta del Worker Sandbox; esta implementación usa el mismo origen que ya estaba previsto, no abre CORS ni añade comodines.

El modo visual se abre con `/?visual-demo=1`. Los placeholders no son productos reales y no habilitan checkout.

## Evidencia de empaquetado

- GitHub Actions run [#47999044728](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47999044728): **SUCCESS**.
- Build del sitio y regresión de seguridad/completitud: PASS.
- Artefacto: `sirevya-sandbox-preview-site`, 229,296 bytes.
- SHA-256 del ZIP de artefacto: `78d71c47fa51c3aa67a6c87c015538a7451c87a9483fcbe6781a35fa602018c9`.
- El job `deploy` quedó **SKIPPED** porque el workflow se ejecutó por push/CI; no hubo despliegue automático.
- En el bundle, el hostname exacto de Preview activa automáticamente el modo visual; el parámetro `?visual-demo=1` se conserva como activación manual para otros previews Sandbox.

## Estado actual

El paquete está listo y verificado por CI. La publicación al Pages Sandbox dedicado sigue pendiente de ejecutar el workflow manual desde esta rama y de que el entorno GitHub `sandbox-preview` tenga las credenciales limitadas correspondientes. No se requiere copiar archivos manualmente al servidor de preview de Manus.

### Revalidación final — 08-dic-2026

- Tras reforzar la exclusión recursiva de archivos privados, funciones servidor, seeds y migraciones, y evitar cancelaciones de CI por concurrencia, el run [#47999325765](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47999325765) terminó **SUCCESS**.
- Build, regresión de seguridad/completitud y carga de artefacto: PASS.
- Artefacto más reciente: `sirevya-sandbox-preview-site`, 229,296 bytes; SHA-256 `e47b492e29620735312952fb66359ad21f02e54ae947497910ec0ebfdbb7b9e0`.
- Deploy continúa SKIPPED intencionalmente; no se publicó.
