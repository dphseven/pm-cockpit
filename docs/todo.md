# TODOs



### Architectural Guardrail
> **Instant Local-First & Schema-Safe JSON:** `pm-cockpit` must remain 100% instant in the browser with zero runtime dependency on slow CLI agents. All modules persist to human-readable JSON exposed via `window.CockpitEnv` with safe default fallbacks (`|| []`) so upstream `.zip` updates never break local work data.

---

### Theme-Aware Value Clarity — `@p0`
- [ ] **Theme-Conditional Intent Value Card:** Display the four-anchor Golden Thread (`Target Customer → Core Problem → Proposed Solution → Revenue / Business Impact`) on customer-value themes (e.g. Authoring) while suppressing those fields on foundational/internal themes (e.g. Platform) so every intent shows only relevant context
- [ ] **Read-Only Discovery Insights Viewer & Linking:** Passive tab rendering `discovery-feed.json` (compiled asynchronously by your team brain skill) with one-click linking to attach customer quotes and problem statements directly to customer-facing intents

### Lightweight Alignment Memory — `@p1`
- [ ] **Intent "Next Blocker" & Inline Decision Log:** One active blocker slot (`Who + Needed Artifact`) and a running timestamped decision note directly inside each intent card so context lives with the work instead of buried in docs
- [ ] **One-Click Intent Context Packer:** Copies an intent's relevant framing (theme context, problem/solution/impact anchors, linked discovery quotes, active blocker, and decision notes) as clean Markdown for fast ad-hoc brainstorming in Work Gemini

