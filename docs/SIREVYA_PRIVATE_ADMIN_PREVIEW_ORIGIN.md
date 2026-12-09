# Sirevya — preview web privado del administrador Sandbox

## Objetivo

Preparar una copia privada del administrador para que el propietario pueda probar altas y edición desde el origen HTTPS exacto que entregue Manus, sin convertir el administrador en una ruta pública de Producción.

## Construcción

En el entorno de preview de Manus, definir SIREVYA_PRIVATE_ADMIN_ORIGIN con el origen exacto que Manus asignó a esa vista. Debe tener la forma:

https://<puerto>-<nombre-del-preview>.us5.manus.computer

Luego ejecutar:

node scripts/build_private_sandbox_admin_preview.mjs

El script primero ejecuta el builder privado existente y después transforma exclusivamente el bundle generado bajo dist/private-sandbox-admin/. No modifica admin.html raíz ni sandbox/index.html.

## Límites de seguridad

- Solo acepta un origen HTTPS exacto de Manus; no acepta comodines, dominios de Producción, pages.dev, rutas, puertos explícitos, credenciales, query ni fragmentos.
- Conserva los orígenes locales localhost:4180 y 127.0.0.1:4180.
- Sigue exigiendo el proyecto Supabase Sandbox xfrxvpzmderenmudegqt y la sesión administrativa ya autorizada por el sistema.
- Conserva noindex,nofollow y robots.txt con Disallow: /.
- Excluye del paquete web recovery/admin-wompi-recovery.html; Recovery Wompi sigue siendo exclusivamente local.
- No crea una ruta dentro de sandbox/, no escribe datos, no ejecuta migraciones y no hace deploy.

## Verificación externa pendiente

La generación del bundle no prueba que Manus esté sirviendo la salida ni que una sesión autenticada pueda guardar. Después de servirlo, hay que probar login, crear producto, guardar, recargar y confirmar persistencia con el proyecto Sandbox.

La carga de fotos requiere además comprobar el CORS/autorización del Worker R2 para el mismo origen exacto. No se debe ampliar la allowlist del Worker con wildcard. Si el Worker o Supabase Auth rechazan el origen, debe añadirse únicamente el origen confirmado y mediante sus respectivos controles de seguridad.

Este cambio no contiene el enlace final: el URL solo existe cuando Manus crea y sirve el preview de ese entorno.
