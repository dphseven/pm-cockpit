# Shared HTTP Contract Fixtures (`v2.1.0`)

Canonical request/response JSON fixtures for `POST /api/commands/promote-idea`, shared across frontend contract validators (`tests/unit/contracts.test.mjs`) and backend reference server tests (`tests/python/test_dev_server_v2.py`).

- `promote-idea.request.json` — Standard promotion of an Idea linked to one or more Problems.
- `promote-idea.standalone.request.json` — Standalone promotion of an Idea with `0` linked Problems (`expectedProblemUpdatedAt: {}`).
- `promote-idea.response.json` — Expected `201 Created` response shape (`intent`, `idea`, `updatedProblems`, `missingProblemIds`).
- `promote-idea.conflict.response.json` — Expected `409 Conflict` response shape when a linked Problem or Idea has a stale `updatedAt` timestamp.
