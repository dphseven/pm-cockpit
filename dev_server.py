#!/usr/bin/env python3
"""Zero-dependency local HTTP dev server, Collection Port, and CORS proxy for PM Cockpit.

Serves static runtime assets from `cockpit-app/`, seeds `.dev-data/` from
`cockpit-app/mock-data/`, exposes the HTTP Collection Port (`/api/env`,
`/api/collection/<name>`, `/api/notes`), resolves `/adapters/<filename>` and
`/reference-data/<filename>` against `$COCKPIT_HOME` with built-in fallbacks,
and provides `POST /proxy` using Python's standard library only.
"""

import argparse
import copy
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import ssl
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT_DIR = Path(__file__).resolve().parent
APP_DIR = ROOT_DIR / "cockpit-app"
INTEGRATIONS_DIR = APP_DIR / "src" / "integrations"
MOCK_DATA_DIR = APP_DIR / "mock-data"
DEFAULT_DEV_DATA_DIR = ROOT_DIR / ".dev-data"

ALLOWED_COLLECTIONS = {
    "discovery": {"updatedAt": "", "entries": [], "backlog": []},
    "problems": [],
    "ideas": [],
    "todos": [],
    "intent": {"operatingFocus": "", "updatedAt": "", "intents": []},
    "jira": {"config": {}, "issues": [], "lastSyncedAt": "", "syncSource": "", "updatedAt": ""},
    "profile": {"name": "", "sprintEndDate": "", "team": "", "updatedAt": ""},
    "prefs": {"discovery": {"weeklyTarget": 2, "quarterlyTarget": 25}, "updatedAt": ""},
    "prompts": {"updatedAt": "", "templates": {}},
}

SINGLETON_COLLECTIONS = {"profile", "prefs", "jira", "prompts"}
MAX_BACKUPS_PER_FILE = 10
DATA_LOCK = threading.Lock()

SLUG_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$")
ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$")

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

ACTIVE_DATA_DIR: Path = DEFAULT_DEV_DATA_DIR
ACTIVE_ENV_FILE: Path | None = None


def get_cockpit_home() -> Path:
    env_home = os.environ.get("COCKPIT_HOME", "").strip()
    return Path(env_home).expanduser() if env_home else Path.home() / ".pm-cockpit"


def get_data_dir() -> Path:
    return ACTIVE_DATA_DIR


def seed_data_dir(data_dir: Path, *, force_reset: bool = False) -> None:
    """Seed missing collection/note files from `cockpit-app/mock-data/` into `data_dir`."""
    if force_reset and data_dir.exists():
        shutil.rmtree(data_dir)
    data_dir.mkdir(parents=True, exist_ok=True)
    notes_dest = data_dir / "notes"
    notes_dest.mkdir(parents=True, exist_ok=True)

    if not MOCK_DATA_DIR.is_dir():
        return

    for item in MOCK_DATA_DIR.iterdir():
        if item.is_file() and item.suffix.lower() == ".json":
            dest = data_dir / item.name
            if not dest.exists():
                shutil.copy2(item, dest)

    mock_notes_dir = MOCK_DATA_DIR / "notes"
    if mock_notes_dir.is_dir():
        for note_file in mock_notes_dir.iterdir():
            if note_file.is_file() and note_file.suffix.lower() == ".md":
                dest = notes_dest / note_file.name
                if not dest.exists():
                    shutil.copy2(note_file, dest)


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


def resolve_reference_data_path(filename: str) -> Path | None:
    """Resolve `/reference-data/<filename>` from external COCKPIT_HOME first, then `cockpit-app/reference-data/`."""
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        return None

    external_path = get_cockpit_home() / "reference-data" / filename
    if external_path.is_file():
        return external_path

    default_path = APP_DIR / "reference-data" / filename
    if default_path.is_file():
        return default_path

    return None


def extract_note_title(slug: str, content: str) -> str:
    for line in content.splitlines():
        stripped = line.strip()
        if stripped.startswith("# "):
            return stripped[2:].strip() or slug
        if stripped:
            break
    return slug


def parse_note_file(path: Path) -> tuple[str, str, str]:
    raw = path.read_text(encoding="utf-8")
    slug = path.stem
    updated_at = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).isoformat().replace("+00:00", "Z")
    title = extract_note_title(slug, raw)
    return title, raw, updated_at


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def atomic_write_bytes(target: Path, data: bytes, *, backup_dir: Path | None = None) -> None:
    """Create a rolling backup snapshot (if target exists), then fsync + atomically replace."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if backup_dir is not None and target.is_file():
        backup_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup_path = backup_dir / f"{target.stem}.{stamp}{target.suffix}"
        shutil.copy2(target, backup_path)
        existing = sorted(backup_dir.glob(f"{target.stem}.*{target.suffix}"))
        for stale in existing[:-MAX_BACKUPS_PER_FILE]:
            try:
                stale.unlink()
            except OSError:
                pass

    tmp_path = target.with_name(f".{target.name}.{os.getpid()}.tmp")
    with open(tmp_path, "wb") as fh:
        fh.write(data)
        fh.flush()
        os.fsync(fh.fileno())
    tmp_path.replace(target)


def load_collection_data(data_dir: Path, name: str):
    target = data_dir / f"{name}.json"
    if not target.is_file():
        return copy.deepcopy(ALLOWED_COLLECTIONS[name])
    return json.loads(target.read_text(encoding="utf-8"))


def save_collection_data(data_dir: Path, name: str, data) -> None:
    target = data_dir / f"{name}.json"
    payload = (json.dumps(data, indent=2) + "\n").encode("utf-8")
    atomic_write_bytes(target, payload, backup_dir=data_dir / ".bak")


def append_trash_record(data_dir: Path, collection: str, subkey: str, item: dict) -> None:
    trash_file = data_dir / ".trash" / f"{collection}.deleted.json"
    records = []
    if trash_file.is_file():
        try:
            loaded = json.loads(trash_file.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                records = loaded
        except Exception:
            records = []
    records.append({"deletedAt": now_iso(), "subkey": subkey, "item": item})
    atomic_write_bytes(trash_file, (json.dumps(records, indent=2) + "\n").encode("utf-8"))


def resolve_array_target(path_suffix: str, data):
    """Map v2 collection sub-routes to (collection_name, subkey, items_list, required_fields)."""
    parts = [urllib.parse.unquote(p).strip() for p in path_suffix.split("/") if p]
    if len(parts) < 2 or len(parts) > 3:
        return None
    name = parts[0]
    segment = parts[1]
    item_id = parts[2] if len(parts) == 3 else None

    if name in ("todos", "problems", "ideas") and segment == "items":
        req = ("text",) if name == "todos" else ("title",)
        items = data if isinstance(data, list) else []
        return name, "items", items, req, item_id
    if name == "discovery" and segment == "entries":
        items = data.setdefault("entries", []) if isinstance(data, dict) else []
        return name, "entries", items, ("title", "date"), item_id
    if name == "discovery" and segment == "backlog":
        items = data.setdefault("backlog", []) if isinstance(data, dict) else []
        return name, "backlog", items, ("title",), item_id
    if name == "intent" and segment == "items":
        items = data.setdefault("intents", []) if isinstance(data, dict) else []
        return name, "intents", items, ("title",), item_id
    return None


def build_ssl_context() -> ssl.SSLContext:
    """Build an SSLContext supporting custom CA bundles, Windows cert stores, and opt-in insecure mode."""
    ctx = ssl.create_default_context()
    if os.environ.get("COCKPIT_INSECURE_SSL", "").strip() == "1":
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx

    ca_file = os.environ.get("COCKPIT_CA_BUNDLE", "").strip() or os.environ.get("SSL_CERT_FILE", "").strip()
    if ca_file and Path(ca_file).is_file():
        ctx.load_verify_locations(cafile=ca_file)

    if sys.platform == "win32" and hasattr(ssl, "enum_certificates"):
        pem_certs = []
        for store_name in ("ROOT", "CA"):
            try:
                for cert_bytes, encoding, _trust in ssl.enum_certificates(store_name):
                    if encoding == "x509_asn":
                        try:
                            pem_certs.append(ssl.DER_cert_to_PEM_cert(cert_bytes))
                        except Exception:
                            pass
            except OSError:
                pass
        if pem_certs:
            try:
                ctx.load_verify_locations(cadata="\n".join(pem_certs))
            except ssl.SSLError:
                pass

    return ctx


def build_url_opener():
    """Build a urllib opener with enterprise SSL context and optional direct proxy bypass."""
    handlers = [urllib.request.HTTPSHandler(context=build_ssl_context())]
    if os.environ.get("COCKPIT_DIRECT_PROXY", "").strip() == "1":
        handlers.insert(0, urllib.request.ProxyHandler({}))
    return urllib.request.build_opener(*handlers)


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

    def end_headers(self) -> None:
        if not getattr(self, "_skip_default_cache_control", False):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path == "/proxy":
            self._handle_proxy_request()
            return
        if path == "/health":
            self._handle_health_get()
            return
        if path == "/api/env":
            self._handle_env_get()
            return
        if path.startswith("/api/collection/"):
            self._handle_collection_get(path[len("/api/collection/"):])
            return
        if path == "/api/notes":
            self._handle_notes_list_get()
            return
        if path.startswith("/api/notes/"):
            self._handle_note_get(path[len("/api/notes/"):])
            return
        if path.startswith("/adapters/"):
            self._handle_adapter_get(path[len("/adapters/"):])
            return
        if path.startswith("/reference-data/"):
            self._handle_reference_data_get(path[len("/reference-data/"):])
            return
        if path == "/favicon.ico" and not (APP_DIR / "favicon.ico").is_file():
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()

    def do_OPTIONS(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/proxy" or parsed.path.startswith("/api/"):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, PUT, POST, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Jira-Target, Authorization")
            self.end_headers()
            return
        self.send_error(405, "Method Not Allowed")

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path == "/proxy":
            self._handle_proxy_request()
            return
        if path == "/api/dev/reset":
            with DATA_LOCK:
                seed_data_dir(get_data_dir(), force_reset=True)
            self._send_json(200, {"status": "ok", "reset": True})
            return
        if path == "/api/notes":
            self._handle_note_post()
            return
        if path == "/api/commands/promote-idea":
            self._handle_promote_idea_command()
            return
        if path.startswith("/api/collection/"):
            self._handle_collection_post(path[len("/api/collection/"):])
            return
        self._send_json_error(404, "Not Found", code="NOT_FOUND")

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path == "/proxy":
            self._handle_proxy_request()
            return
        if path.startswith("/api/collection/"):
            self._handle_collection_put(path[len("/api/collection/"):])
            return
        if path.startswith("/api/notes/"):
            self._handle_note_put(path[len("/api/notes/"):])
            return
        self._send_json_error(404, "Not Found", code="NOT_FOUND")

    def do_PATCH(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path == "/proxy":
            self._handle_proxy_request()
            return
        if path.startswith("/api/collection/"):
            self._handle_collection_patch(path[len("/api/collection/"):])
            return
        if path.startswith("/api/notes/"):
            self._handle_note_patch(path[len("/api/notes/"):])
            return
        self._send_json_error(404, "Not Found", code="NOT_FOUND")

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path == "/proxy":
            self._handle_proxy_request()
            return
        if path.startswith("/api/collection/"):
            self._handle_collection_delete(path[len("/api/collection/"):])
            return
        if path.startswith("/api/notes/"):
            self._handle_note_delete(path[len("/api/notes/"):])
            return
        self._send_json_error(404, "Not Found", code="NOT_FOUND")

    def _read_json_body(self):
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json_error(400, "Invalid Content-Length header")
            return None
        raw_body = self.rfile.read(content_length) if content_length > 0 else b""
        try:
            return json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._send_json_error(400, f"Invalid JSON body: {exc}")
            return None

    def _send_json(self, status: int, payload) -> None:
        body = (json.dumps(payload, indent=2) + "\n").encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_json_error(
        self,
        status: int,
        message: str,
        *,
        code: str | None = None,
        extra: dict | None = None,
    ) -> None:
        body: dict = {"error": message}
        if code:
            body["code"] = code
        if extra:
            body.update(extra)
        self._send_json(status, body)

    def _handle_health_get(self) -> None:
        self._send_json(200, {"status": "ok", "app": "pm-cockpit"})

    def _handle_env_get(self) -> None:
        env_payload = {
            "mode": "standalone",
            "envLabel": "",
            "jira": {},
            "capabilities": {
                "folderSync": False,
                "jiraSync": True,
            },
        }
        if ACTIVE_ENV_FILE and ACTIVE_ENV_FILE.is_file():
            try:
                loaded = json.loads(ACTIVE_ENV_FILE.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    env_payload.update(loaded)
            except Exception:
                pass
        self._send_json(200, env_payload)

    def _handle_collection_get(self, raw_name: str) -> None:
        name = urllib.parse.unquote(raw_name).strip()
        if name not in ALLOWED_COLLECTIONS:
            self._send_json_error(404, f"Unknown collection: {name}")
            return
        target = get_data_dir() / f"{name}.json"
        if not target.is_file():
            self._send_json(200, ALLOWED_COLLECTIONS[name])
            return
        try:
            data = json.loads(target.read_text(encoding="utf-8"))
            self._send_json(200, data)
        except Exception as exc:
            self._send_json_error(500, f"Failed to read collection {name}: {exc}")

    def _handle_collection_put(self, raw_name: str) -> None:
        name = urllib.parse.unquote(raw_name).strip()
        if name not in ALLOWED_COLLECTIONS:
            self._send_json_error(404, f"Unknown collection: {name}", code="NOT_FOUND")
            return
        payload = self._read_json_body()
        if payload is None:
            return
        with DATA_LOCK:
            save_collection_data(get_data_dir(), name, payload)
        self._send_json(200, {"status": "ok", "collection": name})

    def _handle_collection_post(self, raw_suffix: str) -> None:
        parts = [urllib.parse.unquote(p).strip() for p in raw_suffix.split("/") if p]
        if len(parts) != 2 or parts[0] not in ALLOWED_COLLECTIONS:
            self._send_json_error(404, f"Unknown collection route: {raw_suffix}", code="NOT_FOUND")
            return
        payload = self._read_json_body()
        if payload is None:
            return
        if not isinstance(payload, dict):
            self._send_json_error(400, "Item payload must be a JSON object", code="BAD_REQUEST")
            return

        data_dir = get_data_dir()
        with DATA_LOCK:
            data = load_collection_data(data_dir, parts[0])
            resolved = resolve_array_target(raw_suffix, data)
            if resolved is None:
                self._send_json_error(404, f"Unknown collection route: {raw_suffix}", code="NOT_FOUND")
                return
            name, _subkey, items, req_fields, _item_id = resolved
            for field in req_fields:
                if not str(payload.get(field) or "").strip():
                    self._send_json_error(400, f"Missing required field: {field}", code="BAD_REQUEST")
                    return

            item_id = str(payload.get("id") or "").strip()
            if item_id:
                if not ID_RE.match(item_id):
                    self._send_json_error(400, f"Invalid item id: {item_id}", code="BAD_REQUEST")
                    return
                if any(isinstance(x, dict) and x.get("id") == item_id for x in items):
                    self._send_json_error(409, f"Duplicate item id: {item_id}", code="CONFLICT")
                    return
            else:
                prefix = "td" if name == "todos" else name[:3]
                item_id = f"{prefix}-{uuid.uuid4().hex[:10]}"

            ts = now_iso()
            created = copy.deepcopy(payload)
            created["id"] = item_id
            created.setdefault("createdAt", ts)
            created["updatedAt"] = ts
            items.append(created)
            save_collection_data(data_dir, name, data)

        self._send_json(201, created)

    def _handle_collection_patch(self, raw_suffix: str) -> None:
        parts = [urllib.parse.unquote(p).strip() for p in raw_suffix.split("/") if p]
        if not parts or parts[0] not in ALLOWED_COLLECTIONS:
            self._send_json_error(404, f"Unknown collection route: {raw_suffix}", code="NOT_FOUND")
            return
        payload = self._read_json_body()
        if payload is None:
            return
        if not isinstance(payload, dict):
            self._send_json_error(400, "PATCH payload must be a JSON object", code="BAD_REQUEST")
            return
        if "expectedUpdatedAt" not in payload:
            self._send_json_error(400, "Missing expectedUpdatedAt", code="BAD_REQUEST")
            return

        expected = payload.get("expectedUpdatedAt")
        expected_str = "" if expected is None else str(expected)
        patch_fields = {k: v for k, v in payload.items() if k not in ("expectedUpdatedAt", "id", "createdAt", "updatedAt")}

        data_dir = get_data_dir()
        with DATA_LOCK:
            data = load_collection_data(data_dir, parts[0])
            if len(parts) == 1:
                name = parts[0]
                if name not in SINGLETON_COLLECTIONS and name not in ("discovery", "intent"):
                    self._send_json_error(404, f"Collection {name} does not support singleton PATCH", code="NOT_FOUND")
                    return
                if not isinstance(data, dict):
                    self._send_json_error(500, f"Corrupt singleton collection: {name}")
                    return
                current_ts = str(data.get("updatedAt") or "")
                if expected_str != current_ts:
                    self._send_json_error(
                        409,
                        f"Stale write on {name}",
                        code="CONFLICT",
                        extra={"currentUpdatedAt": current_ts},
                    )
                    return
                if name == "discovery":
                    # Deprecated: Discovery cadence targets moved to prefs.discovery;
                    # kept temporarily for backward compatibility.
                    allowed = {"weeklyTarget", "quarterlyTarget"}
                    patch_fields = {k: v for k, v in patch_fields.items() if k in allowed}
                elif name == "intent":
                    allowed = {"operatingFocus"}
                    patch_fields = {k: v for k, v in patch_fields.items() if k in allowed}
                data.update(patch_fields)
                data["updatedAt"] = now_iso()
                save_collection_data(data_dir, name, data)
                if name == "discovery":
                    resp_obj = {
                        "weeklyTarget": data.get("weeklyTarget"),
                        "quarterlyTarget": data.get("quarterlyTarget"),
                        "updatedAt": data["updatedAt"],
                    }
                elif name == "intent":
                    resp_obj = {
                        "operatingFocus": data.get("operatingFocus", ""),
                        "updatedAt": data["updatedAt"],
                    }
                else:
                    resp_obj = data
                self._send_json(200, resp_obj)
                return

            resolved = resolve_array_target(raw_suffix, data)
            if resolved is None or resolved[4] is None:
                self._send_json_error(404, f"Unknown collection item route: {raw_suffix}", code="NOT_FOUND")
                return
            name, _subkey, items, _req_fields, item_id = resolved
            target_item = next((x for x in items if isinstance(x, dict) and x.get("id") == item_id), None)
            if target_item is None:
                self._send_json_error(404, f"Item not found: {item_id}", code="NOT_FOUND")
                return
            current_ts = str(target_item.get("updatedAt") or "")
            if expected_str != current_ts:
                self._send_json_error(
                    409,
                    f"Stale write on {name}/{item_id}",
                    code="CONFLICT",
                    extra={"currentUpdatedAt": current_ts},
                )
                return
            target_item.update(patch_fields)
            target_item["updatedAt"] = now_iso()
            save_collection_data(data_dir, name, data)
            self._send_json(200, target_item)

    def _handle_promote_idea_command(self) -> None:
        payload = self._read_json_body()
        if payload is None:
            return
        if not isinstance(payload, dict):
            self._send_json_error(400, "Promote payload must be a JSON object", code="BAD_REQUEST")
            return

        raw_idea_id = payload.get("ideaId")
        if not isinstance(raw_idea_id, str) or not raw_idea_id.strip():
            self._send_json_error(400, "Missing required field: ideaId", code="BAD_REQUEST")
            return
        idea_id = raw_idea_id.strip()
        if not ID_RE.match(idea_id):
            self._send_json_error(400, f"Invalid ideaId: {idea_id}", code="BAD_REQUEST")
            return

        expected_idea_ts = payload.get("expectedIdeaUpdatedAt")
        if not isinstance(expected_idea_ts, str):
            self._send_json_error(
                400,
                "expectedIdeaUpdatedAt must be a string",
                code="BAD_REQUEST",
            )
            return

        expected_prob_map = payload.get("expectedProblemUpdatedAt")
        if not isinstance(expected_prob_map, dict) or any(
            not isinstance(k, str) or not isinstance(v, str)
            for k, v in expected_prob_map.items()
        ):
            self._send_json_error(
                400,
                "expectedProblemUpdatedAt must be an object mapping problemId to string",
                code="BAD_REQUEST",
            )
            return

        intent_overrides = payload.get("intent")
        if intent_overrides is None:
            intent_overrides = {}
        elif not isinstance(intent_overrides, dict):
            self._send_json_error(400, "intent must be a JSON object", code="BAD_REQUEST")
            return

        custom_intent_id = intent_overrides.get("id")
        if custom_intent_id is not None:
            if not isinstance(custom_intent_id, str) or not ID_RE.match(custom_intent_id.strip()):
                self._send_json_error(400, f"Invalid intent.id: {custom_intent_id}", code="BAD_REQUEST")
                return
            custom_intent_id = custom_intent_id.strip()

        data_dir = get_data_dir()
        with DATA_LOCK:
            ideas_data = load_collection_data(data_dir, "ideas")
            if not isinstance(ideas_data, list):
                self._send_json_error(500, "Corrupt ideas collection")
                return
            idea = next((x for x in ideas_data if isinstance(x, dict) and x.get("id") == idea_id), None)
            if idea is None:
                self._send_json_error(404, f"Idea not found: {idea_id}", code="NOT_FOUND")
                return

            current_idea_ts = str(idea.get("updatedAt") or "")
            if expected_idea_ts != current_idea_ts:
                self._send_json_error(
                    409,
                    f"Stale write on idea/{idea_id}",
                    code="CONFLICT",
                    extra={"entity": "idea", "id": idea_id, "currentUpdatedAt": current_idea_ts},
                )
                return

            existing_promoted_id = str(idea.get("promotedIntentId") or "").strip()
            if idea.get("status") == "Promoted" or existing_promoted_id:
                self._send_json_error(
                    409,
                    f"Idea already promoted: {idea_id}",
                    code="ALREADY_PROMOTED",
                    extra={
                        "entity": "idea",
                        "id": idea_id,
                        "promotedIntentId": existing_promoted_id,
                        "currentUpdatedAt": current_idea_ts,
                    },
                )
                return

            intent_data = load_collection_data(data_dir, "intent")
            if not isinstance(intent_data, dict):
                self._send_json_error(500, "Corrupt intent collection")
                return
            intents_list = intent_data.setdefault("intents", [])
            if not isinstance(intents_list, list):
                self._send_json_error(500, "Corrupt intent.intents list")
                return

            if custom_intent_id:
                if any(isinstance(x, dict) and x.get("id") == custom_intent_id for x in intents_list):
                    self._send_json_error(
                        409,
                        f"Duplicate intent id: {custom_intent_id}",
                        code="CONFLICT",
                        extra={"entity": "intent", "id": custom_intent_id},
                    )
                    return
                intent_id = custom_intent_id
            else:
                intent_id = f"int-{uuid.uuid4().hex[:10]}"

            resolved_title = str(intent_overrides.get("title") or idea.get("title") or "").strip()
            if not resolved_title:
                self._send_json_error(400, "Missing required field: intent.title", code="BAD_REQUEST")
                return

            problems_data = load_collection_data(data_dir, "problems")
            if not isinstance(problems_data, list):
                self._send_json_error(500, "Corrupt problems collection")
                return

            raw_problem_ids = idea.get("problemIds")
            dedup_problem_ids: list[str] = []
            seen_pids: set[str] = set()
            if isinstance(raw_problem_ids, list):
                for raw_pid in raw_problem_ids:
                    pid = str(raw_pid or "").strip()
                    if pid and pid not in seen_pids:
                        seen_pids.add(pid)
                        dedup_problem_ids.append(pid)

            problem_by_id = {
                x["id"]: x for x in problems_data if isinstance(x, dict) and isinstance(x.get("id"), str)
            }
            resolved_problems: list[dict] = []
            missing_problem_ids: list[str] = []
            for pid in dedup_problem_ids:
                prob = problem_by_id.get(pid)
                if prob is None:
                    missing_problem_ids.append(pid)
                    continue
                current_prob_ts = str(prob.get("updatedAt") or "")
                if pid not in expected_prob_map or expected_prob_map[pid] != current_prob_ts:
                    self._send_json_error(
                        409,
                        f"Stale write on problem/{pid}",
                        code="CONFLICT",
                        extra={"entity": "problem", "id": pid, "currentUpdatedAt": current_prob_ts},
                    )
                    return
                resolved_problems.append(prob)

            ts = now_iso()
            created_intent = {
                "start": "",
                "end": "",
                "sdlcStage": "",
                "status": "not-started",
                "product": "",
                "team": "",
                "engLead": "",
                "why": str(idea.get("description") or ""),
                "scope": "",
                "waitingOn": "",
                "docs": [],
                "epics": [],
            }
            for k, v in intent_overrides.items():
                if k not in ("id", "sourceIdeaId", "problemIds", "createdAt", "updatedAt"):
                    created_intent[k] = copy.deepcopy(v)
            created_intent["id"] = intent_id
            created_intent["title"] = resolved_title
            created_intent["sourceIdeaId"] = idea_id
            created_intent["problemIds"] = list(dedup_problem_ids)
            created_intent["createdAt"] = ts
            created_intent["updatedAt"] = ts

            intents_list.append(created_intent)

            idea["status"] = "Promoted"
            idea["promotedIntentId"] = intent_id
            idea["promotedAt"] = ts
            idea["updatedAt"] = ts

            updated_problems: list[dict] = []
            for prob in resolved_problems:
                prob["status"] = "Addressed"
                existing_links = prob.get("linkedIntentIds")
                linked_intent_ids: list[str] = []
                if isinstance(existing_links, list):
                    for lid in existing_links:
                        clean_lid = str(lid or "").strip()
                        if clean_lid and clean_lid not in linked_intent_ids:
                            linked_intent_ids.append(clean_lid)
                if intent_id not in linked_intent_ids:
                    linked_intent_ids.append(intent_id)
                prob["linkedIntentIds"] = linked_intent_ids
                prob["updatedAt"] = ts
                updated_problems.append(prob)

            save_collection_data(data_dir, "intent", intent_data)
            save_collection_data(data_dir, "ideas", ideas_data)
            if updated_problems:
                save_collection_data(data_dir, "problems", problems_data)

        self._send_json(
            201,
            {
                "intent": created_intent,
                "idea": idea,
                "updatedProblems": updated_problems,
                "missingProblemIds": missing_problem_ids,
            },
        )

    def _handle_collection_delete(self, raw_suffix: str) -> None:
        parts = [urllib.parse.unquote(p).strip() for p in raw_suffix.split("/") if p]
        if not parts or parts[0] not in ALLOWED_COLLECTIONS:
            self._send_json_error(404, f"Unknown collection route: {raw_suffix}", code="NOT_FOUND")
            return
        data_dir = get_data_dir()
        with DATA_LOCK:
            data = load_collection_data(data_dir, parts[0])
            resolved = resolve_array_target(raw_suffix, data)
            if resolved is None or resolved[4] is None:
                self._send_json_error(404, f"Unknown collection item route: {raw_suffix}", code="NOT_FOUND")
                return
            name, subkey, items, _req_fields, item_id = resolved
            idx = next((i for i, x in enumerate(items) if isinstance(x, dict) and x.get("id") == item_id), None)
            if idx is None:
                self._send_json_error(404, f"Item not found: {item_id}", code="NOT_FOUND")
                return
            removed = items.pop(idx)
            append_trash_record(data_dir, name, subkey, removed)
            save_collection_data(data_dir, name, data)
        self._send_json(200, {"deleted": True, "id": item_id})

    def _handle_notes_list_get(self) -> None:
        notes_dir = get_data_dir() / "notes"
        notes_dir.mkdir(parents=True, exist_ok=True)
        items = []
        for path in sorted(notes_dir.glob("*.md")):
            title, _content, updated_at = parse_note_file(path)
            items.append({
                "slug": path.stem,
                "title": title,
                "updatedAt": updated_at,
            })
        items.sort(key=lambda x: x["updatedAt"], reverse=True)
        self._send_json(200, items)

    def _handle_note_get(self, raw_slug: str) -> None:
        slug = urllib.parse.unquote(raw_slug).strip()
        if not SLUG_RE.match(slug):
            self._send_json_error(400, f"Invalid note slug: {slug}")
            return
        target = get_data_dir() / "notes" / f"{slug}.md"
        if not target.is_file():
            self._send_json_error(404, f"Note not found: {slug}")
            return
        title, content, updated_at = parse_note_file(target)
        self._send_json(200, {
            "slug": slug,
            "title": title,
            "content": content,
            "updatedAt": updated_at,
        })

    def _handle_note_put(self, raw_slug: str) -> None:
        slug = urllib.parse.unquote(raw_slug).strip()
        if not SLUG_RE.match(slug):
            self._send_json_error(400, f"Invalid note slug: {slug}", code="BAD_REQUEST")
            return
        payload = self._read_json_body()
        if not isinstance(payload, dict):
            if payload is not None:
                self._send_json_error(400, "Note payload must be a JSON object", code="BAD_REQUEST")
            return
        content = str(payload.get("content") or "")
        title = str(payload.get("title") or "").strip() or extract_note_title(slug, content)
        data_dir = get_data_dir()
        notes_dir = data_dir / "notes"
        target = notes_dir / f"{slug}.md"
        with DATA_LOCK:
            atomic_write_bytes(target, content.encode("utf-8"), backup_dir=data_dir / ".bak" / "notes")
            _t, _c, updated_at = parse_note_file(target)
        self._send_json(200, {
            "slug": slug,
            "title": title,
            "content": content,
            "updatedAt": updated_at,
        })

    def _handle_note_post(self) -> None:
        payload = self._read_json_body()
        if not isinstance(payload, dict):
            if payload is not None:
                self._send_json_error(400, "Note payload must be a JSON object", code="BAD_REQUEST")
            return
        raw_slug = str(payload.get("slug") or "").strip()
        if not raw_slug:
            raw_slug = f"note-{uuid.uuid4().hex[:10]}"
        if not SLUG_RE.match(raw_slug):
            self._send_json_error(400, f"Invalid note slug: {raw_slug}", code="BAD_REQUEST")
            return
        if "content" not in payload or payload.get("content") is None:
            self._send_json_error(400, "Missing required field: content", code="BAD_REQUEST")
            return
        content = str(payload.get("content"))
        title = str(payload.get("title") or "").strip() or extract_note_title(raw_slug, content)

        data_dir = get_data_dir()
        notes_dir = data_dir / "notes"
        target = notes_dir / f"{raw_slug}.md"
        with DATA_LOCK:
            if target.is_file():
                self._send_json_error(409, f"Note already exists: {raw_slug}", code="CONFLICT")
                return
            atomic_write_bytes(target, content.encode("utf-8"))
            _t, _c, updated_at = parse_note_file(target)
        self._send_json(201, {
            "slug": raw_slug,
            "title": title,
            "content": content,
            "updatedAt": updated_at,
        })

    def _handle_note_patch(self, raw_slug: str) -> None:
        slug = urllib.parse.unquote(raw_slug).strip()
        if not SLUG_RE.match(slug):
            self._send_json_error(400, f"Invalid note slug: {slug}", code="BAD_REQUEST")
            return
        payload = self._read_json_body()
        if not isinstance(payload, dict):
            if payload is not None:
                self._send_json_error(400, "Note payload must be a JSON object", code="BAD_REQUEST")
            return
        if "expectedUpdatedAt" not in payload:
            self._send_json_error(400, "Missing expectedUpdatedAt", code="BAD_REQUEST")
            return

        expected = payload.get("expectedUpdatedAt")
        expected_str = "" if expected is None else str(expected)
        data_dir = get_data_dir()
        target = data_dir / "notes" / f"{slug}.md"

        with DATA_LOCK:
            if not target.is_file():
                self._send_json_error(404, f"Note not found: {slug}", code="NOT_FOUND")
                return
            current_title, current_content, current_ts = parse_note_file(target)
            if expected_str != current_ts:
                self._send_json_error(
                    409,
                    f"Stale write on note {slug}",
                    code="CONFLICT",
                    extra={"currentUpdatedAt": current_ts},
                )
                return

            new_content = current_content
            if "content" in payload:
                candidate = "" if payload.get("content") is None else str(payload.get("content"))
                if not candidate.strip() and payload.get("forceEmpty") is not True:
                    self._send_json_error(
                        422,
                        "Refusing to overwrite note with empty content without forceEmpty: true",
                        code="EMPTY_CONTENT",
                    )
                    return
                new_content = candidate

            new_title = (
                str(payload.get("title") or "").strip()
                if "title" in payload
                else current_title
            ) or extract_note_title(slug, new_content)
            atomic_write_bytes(target, new_content.encode("utf-8"), backup_dir=data_dir / ".bak" / "notes")
            _t, _c, updated_at = parse_note_file(target)

        self._send_json(200, {
            "slug": slug,
            "title": new_title,
            "content": new_content,
            "updatedAt": updated_at,
        })

    def _handle_note_delete(self, raw_slug: str) -> None:
        slug = urllib.parse.unquote(raw_slug).strip()
        if not SLUG_RE.match(slug):
            self._send_json_error(400, f"Invalid note slug: {slug}", code="BAD_REQUEST")
            return
        data_dir = get_data_dir()
        notes_dir = data_dir / "notes"
        target = notes_dir / f"{slug}.md"
        with DATA_LOCK:
            if not target.is_file():
                self._send_json_error(404, f"Note not found: {slug}", code="NOT_FOUND")
                return
            trash_dir = notes_dir / ".trash"
            trash_dir.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
            target.replace(trash_dir / f"{slug}.{stamp}.md")
        self._send_json(200, {"deleted": True, "slug": slug})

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
        self.end_headers()
        self.wfile.write(data)

    def _handle_reference_data_get(self, rel_name: str) -> None:
        filename = urllib.parse.unquote(rel_name)
        target = resolve_reference_data_path(filename)
        if target is None:
            self.send_error(404, f"Reference data not found: {filename}")
            return

        data = target.read_bytes()
        content_type, _ = mimetypes.guess_type(target.name)
        if target.suffix.lower() == ".json":
            content_type = "application/json; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", content_type or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _handle_proxy_request(self) -> None:
        target_url = (self.headers.get("X-Jira-Target") or "").strip()
        if target_url:
            parsed_url = urllib.parse.urlsplit(target_url)
            if parsed_url.scheme not in ("http", "https") or not parsed_url.netloc:
                self._send_json_error(400, "Invalid or missing http(s) X-Jira-Target url")
                return

            method = self.command.upper()
            req_headers = {
                str(k): str(v)
                for k, v in self.headers.items()
                if str(k).lower() not in HOP_BY_HOP_HEADERS and str(k).lower() != "x-jira-target"
            }

            try:
                content_length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                self._send_json_error(400, "Invalid Content-Length header")
                return

            data = self.rfile.read(content_length) if content_length > 0 else None
            self._execute_proxy_request(target_url, method, req_headers, data)
            return

        if self.command.upper() == "POST":
            self._handle_proxy_post()
            return

        self._send_json_error(400, "Missing X-Jira-Target header")

    def _handle_proxy_post(self) -> None:
        payload = self._read_json_body()
        if payload is None:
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

        self._execute_proxy_request(target_url, method, req_headers, data)

    def _execute_proxy_request(
        self,
        target_url: str,
        method: str,
        req_headers: dict[str, str],
        data: bytes | None,
    ) -> None:
        req = urllib.request.Request(target_url, data=data, headers=req_headers, method=method)
        opener = build_url_opener()
        try:
            with opener.open(req, timeout=30) as resp:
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


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="PM Cockpit local dev server")
    parser.add_argument("port_pos", nargs="?", type=int, help="Port to listen on (optional positional)")
    parser.add_argument("--port", type=int, default=None, help="Port to listen on")
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"), help="Host to bind")
    parser.add_argument("--data-dir", default=os.environ.get("COCKPIT_DATA_DIR", ""), help="Runtime data directory")
    parser.add_argument("--reset", action="store_true", help="Reset data directory from mock-data before starting")
    parser.add_argument("--env-file", default=os.environ.get("COCKPIT_ENV_FILE", ""), help="Optional JSON file for /api/env")
    return parser.parse_args()


def main() -> None:
    global ACTIVE_DATA_DIR, ACTIVE_ENV_FILE
    args = parse_args()
    port = args.port or args.port_pos or int(os.environ.get("PORT", "8000"))
    ACTIVE_DATA_DIR = Path(args.data_dir).expanduser() if args.data_dir else DEFAULT_DEV_DATA_DIR
    ACTIVE_ENV_FILE = Path(args.env_file).expanduser() if args.env_file else None

    seed_data_dir(ACTIVE_DATA_DIR, force_reset=args.reset)

    server = ThreadingHTTPServer((args.host, port), CockpitRequestHandler)
    print(f"PM Cockpit serving {APP_DIR} (data: {ACTIVE_DATA_DIR}) on http://{args.host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()


if __name__ == "__main__":
    main()
