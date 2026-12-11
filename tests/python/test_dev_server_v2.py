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

    def test_promote_idea_atomic_preserves_unknown_fields_and_backups(self) -> None:
        fixture_req = json.loads(
            (ROOT_DIR / "contract-fixtures" / "promote-idea.request.json").read_text(encoding="utf-8")
        )
        fixture_resp = json.loads(
            (ROOT_DIR / "contract-fixtures" / "promote-idea.response.json").read_text(encoding="utf-8")
        )

        # Inject unknown external fields on prob-sample-1 and idea-sample-1
        problems_path = self.data_dir / "problems.json"
        problems = json.loads(problems_path.read_text(encoding="utf-8"))
        problems[0]["externalTeamMeta"] = {"owner": "platform-squad", "weight": 42}
        problems[0]["customFlag"] = True
        problems_path.write_text(json.dumps(problems, indent=2) + "\n", encoding="utf-8")

        ideas_path = self.data_dir / "ideas.json"
        ideas = json.loads(ideas_path.read_text(encoding="utf-8"))
        ideas[0]["externalScore"] = 9.5
        ideas_path.write_text(json.dumps(ideas, indent=2) + "\n", encoding="utf-8")

        status, body = self.request("POST", "/api/commands/promote-idea", fixture_req)
        self.assertEqual(status, 201)
        self.assertEqual(set(body.keys()), set(fixture_resp.keys()))
        self.assertEqual(body["intent"]["sourceIdeaId"], "idea-sample-1")
        self.assertEqual(body["intent"]["problemIds"], ["prob-sample-1"])
        self.assertEqual(body["idea"]["status"], "Promoted")
        self.assertEqual(body["idea"]["promotedIntentId"], body["intent"]["id"])
        self.assertTrue(body["idea"]["promotedAt"])
        self.assertEqual(body["idea"]["externalScore"], 9.5)
        self.assertEqual(len(body["updatedProblems"]), 1)
        self.assertEqual(body["updatedProblems"][0]["status"], "Addressed")
        self.assertEqual(body["updatedProblems"][0]["linkedIntentIds"], [body["intent"]["id"]])
        self.assertEqual(body["updatedProblems"][0]["externalTeamMeta"], {"owner": "platform-squad", "weight": 42})
        self.assertTrue(body["updatedProblems"][0]["customFlag"])
        self.assertEqual(body["missingProblemIds"], [])

        # Verify rolling .bak snapshots exist for intent, ideas, and problems
        bak_dir = self.data_dir / ".bak"
        self.assertGreaterEqual(len(list(bak_dir.glob("intent.*.json"))), 1)
        self.assertGreaterEqual(len(list(bak_dir.glob("ideas.*.json"))), 1)
        self.assertGreaterEqual(len(list(bak_dir.glob("problems.*.json"))), 1)

        # Already promoted -> 409 ALREADY_PROMOTED
        dup_status, dup_body = self.request(
            "POST",
            "/api/commands/promote-idea",
            {
                "ideaId": "idea-sample-1",
                "expectedIdeaUpdatedAt": body["idea"]["updatedAt"],
                "expectedProblemUpdatedAt": {"prob-sample-1": body["updatedProblems"][0]["updatedAt"]},
            },
        )
        self.assertEqual(dup_status, 409)
        self.assertEqual(dup_body["code"], "ALREADY_PROMOTED")
        self.assertEqual(dup_body["promotedIntentId"], body["intent"]["id"])

    def test_promote_idea_standalone_zero_problems_skips_problems_write(self) -> None:
        _, created_idea = self.request(
            "POST",
            "/api/collection/ideas/items",
            {"id": "idea-standalone-1", "title": "Keyboard command palette quick-jump", "problemIds": []},
        )
        standalone_req = json.loads(
            (ROOT_DIR / "contract-fixtures" / "promote-idea.standalone.request.json").read_text(encoding="utf-8")
        )
        standalone_req["expectedIdeaUpdatedAt"] = created_idea["updatedAt"]

        problems_before = (self.data_dir / "problems.json").read_text(encoding="utf-8")
        problems_bak_before = len(list((self.data_dir / ".bak").glob("problems.*.json")))

        status, body = self.request("POST", "/api/commands/promote-idea", standalone_req)
        self.assertEqual(status, 201)
        self.assertEqual(body["intent"]["problemIds"], [])
        self.assertEqual(body["updatedProblems"], [])
        self.assertEqual(body["missingProblemIds"], [])
        self.assertEqual((self.data_dir / "problems.json").read_text(encoding="utf-8"), problems_before)
        self.assertEqual(len(list((self.data_dir / ".bak").glob("problems.*.json"))), problems_bak_before)

    def test_promote_idea_reopened_problem_and_dangling_id(self) -> None:
        # Promote first idea against prob-sample-1
        req1 = json.loads(
            (ROOT_DIR / "contract-fixtures" / "promote-idea.request.json").read_text(encoding="utf-8")
        )
        s1, res1 = self.request("POST", "/api/commands/promote-idea", req1)
        self.assertEqual(s1, 201)
        prob_ts1 = res1["updatedProblems"][0]["updatedAt"]

        # Re-open prob-sample-1 -> Validated (keeps linkedIntentIds)
        s_reopen, reopened = self.request(
            "PATCH",
            "/api/collection/problems/items/prob-sample-1",
            {"expectedUpdatedAt": prob_ts1, "status": "Validated"},
        )
        self.assertEqual(s_reopen, 200)
        self.assertEqual(reopened["linkedIntentIds"], [res1["intent"]["id"]])

        # Create second idea referencing prob-sample-1 AND a dangling problem ID + duplicate
        _, idea2 = self.request(
            "POST",
            "/api/collection/ideas/items",
            {
                "title": "Role templates preset",
                "problemIds": ["prob-sample-1", "prob-missing-99", "prob-sample-1"],
            },
        )
        s2, res2 = self.request(
            "POST",
            "/api/commands/promote-idea",
            {
                "ideaId": idea2["id"],
                "expectedIdeaUpdatedAt": idea2["updatedAt"],
                "expectedProblemUpdatedAt": {"prob-sample-1": reopened["updatedAt"]},
            },
        )
        self.assertEqual(s2, 201)
        self.assertEqual(res2["missingProblemIds"], ["prob-missing-99"])
        self.assertEqual(
            res2["updatedProblems"][0]["linkedIntentIds"],
            [res1["intent"]["id"], res2["intent"]["id"]],
        )

    def test_promote_idea_conflict_atomicity_and_validation_errors(self) -> None:
        conflict_fixture = json.loads(
            (ROOT_DIR / "contract-fixtures" / "promote-idea.conflict.response.json").read_text(encoding="utf-8")
        )
        intent_before = (self.data_dir / "intent.json").read_text(encoding="utf-8")
        ideas_before = (self.data_dir / "ideas.json").read_text(encoding="utf-8")
        problems_before = (self.data_dir / "problems.json").read_text(encoding="utf-8")

        # Stale problem timestamp -> 409, zero partial writes
        s_prob, b_prob = self.request(
            "POST",
            "/api/commands/promote-idea",
            {
                "ideaId": "idea-sample-1",
                "expectedIdeaUpdatedAt": "2026-12-04T09:00:00.000Z",
                "expectedProblemUpdatedAt": {"prob-sample-1": "1999-01-01T00:00:00.000Z"},
            },
        )
        self.assertEqual(s_prob, 409)
        self.assertEqual(set(b_prob.keys()), set(conflict_fixture.keys()))
        self.assertEqual(b_prob["code"], "CONFLICT")
        self.assertEqual(b_prob["entity"], "problem")
        self.assertEqual(b_prob["id"], "prob-sample-1")
        self.assertEqual((self.data_dir / "intent.json").read_text(encoding="utf-8"), intent_before)
        self.assertEqual((self.data_dir / "ideas.json").read_text(encoding="utf-8"), ideas_before)
        self.assertEqual((self.data_dir / "problems.json").read_text(encoding="utf-8"), problems_before)

        # Stale idea timestamp -> 409, zero partial writes
        s_idea, b_idea = self.request(
            "POST",
            "/api/commands/promote-idea",
            {
                "ideaId": "idea-sample-1",
                "expectedIdeaUpdatedAt": "stale-ts",
                "expectedProblemUpdatedAt": {"prob-sample-1": "2026-12-03T15:05:00.000Z"},
            },
        )
        self.assertEqual(s_idea, 409)
        self.assertEqual(b_idea["entity"], "idea")

        # Duplicate explicit intent.id -> 409
        s_dup_int, b_dup_int = self.request(
            "POST",
            "/api/commands/promote-idea",
            {
                "ideaId": "idea-sample-1",
                "expectedIdeaUpdatedAt": "2026-12-04T09:00:00.000Z",
                "expectedProblemUpdatedAt": {"prob-sample-1": "2026-12-03T15:05:00.000Z"},
                "intent": {"id": "int-sample-1"},
            },
        )
        self.assertEqual(s_dup_int, 409)
        self.assertEqual(b_dup_int["entity"], "intent")

        # Validation 400/404 cases
        self.assertEqual(self.request("POST", "/api/commands/promote-idea", ["not-obj"])[0], 400)
        self.assertEqual(self.request("POST", "/api/commands/promote-idea", {"ideaId": ""})[0], 400)
        self.assertEqual(
            self.request(
                "POST",
                "/api/commands/promote-idea",
                {"ideaId": "idea-sample-1", "expectedIdeaUpdatedAt": 123, "expectedProblemUpdatedAt": {}},
            )[0],
            400,
        )
        self.assertEqual(
            self.request(
                "POST",
                "/api/commands/promote-idea",
                {"ideaId": "idea-sample-1", "expectedIdeaUpdatedAt": "", "expectedProblemUpdatedAt": []},
            )[0],
            400,
        )
        self.assertEqual(
            self.request(
                "POST",
                "/api/commands/promote-idea",
                {
                    "ideaId": "idea-missing",
                    "expectedIdeaUpdatedAt": "",
                    "expectedProblemUpdatedAt": {},
                },
            )[0],
            404,
        )


if __name__ == "__main__":
    unittest.main()
