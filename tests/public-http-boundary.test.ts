import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { test } from "node:test";
import { publicHttpGet } from "../server/publicHttpGet";

test("outbound connections pin validated DNS and contain auth through redirects", async t => {
  const addresses: Record<string, string> = {
    "provider.example": "93.184.216.34",
    "cdn.example": "93.184.216.35",
    "private.example": "10.0.0.10",
  };
  t.mock.method(dns, "lookup", async (host: string) => [{ address: addresses[host], family: 4 }]);
  const requested: string[] = [];
  t.mock.method(https, "get", (options: http.RequestOptions, done: (response: http.IncomingMessage) => void) => {
    const host = options.hostname!;
    requested.push(host);
    options.lookup!(host, {}, (error, address) => {
      assert.ifError(error);
      assert.equal(address, addresses[host]);
    });
    assert.equal(options.agent, false);
    const headers = options.headers as Record<string, string>;
    assert.equal(headers.Authorization, host === "provider.example" ? "Bearer fixture" : undefined);
    const request = new EventEmitter();
    queueMicrotask(() => {
      const response = Object.assign(new EventEmitter(), {
        headers: host === "provider.example"
          ? { location: options.path === "/blocked" ? "https://private.example/media" : "https://cdn.example/media" }
          : {},
        statusCode: host === "provider.example" ? 302 : 200,
        destroy: () => {},
      });
      done(response as unknown as http.IncomingMessage);
      if (host === "cdn.example") {
        response.emit("data", Buffer.from("test media"));
        response.emit("end");
      }
    });
    return request;
  });
  const options = {signal: AbortSignal.timeout(1_000), maxBytes: 4, maxRedirects: 2, headers: {Authorization: "Bearer fixture"}};
  const accepted = await publicHttpGet("https://provider.example/media", {...options, truncate: true});
  assert.equal(accepted.body.toString(), "test");
  assert.equal(accepted.truncated, true);
  await assert.rejects(publicHttpGet("https://provider.example/media", options), /oversized/);
  await assert.rejects(publicHttpGet("https://provider.example/blocked", options), {code: "resolved_ip_blocked"});
  assert(!requested.includes("private.example"));
  await assert.rejects(publicHttpGet("http://provider.example/media", options), /insecure_auth/);
});
