import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { serveVerifiedPublicBuildAssets } from "../server/publicBuildAssets";

test("only manifest-backed hashed public assets skip the session middleware", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "crm-build-assets-"));
  await mkdir(path.join(root, "assets"));
  await mkdir(path.join(root, ".vite"));
  await writeFile(path.join(root, "assets/main-AbC_1234.js"), "export const fixture = true;");
  await writeFile(path.join(root, "assets/main-AbC_1234.css"), ".fixture {}");
  await writeFile(path.join(root, "assets/main-AbC_1234.js.map"), "{}");
  await writeFile(path.join(root, "assets/unlisted-ZYXW9876.js"), "unlisted");
  await writeFile(path.join(root, "private.js"), "private");
  await symlink("../private.js", path.join(root, "assets/symlink-ABCD1234.js"));
  await writeFile(path.join(root, ".vite/manifest.json"), JSON.stringify({
    main: { file: "assets/main-AbC_1234.js", css: ["assets/main-AbC_1234.css"],
      assets: ["assets/../private.js", "assets/symlink-ABCD1234.js", "assets/main-AbC_1234.js.map"] },
  }));
  const app = express();
  serveVerifiedPublicBuildAssets(app, root);
  app.use((_req, res) => res.set("X-Fixture-Session", "checked").sendStatus(401));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const origin = `http://127.0.0.1:${addr.port}`;
  try {
    const served = await fetch(origin + "/assets/main-AbC_1234.js?cache=1");
    assert.equal(served.status, 200);
    assert.equal(served.headers.get("X-Fixture-Session"), null);
    assert.match(served.headers.get("Cache-Control") ?? "", /max-age=31536000, immutable/);
    assert.equal(await served.text(), "export const fixture = true;");
    const head = await fetch(origin + "/assets/main-AbC_1234.css", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("X-Fixture-Session"), null);
    for (const resource of ["/api/inbox", "/uploads/example.js", "/assets/unlisted-ZYXW9876.js",
      "/assets/symlink-ABCD1234.js", "/assets/main-AbC_1234.js.map", "/assets/absent-ZYXW9876.js",
      "/.vite/manifest.json", "/assets/%2e%2e/private.js"]) {
      const response = await fetch(origin + resource);
      assert.equal(response.status, 401, resource);
      assert.equal(response.headers.get("X-Fixture-Session"), "checked", resource);
    }
    const post = await fetch(origin + "/assets/main-AbC_1234.js", { method: "POST" });
    assert.equal(post.status, 401);
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});
