import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { appRedirectUrl, presenceUrl, startInboxPresence } from "../client/src/lib/inboxPresence";

test("SPA entry moves the document to the app before a same-origin upgrade", () => {
  for (const host of ["www.whachatcrm.com", "whachatcrm.com"]) {
    const page = new URL(`https://${host}/app/inbox?contact=a%2Fb#message`);
    assert.equal(presenceUrl(page), null);
    const target = appRedirectUrl(page);
    assert.equal(target, "https://app.whachatcrm.com/app/inbox?contact=a%2Fb#message");
    assert.equal(appRedirectUrl(new URL(target)), null);
    assert.equal(presenceUrl(new URL(target)), "wss://app.whachatcrm.com/ws/presence");
    assert.equal(appRedirectUrl(new URL("/apply", page)), null);
  }
  for (const origin of ["http://localhost:5000", "https://qa.up.railway.app"]) {
    const page = new URL("/app/inbox", origin);
    assert.equal(appRedirectUrl(page), null);
    assert.equal(presenceUrl(page), origin.replace(/^http/, "ws") + "/ws/presence");
  }
});

function fixture(t: TestContext, hidden = false) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  t.mock.method(Math, "random", () => 0.5);
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 0;
    sent: unknown[] = [];
    onopen?: () => void;
    onclose?: (event: { code: number; reason: string }) => void;
    constructor(public url: string) { sockets.push(this); }
    open() { this.readyState = 1; this.onopen?.(); }
    send(data: string) { this.sent.push(JSON.parse(data)); }
    close(code = 1006, reason = "") { this.readyState = 3; this.onclose?.({ code, reason }); }
  }
  const page = Object.assign(new EventTarget(), { hidden });
  const browser = Object.assign(new EventTarget(), { location: new URL("https://app.whachatcrm.com/app/inbox") });
  const network = { onLine: true };
  t.after(() => stop());
  for (const [key, value] of Object.entries({ document: page, window: browser, navigator: network, WebSocket: Socket })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const stop = startInboxPresence({
    user: { id: "member", name: "Agent" },
    onOpen(ws) { ws.send(JSON.stringify({ type: "join_chat", chatId: "room" })); },
    onMessage() {},
    onClose() {},
  });
  return {
    sockets, stop,
    visible(show: boolean) { page.hidden = !show; page.dispatchEvent(new Event("visibilitychange")); },
    online(up: boolean) { network.onLine = up; browser.dispatchEvent(new Event(up ? "online" : "offline")); },
  };
}

test("rejected and flapping connections back off to a cap and recover after a stable open", t => {
  const { sockets } = fixture(t);
  for (const delay of [3000, 6000, 12000, 24000, 45000, 45000]) {
    const count = sockets.length;
    if (count === 2) sockets.at(-1)!.open();
    sockets.at(-1)!.close();
    t.mock.timers.tick(delay - 1);
    assert.equal(sockets.length, count);
    t.mock.timers.tick(1);
    assert.equal(sockets.length, count + 1);
  }
  const live = sockets.at(-1)!;
  live.open();
  t.mock.timers.tick(25000);
  assert.deepEqual(live.sent, [
    { type: "auth", userId: "member", userName: "Agent" },
    { type: "join_chat", chatId: "room" },
    { type: "heartbeat" },
  ]);
  live.close();
  t.mock.timers.tick(3000);
  assert.equal(sockets.length, 8);
});

test("hidden and offline tabs suspend initial and pending retries and resume once", t => {
  const { sockets, visible, online, stop } = fixture(t, true);
  online(false);
  visible(true);
  assert.equal(sockets.length, 0);
  online(true);
  online(true);
  assert.equal(sockets.length, 1);
  sockets[0].close();
  visible(false);
  t.mock.timers.tick(120000);
  assert.equal(sockets.length, 1);
  visible(true);
  sockets[1].open();
  visible(false);
  assert.equal(sockets[1].readyState, 1);
  sockets[1].close(1008, "Session idle");
  t.mock.timers.tick(120000);
  assert.equal(sockets.length, 2);
  visible(true);
  sockets[2].close();
  online(false);
  t.mock.timers.tick(120000);
  assert.equal(sockets.length, 3);
  online(true);
  assert.equal(sockets.length, 4);
  stop();
  sockets[3].open();
  sockets[3].close();
  visible(true);
  t.mock.timers.tick(120000);
  assert.deepEqual(sockets[3].sent, []);
  assert.equal(sockets.length, 4);
});

test("policy rejection cannot be retried by foreground or network events", t => {
  const { sockets, visible, online } = fixture(t);
  sockets[0].close(1008, "Membership changed");
  visible(false);
  visible(true);
  online(true);
  t.mock.timers.tick(120000);
  assert.equal(sockets.length, 1);
});
