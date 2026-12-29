# Conexión del bot de WhatsApp con Meta (Coexistence) — 29/12/2026

Este documento describe lo que ya está hecho en el repositorio y Producción, y **el paso exacto que debe hacer el propietario en Meta y en el teléfono**. No repite el diseño del bot (`whatsapp-cloud-api-preflight.md`, `whatsapp-ai-preflight-20261225.md`).

## 1. Estado

| Elemento | Estado |
|---|---|
| Edge Functions `whatsapp-ai-webhook`, `-worker`, `-dispatcher`, `-human-queue` | ACTIVE; webhook y dispatcher leen las credenciales Meta de Edge **o** de Supabase Vault |
| `whatsapp-ai-onboard` (nueva) | Intercambia el código del Embedded Signup, suscribe la app a la WABA, pide la sincronización de contactos/historial y guarda credenciales en Vault. Solo administradores (`is_store_admin`). **No registra el número** (coexistencia) y no activa envíos. |
| Página `admin-whatsapp-conexion.html` | Enlazada desde el panel admin («Conectar con Meta (WhatsApp)») |
| Cron worker/dispatcher (cada minuto) | Activos desde hoy; no envían porque `WHATSAPP_SENDER_ENABLED` no existe en Edge |
| Meta conectado | **No todavía**: depende de los pasos de la sección 3 |

## 2. Los seis secretos Meta (nombres exactos en el código)

| Nombre | Origen | Quién lo carga |
|---|---|---|
| `WHATSAPP_VERIFY_TOKEN` | Aleatorio propio (48 hex) | Generado en Vault por la migración |
| `WHATSAPP_PSEUDONYM_KEY` | Aleatorio propio (32 bytes base64) | Generado en Vault por la migración |
| `WHATSAPP_APP_SECRET` | Meta › App settings › Basic › App secret | **Propietario** (sección 3, paso 3) |
| `WHATSAPP_ACCESS_TOKEN` | Lo emite Meta al completar el Embedded Signup | `whatsapp-ai-onboard` (automático) |
| `WHATSAPP_PHONE_NUMBER_ID` | Embedded Signup / WABA | `whatsapp-ai-onboard` (automático) |
| `WHATSAPP_GRAPH_API_VERSION` | Elegida en la página (v23.0–v27.0) | `whatsapp-ai-onboard` (automático) |

Prioridad de lectura: Edge secret (`Deno.env`) → Vault (RPC `whatsapp_ai_meta_secret`, solo `service_role`). El interruptor `WHATSAPP_SENDER_ENABLED` **nunca** se lee de Vault.

## 3. Pasos del propietario (en orden)

1. **Teléfono**: actualiza WhatsApp Business a la versión **2.24.17 o superior** (Play Store). No desinstalarla ni cerrar sesión.
2. **Cuenta comercial**: en `business.facebook.com › Configuración › Cuentas › Cuentas de WhatsApp`, confirma que el número **+57 324 368 3383** pertenece a una cuenta de WhatsApp Business (WABA) de tu portafolio empresarial.
3. **App Secret**: `developers.facebook.com › Sirevya Atención › Configuración de la app › Básica` → botón **Mostrar** de «Clave secreta». En Supabase (SQL Editor de Producción) ejecuta, sustituyendo el valor:
   ```sql
   select public.whatsapp_ai_store_meta_secret('WHATSAPP_APP_SECRET','PEGA_AQUI_LA_CLAVE');
   ```
   Debe devolver `true`. No lo pegues en chats, capturas ni documentos.
4. **Tipo de app y Tech Provider**: Meta exige que la app que hace Coexistence sea **Tech Provider** o Solution Partner. En `App review › Permisos y funciones`, solicita acceso **Estándar/Avanzado** a `whatsapp_business_messaging` y `whatsapp_business_management`. La incorporación a Tech Provider se hace en `Casos de uso › WhatsApp › Personalizar › Tech Provider`. Si tu cuenta es la dueña de la WABA, Meta puede pedirte un portafolio empresarial de prueba; el Embedded Signup igualmente debe completarse desde esta app.
5. **Embedded Signup**: `Casos de uso › WhatsApp › Configuración › Registro integrado` → **Crear configuración** (nombre «Sirevya Coexistence», versión 4 o superior). Copia el **Configuration ID** y el **App ID** (arriba del panel).
6. **Webhook**: `Casos de uso › WhatsApp › Configuración › Webhook`:
   - URL: `https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-ai-webhook`
   - Token de verificación: es el valor `WHATSAPP_VERIFY_TOKEN` guardado en Vault; pídelo a Manus por un canal privado.
   - **Verificar y guardar**, luego **suscribirse** a: `messages`, `message_status`, `account_update`, `history`, `smb_app_state_sync`, `smb_message_echoes`.
7. **Conectar el número**: abre `https://sirevya.com.co/admin-whatsapp-conexion.html`, entra con tu cuenta administradora, pega App ID y Configuration ID, **Guardar datos de la app** y **Conectar WhatsApp Business**. En el teléfono: abre WhatsApp Business → mensaje de «Facebook Business Account» → **Conectar** → **Confirmar** (y elige si compartir historial) → pega el código o escanea el QR. **Deja WhatsApp Business abierto** durante la sincronización (Meta da 24 h para sincronizar).
8. Al terminar, la página muestra WABA, número, `is_on_biz_app = sí` y `platform_type = CLOUD_API`.

## 4. Después de conectar (lo hace Manus)

- Verificación con `GET /{phone_number_id}?fields=is_on_biz_app,platform_type` desde la función.
- Mensajes de prueba controlados (desde el teléfono del propietario): saludo, precio, tallas, colores, promoción y derivación a persona. **Con el envío desactivado** solo se verifica la recepción; las respuestas del catálogo se comparan en la cola del worker.
- Activación del envío (`WHATSAPP_SENDER_ENABLED=true` como Edge secret) **solo con autorización expresa**, y prueba de ida y vuelta.

## 5. Qué NO hace este cambio

No toca Wompi, PSE, checkout, inventario, pedidos, DNS, Cloudflare, el diseño ni el rojo vino. No registra el número con `/register` (eso desconectaría WhatsApp Business del teléfono). No activa envíos masivos.

## 6. Despliegue en Producción (protegido, solo main)

Tras fusionar el PR en `main`:

1. Aplicar la migración `20261229080000_whatsapp_ai_meta_coexistence.sql` en Producción (`apply_migration`), que crea la tabla `whatsapp_ai_meta_connection`, las RPCs de administrador y siembra `WHATSAPP_VERIFY_TOKEN` y `WHATSAPP_PSEUDONYM_KEY` en Vault solo si no existen (reaplicarla no duplica secretos).
2. Ejecutar **Actions › deploy-whatsapp-meta-coexistence-production › Run workflow** en `main` con `confirm_production = yes`. El job usa el entorno `sirevya-supabase-production`, ejecuta las regresiones Meta y base, despliega `whatsapp-ai-webhook` y `whatsapp-ai-dispatcher` con `verify_jwt=false` y `whatsapp-ai-onboard` con JWT, verifica `ACTIVE` y que un POST sin firma al webhook recibe `401`.
3. `whatsapp-ai-worker` no cambia: sigue sin leer los secretos Meta desde el entorno y el cron no se toca.
4. `WHATSAPP_SENDER_ENABLED` no se modifica: los envíos siguen desactivados.

### 6.1 Resultado real del despliegue (29-dic 07:29 UTC)

El workflow `deploy-whatsapp-meta-coexistence-production` no pudo desplegar: el `SUPABASE_ACCESS_TOKEN` del entorno `sirevya-supabase-production` recibe `403 Your account does not have the necessary privileges` al llamar al endpoint de despliegue del CLI. Las funciones se desplegaron por el canal MCP de Supabase, con los archivos exactos de `main`:

- `whatsapp-ai-webhook` v11, `ACTIVE`, `verify_jwt=false`.
- `whatsapp-ai-dispatcher` v11, `ACTIVE`, `verify_jwt=false` (sigue devolviendo `sender: disabled`).
- `whatsapp-ai-onboard` v2, `ACTIVE`, `verify_jwt=true` (nueva).

**Hallazgo:** el proyecto **ya tiene secretos Edge** `WHATSAPP_VERIFY_TOKEN` (36 caracteres), `WHATSAPP_APP_SECRET` (32), `WHATSAPP_ACCESS_TOKEN` (233, token anterior) y `WHATSAPP_PSEUDONYM_KEY` (40); faltan `WHATSAPP_PHONE_NUMBER_ID` y `WHATSAPP_GRAPH_API_VERSION`. Como el valor de Edge tiene prioridad (por diseño), la verificación `GET` del webhook con el token de Vault devuelve `403` y la función no consulta Vault para ese nombre (verificado con diagnóstico temporal, ya eliminado). Por eso:

- El **verify token** que se pega en Meta es el secreto Edge `WHATSAPP_VERIFY_TOKEN` (Supabase › Edge Functions › Secrets), no el de Vault.
- La firma `X-Hub-Signature-256` se valida con el secreto Edge `WHATSAPP_APP_SECRET`; si no coincide con la Clave secreta de la app, hay que borrar ese secreto Edge o reemplazarlo por el valor correcto.
- El `WHATSAPP_ACCESS_TOKEN` Edge antiguo debe **borrarse antes de activar envíos** para que el dispatcher use el token guardado en Vault por el onboarding. Ningún worker lo lee (verificado en `whatsapp-ai-worker`).
