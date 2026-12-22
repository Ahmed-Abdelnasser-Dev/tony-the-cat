"""A small WebKitWebDriver client: starts Tony, runs scripts in his main window, takes pictures."""
import base64
import json
import os
import signal
import socket
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Tony:
    def __init__(self, app, env):
        self.port = free_port()
        env = {**env, "TAURI_WEBVIEW_AUTOMATION": "true"}
        self.driver = subprocess.Popen(
            ["WebKitWebDriver", f"--port={self.port}"], env=env, start_new_session=True,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.5)
        options = {"webkitgtk:browserOptions": {"binary": str(app), "args": []}}
        reply = self.call("POST", "/session", {"capabilities": {"alwaysMatch": options}})
        self.base = f"/session/{reply['sessionId']}"
        self.pid = self.find_app(Path(app).name)

    def call(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, method=method,
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=40) as reply:
                return json.load(reply)["value"]
        except urllib.error.HTTPError as err:
            raise RuntimeError(err.read().decode()[:600]) from err

    def find_app(self, name):
        for entry in os.listdir("/proc"):
            if entry.isdigit():
                try:
                    raw = Path(f"/proc/{entry}/stat").read_text()
                except OSError:
                    continue
                if int(raw[raw.rindex(")") + 2 :].split()[1]) == self.driver.pid:
                    return int(entry)
        raise RuntimeError(f"{name} did not start")

    def run(self, script, *args):
        return self.call("POST", f"{self.base}/execute/sync", {"script": script, "args": list(args)})

    def invoke(self, command, **args):
        """Calls one of Tony's own commands, the way his window does."""
        script = """const done = arguments[2];
            window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1])
              .then((v) => done({ ok: v ?? null }), (e) => done({ error: String(e) }));"""
        reply = self.call("POST", f"{self.base}/execute/async", {"script": script, "args": [command, args]})
        if "error" in reply:
            raise RuntimeError(f"{command}: {reply['error']}")
        return reply["ok"]

    def open_workspace(self, number):
        """Ctrl+Alt+<number>, then waits until that project's terminals are on screen."""
        self.run("""window.dispatchEvent(new KeyboardEvent('keydown', { key: arguments[0], bubbles: true,
            code: 'Digit' + arguments[0], ctrlKey: true, altKey: true, cancelable: true }));""", str(number))
        self.wait_for("return document.title !== '' && document.querySelectorAll('.xterm-rows').length > 0")

    def wait_for(self, script, *args, seconds=8):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if self.run(script, *args):
                return
            time.sleep(0.05)
        raise RuntimeError(f"never happened: {script}")

    def type_in_terminal(self, pane, text):
        self.invoke("pty_write", paneId=pane, dataB64=base64.b64encode(text.encode()).decode())

    def web_processes(self):
        found = set()
        for entry in os.listdir("/proc"):
            if entry.isdigit():
                try:
                    raw = Path(f"/proc/{entry}/stat").read_text()
                except OSError:
                    continue
                if "(WebKitWebProc" in raw and int(raw[raw.rindex(")") + 2 :].split()[1]) == self.pid:
                    found.add(int(entry))
        return found

    def close(self):
        os.killpg(self.driver.pid, signal.SIGTERM)
        try:
            os.kill(self.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        self.driver.wait(5)
