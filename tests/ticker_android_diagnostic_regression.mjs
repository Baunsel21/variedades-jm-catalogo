import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const helper = source.match(/function evaluateTickerPhysicalProbe\(input\)\{[\s\S]*?\n\}/)?.[0];
assert.ok(helper, 'El helper puro de resultado de movimiento está disponible.');
const context = vm.createContext({});
vm.runInContext(helper, context);
const evaluate = context.evaluateTickerPhysicalProbe;

const moving = evaluate({
  reducedMotion: false,
  animationName: 'jmTickerMove',
  animationDuration: '30s',
  animationIterationCount: 'infinite',
  animationPlayState: 'running',
  hasOverflow: true,
  visible: true,
  contrast: 10.4,
  elapsedMs: 2100,
  positions: [500, 487, 473, 460, 445, 432, 417, 404],
});
assert.equal(moving.pass, true, 'Una animación móvil activa y con posiciones cambiantes pasa.');

const base = { reducedMotion: false, animationName: 'jmTickerMove', animationDuration: '30s', animationIterationCount: 'infinite',
  animationPlayState: 'running', hasOverflow: true, visible: true, contrast: 10.4, elapsedMs: 2100,
  positions: [500, 487, 473, 460, 445, 432, 417, 404] };
assert.equal(evaluate({ ...base, visible: false }).pass, false, 'Una franja oculta no puede aprobar la prueba.');
assert.equal(evaluate({ ...base, contrast: 1.1 }).pass, false, 'Texto ilegible (blanco sobre blanco) no puede aprobar la prueba.');
assert.equal(evaluate({ ...base, elapsedMs: 400 }).pass, false, 'Muestreos agrupados en menos de 1,6 s no cuentan como movimiento continuo.');
assert.equal(evaluate({ ...base, contrast: null }).pass, true, 'Sin color computable la prueba sigue basándose en el movimiento real.');
assert.equal(evaluate({ reducedMotion: true, animationName: 'none', hasOverflow: true, visible: false }).pass, false,
  'Con movimiento reducido, una franja oculta sigue siendo un fallo.');

const reduced = evaluate({ reducedMotion: true, animationName: 'none', hasOverflow: true, visible: true, contrast: 10.4 });
assert.equal(reduced.pass, true, 'Reduced motion detiene la animación y deja mensajes desplazables.');
assert.match(reduced.summary, /autoplay se desactiva intencionalmente.*NO demuestra movimiento automático/i,
  'El resultado reducido no puede confundirse con una prueba aprobada de autoplay.');
assert.equal(evaluate({ reducedMotion: true, animationName: 'jmTickerMove', hasOverflow: true, visible: true, contrast: 10.4 }).pass, false,
  'La preferencia de movimiento reducido no debe dejar la animación en curso.');
assert.equal(evaluate({ reducedMotion: true, animationName: 'none', hasOverflow: false, visible: true, contrast: 10.4 }).pass, false,
  'El texto debe seguir accesible aunque se desactive la animación.');
assert.equal(evaluate({
  reducedMotion: false,
  animationName: 'jmTickerMove',
  animationDuration: '30s',
  animationIterationCount: 'infinite',
  animationPlayState: 'running',
  hasOverflow: true,
  visible: true,
  contrast: 10.4,
  elapsedMs: 2100,
  positions: [40, 40, 40, 40, 40, 40, 40, 40],
}).pass, false, 'Un track estático no pasa solo por reportar animation-name.');

const start = source.indexOf('function runTickerPhysicalDiagnostic()');
const end = source.indexOf('runTickerPhysicalDiagnostic();', start);
assert.ok(start >= 0 && end > start, 'El ejecutor de la prueba física está conectado.');
const browserProbe = source.slice(start, end);
assert.match(browserProbe, /get\('verificarTicker'\)!=='1'/, 'El diagnóstico está apagado salvo URL explícita.');
assert.match(browserProbe, /track\.getBoundingClientRect\(\)\.left/, 'La prueba mide la posición real de la pista en movimiento.');
assert.match(browserProbe, /requestAnimationFrame/, 'La prueba muestrea con tiempos de animación reales, no con temporizadores agrupados.');
assert.match(browserProbe, /addEventListener\('load',start/, 'La prueba espera la carga completa para no medir durante el bloqueo del parseo.');
assert.match(browserProbe, /tickerContrastRatio/, 'La prueba descarta mensajes ilegibles.');
const sandboxSource = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const sandboxHelper = sandboxSource.match(/function evaluateTickerPhysicalProbe\(input\)\{[\s\S]*?\n\}/)?.[0];
assert.equal(sandboxHelper, helper, 'El Sandbox usa exactamente el mismo diagnóstico que la portada.');
assert.match(browserProbe, /prefers-reduced-motion: reduce/, 'La prueba reconoce la preferencia del dispositivo.');
assert.match(browserProbe, /MOVIMIENTO REDUCIDO ACTIVO/, 'La preferencia reducida se muestra como estado informativo, nunca como PASS de autoplay.');
assert.match(browserProbe, /aria-live/, 'El resultado se anuncia accesiblemente.');
assert.doesNotMatch(browserProbe, /\.rpc\(|localStorage|sessionStorage|fetch\(/, 'El diagnóstico no llama Supabase, no guarda estado ni hace peticiones.');

console.log('ticker_android_diagnostic_regression: PASS (medición real, reduced-motion y sin mutaciones)');
