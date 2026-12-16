"""Offline cross-origin smoke test. Run python3 tests/widget-browser.py with Playwright and Chromium."""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

fixture = json.loads(subprocess.check_output(["node_modules/.bin/tsx", "-e", """
import {buildWebchatPublicScript} from "./server/webchatPublicScript";
import {buildWebchatScriptSnippet} from "./shared/webchatWidgetSnippet";
import {buildWebchatChromeLayout,defaultChromeSettings} from "./shared/webchatWidgetChrome";
import {toVisitorSafeWidgetLauncher} from "./shared/webchatWidgetLauncher";
import {widgetChromeCopyForLocale} from "./shared/webchatWidgetLocale";
const baseUrl="https://app.example.test", widgetPublicId="wgt_"+"a".repeat(48);
const settings=defaultChromeSettings(), chrome=buildWebchatChromeLayout(settings);
console.log(JSON.stringify({script:buildWebchatPublicScript({origin:baseUrl}),
 html:buildWebchatScriptSnippet({baseUrl,widgetPublicId}),
 ...Object.fromEntries(["en","es","he"].map(locale=>[locale,{
 launcher:toVisitorSafeWidgetLauncher(settings,chrome,locale),locale,
 chromeCopy:widgetChromeCopyForLocale(locale),color:"#123456",businessName:"Test",displayName:"Test"
 }]))}))
"""]))


def smoke(browser, bundle, language, width):
    page = browser.new_page(viewport={"width": width, "height": 844}, locale=language)
    page.set_default_timeout(8000)
    messages = {}
    enabled = True
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def intercept(route):
        req = route.request
        path = req.url.split("?")[0]
        if path == "https://merchant.example.test/":
            return route.fulfill(content_type="text/html", body='<meta name="viewport" content="width=device-width"><body>'+fixture["html"])
        if path.endswith("/widget.js"):
            return route.fulfill(content_type="application/javascript", body=fixture["script"])
        if "/widget-frame/" in path:
            return route.fulfill(content_type="text/html", body='<div id="root"></div><script src="/bundle.js"></script>')
        if path.endswith("/bundle.js"):
            return route.fulfill(content_type="application/javascript", body=bundle)
        if path.endswith("/settings"):
            return route.fulfill(headers={"access-control-allow-origin":"*"},status=200 if enabled else 404, json=fixture[language] if enabled else {})
        if path.endswith("/messages"):
            return route.fulfill(json=messages.get(path.split("/")[-2], []))
        if "/api/webchat/" in path and req.method == "POST":
            data = req.post_data_json
            assert enabled and data["clientMessageId"] and not messages
            messages[data["visitorId"]] = [
                dict(id=str(i), content=body, direction=direction, contentType="text",
                     status="sent", createdAt="2026-01-01T00:00:00Z")
                for i,(body,direction) in enumerate([(data["message"],"inbound"),("Agent reply","outbound")])]
            return route.fulfill(json={"success": True})
        route.abort()

    page.route("**/*", intercept)
    page.goto("https://merchant.example.test/")
    for send in (True, False):
        button = page.get_by_test_id("wcw-launcher")
        button.click()
        frame = page.frame_locator("iframe")
        field = frame.get_by_test_id("input-chat-message")
        expect(field).to_be_visible()
        assert field.evaluate("e => e.closest('[dir=rtl],[dir=ltr]').dir") == ("rtl" if language == "he" else "ltr")
        box = page.locator("iframe").bounding_box()
        assert box["x"] >= -1 and box["x"] + box["width"] <= width + 1
        if send:
            field.fill("Visitor question")
            frame.get_by_test_id("btn-send-chat").click()
        expect(frame.get_by_text("Agent reply")).to_be_visible(timeout=15000)
        if send:
            page.reload()
    enabled = False
    with page.expect_response(lambda r: "/settings" in r.url and r.status == 404):
        page.reload()
    page.wait_for_load_state("networkidle")
    expect(page.get_by_test_id("wcw-launcher")).to_have_count(0)
    assert not errors, errors
    page.close()
    print(language, width, "passed")


with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
    bundle = Path(folder) / "widget.js"
    subprocess.run(["node_modules/.bin/esbuild","--bundle","--loader=tsx","--jsx=automatic",
                    "--tsconfig=tsconfig.json","--define:import.meta.env={}",
                    '--define:process.env.NODE_ENV="production"', "--outfile="+str(bundle)],
                   input='import {WidgetFrame} from "./client/src/pages/WidgetFrame";import {createRoot} from "react-dom/client";createRoot(document.querySelector("#root")).render(<WidgetFrame/>);',
                   text=True, check=True)
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    for language, width in [("en",1280),("he",390),("es",360)]:
        smoke(browser, bundle.read_text(), language, width)
    browser.close()
