// Tests /api/setup.js against a fake Upstash (Redis REST) server — no real Redis needed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');

const HANDLER = path.join(__dirname, '..', 'api', 'bowls.js');
const store = {};
let server;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401); return res.end('{}'); }
    const [op, key] = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
    if (op === 'get') { res.writeHead(200); return res.end(JSON.stringify({ result: store[decodeURIComponent(key)] || null })); }
    if (op === 'set') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => { store[decodeURIComponent(key)] = body; res.writeHead(200); res.end('{"result":"OK"}'); });
      return;
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise(resolve => server.listen(0, resolve));
});
after(() => server.close());

function loadHandler(env) {
  delete process.env.KV_REST_API_URL;
  delete process.env.KV_REST_API_TOKEN;
  Object.assign(process.env, env);
  delete require.cache[require.resolve(HANDLER)];
  return require(HANDLER);
}
function call(handler, req) {
  const res = { statusCode: 200, body: null };
  res.status = code => { res.statusCode = code; return res; };
  res.json = obj => { res.body = obj; return res; };
  return handler(req, res).then(() => res);
}
const env = () => ({ KV_REST_API_URL: 'http://localhost:' + server.address().port, KV_REST_API_TOKEN: 'test-token' });

const post = (h, fields) => call(h, { method: 'POST', body: { fields } });

test('GET is empty before anything is saved', async () => {
  const res = await call(loadHandler(env()), { method: 'GET' });
  assert.deepEqual([res.statusCode, res.body], [200, { fields: {} }]);
});

test('changes from two devices to different fields are both kept', async () => {
  const h = loadHandler(env());
  await post(h, { 'cfp|pk|e1|cfp89': [['a', null], 100] });
  const res = await post(h, { 'cfp|ln|cfp89': [[1.5, true], 90] });
  assert.deepEqual(res.body.fields, { 'cfp|pk|e1|cfp89': [['a', null], 100], 'cfp|ln|cfp89': [[1.5, true], 90] });
});

test('the newest change to the same field wins, even if it arrives first', async () => {
  const h = loadHandler(env());
  await post(h, { 'cfp|pk|e1|cfp89': [['h', null], 300] });
  const res = await post(h, { 'cfp|pk|e1|cfp89': [['a', null], 200] });
  assert.deepEqual(res.body.fields['cfp|pk|e1|cfp89'], [['h', null], 300]);
});

test('it only writes its own Redis key', () => {
  assert.deepEqual(Object.keys(store), ['cfb-splash-pool-builder:bowls']);
});

test('bad payloads and missing Redis are refused', async () => {
  const h = loadHandler(env());
  for (const fields of [undefined, [], { a: 1 }, { a: [1] }, { a: [1, 'x'] }]) assert.equal((await post(h, fields)).statusCode, 400);
  assert.equal((await call(h, { method: 'DELETE' })).statusCode, 405);
  assert.equal((await call(loadHandler({}), { method: 'GET' })).statusCode, 500);
});
