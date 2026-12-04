#!/usr/bin/env python3
"""Zero-dependency local HTTP server and CORS proxy for PM Cockpit.

Serves static runtime assets from `app/`, resolves `/adapters/<filename>`
against `$COCKPIT_HOME/adapters/` (default `~/.pm-cockpit/adapters/`) with
fallback to `app/src/integrations/<stem>.default.js`, and provides a generic
`POST /proxy` endpoint using Python's standard library only.
"""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import urllib.error
import urllib.parse
import urllib.request

APP_DIR = Path(__file__).resolve().parent
INTEGRATIONS_DIR = APP_DIR / "src" / "integrations"

HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "content-length",
    "content-encoding",
    "host",
}


def get_cockpit_home() -> Path:
    env_home = os.environ.get("COCKPIT_HOME", "").strip()
    return Path(env_home).expanduser() if env_home else Path.home() / ".pm-cockpit"


def resolve_adapter_path(filename: str) -> Path | None:
    """Resolve `/adapters/<filename>` from external COCKPIT_HOME first, then built-in default."""
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        return None

    external_path = get_cockpit_home() / "adapters" / filename
    if external_path.is_file():
        return external_path

    stem = filename[:-3] if filename.endswith(".js") else filename
    default_path = INTEGRATIONS_DIR / f"{stem}.default.js"
    if default_path.is_file():
        return default_path

    return None


class CockpitRequestHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_DIR), **kwargs)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path.startswith("/adapters/"):
            self._handle_adapter_get(parsed.path[len("/adapters/"):])
            return
        if parsed.path == "/favicon.ico" and not (APP_DIR / "favicon.ico").is_file():
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()

    def do_OPTIONS(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/proxy":
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            return
        self.send_error(405, "Method Not Allowed")

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/proxy":
            self._handle_proxy_post()
            return
        self.send_error(404, "Not Found")

    def _handle_adapter_get(self, rel_name: str) -> None:
        filename = urllib.parse.unquote(rel_name)
        target = resolve_adapter_path(filename)
        if target is None:
            self.send_error(404, f"Adapter not found: {filename}")
            return

        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "application/javascript; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _handle_proxy_post(self) -> None:
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json_error(400, "Invalid Content-Length header")
            return

        raw_body = self.rfile.read(content_length) if content_length > 0 else b""
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._send_json_error(400, f"Invalid JSON body: {exc}")
            return

        if not isinstance(payload, dict):
            self._send_json_error(400, "Proxy payload must be a JSON object")
            return

        target_url = str(payload.get("url") or "").strip()
        parsed_url = urllib.parse.urlsplit(target_url)
        if parsed_url.scheme not in ("http", "https") or not parsed_url.netloc:
            self._send_json_error(400, "Invalid or missing http(s) target url")
            return

        method = str(payload.get("method") or "GET").upper()
        req_headers = {}
        raw_headers = payload.get("headers")
        if isinstance(raw_headers, dict):
            for k, v in raw_headers.items():
                if str(k).lower() not in HOP_BY_HOP_HEADERS and v is not None:
                    req_headers[str(k)] = str(v)

        body_val = payload.get("body")
        data: bytes | None = None
        if body_val is not None:
            if isinstance(body_val, (dict, list)):
                data = json.dumps(body_val).encode("utf-8")
                if not any(k.lower() == "content-type" for k in req_headers):
                    req_headers["Content-Type"] = "application/json"
            elif isinstance(body_val, str):
                data = body_val.encode("utf-8")
            else:
                data = str(body_val).encode("utf-8")

        req = urllib.request.Request(target_url, data=data, headers=req_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                resp_body = resp.read()
                self._relay_upstream_response(resp.status, resp.headers.items(), resp_body)
        except urllib.error.HTTPError as err:
            resp_body = err.read() if err.fp else b""
            headers = err.headers.items() if err.headers else []
            self._relay_upstream_response(err.code, headers, resp_body)
        except urllib.error.URLError as err:
            self._send_json_error(502, f"Upstream request failed: {err.reason}")
        except Exception as err:
            self._send_json_error(502, f"Proxy error: {err}")

    def _relay_upstream_response(self, status: int, headers, body: bytes) -> None:
        self.send_response(status)
        for k, v in headers:
            if k.lower() not in HOP_BY_HOP_HEADERS:
                self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _send_json_error(self, status: int, message: str) -> None:
        body = json.dumps({"error": message}).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main() -> None:
    port_str = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("PORT", "8000")
    port = int(port_str)
    host = os.environ.get("HOST", "127.0.0.1")
    server = ThreadingHTTPServer((host, port), CockpitRequestHandler)
    print(f"PM Cockpit serving {APP_DIR} on http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()


if __name__ == "__main__":
    main()
