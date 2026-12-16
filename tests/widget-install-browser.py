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

    def new_page(mobile=False):
        context = browser.new_context(
            viewport={"width": 1440, "height": 950}, service_workers="block", is_mobile=mobile, has_touch=mobile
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
    # Exercise the unrelated site with third-party storage blocked.
    for width in [1440, 390]:
        merchant = new_page(width < 500)
        merchant.set_viewport_size({"width": width, "height": 844})
        merchant.context.add_init_script("""
          if (window.top !== window) {
            const open = window.open.bind(window);
            let blocked = true;
            window.open = (...args) => {
              if (blocked) { blocked = false; return null; }
              return open(...args);
            };
            Object.defineProperty(window, "indexedDB", {get() {
              throw new DOMException("Storage denied", "SecurityError");
            }});
          }
        """)
        merchant.route(external + "/fresh", lambda r: r.fulfill(
            content_type="text/html", body="<!doctype html><html><body>External shop" + code
        ))
        merchant.goto(external + "/fresh")
        merchant.get_by_test_id("wcw-launcher").click()
        embedded = merchant.frame_locator("iframe")
        text = "External" + uuid.uuid4().hex[:10]
        posts = []
        merchant.context.on("request", lambda r: posts.append(r.post_data_json)
                            if r.method == "POST" and "/api/webchat/" in r.url else None)
        embedded.get_by_test_id("input-chat-message").fill(text)
        embedded.get_by_test_id("btn-send-chat").click()
        recover = embedded.get_by_test_id("recover-chat")
        recover.click()
        expect(embedded.get_by_test_id("recovery-draft")).to_have_value(text)
        assert not posts
        # Refuse hosted storage once. No ACK or network send is safe.
        def deny_storage(route):
            response = route.fetch(url=backend + route.request.url[len(crm):])
            route.fulfill(response=response, body=response.text().replace(
                "<head>", "<head><script>Object.defineProperty(window,'indexedDB',{value:null})</script>", 1))
        merchant.context.route(crm + "/chat/**", deny_storage, times=1)
        with merchant.context.expect_page() as denied:
            recover.click()
        expect(recover).to_be_visible(timeout=15000)
        expect(embedded.get_by_test_id("recovery-draft")).to_have_value(text)
        assert not posts
        denied.value.close()
        with merchant.context.expect_page() as opened:
            recover.evaluate("b => { b.click(); b.click(); }")
        chat = opened.value
        chat.set_default_timeout(18000)
        chat.on("pageerror", lambda e: errors.append(str(e)))
        chat.wait_for_url(crm + "/chat/**")
        assert text not in chat.url
        expect(chat.get_by_text(text, exact=True)).to_be_visible(timeout=18000)
        expect(embedded.get_by_test_id("recovery-draft")).to_have_count(0)
        agent.reload()
        thread = agent.get_by_text(text, exact=False).first
        expect(thread).to_be_visible(timeout=15000)
        thread.click()
        agent.get_by_test_id("input-message").fill("Reply " + text)
        agent.get_by_test_id("input-message").press("Enter")
        expect(chat.get_by_text("Reply " + text, exact=True)).to_be_visible(timeout=18000)
        chat.reload()
        expect(chat.get_by_text("Reply " + text, exact=True)).to_be_visible(timeout=15000)
        assert len(posts) == 1 and posts[0]["message"] == text
        assert posts[0]["parentUrl"].startswith(external)
        assert posts[0]["visitorId"] not in chat.url and posts[0]["clientMessageId"] not in chat.url
        assert chat.evaluate("window.opener === null")
        assert len(merchant.context.pages) == 2
        stranger = new_page()
        stranger.goto(chat.url)
        expect(stranger.locator("main[role=status]")).to_be_visible()
        expect(stranger.get_by_text(text, exact=True)).to_have_count(0)
        stranger.context.close()
        print("Recovered cross-site message and reply", width)
        merchant.context.close()
    assert not errors, errors
    print("Installation and authenticated replies passed")
    browser.close()
