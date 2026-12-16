import http from "node:http";
import https from "node:https";
import { createPinnedDnsLookup, resolveAndPinPublicHttpUrl } from "./emailChannel/emailImageProxy";

type PublicHttpOptions = {
  signal: AbortSignal;
  maxBytes: number;
  truncate?: boolean;
  maxRedirects?: number;
  headers?: Record<string, string>;
};

function readPinned(
  destination: Awaited<ReturnType<typeof resolveAndPinPublicHttpUrl>>,
  headers: Record<string, string>,
  options: PublicHttpOptions,
) {
  const { url, pinnedIp, family } = destination;
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer; truncated: boolean }>((resolve, reject) => {
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const transport = url.protocol === "https:" ? https : http;
    const requestOptions: http.RequestOptions & { autoSelectFamily: boolean } = {
      hostname,
      port: url.port || undefined,
      path: url.pathname + url.search,
      headers,
      agent: false,
      lookup: createPinnedDnsLookup(pinnedIp, family),
      autoSelectFamily: false,
      signal: options.signal,
    };
    const request = transport.get(requestOptions, response => {
      const status = response.statusCode ?? 0;
      const chunks: Buffer[] = [];
      let size = 0;
      if (status < 200 || status >= 300) {
        resolve({ status, headers: response.headers, body: Buffer.alloc(0), truncated: false });
        response.destroy();
        return;
      }
      response.on("error", reject);
      response.on("aborted", () => reject(new Error("public_http_incomplete")));
      response.on("data", (chunk: Buffer) => {
        if (size + chunk.length > options.maxBytes) {
          if (options.truncate) {
            chunks.push(chunk.subarray(0, options.maxBytes - size));
            resolve({ status, headers: response.headers, body: Buffer.concat(chunks), truncated: true });
          } else {
            reject(new Error("public_http_oversized"));
          }
          response.destroy();
          return;
        }
        chunks.push(chunk);
        size += chunk.length;
      });
      response.on("end", () => resolve({
        status, headers: response.headers, body: Buffer.concat(chunks), truncated: false,
      }));
    });
    request.on("error", reject);
  });
}

/** Resolve and pin every hop. Keep authentication on the original HTTPS origin only. */
export async function publicHttpGet(raw: string, options: PublicHttpOptions) {
  let url = new URL(raw);
  let headers = { ...options.headers };
  for (let redirects = 0; ; redirects++) {
    options.signal.throwIfAborted();
    if (url.protocol !== "https:" && Object.keys(headers).some(name => name.toLowerCase() === "authorization")) {
      throw new Error("public_http_insecure_auth");
    }
    const destination = await resolveAndPinPublicHttpUrl(url.href);
    const result = await readPinned(destination, headers, options);
    if (![301, 302, 303, 307, 308].includes(result.status) || !result.headers.location) {
      return { ...result, ok: result.status >= 200 && result.status < 300, url: url.href };
    }
    if (redirects >= (options.maxRedirects ?? 0)) throw new Error("public_http_redirect_limit");
    const next = new URL(result.headers.location, url);
    if (url.protocol === "https:" && next.protocol !== "https:") throw new Error("public_http_downgrade");
    if (next.origin !== url.origin) {
      headers = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== "authorization"));
    }
    url = next;
  }
}
