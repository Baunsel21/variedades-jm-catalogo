import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  WHATSAPP_HUMAN_QUEUE_PAGE_SIZE,
  decodeHumanQueueCursor,
  encodeHumanQueueCursor,
  humanQueueCursorFilter,
  normalizeHumanQueueId,
  splitHumanQueuePage,
} from '../supabase/functions/whatsapp-ai/human-queue-core.mjs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const endpoint = read('../supabase/functions/whatsapp-ai-human-queue/index.ts');
const admin = read('../admin-whatsapp-handoff.js');
const html = read('../admin.html');
const migration = read('../supabase/migrations/20261227025836_20261225012000_whatsapp_ai_handoff_dispatch.sql');

assert.equal(WHATSAPP_HUMAN_QUEUE_PAGE_SIZE, 50);
const row = { created_at: '2026-12-26T14:12:48.123456+00:00', id: '9007199254740993' };
assert.equal(normalizeHumanQueueId(row.id), row.id, 'PostgreSQL bigint action IDs remain lossless decimal strings');
assert.equal(normalizeHumanQueueId(Number(row.id)), null, 'an already-rounded unsafe JavaScript number is rejected');
assert.equal(normalizeHumanQueueId('9223372036854775807'), '9223372036854775807');
assert.equal(normalizeHumanQueueId('9223372036854775808'), null);
const token = encodeHumanQueueCursor(row);
assert.equal(typeof token, 'string');
assert.doesNotMatch(token, /[+/=]/, 'cursor is base64url and contains no raw data');
assert.deepEqual(decodeHumanQueueCursor(token), { createdAt: row.created_at, id: row.id });
assert.equal(
  humanQueueCursorFilter(decodeHumanQueueCursor(token)),
  'created_at.gt.2026-12-26T14:12:48.123456+00:00,and(created_at.eq.2026-12-26T14:12:48.123456+00:00,id.gt.9007199254740993)',
  'the cursor uses timestamp plus ID as a deterministic tie-breaker',
);
for (const value of [null, '', 'not-a-cursor', '***', 'A'.repeat(513)]) assert.equal(decodeHumanQueueCursor(value), null);
for (const payload of [
  { createdAt: '2026-12-26T14:12:48Z),status.eq.open', id: '12' },
  { createdAt: '2026-12-26T14:12:48Z', id: '0' },
  { createdAt: '2026-12-26T14:12:48Z', id: '9223372036854775808' },
  { createdAt: '2026-12-26T14:12:48Z', id: '12', extra: 'ignored input is rejected' },
]) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const invalidToken = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  assert.equal(decodeHumanQueueCursor(invalidToken), null);
}
assert.equal(encodeHumanQueueCursor({ created_at: 'bad', id: 1 }), null);

const syntheticRows = Array.from({ length: 51 }, (_, index) => ({ id: index + 1 }));
const firstPage = splitHumanQueuePage(syntheticRows);
assert.equal(firstPage.rows.length, 50);
assert.equal(firstPage.hasMore, true);
assert.equal(firstPage.rows.at(-1).id, 50);
const terminalPage = splitHumanQueuePage(syntheticRows.slice(0, 50));
assert.equal(terminalPage.rows.length, 50);
assert.equal(terminalPage.hasMore, false);
assert.equal(splitHumanQueuePage([]).hasMore, false);

assert.match(endpoint, /auth\.getUser\(\)[\s\S]*?rpc\('is_store_admin'\)[\s\S]*?createClient\(url,serviceKey/,
  'admin authentication and role check precede service-role queue access');
assert.match(endpoint, /decodeHumanQueueCursor\(body\.cursor\)/);
assert.match(endpoint, /humanQueueCursorFilter\(cursor\)/);
assert.match(endpoint, /select\('id::text,/,'PostgREST casts bigint IDs to text before JSON reaches JavaScript');
assert.match(endpoint, /normalizeHumanQueueId\(body\?\.id\)/);
assert.doesNotMatch(endpoint, /Number\(body\?\.id\)/, 'the endpoint never rounds bigint action IDs through Number');
assert.match(endpoint, /\.order\('created_at',\{ascending:true\}\)\.order\('id',\{ascending:true\}\)/);
assert.match(endpoint, /\.limit\(WHATSAPP_HUMAN_QUEUE_PAGE_SIZE\+1\)/);
assert.match(endpoint, /splitHumanQueuePage\(data\)/);
assert.match(endpoint, /encodeHumanQueueCursor\(rows\[rows\.length-1\]\)/);
assert.match(endpoint, /for\(const row of rows\)/, 'only the capped page is decrypted');
assert.doesNotMatch(endpoint, /count:\s*'exact'|\.range\(/, 'no total count or offset scan is used');
assert.match(migration, /whatsapp_ai_human_handoff_queue_active_idx[\s\S]*?ON public\.whatsapp_ai_human_handoff_queue\(status, created_at, id\)/,
  'existing active-queue index supports the keyset ordering without a migration');

assert.match(admin, /whatsappHumanQueueCursorStack/);
assert.match(admin, /next_cursor/);
assert.match(admin, /changeWhatsAppHumanQueuePage/);
assert.match(admin, /action:'list',cursor/);
assert.match(admin, /loadWhatsAppHumanQueue\(\{reset:false\}\)/, 'assign/resolve refreshes the current page');
assert.match(html, /whatsappHumanQueuePrevious/);
assert.match(html, /whatsappHumanQueueNext/);
assert.match(html, /Paginación de solicitudes de atención/);

function fakeElement(){
  return {
    children:[],dataset:{},style:{},disabled:false,textContent:'',className:'',type:'',
    replaceChildren(){this.children=[];},
    appendChild(child){this.children.push(child);return child;},
    append(...children){this.children.push(...children);},
    addEventListener(){},
  };
}
const ids=['whatsappHumanQueueStatus','whatsappHumanQueueList','whatsappHumanQueueRefresh','whatsappHumanQueuePrevious','whatsappHumanQueueNext','whatsappHumanQueuePage'];
const elements=Object.fromEntries(ids.map(id=>[id,fakeElement()]));
const requests=[];
let failNextRequest=false;
const makeItems=prefix=>Array.from({length:50},(_,index)=>({
  id:`${prefix}-${index+1}`,status:'open',created_at:'2026-12-26T14:00:00.000Z',intent:'human',reason:'requested',recipient:'',message:'Synthetic request',
}));
const client={functions:{invoke:async(_name,{body})=>{
  requests.push(body);
  if(failNextRequest){failNextRequest=false;return{data:{error:'queue_unavailable'},error:null};}
  if(body.cursor==='cursor-page-2')return{data:{items:makeItems('page-2'),next_cursor:'cursor-page-3',page_size:50},error:null};
  return{data:{items:makeItems('page-1'),next_cursor:'cursor-page-2',page_size:50},error:null};
}}};
const windowObject={
  confirm:()=>true,
  getSirevyaAdminRuntime:()=>({client,authorized:true,isCurrent:()=>true}),
};
const context={
  document:{getElementById:id=>elements[id]||null,createElement:()=>fakeElement()},
  window:windowObject,
  Intl,Date,Promise,
};
vm.createContext(context);
vm.runInContext(`${admin}\nwindow.__testLoad=loadWhatsAppHumanQueue;window.__testPage=changeWhatsAppHumanQueuePage;`,context);
const assertRequest=(index,expected)=>assert.equal(JSON.stringify(requests[index]),JSON.stringify(expected));

assert.equal(await windowObject.__testLoad(),true);
assertRequest(0,{action:'list'});
assert.equal(elements.whatsappHumanQueueList.children.length,50);
assert.equal(elements.whatsappHumanQueueNext.disabled,false);
assert.equal(elements.whatsappHumanQueuePrevious.disabled,true);
assert.match(elements.whatsappHumanQueuePage.textContent,/Página 1/);

await windowObject.__testPage(1);
assertRequest(1,{action:'list',cursor:'cursor-page-2'});
assert.equal(elements.whatsappHumanQueueList.children.length,50);
assert.equal(elements.whatsappHumanQueuePrevious.disabled,false);
assert.match(elements.whatsappHumanQueuePage.textContent,/Página 2/);

await windowObject.__testPage(-1);
assertRequest(2,{action:'list'});
assert.match(elements.whatsappHumanQueuePage.textContent,/Página 1/);
await windowObject.__testPage(1);
assertRequest(3,{action:'list',cursor:'cursor-page-2'});
assert.equal(await windowObject.__testLoad(),true,'Refresh returns to the first source page.');
assertRequest(4,{action:'list'});
assert.match(elements.whatsappHumanQueuePage.textContent,/Página 1/);

failNextRequest=true;
const priorVisibleCount=elements.whatsappHumanQueueList.children.length;
await windowObject.__testPage(1);
assertRequest(5,{action:'list',cursor:'cursor-page-2'});
assert.match(elements.whatsappHumanQueueStatus.textContent,/No se pudo consultar/);
assert.equal(elements.whatsappHumanQueueList.children.length,priorVisibleCount,'A failed request preserves the visible page instead of rendering an empty queue.');
assert.equal(elements.whatsappHumanQueueNext.disabled,false,'The failed page transition leaves retry/navigation available.');

console.log('PASS whatsapp_ai_human_queue_pagination_regression: cursor keyset created_at+id, 50-row cap, admin gate, page navigation/refresh/error behavior, and no total count or offset scan.');
