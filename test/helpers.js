import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const NOW = Date.parse("2026-06-15T12:00:00Z");
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();

function v(version, { user = "alice", maintainers = ["alice"], scripts = {}, description = "A demo package" } = {}) {
  return {
    version,
    description,
    _npmUser: typeof user === "string" ? { name: user, email: user + "@example.com" } : user,
    maintainers: maintainers.map((m) => ({ name: m })),
    scripts,
    repository: { url: "git+https://github.com/demo/" + "pkg.git" },
  };
}

export const registry = {
  "patch-pkg": {
    "dist-tags": { latest: "1.0.2" },
    description: "Patch demo",
    time: { "1.0.1": daysAgo(400), "1.0.2": daysAgo(100) },
    versions: { "1.0.1": v("1.0.1"), "1.0.2": v("1.0.2") },
  },
  "minor-pkg": {
    "dist-tags": { latest: "1.2.0" },
    time: { "1.1.0": daysAgo(400), "1.2.0": daysAgo(2) },
    versions: { "1.1.0": v("1.1.0"), "1.2.0": v("1.2.0") },
  },
  "major-pkg": {
    "dist-tags": { latest: "3.0.0" },
    time: { "2.4.0": daysAgo(900), "3.0.0": daysAgo(60) },
    versions: {
      "2.4.0": v("2.4.0", { user: "alice", maintainers: ["alice", "bob"] }),
      "3.0.0": v("3.0.0", {
        user: { name: "GitHub Actions", email: "npm-oidc-no-reply@github.com", trustedPublisher: { id: "github" }, approver: { name: "mallory" } },
        maintainers: ["bob", "mallory"],
        scripts: { postinstall: "node setup.js" },
      }),
    },
  },
  "fresh-pkg": {
    "dist-tags": { latest: "2.0.1" },
    time: { "2.0.0": daysAgo(30), "2.0.1": daysAgo(1) },
    versions: { "2.0.0": v("2.0.0"), "2.0.1": v("2.0.1") },
  },
  "current-pkg": {
    "dist-tags": { latest: "5.0.0" },
    time: { "5.0.0": daysAgo(50) },
    versions: { "5.0.0": v("5.0.0") },
  },
  "@scope/scoped": {
    "dist-tags": { latest: "1.1.0" },
    time: { "1.0.0": daysAgo(50), "1.1.0": daysAgo(40) },
    versions: { "1.0.0": v("1.0.0"), "1.1.0": v("1.1.0") },
  },
};

export const vulns = {
  "GHSA-aaaa-bbbb-cccc": {
    id: "GHSA-aaaa-bbbb-cccc",
    summary: "Prototype pollution in major-pkg",
    aliases: ["CVE-2024-0001"],
    database_specific: { severity: "HIGH" },
    affected: [{ package: { name: "major-pkg", ecosystem: "npm" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "2.5.0" }] }] }],
  },
  "GHSA-dddd-eeee-ffff": {
    id: "GHSA-dddd-eeee-ffff",
    summary: "Old withdrawn issue",
    withdrawn: "2025-01-01T00:00:00Z",
    affected: [],
  },
};

/** Mock fetch serving the registry and OSV from fixtures. Never hits the network. */
export function mockFetch({ offline = false, osvDown = false, calls = [] } = {}) {
  return async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET" });
    if (offline) throw new TypeError("fetch failed");
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://registry.npmjs.org/")) {
      const name = decodeURIComponent(url.slice("https://registry.npmjs.org/".length));
      return registry[name] ? json(registry[name]) : json({ error: "Not found" }, 404);
    }
    if (url === "https://api.osv.dev/v1/querybatch") {
      if (osvDown) return json({}, 500);
      const body = JSON.parse(init.body);
      return json({
        results: body.queries.map((q) => {
          if (q.package.name === "major-pkg" && q.version === "2.4.0")
            return { vulns: [{ id: "GHSA-aaaa-bbbb-cccc" }, { id: "GHSA-dddd-eeee-ffff" }] };
          return {};
        }),
      });
    }
    if (url.startsWith("https://api.osv.dev/v1/vulns/")) {
      const id = url.split("/").pop();
      return vulns[id] ? json(vulns[id]) : json({}, 404);
    }
    throw new Error(`Unexpected fetch URL in tests (offline mock): ${url}`);
  };
}

/** Fail the suite if anything tries to use the real network via global fetch. */
export function installOfflineFetchGuard() {
  const previous = globalThis.fetch;
  globalThis.fetch = async (url) => {
    throw new Error(`Real network fetch blocked in tests: ${url}`);
  };
  return () => {
    globalThis.fetch = previous;
  };
}

export function makeProject({ installed = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "deps-explained-"));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "fixture-app",
      dependencies: {
        "patch-pkg": "1.0.1",
        "major-pkg": "^2.4.0",
        "current-pkg": "^5.0.0",
        "@scope/scoped": "1.0.0",
        "missing-pkg": "1.0.0",
        "local-pkg": "file:../local",
      },
      devDependencies: { "minor-pkg": "1.1.0", "fresh-pkg": "2.0.0" },
    }),
  );
  const versions = {
    "patch-pkg": "1.0.1",
    "major-pkg": "2.4.0",
    "current-pkg": "5.0.0",
    "@scope/scoped": "1.0.0",
    "missing-pkg": "1.0.0",
    "minor-pkg": "1.1.0",
    "fresh-pkg": "2.0.0",
  };
  if (installed) {
    for (const [name, version] of Object.entries(versions)) {
      mkdirSync(join(dir, "node_modules", name), { recursive: true });
      writeFileSync(join(dir, "node_modules", name, "package.json"), JSON.stringify({ name, version }));
    }
  } else {
    writeFileSync(
      join(dir, "package-lock.json"),
      JSON.stringify({
        lockfileVersion: 3,
        packages: Object.fromEntries(Object.entries(versions).map(([n, version]) => ["node_modules/" + n, { version }])),
      }),
    );
  }
  return dir;
}

export function capture() {
  let out = "";
  let err = "";
  return {
    stdout: { isTTY: false, write: (s) => (out += s) },
    stderr: { write: (s) => (err += s) },
    get out() { return out; },
    get err() { return err; },
  };
}
