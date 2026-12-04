import express, { type Express } from "express";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";

const fingerprinted = /^assets\/[a-zA-Z0-9_.-]+-[a-zA-Z0-9_-]{8,}\.(?:js|css|woff2?|svg|webp|avif|png|jpe?g|gif|ico)$/;
const ONE_YEAR_MS = 365 * 24 * 60 * 60_000;

type ManifestEntry = { file?: unknown; css?: unknown; assets?: unknown };

function verifiedAssetPaths(root: string) {
  const urls = new Set<string>();
  try {
    if (!lstatSync(path.join(root, "assets")).isDirectory()) return urls;
    const manifest = JSON.parse(readFileSync(path.join(root, ".vite", "manifest.json"), "utf8")) as Record<string, ManifestEntry>;
    for (const entry of Object.values(manifest)) {
      for (const file of [entry?.file, ...(Array.isArray(entry?.css) ? entry.css : []),
        ...(Array.isArray(entry?.assets) ? entry.assets : [])]) {
        if (typeof file !== "string" || !fingerprinted.test(file)) continue;
        // Verify a regular file in the flat build-asset directory. Symlinks, uploads,
        // source maps, and anything outside the manifest remain on the existing path.
        try {
          if (lstatSync(path.join(root, file)).isFile()) urls.add(`/${file}`);
        } catch { /* Incomplete artifacts use the existing static handling. */ }
      }
    }
  } catch { /* Builds without a usable manifest keep the existing routing. */ }
  return urls;
}

export function serveVerifiedPublicBuildAssets(app: Express, root: string) {
  const urls = verifiedAssetPaths(root);
  if (urls.size === 0) return;
  const deliver = express.static(root, {
    index: false,
    redirect: false,
    maxAge: ONE_YEAR_MS,
    immutable: true,
  });
  app.use((req, res, next) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || !urls.has(req.path)) {
      return next();
    }
    return deliver(req, res, next);
  });
}
