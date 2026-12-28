# Activación de WhatsApp (Sirevya) — estado verificado el 28/12/2026

Este documento no repite el diseño técnico (ver `whatsapp-cloud-api-preflight.md`, `whatsapp-ai-preflight-20261225.md` y `whatsapp-handoff-push-runbook-20261226.md`). Fija qué está listo, qué falla, qué falta cargar y qué autorización se necesita. Se redactó con acceso de **solo lectura** al proyecto de Producción `hnlbbtnfmbnbkcgegufa`.

## 1. Estado verificado (solo lectura, sin cambios en Producción)

| Elemento | Estado | Evidencia |
|---|---|---|
| Conector Supabase de Manus | Conectado y autenticado (Producción y Sandbox) | `manus-config` / MCP `supabase` |
| Edge Functions desplegadas | `whatsapp-ai-webhook`, `whatsapp-ai-worker`, `whatsapp-ai-dispatcher`, `whatsapp-ai-human-queue`, `whatsapp-handoff-push-dispatcher`, `admin-push-subscriptions`, `admin-push-dispatcher` (todas v1, ACTIVE) | `list_edge_functions` |
| `whatsapp-ai-webhook` desplegado | Idéntico al repo (`main`) | `get_edge_function` |
| `whatsapp-ai-worker` desplegado | **Versión antigua**: `core.mjs` inserta el literal `\\n` en fichas de producto y combos (PR #355 corregida en `main`, **sin desplegar**) | `get_edge_function` + diff |
| Webhook en vivo | `GET` con verify token erróneo → `403 verification failed`; `POST` sin firma → `401` (comportamiento correcto) | peticiones HTTP |
| Tráfico real de Meta | Ninguno en 24 h de logs (Meta no está conectado) | `edge_logs` |
| Tablas `whatsapp_ai_*` | 8 tablas, 0 filas | SQL de conteo |
| Vault de Producción | `WHATSAPP_DATA_ENCRYPTION_KEY`, `WHATSAPP_DISPATCHER_TOKEN`, `WHATSAPP_WORKER_TOKEN`, `ADMIN_PUSH_*` | consulta a `vault.decrypted_secrets` (solo nombres) |
| Credenciales de Meta | **Ausentes** | ver tabla 2 |
| Scheduler de worker/dispatcher/purgas | **No aplicado** (`whatsapp-ai-scheduler-template-20261227.sql`, fuera de `supabase/migrations`) | inspección de `cron.job` |

Las Edge Functions leen su configuración de **Edge secrets** (`Deno.env`), no de Vault. Tener una clave en Vault no la hace visible para la función; hay que cargarla también como secreto de Edge (o usar el mismo valor en ambos sitios cuando la función lo consulte de Vault).

## 2. Qué falta cargar (secrets de Edge de Producción)

| Secreto | Origen | ¿Cargado hoy? |
|---|---|---|
| `WHATSAPP_VERIFY_TOKEN` | Valor aleatorio propio (se escribe igual en Meta) | No |
| `WHATSAPP_APP_SECRET` | Meta → App settings → Basic → App secret | No |
| `WHATSAPP_ACCESS_TOKEN` | Meta → token de usuario del sistema (permisos de mensajería) | No |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta → número de prueba | No |
| `WHATSAPP_GRAPH_API_VERSION` | p. ej. la versión vigente de Graph API elegida | No |
| `WHATSAPP_PSEUDONYM_KEY` | Valor aleatorio propio (seudonimización) | No |
| `WHATSAPP_SENDER_ENABLED` | `false` durante toda la fase de pruebas | No (si falta, el dispatcher no envía) |
| `WHATSAPP_AI_ENABLED`, `WHATSAPP_AI_PROVIDER`, `WHATSAPP_AI_MODEL` | Solo si se activa la IA (opcional) | No |
| `WHATSAPP_WORKER_TOKEN`, `WHATSAPP_DISPATCHER_TOKEN`, `WHATSAPP_DATA_ENCRYPTION_KEY` | Ya existen en Vault; confirmar que también estén como Edge secrets | Por confirmar |

Cómo cargarlos **sin exponerlos**: el propietario ejecuta en su equipo, con el CLI de Supabase autenticado:

```bash
supabase secrets set --project-ref hnlbbtnfmbnbkcgegufa --env-file .env.whatsapp
# o, uno a uno: supabase secrets set WHATSAPP_VERIFY_TOKEN=... --project-ref hnlbbtnfmbnbkcgegufa
# alternativa: Dashboard → Edge Functions → Secrets
```

`.env.whatsapp` debe estar en `.gitignore`, no se comparte en chats, capturas ni documentos. Manus no necesita ni debe recibir estos valores.

## 3. Autorización que se necesita del propietario

1. **Cuenta Meta**: app de tipo Business, WhatsApp Business Account (WABA) y un **número de prueba** aprobado por Meta (nunca el número comercial en esta fase). Si la tienda ya tiene número en WhatsApp Business app, migrarlo a la WABA es una decisión aparte y no se hará sin aprobación.
2. **Datos que Meta entrega** (y que se cargan como secrets del punto 2): App Secret, Phone Number ID, token de sistema, versión de Graph API.
3. **Valores aleatorios propios**: Verify Token (el mismo en Meta y en Edge) y clave de seudonimización.
4. **Autorización expresa por fases** para: (a) aplicar el scheduler en Producción, (b) desplegar `whatsapp-ai-worker` corregido, (c) cambiar cualquier `WHATSAPP_*` en Edge, (d) activar envío (`WHATSAPP_SENDER_ENABLED=true`) y (e) activar IA (coste externo). Ninguna está hecha.

## 4. Preparación ya completada sin credenciales

- Webhook y worker con pruebas deterministas en CI (firma, deduplicación, opt-out, handoff cifrado, ventana de 24 h).
- Corrección del salto de línea del worker en `main` (PR #355), lista para desplegar.
- Plantilla de scheduler con tokens separados, validada en PostgreSQL 17 local; no aplicada.
- Diagnóstico en vivo del webhook (403/401 correctos sin credenciales).

## 5. Orden recomendado de activación

1. Desplegar `whatsapp-ai-worker` desde `main` (corrige `\\n`). Requiere aprobación; es reversible redesplegando la versión actual.
2. Cargar secrets del punto 2 con `WHATSAPP_SENDER_ENABLED=false`.
3. En Meta, URL `https://hnlbbtnfmbnbkcgegufa.supabase.co/functions/v1/whatsapp-ai-webhook`, mismo verify token, suscribir `messages`; comprobar el challenge.
4. Enviar un mensaje desde el número de prueba y verificar inbox cifrado, deduplicación y opt-out; ninguna respuesta se envía.
5. Aplicar el scheduler (aprobación expresa) y verificar purgas.
6. Activar envío solo con el número de prueba; prueba de ida y vuelta, handoff humano, STOP y estados sent/delivered/read/failed.
7. Número comercial, IA y Push: fases separadas.
