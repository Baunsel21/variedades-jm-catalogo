import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const routerSource = fs.readFileSync(new URL('../sirevya-category-view-router.js', import.meta.url), 'utf8');

function clone(value) {
  return value == null ? null : JSON.parse(JSON.stringify(value));
}

function createHarness(url, initialState = null, initialCategory = '') {
  let currentUrl = new URL(url);
  const entries = [{ url: currentUrl.href, state: clone(initialState) }];
  let cursor = 0;
  const listeners = new Map();
  const activeClasses = new Set();
  const select = { value: initialCategory };

  function emit(type, event = {}) {
    for (const listener of listeners.get(type) || []) listener(event);
  }

  const history = {
    get state() {
      return entries[cursor].state;
    },
    get length() {
      return entries.length;
    },
    pushState(state, _title, nextUrl) {
      currentUrl = new URL(nextUrl, currentUrl);
      entries.splice(cursor + 1);
      entries.push({ url: currentUrl.href, state: clone(state) });
      cursor += 1;
    },
    replaceState(state, _title, nextUrl) {
      currentUrl = new URL(nextUrl, currentUrl);
      entries[cursor] = { url: currentUrl.href, state: clone(state) };
    },
    back() {
      if (cursor <= 0) return;
      cursor -= 1;
      currentUrl = new URL(entries[cursor].url);
      emit('popstate');
    },
    forward() {
      if (cursor >= entries.length - 1) return;
      cursor += 1;
      currentUrl = new URL(entries[cursor].url);
      emit('popstate');
    },
  };

  const window = {
    get location() {
      return currentUrl;
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    requestAnimationFrame(callback) {
      callback();
    },
    scrollTo() {},
    selectCategory(category) {
      select.value = category;
      // Mirrors the existing catalog selector: it updates the query and clears
      // history.state. The router must restore the route state after this call.
      const next = new URL(currentUrl.href);
      if (category) next.searchParams.set('categoria', category);
      else next.searchParams.delete('categoria');
      history.replaceState(null, '', next.pathname + next.search + next.hash);
    },
  };

  const document = {
    readyState: 'complete',
    body: {
      classList: {
        toggle(name, enabled) {
          if (enabled) activeClasses.add(name);
          else activeClasses.delete(name);
        },
      },
    },
    getElementById(id) {
      return id === 'category' ? select : null;
    },
    addEventListener() {},
  };

  vm.runInNewContext(routerSource, { window, document, history, URL, URLSearchParams });

  return {
    window,
    history,
    select,
    activeClasses,
    emit,
    currentUrl: () => currentUrl,
  };
}

const first = createHarness(
  'https://sirevya.com.co/?categoria=Corset&campaign=instagram',
  { keepExistingHistoryState: true },
);
assert.equal(first.select.value, 'Corset');
assert.equal(first.currentUrl().searchParams.get('categoria'), 'Corset');
assert.equal(first.currentUrl().searchParams.get('campaign'), 'instagram');
assert.ok(first.activeClasses.has('sirevya-category-view'));
assert.equal(JSON.stringify(first.history.state), JSON.stringify({ keepExistingHistoryState: true }),
  'initial route sync must not erase pre-existing history state');

first.window.selectCategory('Cinturilla');
assert.equal(first.history.length, 2);
assert.equal(first.currentUrl().searchParams.get('categoria'), 'Cinturilla');
assert.equal(JSON.stringify(first.history.state), JSON.stringify({
  sirevyaView: 'category',
  category: 'Cinturilla',
}), 'category navigation state must survive the legacy selector');

first.history.back();
assert.equal(first.currentUrl().searchParams.get('categoria'), 'Corset');
assert.equal(first.select.value, 'Corset');
assert.ok(first.activeClasses.has('sirevya-category-view'));
first.history.forward();
assert.equal(first.currentUrl().searchParams.get('categoria'), 'Cinturilla');
assert.equal(first.select.value, 'Cinturilla');
assert.equal(JSON.stringify(first.history.state), JSON.stringify({
  sirevyaView: 'category',
  category: 'Cinturilla',
}));

first.select.value = '';
first.emit('pageshow', { persisted: true });
assert.equal(first.select.value, 'Cinturilla');
assert.equal(first.currentUrl().searchParams.get('categoria'), 'Cinturilla');

first.window.returnSirevyaHome();
assert.equal(first.currentUrl().searchParams.has('categoria'), false);
assert.equal(first.currentUrl().searchParams.get('campaign'), 'instagram');
assert.equal(first.select.value, '');
assert.equal(first.activeClasses.has('sirevya-category-view'), false);
assert.equal(JSON.stringify(first.history.state), JSON.stringify({ sirevyaView: 'home' }));

const reloaded = createHarness(
  'https://sirevya.com.co/?categoria=Blusas&campaign=whatsapp',
);
assert.equal(reloaded.select.value, 'Blusas');
assert.equal(reloaded.currentUrl().searchParams.get('categoria'), 'Blusas');
assert.equal(reloaded.currentUrl().searchParams.get('campaign'), 'whatsapp');
assert.ok(reloaded.activeClasses.has('sirevya-category-view'));

console.log('PASS sirevya_category_router_history_regression: category URL survives reload, route state survives legacy replaceState, Back/Forward and BFCache restore the selected category.');
