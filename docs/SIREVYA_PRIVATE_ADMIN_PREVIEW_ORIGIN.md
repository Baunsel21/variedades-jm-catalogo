# Sirevya — preview web privado del administrador Sandbox

## Punto de partida

Este frente está apilado sobre el HEAD de la PR #187: 6b0c7d34d3e480e15e56f68738aafca85aaa6a5e. No modifica la rama de Manus ni el builder comercial.

## Construcción

En el entorno de preview de Manus, definir SIREVYA_PRIVATE_ADMIN_ORIGIN con el origen HTTPS exacto que Manus asigne a esa vista:

https://<puerto>-<nombre-del-preview>.us5.manus.computer

Luego ejecutar:

node scripts/build_private_sandbox_admin_preview.mjs

El script ejecuta el builder privado actual y transforma exclusivamente dist/private-sandbox-admin/. No modifica admin.html raíz ni sandbox/index.html.

Los orígenes usados por las pruebas CI son fixtures de prueba. No se deben copiar a configuración remota ni tratar como el enlace real. Solo se usa el origen que Manus confirme al abrir el preview que realmente sirve el bundle.

## Configuración coordinada — solo Sandbox

Una vez confirmado el origen real, copiar exactamente el mismo valor en estos tres puntos:

1. **Constructor del admin privado:** SIREVYA_PRIVATE_ADMIN_ORIGIN=<origen-exacto>.
2. **Cloudflare Worker sirevya-images-sandbox:** variable de texto no secreta ADMIN_PREVIEW_ORIGIN=<origen-exacto>. No aplicarla al Worker de Producción. El Worker conserva su autorización independiente con bearer token Sandbox y comprobación is_store_admin(); CORS no reemplaza autenticación.
3. **Supabase Sandbox xfrxvpzmderenmudegqt:** en Authentication > URL Configuration > Additional Redirect URLs agregar solo la URL completa <origen-exacto>/admin.html. El código de recuperación de contraseña usa resetPasswordForEmail con redirectTo dinámico hacia esa ruta. Mantener Site URL como está; no sustituirlo por el preview temporal. No agregar wildcard ni URLs de Producción nuevas.

El origen debe ser confirmado primero; no usar el host de ejemplo de las pruebas. Verificar visualmente que el proyecto seleccionado en Dashboard sea xfrxvpzmderenmudegqt antes de guardar.

## Límites de seguridad

- Solo acepta un origen HTTPS exacto de Manus; no acepta comodines, dominios de Producción, pages.dev, rutas, puerto explícito, credenciales, query ni fragmentos.
- Conserva localhost:4180 y 127.0.0.1:4180 para las herramientas locales.
- Sigue exigiendo el proyecto Supabase Sandbox y la sesión administrativa autorizada.
- Conserva noindex,nofollow y robots.txt Disallow: /.
- Excluye recovery/admin-wompi-recovery.html del paquete web; Recovery Wompi permanece local-only.
- No crea rutas en sandbox/, no ejecuta migraciones ni hace deploy a Producción.

## Pruebas reales pendientes

La construcción y las regresiones CI no demuestran que Manus esté sirviendo el artefacto ni que Auth, CORS y R2 estén configurados remotamente. Después de servirlo, desde el navegador:

1. Abrir el enlace exacto y confirmar que el panel muestra Sandbox.
2. Iniciar sesión con la cuenta administrativa existente. La contraseña la introduce el propietario directamente en el formulario; no se guarda en prompts, código ni logs.
3. Crear un producto de QA claramente inactivo con código temporal; guardar, recargar y comprobar que persiste en Supabase Sandbox.
4. Subir una imagen WebP de prueba, comprobar que carga, reordenarla, guardar y volver a cargar la página. Confirmar el objeto en el Worker/bucket Sandbox y la referencia persistida en Supabase.
5. Editar el producto, guardar y recargar de nuevo. Eliminar el producto de QA y sus fotos al finalizar, verificando que no queden objetos huérfanos.

No iniciar checkout, no crear pedidos, no procesar pagos, no habilitar Wompi ni enviar mensajes de Telegram durante esta prueba visual/administrativa.

Este cambio no contiene el enlace final. El URL solo existe cuando Manus crea y sirve el preview.