# WhatsApp: worker de Producción y scheduler (estado al 28-12-2026)

Documento de preparación. **Nada de este frente se desplegó ni se ejecutó en Producción.**

## 1. Diferencia real entre el worker desplegado y `main`

Fuente desplegada (Supabase Management API, lectura, `whatsapp-ai-worker` v1, ACTIVE, `verify_jwt=false`, actualizada el 13-12-2026) frente al commit `028e1168` de `main`:

| Archivo | Estado |
| --- | --- |
| `index.ts` | Idéntico |
| `whatsapp-ai/provider.mjs` | Idéntico |
| `whatsapp-ai/recommendation.mjs` | Idéntico |
| `whatsapp-ai/media-core.mjs` | Idéntico |
| `_shared/whatsapp-crypto.ts` | Idéntico |
| `whatsapp-ai/core.mjs` | **Difiere en 2 líneas** |

Las dos líneas usan `\\n` (barra invertida + `n`) dentro de una plantilla: `productLine()` (línea de precio + enlace de producto) y la lista de productos de referencia de las combinaciones `flow_steps`. WhatsApp muestra esos dos caracteres en vez de un salto de línea. No afecta autenticación, cifrado, outbox ni pedidos; es un defecto de presentación. `main` (PR #355, commit `028e1168`) lo corrigió a `\n` y `tests/whatsapp_ai_conversation_regression.mjs` falla con la versión antigua.

No se revisó a fondo el dispatcher (`whatsapp-ai-dispatcher` v1) en esta etapa; no se despliega.

## 2. Scheduler

No hay cron de WhatsApp en Producción. La plantilla existe fuera de las migraciones: `docs/deployment/whatsapp-ai-scheduler-template-20261227.sql`, con su prueba aislada `tests/run_whatsapp_ai_scheduler_template_scratch.sh` (PostgreSQL 17). La instala el propietario en el editor SQL, en una sesión única, porque recibe los tokens por `set_config` de sesión (nunca en el repositorio). Fase 1: worker y purgas programados, `sirevya.enable_dispatcher='false'` y `sirevya.enable_push='false'`; el envío real requiere además `WHATSAPP_SENDER_ENABLED=true`. No se duplica ni se modifica la plantilla en esta etapa.

## 3. Despliegue preparado (no ejecutado)

`.github/workflows/deploy-whatsapp-ai-worker-production.yml`:

- Solo `workflow_dispatch`, `confirm_production` obligatorio (`no` por defecto), y la guardia `if: github.ref == 'refs/heads/main' && inputs.confirm_production == 'yes'` se evalúa antes de `runs-on`, del Environment `sirevya-supabase-production` y del token.
- Proyecto fijado a `hnlbbtnfmbnbkcgegufa`, función fijada a `whatsapp-ai-worker`; un único `supabase functions deploy`.
- Rechaza el bundle si `core.mjs` contiene `\\n` literal o referencias a Sandbox; exige el token interno `WHATSAPP_WORKER_TOKEN` y `whatsapp_ai_claim_outbox_fenced`.
- Ejecuta antes del despliegue: `whatsapp_ai_base_contract`, `whatsapp_ai_conversation`, `whatsapp_ai_worker_purchase_catalog`, `whatsapp_ai_size_followup_last_product`, `whatsapp_ai_media_handoff` (PASS en local el 28-12).
- Después del despliegue comprueba `status=ACTIVE` y `verify_jwt=false`, descarga el bundle y falla si reaparece `\\n  ${productUrl` o una referencia a Sandbox.
- No toca cron, Vault, secretos ni interruptores.

Cambio de formato: la v1 se subió como varios archivos y el CLI 3.1.0 (sin `--no-bundle`) sube un `index.ts` empaquetado. Verificado con esbuild local: el bundle conserva `Productos de referencia: ${links}` con salto real.

Guardia: `tests/deploy_whatsapp_ai_worker_production_guard_regression.mjs`, registrada en `sirevya-targeted-safety-regressions.yml`.

## 4. Acciones del propietario para desplegar

1. Fusionar la PR con CI verde.
2. Desde `main`, ejecutar a mano `deploy-whatsapp-ai-worker-production` con `confirm_production=yes`.
3. Confirmar que `WHATSAPP_WORKER_TOKEN` no cambia (no se toca); no hace falta `WHATSAPP_ACCESS_TOKEN` para el worker.
4. Verificar en una conversación de prueba que las líneas de producto y de combinaciones ya se muestran con salto de línea.

Riesgo: bajo. El worker solo procesa filas encoladas por el webhook; el envío depende del dispatcher y de `WHATSAPP_SENDER_ENABLED`, que este despliegue no modifica.
