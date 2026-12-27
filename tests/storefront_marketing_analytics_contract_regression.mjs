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


const privacy = fs.readFileSync(path.join(root, 'politica-privacidad.html'), 'utf8');
const ga4Start = storefront.indexOf('<script id="sirevya-google-analytics-4">');
const ga4End = storefront.indexOf('</script>', ga4Start);
const ga4Script = ga4Start >= 0 && ga4End > ga4Start ? storefront.slice(ga4Start, ga4End) : '';
assert.ok(ga4Script, 'La tienda debe contener el instalador GA4 independiente.');
assert.ok(ga4Script.includes("const MEASUREMENT_ID='G-LKTQF191FK'"),
  'GA4 debe reutilizar la propiedad y flujo existentes de Sirevya.');
assert.ok(ga4Script.includes("host!=='sirevya.com.co'&&host!=='www.sirevya.com.co'"),
  'GA4 solo debe activarse en los dominios oficiales.');
assert.ok(ga4Script.includes('window.__sirevyaInitGA4=function()'),
  'La carga del tag debe estar encapsulada en la función de consentimiento.');
assert.ok(ga4Script.includes("script.src='https://www.googletagmanager.com/gtag/js?id='"),
  'El tag remoto se debe inyectar dinámicamente tras conceder el consentimiento.');
assert.ok(!storefront.includes('<script src="https://www.googletagmanager.com/gtag/js'),
  'No debe haber un tag GA4 estático que se cargue antes del consentimiento.');
assert.ok(storefront.includes('if(value.analytics===true)window.__sirevyaInitGA4?.();')
  && storefront.includes('else window.__sirevyaDisableGA4?.();'),
  'Aceptar y retirar el consentimiento deben activar/desactivar GA4 en el mismo flujo.');
assert.ok(ga4Script.includes("analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'"),
  'El consentimiento de analítica no debe habilitar almacenamiento o personalización publicitaria.');
assert.ok(ga4Script.includes("analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'"),
  'Al retirar el consentimiento deben denegarse todas las categorías de almacenamiento.');
assert.ok(ga4Script.includes("window['ga-disable-'+MEASUREMENT_ID]=true;\n  lastPage='';"),
  'Al retirar el consentimiento debe reiniciarse la deduplicación para registrar la página al volver a autorizar.');
assert.ok(ga4Script.includes('send_page_view:false'),
  'La aplicación debe controlar manualmente las vistas iniciales para evitar duplicados.');
assert.ok(ga4Script.includes('page_location:location.origin+page,page_path:page'),
  'Las vistas manuales deben enviar solo el pathname y omitir parámetros de URL.');
assert.ok(!ga4Script.includes('location.search') && !ga4Script.includes('page_location:location.href'),
  'Los parámetros de URL no deben enviarse como page_location o page_path manual.');
assert.ok(ga4Script.includes('const referrer=new URL(document.referrer);') && ga4Script.includes('page_referrer:referrer'),
  'El referrer de las vistas debe quitar query strings antes de enviarse a GA4.');
assert.ok(!ga4Script.includes('page_referrer:document.referrer'),
  'No se debe enviar el referrer original con sus parámetros de URL.');
assert.ok(ga4Script.includes('history.pushState') && ga4Script.includes('history.replaceState') && ga4Script.includes('popstate'),
  'Las rutas internas deben registrarse al navegar dentro del catálogo.');
assert.ok(privacy.includes('Configurar cookies y analítica'),
  'La política independiente debe ofrecer acceso visible a las preferencias.');
assert.ok(privacy.includes('href="/index.html#configurar-cookies"'),
  'La configuración desde la política independiente debe abrir el control del catálogo.');
assert.ok(ga4Script.includes("location.hash==='#configurar-cookies'"),
  'El catálogo debe abrir las preferencias al volver desde la política independiente.');

console.log('PASS storefront_marketing_analytics_contract_regression: consentimiento GA4, consentimiento RPC, deduplicación, límites y ACL.');
