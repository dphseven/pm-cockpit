import http.client
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import dev_server  # noqa: E402


class DevServerV2Tests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp_dir.name)
        dev_server.ACTIVE_DATA_DIR = self.data_dir
        dev_server.seed_data_dir(self.data_dir, force_reset=False)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), dev_server.CockpitRequestHandler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.tmp_dir.cleanup()

    def request(self, method: str, path: str, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        headers = {}
        raw_body = None
        if body is not None:
            raw_body = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
            headers["Content-Length"] = str(len(raw_body))
        conn.request(method, path, body=raw_body, headers=headers)
        resp = conn.getresponse()
        data = json.loads(resp.read().decode("utf-8"))
        status = resp.status
        conn.close()
        return status, data

    def test_array_collection_post_patch_delete_and_conflicts(self) -> None:
        status, created = self.request("POST", "/api/collection/todos/items", {"text": "Ship v2"})
        self.assertEqual(status, 201)
        self.assertEqual(created["text"], "Ship v2")
        self.assertTrue(created["id"].startswith("td-"))
        self.assertTrue(created["updatedAt"])

        # Duplicate ID -> 409
        dup_status, dup_body = self.request(
            "POST", "/api/collection/todos/items", {"id": created["id"], "text": "Dup"}
        )
        self.assertEqual(dup_status, 409)
        self.assertEqual(dup_body["code"], "CONFLICT")

        # Missing required field -> 400
        bad_status, _ = self.request("POST", "/api/collection/todos/items", {"text": "   "})
        self.assertEqual(bad_status, 400)

        # Missing expectedUpdatedAt -> 400
        no_ts_status, _ = self.request("PATCH", f"/api/collection/todos/items/{created['id']}", {"done": True})
        self.assertEqual(no_ts_status, 400)

        # Valid PATCH -> 200 and preserves existing text
        p_status, patched = self.request(
            "PATCH",
            f"/api/collection/todos/items/{created['id']}",
            {"expectedUpdatedAt": created["updatedAt"], "done": True},
        )
        self.assertEqual(p_status, 200)
        self.assertTrue(patched["done"])
        self.assertEqual(patched["text"], "Ship v2")

        # Stale expectedUpdatedAt -> 409
        stale_status, stale_body = self.request(
            "PATCH",
            f"/api/collection/todos/items/{created['id']}",
            {"expectedUpdatedAt": created["updatedAt"], "done": False},
        )
        self.assertEqual(stale_status, 409)
        self.assertEqual(stale_body["currentUpdatedAt"], patched["updatedAt"])

        # Backup snapshot created
        backups = list((self.data_dir / ".bak").glob("todos.*.json"))
        self.assertGreaterEqual(len(backups), 1)

        # Soft delete -> 200 + archived in .trash
        d_status, d_body = self.request("DELETE", f"/api/collection/todos/items/{created['id']}")
        self.assertEqual(d_status, 200)
        self.assertTrue(d_body["deleted"])
        trash_file = self.data_dir / ".trash" / "todos.deleted.json"
        self.assertTrue(trash_file.is_file())
        trash_items = json.loads(trash_file.read_text(encoding="utf-8"))
        self.assertEqual(trash_items[-1]["item"]["id"], created["id"])

        # Delete missing -> 404
        d_missing, _ = self.request("DELETE", f"/api/collection/todos/items/{created['id']}")
        self.assertEqual(d_missing, 404)

    def test_nested_discovery_and_intent_routes(self) -> None:
        s1, entry = self.request(
            "POST",
            "/api/collection/discovery/entries",
            {"title": "Customer A", "date": "2026-12-09"},
        )
        self.assertEqual(s1, 201)
        s2, backlog = self.request(
            "POST",
            "/api/collection/discovery/backlog",
            {"title": "Customer B"},
        )
        self.assertEqual(s2, 201)
        s3, targets = self.request(
            "PATCH",
            "/api/collection/discovery",
            {"expectedUpdatedAt": "", "weeklyTarget": 5},
        )
        self.assertEqual(s3, 200)
        self.assertEqual(targets["weeklyTarget"], 5)

        s4, intent = self.request("POST", "/api/collection/intent/items", {"title": "Harden Port"})
        self.assertEqual(s4, 201)
        s5, focus = self.request(
            "PATCH",
            "/api/collection/intent",
            {"expectedUpdatedAt": "", "operatingFocus": "Zero data loss"},
        )
        self.assertEqual(s5, 200)
        self.assertEqual(focus["operatingFocus"], "Zero data loss")

        # Cleanup soft-deletes
        self.assertEqual(self.request("DELETE", f"/api/collection/discovery/entries/{entry['id']}")[0], 200)
        self.assertEqual(self.request("DELETE", f"/api/collection/discovery/backlog/{backlog['id']}")[0], 200)
        self.assertEqual(self.request("DELETE", f"/api/collection/intent/items/{intent['id']}")[0], 200)

    def test_singleton_patch_preserves_omitted_fields(self) -> None:
        s1, p1 = self.request(
            "PATCH",
            "/api/collection/profile",
            {"expectedUpdatedAt": "", "name": "PM User", "team": "Core"},
        )
        self.assertEqual(s1, 200)
        s2, p2 = self.request(
            "PATCH",
            "/api/collection/profile",
            {"expectedUpdatedAt": p1["updatedAt"], "sprintEndDate": "2026-12-20"},
        )
        self.assertEqual(s2, 200)
        self.assertEqual(p2["name"], "PM User")
        self.assertEqual(p2["team"], "Core")
        self.assertEqual(p2["sprintEndDate"], "2026-12-20")

    def test_notes_post_patch_empty_guard_and_trash(self) -> None:
        s1, note = self.request(
            "POST",
            "/api/notes",
            {"slug": "phase1-note", "content": "# Phase 1\nInitial body"},
        )
        self.assertEqual(s1, 201)
        self.assertEqual(note["title"], "Phase 1")

        # Duplicate slug -> 409
        self.assertEqual(
            self.request("POST", "/api/notes", {"slug": "phase1-note", "content": "x"})[0],
            409,
        )

        # Blank content without forceEmpty -> 422
        empty_status, empty_body = self.request(
            "PATCH",
            "/api/notes/phase1-note",
            {"expectedUpdatedAt": note["updatedAt"], "content": "   "},
        )
        self.assertEqual(empty_status, 422)
        self.assertEqual(empty_body["code"], "EMPTY_CONTENT")

        # Valid PATCH -> 200
        p_status, patched = self.request(
            "PATCH",
            "/api/notes/phase1-note",
            {"expectedUpdatedAt": note["updatedAt"], "content": "# Phase 1\nUpdated body"},
        )
        self.assertEqual(p_status, 200)
        self.assertEqual(patched["content"], "# Phase 1\nUpdated body")

        # Stale PATCH -> 409
        stale_status, _ = self.request(
            "PATCH",
            "/api/notes/phase1-note",
            {"expectedUpdatedAt": note["updatedAt"], "content": "stale"},
        )
        self.assertEqual(stale_status, 409)

        # forceEmpty: true -> 200
        force_status, forced = self.request(
            "PATCH",
            "/api/notes/phase1-note",
            {"expectedUpdatedAt": patched["updatedAt"], "content": "", "forceEmpty": True},
        )
        self.assertEqual(force_status, 200)
        self.assertEqual(forced["content"], "")

        # Soft delete -> moves to notes/.trash and disappears from GET /api/notes
        d_status, _ = self.request("DELETE", "/api/notes/phase1-note")
        self.assertEqual(d_status, 200)
        self.assertFalse((self.data_dir / "notes" / "phase1-note.md").exists())
        trashed = list((self.data_dir / "notes" / ".trash").glob("phase1-note.*.md"))
        self.assertEqual(len(trashed), 1)
        _list_status, notes_list = self.request("GET", "/api/notes")
        self.assertFalse(any(n["slug"] == "phase1-note" for n in notes_list))
        self.assertEqual(self.request("DELETE", "/api/notes/phase1-note")[0], 404)


if __name__ == "__main__":
    unittest.main()
