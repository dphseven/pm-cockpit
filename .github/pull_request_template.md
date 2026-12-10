## Summary
<!-- Concise description of changes -->

## Edge-Case Matrix
| Edge Case | Coverage / Behavior |
| :--- | :--- |
| `null` / `undefined` / empty inputs | |
| Stale `expectedUpdatedAt` (`409 Conflict`) | |
| Network / timeout / `OFFLINE_READONLY` | |

## Verification Checklist
- [ ] `npm run typecheck` (`tsc --noEmit`) passed
- [ ] `npm run test:coverage` (100% core lines & branches) passed
- [ ] `npm run test:python` passed
- [ ] `npm test` (Playwright E2E) passed
- [ ] `docs/work/PORT_CONTRACT.md` & `docs/work/RELEASE_NOTES.md` updated (if contract/UI changed)
- [ ] Compliance/sanitization check (`tests/unit/compliance.test.mjs`) passed
