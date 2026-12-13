# Proposal: Expanding Rich-Text Editing & Simplifying Jira (`v2-token`)

**Status:** Approved Design Proposal (Ready for implementation)  
**Date:** 2026-12-13  

---

## 1. Goal & Existing Pattern

PM Cockpit already has a lightweight, zero-dependency rich-text stack in [`cockpit-app/src/core/richText.js`](../cockpit-app/src/core/richText.js):

- `attachRichTextBehaviors(el)` — enables `Ctrl+B` / `Ctrl+I`, `- ` / `1. ` auto-lists, `Tab` / `Shift+Tab` list indentation, and safe link handling.
- `sanitizeTodoHtml(rawHtml)` — strict allowlist sanitizer (`b`, `strong`, `i`, `em`, `u`, `ul`, `ol`, `li`, `p`, `br`, `div`, `span`, `a`, `img`, etc.) serving as the XSS boundary before rendering or persisting.
- `stripHtml(html)` — extracts plain text for search indexing, character counts, exports, and plain-text fallbacks.

This pattern is currently used in:
- Intent Inspector **Scope** (`#field-scope`)
- **Notes** (`#note-rich-editor`)
- Discovery **Raw Notes** (`#discovery-form-raw`)
- **To-Dos** (inline `contentEditable` items)

This proposal upgrades four additional fields to `contentEditable`, pairs Jira issue descriptions with a `v2-token` Jira Wiki Markup serializer, removes unused `v3-cloud` / `v2-sso` Jira code paths, and documents the fields explicitly kept plain text.

---

## 2. In-Scope Rich-Text Upgrades

### 2.1 Ideas — Rationale / Description (`#idea-detail-desc`)
- **Location:** [`cockpit-app/index.html`](../cockpit-app/index.html#L759-L762), [`cockpit-app/src/planes/ideas.js`](../cockpit-app/src/planes/ideas.js#L55)
- **Current state:** 4-row `<textarea>` stored in `idea.description` and rendered with `escapeHtml(idea.description)` on idea cards ([`ideas.js`](../cockpit-app/src/planes/ideas.js#L463)) and evidence views ([`opportunities.js`](../cockpit-app/src/planes/opportunities.js#L388), [`discovery.js`](../cockpit-app/src/planes/discovery.js#L890)).
- **Rationale:** Holds multi-line product hypotheses, expected impact, and supporting links. Bullet lists, bold emphasis, and clickable links are common when fleshing out candidate bets, and formatted content can carry cleanly into Intent Scope upon promotion.
- **Note on quick-capture:** Keep `#ideas-new-desc` ([`index.html`](../cockpit-app/index.html#L707)) as a lightweight single-line `<input type="text">` for rapid capture; enrich only the detail pane (`#idea-detail-desc`).

### 2.2 Problems & Opportunities — Summary / Framing (`#opp-form-summary`)
- **Location:** [`cockpit-app/index.html`](../cockpit-app/index.html#L1481-L1484), [`cockpit-app/src/planes/opportunities.js`](../cockpit-app/src/planes/opportunities.js#L582)
- **Current state:** 4-row `<textarea>` stored in `item.summary` and rendered with `escapeHtml(item.summary)` on problem/opportunity cards ([`opportunities.js`](../cockpit-app/src/planes/opportunities.js#L262)).
- **Rationale:** Captures *"Who experiences this, how often, and why it matters..."*. Problem framing frequently mixes bullet points (affected personas, frequency, evidence) and links to supporting docs or tickets.

### 2.3 Discovery Interview Backlog — Prep Notes (`#backlog-form-notes`)
- **Location:** [`cockpit-app/index.html`](../cockpit-app/index.html#L1568-L1571), [`cockpit-app/src/planes/discovery.js`](../cockpit-app/src/planes/discovery.js#L975)
- **Current state:** 3-row `<textarea>` stored in `item.notes` and rendered with `escapeHtml(item.notes)` ([`discovery.js`](../cockpit-app/src/planes/discovery.js#L664)). When starting a session from the backlog, `item.notes` is also seeded into Discovery Raw Notes ([`discovery.js`](../cockpit-app/src/planes/discovery.js#L1286-L1287)).
- **Rationale:** Placeholder is *"Questions to ask, context..."*—an interview guide is almost always a bulleted or numbered list of questions plus reference links. Making Prep Notes rich text also preserves list structure when seeding into Discovery Raw Notes (`rawHtml`).

### 2.4 Jira Create Issue — Description (`#jira-create-desc`)
- **Location:** [`cockpit-app/index.html`](../cockpit-app/index.html#L1156-L1159), [`cockpit-app/src/planes/jira.js`](../cockpit-app/src/planes/jira.js#L208), [`cockpit-app/src/integrations/jiraAdapter.default.js`](../cockpit-app/src/integrations/jiraAdapter.default.js#L159-L179)
- **Approach:** Replace `#jira-create-desc` with a `contentEditable` editor using `attachRichTextBehaviors()`, and add a pure HTML → Jira Wiki Markup converter (`htmlToJiraWiki(html)`) for `v2-token` (REST API v2):
  - `<b>` / `<strong>` → `*...*`, `<i>` / `<em>` → `_..._`
  - `<ul>` / `<ol>` / `<li>` (including nested lists) → `* ` / `# ` (`** `, `## `, etc.)
  - `<a href="...">label</a>` → `[label|url]`
  - `<p>` / `<div>` / `<br>` → clean paragraph and line breaks
- **Rationale:** Gives a consistent WYSIWYG editing experience for acceptance criteria (bullet points, numbered steps, links) while targeting only the `v2-token` Jira dialect actually used in production.

### 2.5 Shared Implementation Notes
- **Backward compatibility:** Existing records contain plain text (often with `\n` newlines). When loading into `contentEditable` or rendering cards, plain text without HTML tags should render cleanly (converting `\n` to `<br>`/`<p>` on load, similar to `formatRawNotesToHtml()` in `discovery.js`).
- **Rendering & search:**
  - Card and detail views that currently use `escapeHtml(field)` must switch to `sanitizeTodoHtml(field)` (plus CSS styling for nested `ul`/`ol`/`p` inside cards).
  - Search indexing, plain-text exports (e.g. `ideas.js` clipboard/markdown export), and plain-text fallbacks should use `stripHtml(field)`.
- **Contract impact:** If stored in the existing `description`, `summary`, and `notes` string fields, `PORT_CONTRACT.md` impact is `NONE` (values remain strings). If companion `*Html` fields are introduced instead (like `rawNotes` + `rawHtml` in `discovery`), `PORT_CONTRACT.md` impact would be `ADDITIVE`.

---

## 3. Jira Settings & Dialect Simplification (`v2-token` Only)

Because `v2-token` (Jira Server / Data Center v2 + Bearer PAT) is the active target—and to maintain a **tight codebase** under the **100% line & branch coverage guardrail**—we will remove all unused `v3-cloud` and `v2-sso` paths:

- **UI ([`cockpit-app/index.html`](../cockpit-app/index.html#L1060-L1089)):** Remove `#jira-api-version` (`API Mode` dropdown) and `#jira-email` (`Email (Cloud Basic Auth)`), leaving only Base URL, Project Key, JQL Query, and API Token / PAT.
- **State & Planes ([`state.js`](../cockpit-app/src/core/state.js#L229), [`jira.js`](../cockpit-app/src/planes/jira.js#L42-L101), [`navigation.js`](../cockpit-app/src/ui/navigation.js#L250-L253)):** Drop `jiraEmail` / `jiraApiVersion` DOM bindings and `email` / `apiMode` config fields.
- **Adapter ([`jiraAdapter.default.js`](../cockpit-app/src/integrations/jiraAdapter.default.js#L51-L67), [`L146-L207`](../cockpit-app/src/integrations/jiraAdapter.default.js#L146-L207)):** Remove `v3-cloud` (Basic Auth, `/rest/api/3/...`, ADF comment wrapper) and `v2-sso` (`credentials: "include"`) branches so `buildRequestOptions()`, `fetchIssues()`, `createIssue()`, and `updateIssueStatus()` have a single, clean `v2-token` code path.
- **Contracts & Docs:** Update `docs/work/PORT_CONTRACT.md` and `docs/work/RELEASE_NOTES.md` to retire `ENV.jira.defaultApiMode` (`Contract Impact: BREAKING` if removed from `/api/env`, or `NONE`/`ADDITIVE` if kept as an ignored legacy key).

---

## 4. Explicitly Out of Scope

The following fields were evaluated and intentionally kept as plain text:

1. **Discovery Entry Modal — Plain-English Summary (`#discovery-form-summary`)** — [`index.html`](../cockpit-app/index.html#L1398-L1401): Directly below it, Discovery **Raw Notes** (`#discovery-form-raw`) already provides a full rich-text editor; keeping the summary plain text preserves a clear distinction between executive takeaways and detailed notes.
2. **Jira Update Epic Status Modal — Status Note (`#jira-epic-comment`)** — [`index.html`](../cockpit-app/index.html#L1196-L1199): Intended for brief 1–2 sentence status-change comments.
3. **Intent Inspector & Roadmap Add — Business Value (`#field-why` and `#rm-add-why`)** — [`index.html`](../cockpit-app/index.html#L257-L264), [`index.html`](../cockpit-app/index.html#L385-L388): `#field-why` has an explicit 100–125 character target (`#field-why-count`) to fit cleanly on Roadmap cards; rich formatting would hurt card density and legibility.
