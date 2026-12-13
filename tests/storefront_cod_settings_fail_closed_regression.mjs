import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = path.resolve(import.meta.dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const match = html.match(/^async function refreshCODPaymentSettings\(\{silent=true\}=\{\}\)\{[\s\S]*?^\}/m);
assert.ok(match, 'refreshCODPaymentSettings actual presente');
const tickerMatch = html.match(/^function updateCODPolicyTicker\\(\\)\\{[\\s\\S]*?^\\}/m);
assert.ok(tickerMatch, 'updateCODPolicyTicker actual presente');

async function runCase({response, modalOpen = false}) {
  const calls = {rpc: 0, sync: 0, update: 0, warn: 0, syncedEnabled: null, syncedCities: null, rpcName: null};
  let context;
  const tickerNodes = [{textContent:'', hidden:false},{textContent:'', hidden:false}];
  const sandbox = {
    storefrontRpcWithTimeout: async name => {
      calls.rpc += 1;
      calls.rpcName = name;
      return response;
    },
    codPaymentEnabled: true,
    codAllowedCities: ['cali'],
    codPaymentSettingsLoaded: false,
    codPaymentSettingsPromise: null,
    syncPaymentOptions: () => {
      calls.sync += 1;
      calls.syncedEnabled = context.codPaymentEnabled;
      calls.syncedCities = Array.from(context.codAllowedCities);
    },
    updateShipping: () => { calls.update += 1; },
    document: {querySelectorAll: () => tickerNodes},
    $(id) {
      if (id !== 'checkoutModal') return null;
      return {classList: {contains: name => name === 'open' && modalOpen}};
    },
    console: {warn: () => { calls.warn += 1; }}
  };
  context = vm.createContext(sandbox);
  vm.runInContext(tickerMatch[0], context);
  vm.runInContext(match[0], context);
  const result = await context.refreshCODPaymentSettings({silent: false});
  return {context, calls, result, tickerNodes};
}

const networkFailure = await runCase({response: {data: null, error: new Error('synthetic network failure')}, modalOpen: true});
assert.equal(networkFailure.result, false);
assert.equal(networkFailure.context.codPaymentEnabled, false, 'RPC error fails closed');
assert.deepEqual(Array.from(networkFailure.context.codAllowedCities), [], 'No city is assumed allowed on RPC error');
assert.equal(networkFailure.context.codPaymentSettingsLoaded, false);
assert.equal(networkFailure.calls.rpcName, 'get_public_storefront_cod_settings');
assert.equal(networkFailure.calls.rpc, 1);
assert.equal(networkFailure.calls.sync, 1);
assert.equal(networkFailure.calls.syncedEnabled, false, 'UI sync receives disabled state');
assert.deepEqual(networkFailure.calls.syncedCities, []);
assert.equal(networkFailure.calls.update, 1, 'Open checkout refreshes after settings failure');
assert.equal(networkFailure.calls.warn, 1);
assert.ok(networkFailure.tickerNodes.every(node => node.hidden), 'the policy ticker hides COD when settings cannot be confirmed');

const malformedPayload = await runCase({response: {data: {enabled: true, allowed_cities: null}, error: null}});
assert.equal(malformedPayload.result, false);
assert.equal(malformedPayload.context.codPaymentEnabled, false, 'Malformed response fails closed');
assert.deepEqual(Array.from(malformedPayload.context.codAllowedCities), []);

const enabledResponse = await runCase({response: {data: {enabled: true, allowed_cities: [' Cali ', 'Santiago de Cali']}, error: null}});
assert.equal(enabledResponse.result, true);
assert.equal(enabledResponse.context.codPaymentEnabled, true, 'Valid configured COD remains enabled');
assert.deepEqual(Array.from(enabledResponse.context.codAllowedCities), ['cali', 'santiago de cali']);
assert.equal(enabledResponse.calls.syncedEnabled, true);
assert.ok(enabledResponse.tickerNodes.every(node => !node.hidden), 'the policy ticker appears only for a confirmed active COD policy');
assert.ok(enabledResponse.tickerNodes.every(node => node.textContent.includes('Pago contra entrega en Cali')), 'the policy ticker shows the confirmed allowed-city policy');

const disabledResponse = await runCase({response: {data: {enabled: false, allowed_cities: ['Cali']}, error: null}});
assert.equal(disabledResponse.result, true, 'A valid explicit disabled configuration is still loaded');
assert.equal(disabledResponse.context.codPaymentEnabled, false, 'Explicit server disable remains authoritative');
assert.equal(disabledResponse.calls.syncedEnabled, false);
assert.ok(disabledResponse.tickerNodes.every(node => node.hidden), 'the policy ticker hides when the server explicitly disables COD');

console.log('storefront_cod_settings_fail_closed_regression: PASS (synthetic RPC failure/malformed/valid responses; no network, order, or payment)');
