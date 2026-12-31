"""Real browser changelog UI and computed contrast against disposable Auth/PostgREST. No production requests."""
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
    context = browser.new_context(service_workers="block", viewport={"width": 1200, "height": 900}, color_scheme="light")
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

def changelog(page):
    page.goto(ORIGIN + "/changelog", wait_until="domcontentloaded")
    expect(page.get_by_text("Changelog", exact=True)).to_be_visible(timeout=60000)
    dismiss_beta(page)

def contrast_of(locator):
    expect(locator).to_be_visible(timeout=30000)
    return locator.evaluate("""el => {
      const rgb = value => {
        const match = value.match(/^rgba?\\(([^)]+)\\)$/);
        if (!match) throw Error('Unsupported computed color: ' + value);
        const parts = match[1].split(',').map(Number);
        if (parts.length < 3 || parts.some(v => !Number.isFinite(v))) throw Error('Invalid computed RGB');
        return [parts[0], parts[1], parts[2], parts.length === 4 ? parts[3] : 1];
      };
      const luminance = c => c.slice(0,3).map(v => v/255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
        .reduce((s,v,i) => s + v*[.2126,.7152,.0722][i],0);
      const fg = rgb(getComputedStyle(el).color);
      let bg;
      for (let node=el; node; node=node.parentElement) {
        const candidate=rgb(getComputedStyle(node).backgroundColor);
        if (candidate[3]===0) continue;
        if (candidate[3]!==1) throw Error('Nonopaque background needs compositing, not a guessed result');
        bg=candidate; break;
      }
      if (!bg || fg[3]!==1) throw Error('Opaque text/background not established');
      const a=luminance(fg), b=luminance(bg);
      return {foreground:fg,background:bg,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
    }""")

def structured(page, phase):
    expect(page.get_by_text("QA Winter Release", exact=True)).to_be_visible(timeout=30000)
    expect(page.get_by_text("Critical", exact=True)).to_be_visible()
    expect(page.get_by_text("Date unavailable", exact=True)).to_be_visible()
    page.get_by_text("QA Winter Release", exact=True).click()
    labels = ["QA Winter Release", "Critical", "vQA-2", "Date unavailable", "Release notes",
              "New Features", "Bug Fixes", "Known Issues", "• QA feature", "• QA fix", "• QA known issue"]
    body = page.get_by_text("QA real canonical release body", exact=False)
    expect(body).to_contain_text("QA additional structured notes", timeout=30000)
    results = {label:contrast_of(page.get_by_text(label, exact=True)) for label in labels}
    results["body and additional note"] = contrast_of(body)
    snapshot(page, phase)
    (EVIDENCE / (phase + "-contrast.json")).write_text(json.dumps(results, indent=2))
    for label, result in results.items():
        assert result["ratio"] >= 4.5, f'{phase} {label} contrast {result["ratio"]:.3f} below 4.5'

try:
    readback("before")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context, page = login(browser, STATE["owner"])
        changelog(page)
        expect(page.get_by_text("Couldn’t load release notes.", exact=True)).to_be_visible(timeout=30000)
        snapshot(page, "browser-backend-error")
        readback("restore")
        page.get_by_text("Retry", exact=True).click()
        expect(page.get_by_text("No release notes yet", exact=True)).to_be_visible(timeout=30000)
        snapshot(page, "browser-genuine-empty")
        readback("publish")
        context.close()
        context, page = login(browser, STATE["owner"])
        changelog(page)
        expect(page.get_by_text("QA Winter Release", exact=True)).to_be_visible(timeout=30000)
        expect(page.get_by_text("Date unavailable", exact=True)).to_be_visible()
        page.get_by_text("QA Winter Release", exact=True).click()
        expect(page.get_by_text("QA real canonical release body", exact=True)).to_be_visible()
        snapshot(page, "browser-canonical")
        readback("relaunch")
        readback("expand-schema")
        context.close()
        context, page = login(browser, STATE["owner"])
        changelog(page)
        structured(page, "browser-structured-light")
        page.emulate_media(color_scheme="dark")
        # Fresh route load resets expansion; same authenticated browser context.
        changelog(page)
        structured(page, "browser-structured-dark")
        readback("structured-relaunch")
        context.close()
        browser.close()
    print("PASS actual browser changelog UI, real disposable readback and computed contrast in both color schemes")
finally:
    server.shutdown()
