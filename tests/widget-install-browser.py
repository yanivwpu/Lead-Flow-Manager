"""Run with a fresh disposable local signup, local CRM and production browser bundle.
Pass a private JSON file containing only the test email and password on stdin.
The test enables Website Chat, creates a fixture thread and leaves it for inspection.
"""
import json
import shutil
import sys
import uuid
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright, expect

backend = "http://127.0.0.1:49191"
crm = "https://crm.example.test"
shop = "https://merchant.example.test"
external = "https://merchant.example.org"
owner = json.load(sys.stdin)
assert set(owner) == {"email", "password"} and owner["email"].endswith("@example.test")

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    errors = []

    def new_page():
        context = browser.new_context(
            viewport={"width": 1440, "height": 950}, service_workers="block"
        )
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=crm)
        # Serve both HTTPS origins inside the browser. Only CRM requests
        # reach the loopback server. Do not synthesize application responses.
        def loopback(route):
            url = route.request.url
            if not url.startswith(crm + "/"):
                return route.abort()
            response = route.fetch(url=backend + url[len(crm):], max_redirects=0)
            route.fulfill(response=response)
        context.route("**/*", loopback)
        page = context.new_page()
        page.set_default_timeout(20000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        return page

    agent = new_page()
    assert agent.request.post(backend + "/api/auth/login", data=owner, max_redirects=0).status == 200
    agent.context.add_cookies([
        {**cookie, "domain": urlparse(crm).hostname, "secure": True}
        for cookie in agent.context.cookies(backend)
    ])
    agent.goto(crm + "/app/widget")
    toggle = agent.get_by_test_id("switch-widget-enabled")
    origins = agent.get_by_test_id("input-allowed-origins")
    expect(toggle).to_be_visible()
    agent.keyboard.press("Escape")
    expect(toggle).to_have_attribute("aria-checked", "false")

    def save(action):
        with agent.expect_response(lambda r: r.url == crm + "/api/widget-settings" and r.request.method == "PATCH") as saved:
            action()
        assert saved.value.status == 200
        return saved.value.json()

    if not origins.input_value():
        toggle.click()
        expect(origins).to_be_focused()
        assert shop in save(lambda: origins.fill(shop + "\n" + external))["allowedOrigins"]
    else:
        assert {shop, external}.issubset(origins.input_value().splitlines())
    assert save(toggle.click)["enabled"] is True
    agent.reload()
    expect(toggle).to_have_attribute("aria-checked", "true")
    agent.get_by_test_id("button-copy-embed").click()
    code = agent.evaluate("navigator.clipboard.readText()")
    assert "wgt_" in code and "/widget.js" in code

    visitor = new_page()
    visitor.add_init_script("""
        if (window !== window.top) {
            for (const key of ["localStorage", "sessionStorage"]) {
                Object.defineProperty(window, key, {
                    get() { throw new DOMException("Blocked third-party storage", "SecurityError"); }
                });
            }
        }
    """)
    visitor.route(shop + "/fresh", lambda r: r.fulfill(
        content_type="text/html", body="<!doctype html><html><body>Test shop" + code
    ))
    visitor.goto(shop + "/fresh")
    visitor.get_by_test_id("wcw-launcher").click()
    frame = visitor.frame_locator("iframe")
    message = "QA" + uuid.uuid4().hex[:10]
    frame.get_by_test_id("input-chat-message").fill(message)
    with visitor.expect_response(lambda r: r.request.method == "POST" and "/api/webchat/" in r.url) as sent:
        frame.get_by_test_id("btn-send-chat").click()
    assert sent.value.status == 200
    agent.goto(crm + "/app/inbox")
    row = agent.get_by_text(message, exact=False).first
    expect(row).to_be_visible(timeout=15000)
    agent.keyboard.press("Escape")
    row.click()
    agent.get_by_test_id("input-message").fill("Reply " + message)
    agent.get_by_test_id("input-message").press("Enter")
    expect(frame.get_by_text("Reply " + message, exact=True)).to_be_visible(timeout=15000)
    # Check a different registrable site as well. Report actual storage
    # denial explicitly, never treat an unsent draft as delivery.
    external_page = new_page()
    external_page.route(external + "/fresh", lambda r: r.fulfill(
        content_type="text/html", body="<!doctype html><html><body>External shop" + code
    ))
    external_page.goto(external + "/fresh")
    external_page.get_by_test_id("wcw-launcher").click()
    external_frame = external_page.frame_locator("iframe")
    draft = external_frame.get_by_test_id("input-chat-message")
    other = "External" + uuid.uuid4().hex[:10]
    posts = []
    external_page.on("request", lambda r: posts.append(r.method)
                     if r.method == "POST" and "/api/webchat/" in r.url else None)
    draft.fill(other)
    external_frame.get_by_test_id("btn-send-chat").click()
    external_page.wait_for_timeout(3500)
    if not posts:
        assert not draft.evaluate("""async () => {
            try { await indexedDB.databases(); return true; } catch { return false; }
        }""")
        expect(draft).to_have_value(other)
        print("BLOCKED: cross-site IndexedDB denied. Draft retained, no message sent.")
    else:
        assert len(posts) == 1
        expect(agent.get_by_text(other, exact=False).first).to_be_visible(timeout=20000)
        print("Cross-site inbound delivered")
    assert not errors, errors
    print("Same-site HTTPS origins: activation, reload, copied installation and authenticated reply passed")
    browser.close()
