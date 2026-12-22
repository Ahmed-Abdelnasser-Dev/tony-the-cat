"""Hours of use squeezed into about a minute. Finds memory that keeps growing."""
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPLAY = Path(__file__).resolve().parent / "replay.py"
SWITCHES = 40
TABS = 12
BURSTS = 4
# About 5 MB each: frames are drawn from the same seed, so every run prints the same bytes.
BURST_SECONDS = 900


class Page(BaseHTTPRequestHandler):
    colors = {}
    loads = []

    def do_GET(self):
        name = self.path.strip("/")
        self.loads.append(name)
        style = ""
        if name in self.colors:
            style = f"<style>body{{background:rgb{self.colors[name]}}}b{{position:absolute;animation:a 2s infinite}}" \
                    "@keyframes a{to{transform:translateX(200px)}}</style><b>moving</b>"
        if name == "typed":
            style = "<textarea></textarea><script>addEventListener('load', () => {" \
                    "const t = document.querySelector('textarea'); t.value = 'half a message';" \
                    "t.dispatchEvent(new Event('input', {bubbles: true}))})</script>"
        body = f"<title>{self.path}</title>{style}<h1>{self.path}</h1>{'<p>text</p>' * 400}".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def flood(app, pane):
    """Prints about 5 MB at once and waits until the last line is on screen."""
    app.type_in_terminal(pane, f"clear; {sys.executable} {REPLAY} --no-wait --seconds {BURST_SECONDS}; echo; echo DO''NE\n")
    app.wait_for("return [...document.querySelectorAll('.xterm-rows')].some((r) => r.innerText.includes('DONE'))",
                 seconds=25)


def serve(port, colors=None):
    Page.colors = colors or {}
    server = ThreadingHTTPServer(("127.0.0.1", port), Page)
    threading.Thread(target=server.serve_forever, daemon=True).start()


def click(app, label, area="body"):
    app.wait_for("""const b = document.querySelector(`${arguments[1]} [aria-label^='${arguments[0]}']`);
        b?.click(); return !!b""", label, area)


def type_address(app, url, area="body"):
    app.wait_for("""const i = document.querySelector(arguments[1] + ' [aria-label="Page URL"]');
        if (!i) return false;
        if (i.value === arguments[0]) return true;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, arguments[0]);
        i.dispatchEvent(new Event('input', { bubbles: true }));
        return false""", url, area)
    app.run("""document.querySelector(arguments[0] + ' [aria-label="Page URL"]').form.requestSubmit()""", area)


def open_and_close_tab(app, port, n):
    count = "return document.querySelectorAll(`[aria-label^='Close tab']`).length"
    before = app.run(count)
    click(app, "New tab")
    app.wait_for(f"{count} > arguments[0]", before)
    time.sleep(0.2)  # the new tab clears the address field once
    type_address(app, f"http://127.0.0.1:{port}/tab-{n}")
    title = f"Close tab /tab-{n}"
    app.wait_for("return !!document.querySelector(`[aria-label='${arguments[0]}']`)", title)
    click(app, title)


def visit_all(app):
    for number in (1, 2, 3, 4):
        app.open_workspace(number)
        time.sleep(0.3)


def switches(app, port):
    for n in range(SWITCHES):
        app.open_workspace(n % 4 + 1)
        time.sleep(0.2)


def tabs(app, port):
    app.open_workspace(4)
    for n in range(TABS):
        open_and_close_tab(app, port, n)


def bursts(app, port):
    app.open_workspace(1)
    for _ in range(BURSTS):
        flood(app, "perf-0-pane-1")


ACTIVITIES = {"switches": switches, "tabs": tabs, "bursts": bursts}


def settled(app, memory):
    """Memory with the first project open, after the web view had time to clean up."""
    app.open_workspace(1)
    time.sleep(4)
    return memory(app.pid)


WATCH_TERMINALS = """
    window.__terminals = [];
    const add = (n) => [n, ...(n.querySelectorAll?.('.xterm') ?? [])].forEach((x) =>
        x.classList?.contains('xterm') && window.__terminals.push(new WeakRef(x)));
    new MutationObserver((r) => r.forEach((m) => m.addedNodes.forEach(add)))
        .observe(document.body, { childList: true, subtree: true });"""
# Makes garbage first, so the web view cleans up. A terminal that is kept but not shown is a leak.
TERMINALS = """
    let junk; for (let i = 0; i < 300; i++) junk = new Array(200000).fill(i).map((x) => ({ x }));
    const kept = new Set(window.__terminals.map((r) => r.deref()).filter(Boolean));
    return { opened: window.__terminals.length, kept: kept.size,
             shown: document.querySelectorAll('.xterm').length }"""


def run(app, port, memory, summary, only=None, rounds=1):
    serve(port)
    # Everything that has a limit is filled once first, so only real growth is counted.
    visit_all(app)
    open_and_close_tab(app, port, 100)
    app.open_workspace(1)
    flood(app, "perf-0-pane-1")
    visit_all(app)
    app.run(WATCH_TERMINALS)
    start = end = settled(app, memory)
    steps = []
    for _ in range(rounds):
        for name in only or ACTIVITIES:
            ACTIVITIES[name](app, port)
            end = settled(app, memory)
            steps.append([name, round(end["app"]), round(end["web"])])
    return {**summary(start, end), "steps": steps, "terminals": app.run(TERMINALS)}
