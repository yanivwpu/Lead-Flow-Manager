import assert from "node:assert/strict";
import test from "node:test";
import { createInboxRefreshScheduler } from "../client/src/lib/schedule-inbox-refresh";

test("Inbox bursts wait for an existing query and retain only one trailing refresh", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let existingQuery = true;
  let release: () => void = () => {};
  let calls = 0;
  const scheduler = createInboxRefreshScheduler(() => existingQuery, () => {
    calls++;
    return new Promise<void>(resolve => { release = resolve; });
  });
  scheduler.schedule();
  scheduler.schedule();
  t.mock.timers.tick(150);
  assert.equal(calls, 0);
  existingQuery = false;
  t.mock.timers.tick(150);
  assert.equal(calls, 1);
  scheduler.schedule();
  scheduler.schedule();
  t.mock.timers.tick(150);
  assert.equal(calls, 1);
  release();
  await Promise.resolve();
  t.mock.timers.tick(150);
  assert.equal(calls, 2);
  scheduler.schedule();
  scheduler.stop();
  release();
  await Promise.resolve();
  t.mock.timers.tick(150);
  assert.equal(calls, 2);
});
