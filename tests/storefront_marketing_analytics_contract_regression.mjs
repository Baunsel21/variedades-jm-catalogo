import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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
const ga4OpenTagEnd = ga4Start >= 0 ? storefront.indexOf('>', ga4Start) : -1;
const ga4CodeStart = ga4OpenTagEnd >= 0 ? ga4OpenTagEnd + 1 : -1;
const ga4End = ga4CodeStart >= 0 ? storefront.indexOf('</script>', ga4CodeStart) : -1;
const ga4Script = ga4CodeStart >= 0 && ga4End > ga4CodeStart
  ? storefront.slice(ga4CodeStart, ga4End)
  : '';
assert.ok(ga4Script, 'La tienda debe contener el instalador GA4 independiente.');
assert.ok(!ga4Script.trimStart().startsWith('<script'), 'El runtime de GA4 debe extraer solo JavaScript, sin la etiqueta HTML de apertura.');
assert.ok(ga4Script.includes("const MEASUREMENT_ID='G-LKTQF191FK'"),
  'GA4 debe reutilizar la propiedad y flujo existentes de Sirevya.');
assert.ok(ga4Script.includes("host!=='sirevya.com.co'&&host!=='www.sirevya.com.co'"),
  'GA4 solo debe activarse en los dominios oficiales.');
assert.ok(ga4Script.includes("window.addEventListener('online'")
  && ga4Script.includes('storefrontAnalyticsConsentGranted()'),
  'La carga fallida debe reintentarse automáticamente cuando el navegador vuelva a estar en línea y exista consentimiento.');
assert.ok(ga4Script.includes('scriptLoading=false,configured=false') && ga4Script.includes('function loadGoogleTag()'),
  'El tag debe diferenciar carga activa, configuración y carga completada para reintentar errores.');
assert.ok(ga4Script.includes("typeof window.readStorefrontCookieConsent!=='function'||window.readStorefrontCookieConsent()?.analytics!==true"),
  'La ausencia del lector de preferencias debe bloquear GA4 por defecto.');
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
assert.ok(ga4Script.includes('page_location:context.pageLocation')
  && ga4Script.includes('page_path:context.page'),
  'Las vistas manuales deben enviar rutas virtuales saneadas y un page_path sin parámetros.');
assert.ok(ga4Script.includes("new Set(['utm_source','utm_medium','utm_campaign'")
  && ga4Script.includes("if(!allowed.has(name)||content.length>256")
  && ga4Script.includes("if(!clickIds.has(name)&&/\\d{8,}/.test(content))continue;"),
  'Solo deben conservarse etiquetas UTM y click IDs reconocidos; se filtran identificadores numéricos largos y el resto de query strings.');
assert.ok(ga4Script.includes("window.gtag('set',safeEventContext());")
  && ga4Script.includes("window.gtag('set',params);"),
  'Las URLs y referencias saneadas deben establecerse globalmente antes de la configuración y actualizarse en cada vista para proteger también los eventos automáticos.');
assert.ok(ga4Script.includes("if(context.pendingCategory)return;"),
  'Una categoría profunda debe esperar a que el catálogo cargue las opciones válidas antes de emitir su vista.');
assert.ok(ga4Script.includes("params.get('producto')") && ga4Script.includes("page='/producto/'+productId"),
  'Las fichas de producto deben producir rutas virtuales solo con UUID público válido.');
assert.ok(ga4Script.includes("params.get('categoria')") && ga4Script.includes("page='/categoria/'+categorySlug"),
  'Las categorías conocidas deben producir rutas virtuales saneadas.');
assert.ok(ga4Script.includes('window.__sirevyaTrackVirtualPageView=function(){pageView(lastPage);};')
  && storefront.includes('window.__sirevyaTrackVirtualPageView?.();'),
  'Las categorías profundas iniciales deben medirse cuando el catálogo termina de cargar sus opciones.');
assert.ok(ga4Script.includes('safeCampaignQuery()') && !ga4Script.includes('page_location:location.href'),
  'Los query strings originales nunca deben enviarse directamente como page_location.');
assert.ok(ga4Script.includes('const referrer=new URL(document.referrer);') && ga4Script.includes('return referrer.origin;') && ga4Script.includes('page_referrer:safeReferrer(previousPage)'),
  'El referrer de las vistas debe quitar query strings antes de enviarse a GA4.');
assert.ok(!ga4Script.includes('page_referrer:document.referrer'),
  'No se debe enviar el referrer original con sus parámetros de URL.');
assert.ok(ga4Script.includes('history.pushState') && ga4Script.includes('history.replaceState') && ga4Script.includes('popstate'),
  'Las rutas internas deben registrarse al navegar dentro del catálogo.');
function extractParagraphContaining(html, phrase) {
  const phraseIndex = html.indexOf(phrase);
  if (phraseIndex < 0) return '';
  const start = html.lastIndexOf('<p', phraseIndex);
  const end = html.indexOf('</p>', phraseIndex);
  return start >= 0 && end >= 0 ? html.slice(start, end + 4).replace(/\s+/g, ' ').trim() : '';
}
assert.equal(extractParagraphContaining(storefront, 'Con tu autorización opcional'),
  extractParagraphContaining(privacy, 'Con tu autorización opcional'),
  'La divulgación principal de Google Analytics debe ser idéntica en la tienda y la política independiente.');
assert.equal(extractParagraphContaining(storefront, 'Google Analytics 4 y las métricas opcionales'),
  extractParagraphContaining(privacy, 'Google Analytics 4 y las métricas opcionales'),
  'Las reglas de consentimiento y revocación deben coincidir en ambas políticas.');
assert.ok(privacy.includes('Configurar cookies y analítica'),
  'La política independiente debe ofrecer acceso visible a las preferencias.');
assert.ok(privacy.includes('Última actualización: 27 de diciembre de 2026')
  && storefront.includes('Última actualización: 27 de diciembre de 2026'),
  'Las dos versiones de la política deben reflejar la fecha de revisión de esta actualización.');
assert.ok(privacy.includes('href="https://policies.google.com/privacy"') && privacy.includes('href="https://policies.google.com/technologies/partner-sites"'),
  'La política independiente debe enlazar directamente las políticas de Google citadas.');
assert.ok(privacy.includes('href="/index.html#configurar-cookies"'),
  'La configuración desde la política independiente debe abrir el control del catálogo.');
assert.ok(ga4Script.includes("location.hash==='#configurar-cookies'"),
  'El catálogo debe abrir las preferencias al volver desde la política independiente.');


function runGa4Runtime(hostname, granted, initialSearch = '?utm_source=instagram&utm_medium=social&utm_campaign=summer-sale&gclid=abc123clickid&utm_id=3001234567&customer_token=must-not-leak&utm_term=private%40example.com') {
  const state = { analytics: granted, page: '/inicio', search: initialSearch };
  const location = {
    hostname,
    origin: 'https://' + hostname,
    protocol: 'https:',
    pathname: state.page,
    search: state.search,
    hash: '',
  };
  const calls = [];
  const resolvedEvents = [];
  const globalParams = {};
  const appendedScripts = [];
  const listeners = {};
  const categorySelect = { options: [{ value: '' }] };
  const document = {
    title: 'Sirevya | Inicio',
    referrer: 'https://external.example/account/123456789?email=private@example.com#section',
    readyState: 'complete',
    getElementById(id) { return id === 'category' ? categorySelect : null; },
    head: { appendChild(script) { appendedScripts.push(script); } },
    createElement(tag) { assert.equal(tag, 'script'); return {}; },
  };
  const history = {
    pushState() {},
    replaceState() {},
  };
  const window = {
    location,
    history,
    document,
    addEventListener(name, callback) { listeners[name] = callback; },
    storefrontAnalyticsConsentGranted() { return state.analytics; },
    readStorefrontCookieConsent() { return state.analytics ? { analytics: true } : null; },
  };
  vm.runInNewContext(ga4Script, { window, location, history, document, URL, URLSearchParams, console });
  return {
    state, location, calls, resolvedEvents, globalParams, appendedScripts, listeners, window, categorySelect,
    flush() {
      const applyCall = args => {
        calls.push(args);
        if (args[0] === 'set') {
          if (args[1] && typeof args[1] === 'object') Object.assign(globalParams, args[1]);
          else if (typeof args[1] === 'string') globalParams[args[1]] = args[2];
        }
        if (args[0] === 'event') resolvedEvents.push({ name: args[1], params: { ...globalParams, ...(args[2] || {}) } });
      };
      if (typeof window.gtag === 'function') {
        const original = window.dataLayer || [];
        for (const entry of original) applyCall(Array.from(entry));
        window.dataLayer = [];
        window.gtag = function() { applyCall(Array.from(arguments)); };
      }
    },
  };
}

const deniedRuntime = runGa4Runtime('sirevya.com.co', false);
assert.equal(deniedRuntime.appendedScripts.length, 0,
  'Una visita sin consentimiento no debe insertar ni cargar el script de Google.');
assert.equal(typeof deniedRuntime.window.__sirevyaInitGA4, 'function',
  'El instalador GA4 debe exponer la función activada por consentimiento.');
deniedRuntime.state.analytics = true;
deniedRuntime.window.__sirevyaInitGA4();
assert.equal(deniedRuntime.appendedScripts.length, 1,
  'El tag de Google se inserta solo tras conceder consentimiento.');
deniedRuntime.appendedScripts[0].onload();
deniedRuntime.flush();
const pageViews = deniedRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view');
assert.equal(pageViews.length, 1, 'La carga inicial consentida envía una sola vista de página.');
assert.equal(pageViews[0][2].page_location, 'https://sirevya.com.co/inicio?utm_source=instagram&utm_medium=social&utm_campaign=summer-sale&gclid=abc123clickid',
  'La URL enviada a GA4 debe preservar únicamente las etiquetas de campaña reconocidas.');
assert.equal(pageViews[0][2].page_referrer, 'https://external.example',
  'El referrer inicial debe excluir parámetros y fragmentos.');
assert.equal(deniedRuntime.globalParams.page_location, 'https://sirevya.com.co/inicio?utm_source=instagram&utm_medium=social&utm_campaign=summer-sale&gclid=abc123clickid',
  'La URL global de GA4 debe preservar UTM válidos y eliminar tokens privados u otros parámetros.');
assert.equal(deniedRuntime.globalParams.page_referrer, 'https://external.example',
  'El referrer global de GA4 debe eliminar query strings y fragmentos antes de inicializar el tag.');
assert.ok(deniedRuntime.calls.findIndex(call => call[0] === 'set') < deniedRuntime.calls.findIndex(call => call[0] === 'config'),
  'Los parámetros globales saneados deben establecerse antes de configurar el destino GA4.');

const productId='11111111-1111-4111-8111-111111111111';
deniedRuntime.location.search = '?producto='+productId+'&cedula=123456&utm_source=instagram&utm_medium=social&utm_campaign=summer-sale&gclid=abc123clickid&utm_id=3001234567';
deniedRuntime.window.history.pushState({}, '', deniedRuntime.location.pathname + deniedRuntime.location.search);
deniedRuntime.flush();
const afterProductOpen = deniedRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view');
assert.equal(afterProductOpen.length, 2,
  'Abrir la ficha de un producto debe generar una vista virtual adicional.');
assert.equal(afterProductOpen[1][2].page_location, 'https://sirevya.com.co/producto/'+productId+'?utm_source=instagram&utm_medium=social&utm_campaign=summer-sale&gclid=abc123clickid',
  'La ficha debe registrar su ruta virtual, conservar UTM y eliminar cédula y parámetros privados.');
assert.equal(afterProductOpen[1][2].page_referrer, 'https://sirevya.com.co/inicio',
  'El referrer de la ficha debe ser la ruta anterior sin parámetros.');
assert.equal(deniedRuntime.globalParams.page_location, 'https://sirevya.com.co/producto/'+productId+'?utm_source=instagram&utm_medium=social&utm_campaign=summer-sale&gclid=abc123clickid',
  'Los eventos automáticos deben heredar la ruta virtual segura y la atribución UTM del producto.');
assert.equal(deniedRuntime.globalParams.page_referrer, 'https://sirevya.com.co/inicio',
  'Los eventos automáticos deben heredar el referrer virtual sin parámetros.');
deniedRuntime.window.history.replaceState({}, '', deniedRuntime.location.pathname + deniedRuntime.location.search);
deniedRuntime.flush();
assert.equal(deniedRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view').length, 2,
  'Un replaceState que no cambia la ruta virtual no debe generar una vista de página duplicada.');
deniedRuntime.window.gtag('event','scroll',{percent_scrolled:90});
const automaticScroll = deniedRuntime.resolvedEvents.find(event => event.name === 'scroll');
assert.equal(automaticScroll.params.page_location, 'https://sirevya.com.co/producto/'+productId+'?utm_source=instagram&utm_medium=social&utm_campaign=summer-sale&gclid=abc123clickid',
  'Un evento automático posterior al cambio de URL debe heredar page_location saneado con UTM.');
assert.equal(automaticScroll.params.page_referrer, 'https://sirevya.com.co/inicio',
  'Un evento automático posterior al cambio de URL debe heredar page_referrer saneado.');

deniedRuntime.categorySelect.options = [{ value: '' }, { value: 'CORSET' }];
deniedRuntime.location.search = '?categoria=CORSET&email=must-not-leak';
deniedRuntime.window.__sirevyaTrackVirtualPageView();
deniedRuntime.flush();
const afterCategoryOpen = deniedRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view');
assert.equal(afterCategoryOpen.length, 3,
  'Seleccionar una categoría conocida debe generar una vista virtual.');
assert.equal(afterCategoryOpen[2][2].page_location, 'https://sirevya.com.co/categoria/corset',
  'La categoría se registra mediante un slug público, sin parámetros originales.');
assert.equal(afterCategoryOpen[2][2].page_title, 'Categoría: CORSET',
  'La vista de categoría debe usar el nombre público conocido.');
assert.equal(afterCategoryOpen[2][2].page_referrer, 'https://sirevya.com.co/producto/'+productId,
  'El referrer de categoría debe ser la ruta virtual anterior.');

deniedRuntime.categorySelect.options = [{ value: '' }, { value: 'CORSET' }, { value: 'Lencería' }];
deniedRuntime.location.search = '?categoria=Lencería&email=must-not-leak';
deniedRuntime.window.__sirevyaTrackVirtualPageView();
deniedRuntime.flush();
const afterAccentedCategory = deniedRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view');
assert.equal(afterAccentedCategory.length, 4,
  'Las categorías en español con tilde también deben medirse.');
assert.equal(afterAccentedCategory[3][2].page_location, 'https://sirevya.com.co/categoria/lenceria',
  'La ruta virtual debe eliminar tildes sin enviar parámetros originales.');

deniedRuntime.state.analytics = false;
deniedRuntime.window.__sirevyaDisableGA4();
assert.equal(deniedRuntime.window['ga-disable-G-LKTQF191FK'], true,
  'Retirar el consentimiento debe bloquear inmediatamente el envío de datos.');
deniedRuntime.location.search = '?producto=22222222-2222-4222-8222-222222222222&telefono=3001234567';
deniedRuntime.window.history.pushState({}, '', deniedRuntime.location.pathname + deniedRuntime.location.search);
deniedRuntime.flush();
assert.equal(deniedRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view').length, 4,
  'No deben enviarse vistas de página ni parámetros después de retirar el consentimiento.');
deniedRuntime.state.analytics = true;
deniedRuntime.window.__sirevyaInitGA4();
deniedRuntime.flush();
const afterRegrant = deniedRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view');
assert.equal(afterRegrant.length, 5,
  'Volver a autorizar debe reanudar la medición de la página actual.');
assert.equal(deniedRuntime.window['ga-disable-G-LKTQF191FK'], false,
  'Volver a autorizar debe retirar el bloqueo de medición.');

const retryRuntime = runGa4Runtime('sirevya.com.co', true);
assert.equal(retryRuntime.appendedScripts.length, 1,
  'Con consentimiento previo se inicia una sola carga del tag.');
retryRuntime.appendedScripts[0].onerror();
retryRuntime.listeners.online();
assert.equal(retryRuntime.appendedScripts.length, 2,
  'Un error transitorio debe permitir reintentar la carga del tag.');
retryRuntime.appendedScripts[1].onload();
retryRuntime.flush();
assert.equal(retryRuntime.calls.filter(call => call[0] === 'config' && call[1] === 'G-LKTQF191FK').length, 1,
  'Reintentar la descarga no debe duplicar la configuración de GA4.');
assert.equal(retryRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view').length, 1,
  'La carga recuperada debe enviar una sola vista inicial.');

const revokedRetryRuntime = runGa4Runtime('sirevya.com.co', true);
revokedRetryRuntime.appendedScripts[0].onerror();
revokedRetryRuntime.state.analytics = false;
revokedRetryRuntime.window.__sirevyaDisableGA4();
revokedRetryRuntime.listeners.online();
assert.equal(revokedRetryRuntime.appendedScripts.length, 1,
  'Volver a estar en línea nunca debe reintentar la carga si el visitante retiró el consentimiento.');

const categoryDeepLinkRuntime = runGa4Runtime(
  'sirevya.com.co',
  true,
  '?categoria=Lencería&email=private%40example.com&cedula=123456789'
);
assert.equal(categoryDeepLinkRuntime.appendedScripts.length, 1,
  'Una categoría profunda consentida debe iniciar el tag.');
categoryDeepLinkRuntime.appendedScripts[0].onload();
categoryDeepLinkRuntime.flush();
assert.equal(categoryDeepLinkRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view').length, 0,
  'No se debe emitir una vista incorrecta mientras las categorías todavía cargan.');
categoryDeepLinkRuntime.categorySelect.options = [{ value: '' }, { value: 'Lencería' }];
categoryDeepLinkRuntime.window.__sirevyaTrackVirtualPageView();
categoryDeepLinkRuntime.flush();
const delayedCategoryView = categoryDeepLinkRuntime.calls.filter(call => call[0] === 'event' && call[1] === 'page_view');
assert.equal(delayedCategoryView.length, 1,
  'La categoría profunda debe generar una sola vista después de cargar sus opciones.');
assert.equal(delayedCategoryView[0][2].page_location, 'https://sirevya.com.co/categoria/lenceria',
  'La vista diferida debe usar slug público y no enviar email ni cédula.');

const missingConsentReaderRuntime = runGa4Runtime('sirevya.com.co', false);
delete missingConsentReaderRuntime.window.readStorefrontCookieConsent;
missingConsentReaderRuntime.state.analytics = true;
missingConsentReaderRuntime.window.__sirevyaInitGA4();
assert.equal(missingConsentReaderRuntime.appendedScripts.length, 0,
  'Si el lector de preferencias no existe, GA4 debe fallar cerrado y no cargar el script.');

const sandboxRuntime = runGa4Runtime('preview.example.com', true);
assert.equal(typeof sandboxRuntime.window.__sirevyaInitGA4, 'undefined',
  'Un host de preview no debe inicializar GA4 ni siquiera con consentimiento previo.');
assert.equal(sandboxRuntime.appendedScripts.length, 0,
  'Los hosts distintos al dominio oficial no deben cargar Google Analytics.');

console.log('PASS storefront_marketing_analytics_contract_regression: consentimiento GA4, consentimiento RPC, deduplicación, límites y ACL.');
