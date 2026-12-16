import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { build } from 'esbuild';

// Exercise the real sync entry point with storage and network doubles only.
const { outputFiles } = await build({
  stdin: {
    contents: "export { ghlSyncOutboundMessage } from './server/ghlSync';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  plugins: [{
    name: 'mock-ghl-storage',
    setup(build) {
      build.onResolve({ filter: /^\.\/storage$/ }, () => ({ path: 'store', namespace: 'test' }));
      build.onLoad({ filter: /^store$/, namespace: 'test' }, () => ({
        contents: 'export const storage = globalThis[Symbol.for("test.ghl-sync.storage")];',
      }));
    },
  }],
});

type Diagnostic = Record<string, unknown>;
const records: Diagnostic[] = [];
const storageKey = Symbol.for('test.ghl-sync.storage');
Object.defineProperty(globalThis, storageKey, {
  configurable: true,
  value: {
    getIntegrations: async () => [{
      type: 'gohighlevel', isActive: true, accessToken: 'fixture-token',
    }],
    createGhlSyncFailure: async (row: Diagnostic) => { records.push(row); },
  },
});
const { ghlSyncOutboundMessage } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
) as typeof import('../server/ghlSync');
delete (globalThis as unknown as Record<symbol, unknown>)[storageKey];

const MESSAGE = 'synthetic outbound message canary';
const PROVIDER = 'synthetic response body canary';
const TRANSPORT = 'synthetic transport error canary';

async function runMirror(
  t: TestContext,
  reply: (attempt: number) => Response,
) {
  records.length = 0;
  const requests: Array<{ url: string; method?: string; body: unknown }> = [];
  const backoff: number[] = [];
  const log = t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms: number) => {
    backoff.push(ms);
    queueMicrotask(fn);
  });
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    requests.push({ url, method: options.method, body: JSON.parse(String(options.body)) });
    return reply(requests.length);
  });

  await ghlSyncOutboundMessage('fixture-workspace', 'fixture-contact', MESSAGE, 'whatsapp');
  for (const request of requests) {
    assert.deepEqual(request, {
      url: 'https://services.leadconnectorhq.com/conversations/messages',
      method: 'POST',
      body: { type: 'Custom', contactId: 'fixture-contact', message: MESSAGE },
    });
  }
  return { requests, backoff, logs: JSON.stringify([
    ...log.mock.calls.map(c => c.arguments), ...error.mock.calls.map(c => c.arguments),
  ]) };
}

test('exhausted provider failures keep status and retry metadata without message or response text', async t => {
  const { requests, backoff, logs } = await runMirror(t, () => new Response(PROVIDER, { status: 429 }));
  assert.equal(requests.length, 4);
  assert.deepEqual(backoff, [1000, 2000, 4000]);
  assert.equal(records.length, 1);
  const diagnostics = JSON.stringify(records) + logs;
  assert.ok(!diagnostics.includes(MESSAGE), 'message leaked into diagnostics');
  assert.ok(!diagnostics.includes(PROVIDER), 'provider body leaked into diagnostics');
  assert.doesNotMatch(logs, /Outbound message synced/);
  assert.deepEqual(records[0], {
    userId: 'fixture-workspace', entityType: 'message', entityId: null,
    ghlContactId: 'fixture-contact', operation: 'sync_outbound_message', payload: {},
    errorMessage: 'GHL API 429', retryCount: 3, nextRetryAt: null, resolvedAt: null,
  });
});

test('exhausted transport failures use a fixed diagnostic without arbitrary thrown text', async t => {
  const { requests, backoff, logs } = await runMirror(t, () => { throw new Error(TRANSPORT); });
  assert.equal(requests.length, 4);
  assert.deepEqual(backoff, [1000, 2000, 4000]);
  assert.equal(records.length, 1);
  assert.ok(!(JSON.stringify(records) + logs).includes(TRANSPORT), 'transport error leaked into diagnostics');
  assert.equal(records[0].errorMessage, 'GHL request failed');
});

test('a successful retry still mirrors the full message and never records a failure', async t => {
  const { requests, backoff, logs } = await runMirror(t, attempt =>
    attempt === 1 ? new Response(PROVIDER, { status: 503 }) : Response.json({ id: 'fixture-message' }),
  );
  assert.equal(requests.length, 2);
  assert.deepEqual(backoff, [1000]);
  assert.equal(records.length, 0);
  assert.match(logs, /Outbound message synced/);
  assert.ok(!logs.includes(MESSAGE) && !logs.includes(PROVIDER));
});
