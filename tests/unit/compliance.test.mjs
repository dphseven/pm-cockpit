import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const SCAN_ROOTS = [
  "cockpit-app",
  "docs",
  "tests",
  "PORT_CONTRACT.md",
  "RELEASE_NOTES.md",
  "AGENTS.md",
  "README.md",
];
const TEXT_EXTS = new Set([".js", ".mjs", ".html", ".css", ".json", ".md", ".py", ".yml", ".yaml"]);

const BANNED_PATTERNS = [
  { name: "Windows user path", re: /C:\\Users\\[A-Za-z0-9._-]+/i },
  { name: "macOS user path", re: /\/Users\/[A-Za-z0-9._-]+\// },
  { name: "Hardcoded Jira/Bearer token", re: /(?:Bearer\s+[A-Za-z0-9._-]{20,}|ATATT3x[A-Za-z0-9_-]{10,})/ },
  { name: "Private key header", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

function collectFiles(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  if (!fs.existsSync(fullPath)) return [];
  const stat = fs.statSync(fullPath);
  if (stat.isFile()) return [fullPath];
  const out = [];
  for (const entry of fs.readdirSync(fullPath, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "__pycache__") continue;
    const childRel = path.join(relPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(childRel));
    } else if (TEXT_EXTS.has(path.extname(entry.name).toLowerCase())) {
      out.push(path.join(REPO_ROOT, childRel));
    }
  }
  return out;
}

describe("repo sanitization & compliance lint", () => {
  const files = SCAN_ROOTS.flatMap(collectFiles).filter(
    (f) => path.resolve(f) !== path.resolve(import.meta.filename)
  );

  it("contains no local machine paths, private keys, or hardcoded tokens", () => {
    const violations = [];
    for (const filePath of files) {
      const content = fs.readFileSync(filePath, "utf8");
      const rel = path.relative(REPO_ROOT, filePath).replace(/\\/g, "/");
      for (const { name, re } of BANNED_PATTERNS) {
        if (re.test(content)) {
          violations.push(`${rel}: matched ${name}`);
        }
      }
    }
    assert.deepEqual(violations, [], `Sanitization violations found:\n${violations.join("\n")}`);
  });
});
