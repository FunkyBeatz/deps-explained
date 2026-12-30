import { test } from "node:test";
import assert from "node:assert/strict";
import { diffVersions, compareVersions, versionFromRange, aliasTarget, parseVersion } from "../src/semver.js";

test("diffVersions classifies patch, minor and major", () => {
  assert.equal(diffVersions("1.0.1", "1.0.2").kind, "patch");
  assert.equal(diffVersions("1.1.0", "1.2.0").kind, "minor");
  assert.equal(diffVersions("2.4.0", "3.0.0").kind, "major");
  assert.equal(diffVersions("4.17.15", "4.17.21").kind, "patch");
});

test("diffVersions handles equal, ahead and invalid", () => {
  assert.equal(diffVersions("1.0.0", "1.0.0").kind, "up-to-date");
  assert.equal(diffVersions("2.0.0", "1.9.0").kind, "ahead");
  assert.equal(diffVersions("latest", "1.0.0").kind, "unknown");
});

test("0.x minor bumps count as breaking", () => {
  const d = diffVersions("0.21.1", "0.22.0");
  assert.equal(d.kind, "major");
  assert.equal(d.zeroX, true);
  assert.equal(diffVersions("0.21.1", "1.0.0").kind, "major");
  assert.equal(diffVersions("0.21.1", "0.21.4").kind, "patch");
});

test("prerelease ordering", () => {
  assert.equal(compareVersions("1.0.0-alpha", "1.0.0"), -1);
  assert.equal(compareVersions("1.0.0-alpha.1", "1.0.0-alpha.beta"), -1);
  assert.equal(compareVersions("1.0.0-beta.2", "1.0.0-beta.11"), -1);
  assert.equal(diffVersions("2.0.0-beta.1", "2.0.0").kind, "prerelease");
  assert.equal(parseVersion("v1.2.3").minor, 2);
});

test("versionFromRange and aliases", () => {
  assert.equal(versionFromRange("^4.17.15"), "4.17.15");
  assert.equal(versionFromRange("~1.2.3"), "1.2.3");
  assert.equal(versionFromRange(">=2.0.0"), "2.0.0");
  assert.equal(versionFromRange("*"), null);
  assert.equal(versionFromRange("latest"), null);
  assert.equal(versionFromRange("1.x"), null);
  assert.equal(aliasTarget("npm:lodash@^4.0.0"), "lodash");
  assert.equal(aliasTarget("npm:@scope/pkg@1.0.0"), "@scope/pkg");
  assert.equal(aliasTarget("^1.0.0"), null);
});
