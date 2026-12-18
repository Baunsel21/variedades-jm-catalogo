# Retiro del endpoint legado de reserva por WhatsApp

## Decisión

Se retira `whatsapp-reserve-order` de Producción. El canal de atención de Sirevya por `https://wa.me/573025469983` permanece intacto. El proyecto no tiene integrada WhatsApp Cloud API ni un bot de reservas: el preflight `docs/deployment/whatsapp-cloud-api-preflight.md` documenta que solo existen enlaces `wa.me`.

## Riesgo encontrado

La versión desplegada v12 estaba en estado ACTIVE con `verify_jwt=false`, aceptaba POST de cualquier origen y utilizaba `SUPABASE_SERVICE_ROLE_KEY` para invocar `reserve_whatsapp_inventory`. Esa RPC actualizaba `products.quantity` y creaba reservas `WHATSAPP_RESERVED` con vencimiento en el año 9999. El endpoint no aplicaba autenticación de negocio, limitación de frecuencia, límite de cantidades ni verificación de la identidad del solicitante.

## Evidencia de inactividad previa al retiro

- No se encontraron referencias al endpoint ni a `reserve_whatsapp_inventory` en el código principal de la tienda.
- Los logs de Edge Functions no registraron llamadas a `whatsapp-reserve-order` en los siete días revisados.
- La tabla de reservas de Producción no contenía filas con estado `WHATSAPP_RESERVED`.
- El sitio mantiene sus enlaces de atención `wa.me`; no depende de esta Edge Function para abrir WhatsApp.

## Comportamiento retirado

La nueva función responde HTTP 410 a toda solicitud normal, sin leer el cuerpo, consultar Supabase, acceder a secretos, descontar unidades ni insertar reservas. La verificación JWT queda activada en el gateway. Solo permite CORS del dominio oficial de la tienda y del administrador; el enlace `wa.me` no cambia.

## Alcance

- Sin migraciones SQL.
- Sin cambios en pedidos, productos, cantidades, reservas existentes ni pagos.
- No se implementa WhatsApp Cloud API ni se modifica Telegram.
- Para reintroducir reservas de WhatsApp se requiere una integración autenticada server-to-server, límites de cantidad, expiración finita, consentimiento y pruebas específicas, además de una nueva autorización.
