# Sirevya — preview web privado del administrador Sandbox

## Punto de partida

Este frente está apilado sobre el HEAD actual de la PR #187: 6b0c7d34d3e480e15e56f68738aafca85aaa6a5e. No se modifica la rama de Manus ni el builder comercial.

## Construcción

En el entorno de preview de Manus, definir SIREVYA_PRIVATE_ADMIN_ORIGIN con el origen HTTPS exacto que Manus asigne a esa vista:

https://<puerto>-<nombre-del-preview>.us5.manus.computer

Luego ejecutar:

node scripts/build_private_sandbox_admin_preview.mjs

El script ejecuta el builder privado actual y transforma exclusivamente dist/private-sandbox-admin/. No modifica admin.html raíz ni sandbox/index.html.

## Límites de seguridad

- Solo acepta un origen HTTPS exacto de Manus; no acepta comodines, dominios de Producción, pages.dev, rutas, puerto explícito, credenciales, query ni fragmentos.
- Conserva localhost:4180 y 127.0.0.1:4180 para las herramientas locales.
- Sigue exigiendo el proyecto Supabase Sandbox xfrxvpzmderenmudegqt y la sesión administrativa autorizada.
- Conserva noindex,nofollow y robots.txt Disallow: /.
- Excluye recovery/admin-wompi-recovery.html del paquete web; Recovery Wompi permanece local-only.
- No crea rutas en sandbox/, no escribe datos, no ejecuta migraciones y no hace deploy.

## Pruebas reales pendientes

La construcción no demuestra que Manus sirva el artefacto ni que la sesión autenticada pueda guardar. Después de servirlo hay que probar login, crear/editar, guardar, recargar y confirmar persistencia desde la sesión del administrador Sandbox.

La carga de fotografías exige verificar el CORS y la autorización del Worker R2 para el mismo origen HTTPS exacto. No usar wildcard. Supabase Auth también puede requerir que ese origen esté admitido en las URLs de redirección; cualquier cambio debe hacerse solo sobre Sandbox y con el origen exacto confirmado.

Este cambio no contiene el enlace final. El URL solo existe cuando Manus crea y sirve el preview.
