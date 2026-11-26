/* PM Cockpit — Pure HTML/JS/CSS Operating Plane (No build step required) */

(function () {
  const STORAGE_KEY = "pm_cockpit_intent_v1";
  const THEME_KEY = "pm_cockpit_theme";

  const SAMPLE_DATA = {
    operatingFocus: "Ship Q4 Self-Serve Billing v2 & unblock platform security sign-off",
    intents: [
      {
        id: "int-1",
        title: "Unblock Billing API v2 Security & Legal Sign-off",
        start: "Nov",
        end: "Q4",
        status: "blocked",
        team: "Billing Core",
        engLead: "Alex Chen",
        why: "Needed before enterprise beta customers can migrate off legacy invoicing.",
        waitingOn: "@security-arch to confirm token retention policy in #sec-reviews",
        docs: [
          { id: "doc-1", name: "Billing v2 Security RFC", url: "https://docs.google.com" },
          { id: "doc-2", name: "Data Retention One-Pager", url: "https://docs.google.com" },
        ],
        updatedAt: new Date().toISOString(),
      },
      {
        id: "int-2",
        title: "Finalize Q4 Platform Reliability Narrative for VP Review",
        start: "Nov 26",
        end: "Q4",
        status: "at-risk",
        team: "Platform SRE",
        engLead: "Maya Patel",
        why: "Aligns 3 backend teams on shared latency SLOs before Friday's product review.",
        waitingOn: "@eng-leads to drop p99 baseline numbers in the Slides deck",
        docs: [
          { id: "doc-3", name: "Q4 Reliability Review Slides", url: "https://slides.google.com" },
        ],
        updatedAt: new Date().toISOString(),
      },
      {
        id: "int-3",
        title: "Self-Serve Workspace Provisioning (Zero-Touch Onboarding)",
        start: "Q4",
        end: "Q4",
        status: "on-track",
        team: "Growth Pod",
        engLead: "Jordan Lee",
        why: "Cuts enterprise pilot setup from 5 days of TAM time to < 10 minutes.",
        waitingOn: "Design review of empty-state Lucid flow on Wednesday",
        docs: [
          { id: "doc-4", name: "Onboarding Flow (Lucid)", url: "https://lucid.app" },
        ],
        updatedAt: new Date().toISOString(),
      },
      {
        id: "int-4",
        title: "Prep 1:1 talking points on Q1 headcount trade-offs",
        start: "Q4",
        end: "Q1",
        status: "on-track",
        team: "Core Product",
        engLead: "",
        why: "Make sure PM + Eng priorities match before finance locks budgets.",
        waitingOn: "",
        docs: [],
        updatedAt: new Date().toISOString(),
      },
    ],
  };

  let state = loadState();
  let ui = {
    activeView: "intent",
    horizonFilter: "all",
    statusFilter: "all",
    searchQuery: "",
    selectedId: state.intents[0] ? state.intents[0].id : null,
    draftDocs: [],
    dirHandle: null,
  };

  // DOM Elements
  const els = {
    todayDate: document.getElementById("today-date"),
    navItems: document.querySelectorAll(".nav-item"),
    viewSections: document.querySelectorAll(".view-section"),
    viewTitle: document.getElementById("view-title"),
    navIntentCount: document.getElementById("nav-intent-count"),
    focusInput: document.getElementById("operating-focus-input"),
    searchInput: document.getElementById("intent-search"),
    horizonBtns: document.querySelectorAll("#horizon-filters .seg-btn"),
    statusBtns: document.querySelectorAll("#status-filters .pill"),
    intentList: document.getElementById("intent-list"),
    inspectorEmpty: document.getElementById("inspector-empty"),
    inspectorForm: document.getElementById("inspector-form"),
    inspectorModeLabel: document.getElementById("inspector-mode-label"),
    fieldId: document.getElementById("field-id"),
    fieldTitle: document.getElementById("field-title"),
    fieldStart: document.getElementById("field-start"),
    fieldEnd: document.getElementById("field-end"),
    fieldStatus: document.getElementById("field-status"),
    fieldTeam: document.getElementById("field-team"),
    fieldEngLead: document.getElementById("field-eng-lead"),
    fieldWhy: document.getElementById("field-why"),
    fieldWaiting: document.getElementById("field-waiting"),
    fieldDocsList: document.getElementById("field-docs-list"),
    btnSaveIntent: document.getElementById("btn-save-intent"),
    saveFeedback: document.getElementById("save-feedback"),
    storageModeLabel: document.getElementById("storage-mode-label"),
    storageHint: document.getElementById("storage-hint"),
    fileImportInput: document.getElementById("file-import-input"),
    jsonModal: document.getElementById("json-modal"),
    rawJsonTextarea: document.getElementById("raw-json-textarea"),
    rawJsonError: document.getElementById("raw-json-error"),
    cmdModal: document.getElementById("cmd-modal"),
    cmdInput: document.getElementById("cmd-input"),
    cmdList: document.getElementById("cmd-list"),
  };

  init();

  function init() {
    applySavedTheme();
    renderDate();
    renderQuarterFilters();
    bindEvents();
    render();
    document.documentElement.classList.add("is-ready");
  }

  function getRollingQuarters() {
    const currentQ = Math.floor(new Date().getMonth() / 3);
    return [0, 1, 2, 3].map((offset) => ((currentQ + offset) % 4) + 1);
  }

  function renderQuarterFilters() {
    const container = document.getElementById("horizon-filters");
    if (!container) return;
    const quarters = getRollingQuarters();
    container.innerHTML = `<button class="seg-btn active" data-horizon="all">All</button>` +
      quarters.map((q) => `<button class="seg-btn" data-horizon="q${q}">Q${q}</button>`).join("");
    els.horizonBtns = container.querySelectorAll(".seg-btn");
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.intents)) {
          return {
            operatingFocus: parsed.operatingFocus || "",
            intents: parsed.intents,
          };
        }
      }
    } catch (err) {
      console.warn("Could not parse localStorage state, using sample data.", err);
    }
    return structuredClone(SAMPLE_DATA);
  }

  async function persistState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state, null, 2));
    if (ui.dirHandle) {
      try {
        const fileHandle = await ui.dirHandle.getFileHandle("intent.json", { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(JSON.stringify(state, null, 2));
        await writable.close();
      } catch (err) {
        console.warn("Folder sync write failed:", err);
      }
    }
  }

  function renderDate() {
    const now = new Date();
    els.todayDate.textContent = now.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }

  function bindEvents() {
    // Navigation
    els.navItems.forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // Operating focus
    els.focusInput.addEventListener("input", () => {
      state.operatingFocus = els.focusInput.value;
      persistState();
    });

    // Filters & Search
    els.searchInput.addEventListener("input", () => {
      ui.searchQuery = els.searchInput.value.trim().toLowerCase();
      renderIntentList();
    });

    els.horizonBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.horizonFilter = btn.dataset.horizon;
        els.horizonBtns.forEach((b) => b.classList.toggle("active", b === btn));
        renderIntentList();
      });
    });

    els.statusBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.statusFilter = btn.dataset.status;
        els.statusBtns.forEach((b) => b.classList.toggle("active", b === btn));
        renderIntentList();
      });
    });

    // Inspector & CRUD
    document.getElementById("btn-new-intent").addEventListener("click", startNewIntent);
    document.getElementById("btn-add-doc").addEventListener("click", addDraftDoc);
    document.getElementById("btn-close-inspector").addEventListener("click", () => {
      ui.selectedId = null;
      render();
    });
    document.getElementById("btn-delete-intent").addEventListener("click", deleteSelectedIntent);
    document.getElementById("btn-seed-sample").addEventListener("click", () => {
      state = structuredClone(SAMPLE_DATA);
      ui.selectedId = state.intents[0].id;
      persistState();
      render();
    });

    els.inspectorForm.addEventListener("input", updateSaveButtonState);
    els.inspectorForm.addEventListener("change", updateSaveButtonState);
    els.inspectorForm.addEventListener("submit", (e) => {
      e.preventDefault();
      saveInspectorForm();
    });

    // JSON Modal & Folder Sync
    document.getElementById("btn-close-json-modal").addEventListener("click", () => els.jsonModal.classList.add("hidden"));
    document.getElementById("btn-copy-raw-json").addEventListener("click", () => {
      navigator.clipboard?.writeText(els.rawJsonTextarea.value);
    });
    document.getElementById("btn-apply-raw-json").addEventListener("click", applyRawJson);

    document.getElementById("btn-connect-folder").addEventListener("click", connectLocalFolder);

    // Theme & Command Palette
    document.getElementById("btn-theme-toggle").addEventListener("click", toggleTheme);
    document.getElementById("btn-cmd-palette").addEventListener("click", openCmdPalette);

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCmdPalette();
      } else if (e.key === "Escape") {
        els.jsonModal.classList.add("hidden");
        els.cmdModal.classList.add("hidden");
      }
    });

    els.cmdModal.addEventListener("click", (e) => {
      if (e.target === els.cmdModal) els.cmdModal.classList.add("hidden");
    });
    els.jsonModal.addEventListener("click", (e) => {
      if (e.target === els.jsonModal) els.jsonModal.classList.add("hidden");
    });
    els.cmdInput.addEventListener("input", renderCmdList);
  }

  function switchView(viewName) {
    ui.activeView = viewName;
    els.navItems.forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
    els.viewSections.forEach((s) => s.classList.toggle("active", s.id === `view-${viewName}`));
    const labels = { intent: "Intent", todos: "To-Dos", notes: "Notes" };
    els.viewTitle.textContent = labels[viewName] || "Cockpit";
  }

  function render() {
    els.focusInput.value = state.operatingFocus || "";
    els.navIntentCount.textContent = state.intents.filter((i) => i.status !== "done").length;
    renderIntentList();
    renderInspector();
  }

  function getFilteredIntents() {
    return state.intents.filter((item) => {
      if (ui.horizonFilter !== "all") {
        const spanText = [item.start, item.end, item.horizon].filter(Boolean).join(" ").toLowerCase();
        if (!spanText.includes(ui.horizonFilter)) return false;
      }
      if (ui.statusFilter !== "all" && item.status !== ui.statusFilter) return false;
      if (ui.searchQuery) {
        const hay = [
          item.title,
          item.team,
          item.engLead,
          item.why,
          item.waitingOn,
          ...(item.docs || []).map((d) => d.name),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(ui.searchQuery)) return false;
      }
      return true;
    }).sort((a, b) => {
      return compareSpanValues(a.start, b.start) || compareSpanValues(a.end, b.end);
    });
  }

  function compareSpanValues(aRaw, bRaw) {
    const a = (aRaw || "").trim();
    const b = (bRaw || "").trim();
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;

    const aTs = parseSpanTimestamp(a);
    const bTs = parseSpanTimestamp(b);
    if (aTs !== null && bTs !== null && aTs !== bTs) {
      return aTs - bTs;
    }
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  }

  function parseSpanTimestamp(val) {
    const currentYear = new Date().getFullYear();

    // Quarter: e.g. "Q4", "Q1 2027", "2026 Q4"
    const qMatch = val.match(/\bQ([1-4])\b/i);
    if (qMatch) {
      const yMatch = val.match(/\b(20\d{2})\b/);
      const year = yMatch ? Number(yMatch[1]) : currentYear;
      const month = (Number(qMatch[1]) - 1) * 3;
      return new Date(year, month, 1).getTime();
    }

    // Month name (with optional day & year): e.g. "Nov", "Nov 26", "Dec 20, 2026"
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mMatch = val.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+(\d{1,2}))?(?:[,\s]+(20\d{2}))?\b/i);
    if (mMatch) {
      const monthIdx = months.indexOf(mMatch[1].toLowerCase());
      const day = mMatch[2] ? Number(mMatch[2]) : 1;
      const year = mMatch[3] ? Number(mMatch[3]) : currentYear;
      return new Date(year, monthIdx, day).getTime();
    }

    // Numeric dates: YYYY-MM-DD or MM/DD(/YYYY)
    const isoMatch = val.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (isoMatch) {
      return new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3])).getTime();
    }
    const slashMatch = val.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
    if (slashMatch) {
      let year = slashMatch[3] ? Number(slashMatch[3]) : currentYear;
      if (year < 100) year += 2000;
      return new Date(year, Number(slashMatch[1]) - 1, Number(slashMatch[2])).getTime();
    }

    return null;
  }

  function renderIntentList() {
    const items = getFilteredIntents();
    if (!items.length) {
      els.intentList.innerHTML = `
        <div class="placeholder-panel">
          <p class="muted">No intents match the current filter.</p>
        </div>
      `;
      return;
    }

    els.intentList.innerHTML = "";
    items.forEach((item) => {
      const card = document.createElement("article");
      card.className = "intent-card" +
        (item.id === ui.selectedId ? " selected" : "") +
        (item.status === "done" ? " is-done" : "");

      const waitingHtml = item.waitingOn
        ? `<span class="waiting-on">→ ${escapeHtml(item.waitingOn)}</span>`
        : `<span class="muted">No next action</span>`;

      const spanLabel = formatSpan(item);

      card.innerHTML = `
        <div class="card-top">
          <h3 class="card-title">${escapeHtml(item.title)}</h3>
          <div class="card-badges">
            ${spanLabel ? `<span class="badge badge-horizon">${escapeHtml(spanLabel)}</span>` : ""}
            <span class="badge badge-${escapeHtml(item.status)}">${escapeHtml(formatStatus(item.status))}</span>
          </div>
        </div>
        ${item.why ? `<p class="card-why">${escapeHtml(item.why)}</p>` : ""}
        <div class="card-meta">
          <div>${waitingHtml}</div>
        </div>
      `;

      card.addEventListener("click", () => {
        ui.selectedId = item.id;
        renderIntentList();
        renderInspector();
      });

      els.intentList.appendChild(card);
    });
  }

  function renderInspector() {
    const item = state.intents.find((i) => i.id === ui.selectedId);
    if (!item) {
      els.inspectorEmpty.classList.remove("hidden");
      els.inspectorForm.classList.add("hidden");
      return;
    }

    els.inspectorEmpty.classList.add("hidden");
    els.inspectorForm.classList.remove("hidden");
    els.inspectorModeLabel.textContent = "EDIT INTENT";
    els.fieldId.value = item.id;
    els.fieldTitle.value = item.title || "";
    els.fieldStart.value = item.start || "";
    els.fieldEnd.value = item.end || "";
    els.fieldStatus.value = item.status || "on-track";
    els.fieldTeam.value = item.team || "";
    els.fieldEngLead.value = item.engLead || "";
    els.fieldWhy.value = item.why || "";
    els.fieldWaiting.value = item.waitingOn || "";
    ui.draftDocs = (item.docs || []).map((d, idx) => ({
      id: d.id || `doc-${idx}-${Date.now().toString(36)}`,
      name: d.name || "",
      url: d.url || "",
      editing: false,
    }));
    renderInspectorDocs();
    updateSaveButtonState();
    els.saveFeedback.textContent = "";
  }

  function normalizeDocsForSave(docs) {
    return (docs || [])
      .map((d) => ({
        id: d.id,
        name: (d.name || "").trim(),
        url: (d.url || "").trim(),
      }))
      .filter((d) => d.name || d.url);
  }

  function isInspectorDirty() {
    const item = state.intents.find((i) => i.id === ui.selectedId);
    if (!item) return false;

    if (els.fieldTitle.value.trim() !== (item.title || "")) return true;
    if (els.fieldStart.value.trim() !== (item.start || "")) return true;
    if (els.fieldEnd.value.trim() !== (item.end || "")) return true;
    if (els.fieldStatus.value !== (item.status || "on-track")) return true;
    if (els.fieldTeam.value.trim() !== (item.team || "")) return true;
    if (els.fieldEngLead.value.trim() !== (item.engLead || "")) return true;
    if (els.fieldWhy.value.trim() !== (item.why || "")) return true;
    if (els.fieldWaiting.value.trim() !== (item.waitingOn || "")) return true;

    const currentDocs = normalizeDocsForSave(ui.draftDocs);
    const savedDocs = normalizeDocsForSave(item.docs);
    return JSON.stringify(currentDocs) !== JSON.stringify(savedDocs);
  }

  function updateSaveButtonState() {
    if (!els.btnSaveIntent) return;
    els.btnSaveIntent.disabled = !isInspectorDirty();
  }

  function renderInspectorDocs(focusIndex = -1) {
    if (!ui.draftDocs.length) {
      els.fieldDocsList.innerHTML = `<div class="docs-empty">No docs linked yet.</div>`;
      return;
    }

    els.fieldDocsList.innerHTML = "";
    ui.draftDocs.forEach((doc, index) => {
      const row = document.createElement("div");

      if (!doc.editing) {
        row.className = "doc-row doc-row-view";
        const label = doc.name.trim() || doc.url.trim() || "Untitled Doc";
        const safeUrl = isSafeUrl(doc.url.trim()) ? doc.url.trim() : "";

        if (safeUrl) {
          const link = document.createElement("a");
          link.className = "doc-link";
          link.href = safeUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = label;
          link.title = safeUrl;
          row.appendChild(link);
        } else {
          const span = document.createElement("span");
          span.className = "doc-link-text";
          span.textContent = label;
          row.appendChild(span);
        }

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "btn btn-xs btn-ghost";
        editBtn.textContent = "Edit";
        editBtn.addEventListener("click", () => {
          doc.editing = true;
          renderInspectorDocs(index);
        });

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "btn btn-xs btn-danger-ghost";
        removeBtn.textContent = "✕";
        removeBtn.title = "Remove doc";
        removeBtn.addEventListener("click", () => {
          ui.draftDocs.splice(index, 1);
          renderInspectorDocs();
          updateSaveButtonState();
        });

        row.appendChild(editBtn);
        row.appendChild(removeBtn);
        els.fieldDocsList.appendChild(row);
        return;
      }

      row.className = "doc-row";

      const inputs = document.createElement("div");
      inputs.className = "doc-inputs";

      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.placeholder = "Display name (e.g. Google)";
      nameInput.value = doc.name;
      nameInput.addEventListener("input", () => {
        doc.name = nameInput.value;
      });

      const urlInput = document.createElement("input");
      urlInput.type = "url";
      urlInput.placeholder = "https://...";
      urlInput.value = doc.url;
      urlInput.addEventListener("input", () => {
        doc.url = urlInput.value;
      });

      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "btn btn-xs btn-secondary";
      doneBtn.textContent = "Done";
      doneBtn.addEventListener("click", () => {
        if (!doc.name.trim() && !doc.url.trim()) {
          ui.draftDocs.splice(index, 1);
        } else {
          doc.editing = false;
        }
        renderInspectorDocs();
        updateSaveButtonState();
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn btn-xs btn-danger-ghost";
      removeBtn.textContent = "✕";
      removeBtn.title = "Remove doc";
      removeBtn.addEventListener("click", () => {
        ui.draftDocs.splice(index, 1);
        renderInspectorDocs();
        updateSaveButtonState();
      });

      inputs.appendChild(nameInput);
      inputs.appendChild(urlInput);
      row.appendChild(inputs);
      row.appendChild(doneBtn);
      row.appendChild(removeBtn);
      els.fieldDocsList.appendChild(row);

      if (index === focusIndex) {
        nameInput.focus();
      }
    });
  }

  function addDraftDoc() {
    ui.draftDocs.push({
      id: "doc-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: "",
      url: "",
      editing: true,
    });
    renderInspectorDocs(ui.draftDocs.length - 1);
  }

  function isSafeUrl(url) {
    return /^https?:\/\//i.test(url);
  }

  function startNewIntent() {
    const defaultSpan = ui.horizonFilter === "all" ? "" : ui.horizonFilter.toUpperCase();
    const newItem = {
      id: "int-" + Date.now().toString(36),
      title: "New PM Intent",
      start: defaultSpan,
      end: defaultSpan,
      status: "on-track",
      team: "",
      engLead: "",
      why: "",
      waitingOn: "",
      docs: [],
      updatedAt: new Date().toISOString(),
    };
    state.intents.unshift(newItem);
    ui.selectedId = newItem.id;
    persistState();
    render();
    els.fieldTitle.focus();
    els.fieldTitle.select();
  }

  function saveInspectorForm() {
    const id = els.fieldId.value;
    const item = state.intents.find((i) => i.id === id);
    if (!item) return;

    item.title = els.fieldTitle.value.trim() || "Untitled Intent";
    item.start = els.fieldStart.value.trim();
    item.end = els.fieldEnd.value.trim();
    item.status = els.fieldStatus.value;
    item.team = els.fieldTeam.value.trim();
    item.engLead = els.fieldEngLead.value.trim();
    item.why = els.fieldWhy.value.trim();
    item.waitingOn = els.fieldWaiting.value.trim();
    item.docs = ui.draftDocs
      .map((d) => ({
        id: d.id,
        name: d.name.trim(),
        url: d.url.trim(),
      }))
      .filter((d) => d.name || d.url);
    delete item.targetDate;
    delete item.horizon;
    delete item.stakeholders;
    item.updatedAt = new Date().toISOString();

    persistState();
    render();
    els.saveFeedback.textContent = "Saved ✓";
    setTimeout(() => {
      els.saveFeedback.textContent = "";
    }, 1800);
  }

  function deleteSelectedIntent() {
    if (!ui.selectedId) return;
    state.intents = state.intents.filter((i) => i.id !== ui.selectedId);
    ui.selectedId = state.intents[0] ? state.intents[0].id : null;
    persistState();
    render();
  }

  function exportJsonFile() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "intent.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleFileImport(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = normalizeImportedJson(JSON.parse(reader.result));
        state = parsed;
        ui.selectedId = state.intents[0] ? state.intents[0].id : null;
        persistState();
        render();
      } catch (err) {
        alert("Could not parse JSON file: " + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  // Accepts either { operatingFocus, intents: [...] } OR a plain array of intents [...]
  function normalizeImportedJson(parsed) {
    if (Array.isArray(parsed)) {
      return {
        operatingFocus: state.operatingFocus || "",
        intents: parsed.map((item, idx) => ({
          id: item.id || `int-${idx}-${Date.now().toString(36)}`,
          title: item.title || item.name || "Untitled Intent",
          start: item.start || "",
          end: item.end || "",
          status: item.status || "on-track",
          team: item.team || "",
          engLead: item.engLead || "",
          why: item.why || item.description || "",
          waitingOn: item.waitingOn || "",
          docs: Array.isArray(item.docs)
            ? item.docs.map((d, dIdx) => ({
                id: d.id || `doc-${idx}-${dIdx}-${Date.now().toString(36)}`,
                name: d.name || "",
                url: d.url || "",
              }))
            : [],
          updatedAt: item.updatedAt || new Date().toISOString(),
        })),
      };
    }
    if (parsed && Array.isArray(parsed.intents)) {
      return {
        operatingFocus: parsed.operatingFocus || "",
        intents: parsed.intents,
      };
    }
    throw new Error("Expected an array or an object with an 'intents' array.");
  }

  function openRawJsonModal() {
    els.rawJsonError.textContent = "";
    els.rawJsonTextarea.value = JSON.stringify(state, null, 2);
    els.jsonModal.classList.remove("hidden");
  }

  function applyRawJson() {
    try {
      const parsed = normalizeImportedJson(JSON.parse(els.rawJsonTextarea.value));
      state = parsed;
      ui.selectedId = state.intents[0] ? state.intents[0].id : null;
      persistState();
      render();
      els.jsonModal.classList.add("hidden");
    } catch (err) {
      els.rawJsonError.textContent = err.message;
    }
  }

  async function connectLocalFolder() {
    if (!window.showDirectoryPicker) {
      alert(
        "Folder sync requires Chromium's File System Access API (and usually http://localhost or https://). " +
        "On file://, use Import JSON / Export JSON or Raw {}."
      );
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite" });
      ui.dirHandle = handle;
      const btn = document.getElementById("btn-connect-folder");
      if (btn) {
        btn.textContent = `Folder: ${handle.name} ✓`;
      }

      try {
        const fileHandle = await handle.getFileHandle("intent.json");
        const file = await fileHandle.getFile();
        const text = await file.text();
        if (text.trim()) {
          state = normalizeImportedJson(JSON.parse(text));
          ui.selectedId = state.intents[0] ? state.intents[0].id : null;
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state, null, 2));
          render();
        }
      } catch {
        // intent.json doesn't exist yet in that folder — write current state
        await persistState();
      }
    } catch (err) {
      if (err.name !== "AbortError") {
        alert("Folder sync error: " + err.message);
      }
    }
  }

  // Command Palette
  const COMMANDS = [
    { label: "New Intent", shortcut: "Create", action: () => startNewIntent() },
    ...getRollingQuarters().map((q) => ({
      label: `Filter: Q${q}`,
      shortcut: "Horizon",
      action: () => clickHorizon(`q${q}`),
    })),
    { label: "Filter: All Horizons", shortcut: "Horizon", action: () => clickHorizon("all") },
    { label: "Export intent.json", shortcut: "JSON", action: () => exportJsonFile() },
    { label: "View / Edit Raw JSON", shortcut: "JSON", action: () => openRawJsonModal() },
    { label: "Toggle Dark / Light Theme", shortcut: "UI", action: () => toggleTheme() },
  ];

  function clickHorizon(h) {
    const btn = document.querySelector(`#horizon-filters .seg-btn[data-horizon="${h}"]`);
    if (btn) btn.click();
  }

  function openCmdPalette() {
    els.cmdModal.classList.remove("hidden");
    els.cmdInput.value = "";
    renderCmdList();
    els.cmdInput.focus();
  }

  function renderCmdList() {
    const q = els.cmdInput.value.trim().toLowerCase();
    const matches = COMMANDS.filter((c) => c.label.toLowerCase().includes(q));
    els.cmdList.innerHTML = "";
    matches.forEach((cmd) => {
      const li = document.createElement("li");
      li.className = "cmd-item";
      li.innerHTML = `<span>${escapeHtml(cmd.label)}</span><span class="cmd-shortcut">${escapeHtml(cmd.shortcut)}</span>`;
      li.addEventListener("click", () => {
        els.cmdModal.classList.add("hidden");
        cmd.action();
      });
      els.cmdList.appendChild(li);
    });
  }

  // Theme
  function applySavedTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "dark";
    document.documentElement.setAttribute("data-theme", saved);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
  }

  // Helpers
  function formatSpan(item) {
    if (item.start && item.end) {
      return item.start === item.end ? item.start : `${item.start} → ${item.end}`;
    }
    if (item.start || item.end) return item.start || item.end;
    if (item.horizon) return item.horizon.toUpperCase();
    return "";
  }

  function formatStatus(s) {
    return {
      "on-track": "On Track",
      "at-risk": "At Risk",
      blocked: "Blocked",
      paused: "Paused",
      done: "Done",
    }[s] || s;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
})();
