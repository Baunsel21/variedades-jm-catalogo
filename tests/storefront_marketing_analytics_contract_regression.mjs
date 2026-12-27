import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const storefront = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261227040000_storefront_marketing_analytics.sql'), 'utf8');
const normalized = migration.replace(/\s+/g, ' ');

assert.match(storefront, /function trackStorefrontMarketingEvent\(campaignType,campaignId,eventType\)\{\s*if\(!storefrontAnalyticsConsentGranted\(\)\)return;/,
  'La tienda debe omitir tracking sin consentimiento analítico.');
assert.match(storefront, /sb\.rpc\('record_storefront_marketing_event'/,
  'La tienda debe enviar los eventos por la RPC validada, no escribir en la tabla.');
assert.doesNotMatch(storefront, /from\(['"]storefront_marketing_events['"]\)/,
  'La tienda no debe consultar ni escribir la tabla directamente.');
assert.match(admin, /sb\.rpc\('admin_get_storefront_marketing_metrics'/,
  'El administrador debe leer métricas mediante RPC.');

assert.match(normalized, /CREATE TABLE IF NOT EXISTS public\.storefront_marketing_events/);
assert.match(normalized, /UNIQUE \(campaign_type, campaign_id, event_type, session_key, event_day\)/);
assert.match(normalized, /CREATE INDEX IF NOT EXISTS storefront_marketing_events_report_idx ON public\.storefront_marketing_events \(event_day, campaign_type, campaign_id, event_type\)/);
assert.match(normalized, /ALTER TABLE public\.storefront_marketing_events ENABLE ROW LEVEL SECURITY/);
assert.match(normalized, /SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp'/,
  'Las RPC SECURITY DEFINER deben fijar search_path con pg_catalog primero.');
assert.match(normalized, /CONSTRAINT storefront_marketing_events_campaign_type_check CHECK \(campaign_type IN \('popup', 'combo'\)\) NOT VALID/,
  'La migración debe declarar el CHECK de campaign_type.');
assert.match(normalized, /CONSTRAINT storefront_marketing_events_event_type_check CHECK \(event_type IN \('impression', 'click'\)\) NOT VALID/,
  'La migración debe declarar el CHECK de event_type.');
assert.match(normalized, /CONSTRAINT storefront_marketing_events_campaign_id_check CHECK \( length\(campaign_id\) BETWEEN 1 AND 80/,
  'La migración debe declarar el CHECK de campaign_id.');
assert.match(normalized, /VALIDATE CONSTRAINT storefront_marketing_events_campaign_id_check/,
  'Los CHECK deben validarse tras el preflight.');
assert.match(normalized, /pg_get_constraintdef\(oid\) = v_expected_campaign_id_def/,
  'La migración debe verificar la definición real del CHECK campaign_id, no solo su nombre.');
assert.match(normalized, /no cumplen el contrato de campañas; no se aplicaron cambios/,
  'El preflight debe fallar cerrado si hay filas existentes fuera del contrato.');
assert.match(normalized, /REVOKE ALL ON FUNCTION public\.admin_get_storefront_marketing_metrics\(integer\) FROM PUBLIC, anon, authenticated, service_role/);
assert.match(normalized, /GRANT EXECUTE ON FUNCTION public\.record_storefront_marketing_event\(text, text, text, uuid\) TO anon, authenticated, service_role/);
assert.match(normalized, /GRANT EXECUTE ON FUNCTION public\.admin_get_storefront_marketing_metrics\(integer\) TO authenticated, service_role/);
assert.match(normalized, /ON CONFLICT \(campaign_type, campaign_id, event_type, session_key, event_day\) DO NOTHING/);
assert.match(normalized, /greatest\(1, least\(coalesce\(p_days, 30\), 90\)\)/);
assert.match(normalized, /auth\.uid\(\) IS DISTINCT FROM v_admin_user_id/);
assert.match(normalized, /p_campaign_type = 'popup' AND v_campaign_id <> 'seasonal'/);
assert.match(normalized, /p_campaign_type = 'combo'[\s\S]*v_campaign_id !~\* '\^\[0-9a-f\]/);
assert.doesNotMatch(migration, /DROP POLICY|FORCE ROW LEVEL SECURITY|DELETE FROM/,
  'La migración no debe borrar policies/datos ni forzar RLS fuera del esquema observado.');

console.log('PASS storefront_marketing_analytics_contract_regression: consentimiento, RPC, deduplicación, límites y ACL.');
