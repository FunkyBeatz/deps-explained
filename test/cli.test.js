import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main, parseArgs } from "../src/cli.js";
import { createColors, stripAnsi } from "../src/colors.js";
import { readProject } from "../src/project.js";
import { makeProject, mockFetch, capture, NOW, installOfflineFetchGuard } from "./helpers.js";

const restoreFetch = installOfflineFetchGuard();
process.on("exit", restoreFetch);

async function run(args, { dir, fetch = mockFetch(), env = {} } = {}) {
  const io = capture();
  const code = await main(args, { ...io, cwd: dir, fetch, env, now: NOW });
  return { code, out: io.out, err: io.err };
}

test("parseArgs", () => {
  const { opts } = parseArgs(["--json", "--all", "--prod", "--no-color", "--ci", "sub"]);
  assert.equal(opts.json && opts.all && opts.prod && opts.ci, true);
  assert.equal(opts.color, false);
  assert.equal(opts.dir, "sub");
  assert.match(parseArgs(["--wat"]).error, /Unknown option/);
});

test("help and version", async () => {
  const h = await run(["--help"]);
  assert.equal(h.code, 0);
  assert.match(h.out, /npx github:FunkyBeatz\/deps-explained/);
  const v = await run(["--version"]);
  assert.equal(v.out.trim(), JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version);
});

test("reads installed versions, falls back to lockfile", () => {
  const a = readProject(makeProject());
  assert.equal(a.deps.find((d) => d.name === "major-pkg").current, "2.4.0");
  assert.equal(a.deps.find((d) => d.name === "major-pkg").source, "node_modules");
  const b = readProject(makeProject({ installed: false }));
  assert.equal(b.deps.find((d) => d.name === "major-pkg").source, "package-lock.json");
  const prod = readProject(makeProject(), { prod: true });
  assert.ok(!prod.deps.some((d) => d.name === "minor-pkg"));
  assert.equal(a.deps.find((d) => d.name === "local-pkg").skip !== null, true);
});

test("text report explains outdated packages", async () => {
  const dir = makeProject();
  const before = readFileSync(join(dir, "package.json"), "utf8");
  const r = await run([], { dir });
  assert.equal(r.code, 0);
  assert.equal(stripAnsi(r.out), r.out, "no colors when not a TTY");
  assert.match(r.out, /patch-pkg\s+Safe update/);
  assert.match(r.out, /minor-pkg \(dev\)\s+Probably safe/);
  assert.match(r.out, /major-pkg\s+Can break things/);
  assert.match(r.out, /You have 2\.4\.0\s+->\s+latest 3\.0\.0/);
  assert.match(r.out, /Release notes: https:\/\/github\.com\/demo\/pkg\/releases/);
  assert.match(r.out, /Prototype pollution in major-pkg/);
  assert.match(r.out, /The latest version fixes all of these/);
  assert.match(r.out, /adds "postinstall" script/);
  assert.match(r.out, /published 1 day ago/);
  assert.match(r.out, /What should I do\?/);
  assert.match(r.out, /missing-pkg\s+Could not check/);
  assert.doesNotMatch(r.out, /current-pkg/, "up-to-date hidden by default");
  assert.match(r.out, /8 packages checked, 5 outdated/);
  assert.match(r.out, /1 known security issue in 1 package/);
  assert.equal(readFileSync(join(dir, "package.json"), "utf8"), before, "read-only");
});

test("--all shows up-to-date packages", async () => {
  const r = await run(["--all"], { dir: makeProject() });
  assert.match(r.out, /current-pkg\s+Up to date/);
  assert.match(r.out, /local-pkg\s+Skipped/);
});

test("--json output", async () => {
  const r = await run(["--json"], { dir: makeProject() });
  const j = JSON.parse(r.out);
  assert.equal(j.summary.outdated, 5);
  assert.equal(j.summary.securityIssues, 1);
  const major = j.packages.find((p) => p.name === "major-pkg");
  assert.equal(major.risk, "major");
  assert.equal(major.security.issues.length, 1, "withdrawn advisories ignored");
  assert.equal(major.security.issues[0].severity, "high");
  assert.equal(major.security.latestFixes, "all");
  assert.ok(major.redFlags.some((f) => f.type === "install-script-added"));
  assert.ok(!j.packages.some((p) => p.name === "current-pkg"));
  const scoped = j.packages.find((p) => p.name === "@scope/scoped");
  assert.equal(scoped.risk, "minor");
});

test("--ci exits 1 when security issues exist", async () => {
  const r = await run(["--ci", "--json"], { dir: makeProject() });
  assert.equal(r.code, 1);
  const ok = await run(["--ci", "--json", "--prod"], { dir: makeProject() });
  assert.equal(ok.code, 1);
});

test("colors only on TTY and respect NO_COLOR", async () => {
  const dir = makeProject();
  const io = capture();
  io.stdout.isTTY = true;
  await main([], { ...io, cwd: dir, fetch: mockFetch(), env: {}, now: NOW });
  assert.notEqual(stripAnsi(io.out), io.out);
  const io2 = capture();
  io2.stdout.isTTY = true;
  await main([], { ...io2, cwd: dir, fetch: mockFetch(), env: { NO_COLOR: "1" }, now: NOW });
  assert.equal(stripAnsi(io2.out), io2.out);
  const io3 = capture();
  io3.stdout.isTTY = true;
  await main(["--no-color"], { ...io3, cwd: dir, fetch: mockFetch(), env: {}, now: NOW });
  assert.equal(stripAnsi(io3.out), io3.out);
  assert.equal(createColors(false).red("x"), "x");
});

test("offline is handled gracefully", async () => {
  const r = await run([], { dir: makeProject(), fetch: mockFetch({ offline: true }) });
  assert.equal(r.code, 0);
  assert.match(r.out, /Could not reach the npm registry/);
  assert.match(r.out, /Could not reach OSV.dev/);
});

test("OSV failure keeps registry results", async () => {
  const r = await run(["--json"], { dir: makeProject(), fetch: mockFetch({ osvDown: true }) });
  const j = JSON.parse(r.out);
  assert.equal(j.summary.securityChecked, false);
  assert.ok(j.warnings.some((w) => /OSV/.test(w)));
  assert.equal(j.packages.find((p) => p.name === "major-pkg").risk, "major");
});

test("missing package.json", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empty-"));
  const r = await run([], { dir });
  assert.equal(r.code, 1);
  assert.match(r.err, /No package.json/);
  writeFileSync(join(dir, "x"), "");
});

test("unknown option", async () => {
  const r = await run(["--bogus"], { dir: makeProject() });
  assert.equal(r.code, 1);
  assert.match(r.err, /Unknown option/);
});
