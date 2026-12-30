import { test } from "node:test";
import assert from "node:assert/strict";
import { detectRedFlags, adviceFor } from "../src/analyze.js";
import { inspectPackument, publisherOf, normalizeRepoUrl, changelogUrl, registryUrl } from "../src/registry.js";
import { registry, NOW } from "./helpers.js";

test("fresh latest release is flagged", () => {
  const info = inspectPackument(registry["fresh-pkg"], "2.0.0");
  const flags = detectRedFlags(info, { now: NOW, isOutdated: true });
  assert.deepEqual(flags.map((f) => f.type), ["fresh"]);
  assert.equal(flags[0].level, "warning");
});

test("old latest release is not flagged as fresh", () => {
  const info = inspectPackument(registry["patch-pkg"], "1.0.1");
  assert.equal(detectRedFlags(info, { now: NOW, isOutdated: true }).length, 0);
});

test("new publisher plus new install script are warnings", () => {
  const info = inspectPackument(registry["major-pkg"], "2.4.0");
  const flags = detectRedFlags(info, { now: NOW, isOutdated: true });
  const types = flags.map((f) => f.type);
  assert.ok(types.includes("publisher-changed"));
  assert.ok(types.includes("install-script-added"));
  assert.ok(types.includes("maintainers-changed"));
  const pub = flags.find((f) => f.type === "publisher-changed");
  assert.equal(pub.to, "mallory");
  assert.equal(pub.level, "info", "release older than 7 days is informational");
  assert.equal(flags.find((f) => f.type === "maintainers-changed").level, "info");
  assert.deepEqual(flags.find((f) => f.type === "install-script-added").scripts, ["postinstall"]);
});

test("publisher change on a brand new release is a warning", () => {
  const info = inspectPackument(registry["major-pkg"], "2.4.0");
  info.latestPublished = new Date(NOW - 2 * 86400000).toISOString();
  const flags = detectRedFlags(info, { now: NOW, isOutdated: true });
  assert.equal(flags.find((f) => f.type === "publisher-changed").level, "warning");
});

test("publisher comparison is skipped for up-to-date packages", () => {
  const info = inspectPackument(registry["major-pkg"], "2.4.0");
  assert.equal(detectRedFlags(info, { now: NOW, isOutdated: false }).length, 0);
});

test("trusted publishing resolves to the approver", () => {
  assert.deepEqual(
    publisherOf({ name: "GitHub Actions", email: "npm-oidc-no-reply@github.com", approver: { name: "jane" } }),
    { publisher: "jane", automated: true, account: "GitHub Actions" },
  );
  assert.equal(publisherOf({ name: "GitHub Actions", trustedPublisher: {} }).publisher, null);
  assert.equal(publisherOf({ name: "alice" }).publisher, "alice");
});

test("same publisher via trusted publishing is not a change", () => {
  const info = {
    latest: "2.0.0",
    latestPublished: new Date(NOW - 86400000).toISOString(),
    currentPublisher: publisherOf({ name: "alice" }),
    latestPublisher: publisherOf({ name: "GitHub Actions", approver: { name: "alice" } }),
    currentMaintainers: ["alice"],
    latestMaintainers: ["alice"],
    currentScripts: {},
    latestScripts: {},
  };
  assert.deepEqual(detectRedFlags(info, { now: NOW, isOutdated: true }).map((f) => f.type), ["fresh"]);
});

test("changed install script is flagged", () => {
  const info = {
    latest: "2.0.0",
    latestPublished: new Date(NOW - 100 * 86400000).toISOString(),
    currentScripts: { postinstall: "node a.js" },
    latestScripts: { postinstall: "node b.js" },
  };
  assert.deepEqual(detectRedFlags(info, { now: NOW, isOutdated: true }).map((f) => f.type), ["install-script-changed"]);
});

test("repository links", () => {
  assert.equal(normalizeRepoUrl({ url: "git+https://github.com/chalk/chalk.git" }), "https://github.com/chalk/chalk");
  assert.equal(normalizeRepoUrl("git@github.com:a/b.git"), "https://github.com/a/b");
  assert.equal(normalizeRepoUrl("user/repo"), "https://github.com/user/repo");
  assert.equal(changelogUrl("https://github.com/chalk/chalk", "chalk").url, "https://github.com/chalk/chalk/releases");
  assert.equal(changelogUrl(null, "x").url, "https://www.npmjs.com/package/x?activeTab=versions");
  assert.equal(registryUrl("@scope/name"), "https://registry.npmjs.org/@scope%2Fname");
});

test("advice lines", () => {
  const base = { security: { issues: [], latestFixes: null }, redFlags: [] };
  assert.match(adviceFor({ ...base, risk: "patch" }), /Safe to update/);
  assert.match(adviceFor({ ...base, risk: "minor" }), /Probably safe/);
  assert.match(adviceFor({ ...base, risk: "major" }), /test your project/);
  assert.match(adviceFor({ ...base, risk: "up-to-date" }), /Nothing to do/);
  const sec = { issues: [{ severity: "high" }], latestFixes: "all" };
  assert.match(adviceFor({ ...base, risk: "patch", security: sec }), /Update soon/);
  assert.match(
    adviceFor({ ...base, risk: "patch", redFlags: [{ type: "fresh", level: "warning", ageDays: 2 }] }),
    /Wait about 5 more days/,
  );
  assert.match(
    adviceFor({ ...base, risk: "patch", redFlags: [{ type: "install-script-added", level: "warning" }] }),
    /Wait before updating/,
  );
});
