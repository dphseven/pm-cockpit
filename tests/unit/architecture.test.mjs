import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const SRC_ROOT = path.resolve(import.meta.dirname, "../../cockpit-app/src");

function collectJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJsFiles(full));
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

function extractImportTargets(filePath) {
  const src = fs.readFileSync(filePath, "utf8");
  const targets = [];
  const re = /(?:import|export)\s+[^'"]*?\s+from\s+["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const resolved = path.resolve(path.dirname(filePath), m[1]);
    targets.push(path.relative(SRC_ROOT, resolved).replace(/\\/g, "/"));
  }
  return targets;
}

describe("architecture boundaries (AGENTS.md)", () => {
  const files = collectJsFiles(SRC_ROOT);

  it("src/core/ never imports from integrations/, ui/, or planes/", () => {
    const coreFiles = files.filter((f) => path.relative(SRC_ROOT, f).replace(/\\/g, "/").startsWith("core/"));
    for (const f of coreFiles) {
      for (const target of extractImportTargets(f)) {
        assert.equal(
          /^(integrations|ui|planes)\//.test(target),
          false,
          `${path.relative(SRC_ROOT, f)} must not import ${target}`
        );
      }
    }
  });

  it("src/integrations/ never imports from ui/ or planes/", () => {
    const intFiles = files.filter((f) => path.relative(SRC_ROOT, f).replace(/\\/g, "/").startsWith("integrations/"));
    for (const f of intFiles) {
      for (const target of extractImportTargets(f)) {
        assert.equal(
          /^(ui|planes)\//.test(target),
          false,
          `${path.relative(SRC_ROOT, f)} must not import ${target}`
        );
      }
    }
  });

  it("src/ui/ never imports from planes/", () => {
    const uiFiles = files.filter((f) => path.relative(SRC_ROOT, f).replace(/\\/g, "/").startsWith("ui/"));
    for (const f of uiFiles) {
      for (const target of extractImportTargets(f)) {
        assert.equal(
          /^planes\//.test(target),
          false,
          `${path.relative(SRC_ROOT, f)} must not import ${target}`
        );
      }
    }
  });

  it("planes/ and ui/ never call fetch() directly", () => {
    const restricted = files.filter((f) => {
      const rel = path.relative(SRC_ROOT, f).replace(/\\/g, "/");
      return rel.startsWith("planes/") || rel.startsWith("ui/");
    });
    for (const f of restricted) {
      const src = fs.readFileSync(f, "utf8");
      assert.equal(
        /\bfetch\s*\(/.test(src),
        false,
        `${path.relative(SRC_ROOT, f)} must not call fetch() directly; use commandClient or jiraAdapter`
      );
    }
  });

  it("planes/ and ui/ never read or write domain localStorage keys", () => {
    const restricted = files.filter((f) => {
      const rel = path.relative(SRC_ROOT, f).replace(/\\/g, "/");
      return rel.startsWith("planes/") || rel.startsWith("ui/");
    });
    const bannedKeys = [
      "pm_cockpit_intent_v1",
      "pm_cockpit_todos_v1",
      "pm_cockpit_notes_v1",
      "pm_cockpit_discovery_v1",
      "pm_cockpit_problems_v1",
      "pm_cockpit_ideas_v1",
      "pm_cockpit_jira_v1",
      "pm_cockpit_profile_v1",
      "pm_cockpit_prefs_v1",
      "pm_cockpit_folder_expected",
    ];
    for (const f of restricted) {
      const src = fs.readFileSync(f, "utf8");
      for (const key of bannedKeys) {
        assert.equal(
          src.includes(key),
          false,
          `${path.relative(SRC_ROOT, f)} must not reference domain localStorage key "${key}"`
        );
      }
    }
  });
});
