## Summary
<!-- Concise description of the change and why it is needed. -->

## Contract Impact
- [ ] `NONE` (no `PORT_CONTRACT.md` / `server.py` changes)
- [ ] `ADDITIVE` (`PORT_CONTRACT.md` & `RELEASE_NOTES.md` updated)
- [ ] `BREAKING` (`PORT_CONTRACT.md` & `RELEASE_NOTES.md` updated with `server.py` checklist)

## Edge-Case Matrix
| Edge Case | Expected Behavior | Covered by Test |
| :--- | :--- | :--- |
| `null` / `undefined` / empty input | | |
| Stale `expectedUpdatedAt` (`409 Conflict`) | | |
| Network failure / `OFFLINE_READONLY` | | |
| Malformed JSON / partial `GET` payload | | |

## Verification Checklist
- [ ] `npm run typecheck` passes (`tsc --noEmit`)
- [ ] `npm run test:unit` passes (and `npm run test:coverage` for `src/core/` changes)
- [ ] `npm run test:e2e` passes
- [ ] Sanitization check (`tests/unit/compliance.test.mjs`) passes — no work terms, internal URLs, or local paths
