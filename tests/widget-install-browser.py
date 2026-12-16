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

crm = "http://127.0.0.1:49191"
shop = "https://merchant.example.test"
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
        context.route("**/*", lambda r: r.continue_() if urlparse(r.request.url).netloc == "127.0.0.1:49191" else r.abort())
        page = context.new_page()
        page.set_default_timeout(20000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        return page

    agent = new_page()
    assert agent.request.post(crm + "/api/auth/login", data=owner, max_redirects=0).status == 200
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
        assert shop in save(lambda: origins.fill(shop))["allowedOrigins"]
    else:
        assert shop in origins.input_value().splitlines()
    assert save(toggle.click)["enabled"] is True
    agent.reload()
    expect(toggle).to_have_attribute("aria-checked", "true")
    agent.get_by_test_id("button-copy-embed").click()
    code = agent.evaluate("navigator.clipboard.readText()")
    assert "wgt_" in code and "/widget.js" in code

    visitor = new_page()
    visitor.context.grant_permissions(["local-network-access"], origin=shop)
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
    assert not errors, errors
    print("Website Chat enablement, reload, copied installation and authenticated reply passed")
    browser.close()
