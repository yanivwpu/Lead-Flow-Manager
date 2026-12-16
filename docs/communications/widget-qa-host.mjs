// Local-only independent merchant origin. Use a disposable local CRM and public widget ID.
import { createServer } from "node:http";
import { buildWebchatScriptSnippet } from "../../shared/webchatWidgetSnippet.ts";

const [port, widgetPublicId] = process.argv.slice(2);
if (!/^[1-9]\d{3,4}$/.test(port) || Number(port) > 65535 || port === "49192" ||
    !/^wgt_[A-Za-z0-9_-]{6,128}$/.test(widgetPublicId)) {
  throw Error("Expected local CRM port and disposable public widget ID");
}
const baseUrl = "http://127.0.0.1:" + port;
const snippet = buildWebchatScriptSnippet({ baseUrl, widgetPublicId });
createServer((req, res) => {
  if (req.headers.host !== "127.0.0.1:49192" || req.method !== "GET" || !/^\/(en|es|he)$/.test(req.url)) {
    res.writeHead(404).end();
    return;
  }
  const lang = req.url.slice(1);
  const label = { en: "Test shop", es: "Tienda de prueba", he: "חנות בדיקה" }[lang];
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline' " + baseUrl +
      "; script-src 'unsafe-inline' " + baseUrl + "; frame-src " + baseUrl + "; img-src data: " + baseUrl + "; connect-src " + baseUrl,
  });
  res.end(`<!doctype html><html lang="${lang}" dir="${lang === "he" ? "rtl" : "ltr"}">
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${label}</title><body><h1>${label}</h1>${snippet}</body></html>`);
}).listen(49192, "127.0.0.1", () => console.log("http://127.0.0.1:49192/en · /es · /he"));
