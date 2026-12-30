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
    page.goto(ORIGIN + "/login", wait_until="domcontentloaded")
    expect(page.get_by_placeholder("Email", exact=True)).to_be_visible(timeout=60000)
    dismiss_beta(page)
    page.get_by_placeholder("Email", exact=True).fill(account["email"])
    page.get_by_placeholder("Password", exact=True).fill(account["password"])
    page.get_by_text("Sign In", exact=True).click()
    expect(page.get_by_text("Yo, @" + account["username"], exact=False)).to_be_visible(timeout=60000)
    dismiss_beta(page)
    return context, page

def live(page):
    page.goto(ORIGIN + "/live-check-in", wait_until="domcontentloaded")
    expect(page.get_by_text("Who's skating now", exact=True)).to_be_visible(timeout=60000)
    dismiss_beta(page)

def peer_visible(page):
    expect(page.get_by_text("@sq_native_skater", exact=True)).to_be_visible(timeout=45000)
    expect(page.get_by_text("Out skating · location not shared", exact=True)).to_be_visible(timeout=45000)

try:
    readback("before")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        a, owner = login(browser, STATE["skater"])
        live(owner)
        owner.get_by_text("I'm skating now", exact=True).click()
        expect(owner.get_by_text("You are skating now! Your location is not shared.", exact=True)).to_be_visible(timeout=45000)
        expect(owner.get_by_text("End skating status", exact=True)).to_be_visible()
        snapshot(owner, "browser-owner-started")
        readback("started")

        b, peer = login(browser, STATE["peer"])
        live(peer)
        peer_visible(peer)
        snapshot(peer, "browser-peer-visible")
        readback("peer-visible")

        a.close()
        a, owner = login(browser, STATE["skater"])
        live(owner)
        expect(owner.get_by_text("End skating status", exact=True)).to_be_visible(timeout=45000)
        snapshot(owner, "browser-owner-fresh-login")
        readback("relaunch")
        owner.get_by_text("End skating status", exact=True).click()
        expect(owner.get_by_text("Your skating status is off.", exact=True)).to_be_visible(timeout=45000)
        expect(owner.get_by_text("I'm skating now", exact=True)).to_be_visible()
        snapshot(owner, "browser-owner-stopped")
        readback("stopped")

        # Peer remains in the same browser context. Wait through the actual 30s polling path.
        expect(peer.get_by_text("The scene is quiet", exact=True)).to_be_visible(timeout=45000)
        expect(peer.get_by_text("@sq_native_skater", exact=True)).to_have_count(0)
        snapshot(peer, "browser-peer-cleared")
        readback("peer-cleared")
        a.close()
        b.close()
        browser.close()
    print("PASS actual browser UI presence start, peer visibility, separate fresh login, stop and peer polling; real disposable Auth readback, no spot or XP.")
finally:
    server.shutdown()
