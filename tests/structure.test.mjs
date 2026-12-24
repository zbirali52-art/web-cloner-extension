import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set(["node_modules", ".git", "dist", ".next", ".venv", "venv", "__pycache__", "logs"]);
function walk(dir, exts, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.includes(path.extname(e.name).toLowerCase()) && fs.statSync(p).size < 300000) out.push(p);
  }
  return out;
}
const read = (p) => fs.readFileSync(p, "utf8");
const SECRET = /ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}/;
function assertJsSyntax(file) {
  const src = read(file);
  const trimmed = src.trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return; // data file, not executable JS
  let target = file;
  if (/^\s*(import|export)\s/m.test(src)) {
    target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "syn-")), "check.mjs");
    fs.writeFileSync(target, src);
  }
  const r = spawnSync(process.execPath, ["--check", target], { encoding: "utf8" });
  assert.equal(r.status, 0, `${path.relative(ROOT, file)}: ${r.stderr}`);
}

test("manifest is valid Manifest V3 with existing entrypoints", () => {
  const mp = path.join(ROOT, "manifest.json");
  assert.ok(fs.existsSync(mp), "manifest.json missing");
  const m = JSON.parse(read(mp));
  assert.equal(m.manifest_version, 3);
  const refs = [];
  if (m.background?.service_worker) refs.push(m.background.service_worker);
  if (m.background?.scripts) refs.push(...m.background.scripts);
  if (m.action?.default_popup) refs.push(m.action.default_popup);
  if (m.default_popup) refs.push(m.default_popup);
  for (const s of m.content_scripts ?? []) { refs.push(s.js ?? []); refs.push(s.css ?? []); }
  for (const grp of refs) for (const r of [].concat(grp)) {
    assert.ok(fs.existsSync(path.join(ROOT, r)), `manifest references missing file: ${r}`);
  }
});
test("manifest permissions are declared explicitly", () => {
  const m = JSON.parse(read(path.join(ROOT, "manifest.json")));
  assert.ok(Array.isArray(m.permissions) || Array.isArray(m.host_permissions), "declare permissions explicitly");
});
test("json parses, js syntax ok, readme/license present, no secrets", () => {
  for (const p of walk(ROOT, [".json"])) assert.doesNotThrow(() => JSON.parse(read(p)), path.relative(ROOT, p));
  for (const p of walk(ROOT, [".js", ".mjs"])) assertJsSyntax(p);
  assert.ok(fs.statSync(path.join(ROOT, "README.md")).size > 400);
  assert.ok(fs.existsSync(path.join(ROOT, "LICENSE")));
  for (const p of walk(ROOT, [".js", ".mjs", ".html", ".md", ".txt", ".json"])) {
    assert.ok(!SECRET.test(read(p)), `token-like secret in ${path.relative(ROOT, p)}`);
  }
});
