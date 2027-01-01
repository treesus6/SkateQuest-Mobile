"""Real browser UI against disposable local Auth/PostgREST. No production requests."""
import json
import os
import subprocess
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT = Path(os.environ["CHECKOUT"]).resolve()
STATE = json.loads(Path(os.environ["FIXTURE_STATE"]).read_text())
EVIDENCE = Path(os.environ["EVIDENCE_DIR"]).resolve()
EVIDENCE.mkdir(parents=True, exist_ok=True)
ORIGIN = "http://127.0.0.1:8765"
API = "http://127.0.0.1:54321"
assert os.environ["API_URL"].rstrip("/") == API
db = urlparse(os.environ["DB_URL"])
assert db.hostname == "127.0.0.1" and db.port == 54322
assert (ROOT / "dist" / "index.html").is_file()

class StaticRoutes(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        base = Path(super().translate_path(path))
        if not base.exists() and base.with_suffix(".html").is_file():
            return str(base.with_suffix(".html"))
        return str(base)

    def log_message(self, *_args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 8765), partial(StaticRoutes, directory=str(ROOT / "dist")))
threading.Thread(target=server.serve_forever, daemon=True).start()

def readback(stage):
    subprocess.run(["node", os.environ["FIXTURE_SCRIPT"], stage], check=True)

def block_external(route):
    u = urlparse(route.request.url)
    if u.scheme in ("data", "blob") or (u.scheme == "http" and u.hostname == "127.0.0.1" and u.port in (54321, 8765)):
        route.continue_()
    else:
        route.abort()

def snapshot(page, name):
    page.screenshot(path=str(EVIDENCE / (name + ".png")))
    # Capture only text (no token-bearing DOM/storage or synthetic passwords).
    body = page.locator("body").inner_text()
    for account in STATE.values():
        for field in ("email", "password"):
            body = body.replace(account[field], "[redacted]")
    (EVIDENCE / (name + ".txt")).write_text(body)

def dismiss_beta(page):
    action = page.get_by_label("Dismiss beta notice")
    if action.count() and action.first.is_visible():
        action.first.click()

def login(browser, account):
    context = browser.new_context(service_workers="block", viewport={"width": 1200, "height": 900})
    context.route("**/*", block_external)
    def socket(ws):
        u = urlparse(ws.url)
        if u.scheme == "ws" and u.hostname == "127.0.0.1" and u.port == 54321:
            ws.connect_to_server()
        else:
            ws.close()
    context.route_web_socket("**/*", socket)
    page = context.new_page()
    page.add_init_script("window.__sqQaDocument = Math.random().toString(36).slice(2)")
    page.goto(ORIGIN + "/login", wait_until="domcontentloaded")
    expect(page.get_by_placeholder("Email", exact=True)).to_be_visible(timeout=60000)
    dismiss_beta(page)
    sign_in(page, account)
    expect(page.get_by_text("Yo, @" + account["username"], exact=False)).to_be_visible(timeout=60000)
    dismiss_beta(page)
    return context, page


def sign_in(page, account):
    expect(page.get_by_placeholder("Email", exact=True)).to_be_visible(timeout=60000)
    dismiss_beta(page)
    page.get_by_placeholder("Email", exact=True).fill(account["email"])
    page.get_by_placeholder("Password", exact=True).fill(account["password"])
    page.get_by_text("Sign In", exact=True).click()

def inbox(page):
    expect(page.get_by_text("ACTIVITY INBOX", exact=True)).to_be_visible(timeout=60000)
    dismiss_beta(page)

def assert_b(page):
    expect(page.get_by_text("QA B private false", exact=True)).to_be_visible(timeout=45000)
    expect(page.get_by_text("1 new", exact=True)).to_be_visible()
    expect(page.get_by_text("QA A private false", exact=True)).to_have_count(0)
    expect(page.get_by_text("QA A private null", exact=True)).to_have_count(0)
    expect(page.get_by_text("QA A late arrival", exact=True)).to_have_count(0)

try:
    readback("seed")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context, page = login(browser, STATE["skater"])
        page.goto(ORIGIN + "/notifications", wait_until="domcontentloaded")
        inbox(page)
        expect(page.get_by_text("QA A private false", exact=True)).to_be_visible(timeout=45000)
        expect(page.get_by_text("QA A private null", exact=True)).to_be_visible()
        expect(page.get_by_text("QA B private false", exact=True)).to_have_count(0)
        expect(page.get_by_text("2 new", exact=True)).to_be_visible()
        snapshot(page, "a-unread")
        # Let a genuine authenticated bulk UPDATE commit, then insert another
        # synthetic notification before releasing the actual response to the app.
        overlap_seen = []
        def after_patch(route):
            if (route.request.method == "PATCH" and
                STATE["skater"]["id"] in route.request.url and not overlap_seen):
                response = route.fetch()
                assert response.status in (200, 204)
                overlap_seen.append(True)
                readback("insert-late")
                route.fulfill(response=response)
            else:
                route.fallback()
        page.route("**/rest/v1/notifications?*", after_patch)
        page.get_by_text("Mark all read", exact=True).click()
        expect(page.get_by_text("QA A late arrival", exact=True)).to_be_visible(timeout=45000)
        expect(page.get_by_text("1 new", exact=True)).to_be_visible(timeout=45000)
        assert overlap_seen, "No actual authenticated owner UPDATE was intercepted"
        readback("overlap")
        snapshot(page, "a-post-update-arrival")
        page.unroute("**/rest/v1/notifications?*", after_patch)
        page.get_by_text("Mark all read", exact=True).click()
        expect(page.get_by_text("1 new", exact=True)).to_have_count(0)
        expect(page.get_by_text("Read", exact=True)).to_have_count(0)
        readback("marked-overlap")
        snapshot(page, "a-read")

        # Hold an actual authenticated A REST response; all other requests continue.
        held = []
        def hold_a(route):
            if (route.request.method == "GET" and
                STATE["skater"]["id"] in route.request.url and
                not held):
                response = route.fetch()
                assert response.status == 200
                rows = response.json()
                assert {row["title"] for row in rows} == {"QA A late arrival","QA A private false","QA A private null"}
                held.append((route,response))
            else:
                route.fallback()
        page.route("**/rest/v1/notifications?*", hold_a)
        page.reload(wait_until="domcontentloaded")
        inbox(page)
        for _ in range(120):
            if held: break
            page.wait_for_timeout(250)
        assert held, "No authenticated A list response was held"
        doc = page.evaluate("window.__sqQaDocument")
        assert doc

        # Sign out via actual UI from a second tab in the same browser session.
        # Supabase's real cross-tab auth event must reach the held-response tab.
        profile = context.new_page()
        profile.goto(ORIGIN + "/profile", wait_until="domcontentloaded")
        dismiss_beta(profile)
        signout = profile.get_by_text("Sign Out", exact=True)
        expect(signout).to_be_visible(timeout=60000)
        dialogs = []
        def dismiss(dialog):
            dialogs.append(dialog.message)
            dialog.dismiss()
        def accept(dialog):
            dialogs.append(dialog.message)
            dialog.accept()
        profile.once("dialog", dismiss)
        signout.click()
        expect(signout).to_be_visible()
        assert dialogs == ["Are you sure you want to sign out?"]
        profile.once("dialog", accept)
        signout.click()
        expect(profile.get_by_placeholder("Email", exact=True)).to_be_visible(timeout=45000)
        assert dialogs == ["Are you sure you want to sign out?"] * 2
        expect(page.get_by_placeholder("Email", exact=True)).to_be_visible(timeout=45000)
        assert page.evaluate("window.__sqQaDocument") == doc, "Auth switch reloaded document"
        profile.close()

        sign_in(page, STATE["peer"])
        inbox(page)
        assert_b(page)
        snapshot(page, "b-before-old-response")
        assert page.evaluate("window.__sqQaDocument") == doc
        route, response = held[0]
        route.fulfill(response=response)
        # Sample repeatedly so a transient exposure cannot pass a final-only assertion.
        for _ in range(20):
            assert_b(page)
            page.wait_for_timeout(200)
        snapshot(page, "b-after-old-response")
        readback("switched-overlap")
        (EVIDENCE / "assertions.txt").write_text("Late arrival after actual owner UPDATE remained unread until second mark-all; A read state persisted; B unchanged; real sign-out cancel and confirm; same document; captured A response released after B inbox rendered; B remained visible, A absent.")
        context.close()
        browser.close()
    print("PASS actual post-update unread arrival, browser notification read-state and same-document cross-account switch with real held A REST response")
finally:
    server.shutdown()
