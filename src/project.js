import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { aliasTarget, isValidVersion, versionFromRange } from "./semver.js";

export class ProjectError extends Error {}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new ProjectError(`Could not read ${path}: ${err.message}`);
  }
}

/** Find the nearest lockfile walking up from dir (workspaces keep the lock at the root). */
function findUp(dir, names) {
  let cur = dir;
  for (let i = 0; i < 20; i++) {
    for (const n of names) {
      const p = join(cur, n);
      if (existsSync(p)) return p;
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function installedVersion(dir, name) {
  // Look in this folder and parents, like Node's module resolution.
  let cur = dir;
  for (let i = 0; i < 20; i++) {
    const p = join(cur, "node_modules", name, "package.json");
    if (existsSync(p)) {
      try {
        const v = JSON.parse(readFileSync(p, "utf8")).version;
        if (isValidVersion(v)) return v;
      } catch {
        // ignore broken package.json
      }
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function lockfileVersions(lockPath) {
  const map = new Map();
  if (!lockPath) return { map, file: null };
  let lock;
  try {
    lock = JSON.parse(readFileSync(lockPath, "utf8"));
  } catch {
    return { map, file: null };
  }
  if (lock.packages && typeof lock.packages === "object") {
    for (const [key, val] of Object.entries(lock.packages)) {
      if (!key.startsWith("node_modules/") || !val || typeof val.version !== "string") continue;
      const name = key.slice("node_modules/".length);
      // Skip nested copies like node_modules/a/node_modules/b; prefer top-level.
      if (name.includes("node_modules/")) continue;
      if (val.link) continue;
      map.set(name, val.version);
    }
  } else if (lock.dependencies && typeof lock.dependencies === "object") {
    for (const [name, val] of Object.entries(lock.dependencies)) {
      if (val && typeof val.version === "string" && isValidVersion(val.version)) map.set(name, val.version);
    }
  }
  return { map, file: lockPath };
}

/**
 * Read the project and work out which version of each dependency is in use.
 * Never writes anything.
 */
export function readProject(dir, { prod = false } = {}) {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) {
    throw new ProjectError(`No package.json found in ${dir}. Run this inside a Node project folder.`);
  }
  const pkg = readJson(pkgPath);
  if (!pkg || typeof pkg !== "object") throw new ProjectError("package.json is not a valid object.");

  const lockPath = findUp(dir, ["package-lock.json", "npm-shrinkwrap.json"]);
  const lock = lockfileVersions(lockPath);
  const otherLocks = ["yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"]
    .map((n) => findUp(dir, [n]))
    .filter(Boolean);

  const groups = [
    ["dependencies", "dependency"],
    ["optionalDependencies", "optional"],
    ...(prod ? [] : [["devDependencies", "dev"]]),
  ];

  const seen = new Set();
  const deps = [];
  for (const [field, type] of groups) {
    const block = pkg[field];
    if (!block || typeof block !== "object") continue;
    for (const [name, range] of Object.entries(block)) {
      if (seen.has(name)) continue;
      seen.add(name);
      const alias = aliasTarget(range);
      const lookupName = alias ?? name;
      let current = null;
      let source = null;
      let note = null;

      const installed = installedVersion(dir, name);
      if (installed) {
        current = installed;
        source = "node_modules";
      } else if (lock.map.has(name) && isValidVersion(lock.map.get(name))) {
        current = lock.map.get(name);
        source = "package-lock.json";
      } else if (isValidVersion(String(range))) {
        current = String(range);
        source = "package.json";
      } else {
        const guess = versionFromRange(range);
        if (guess) {
          current = guess;
          source = "package.json range";
          note = `Not installed, so the lowest version allowed by "${range}" is used.`;
        }
      }

      const spec = String(range);
      let skip = null;
      if (/^(file:|link:|workspace:|portal:)/.test(spec)) skip = "Local package, skipped.";
      else if (/^(git|git\+|github:|gitlab:|bitbucket:|https?:)/.test(spec) || /^[\w.-]+\/[\w.-]+(#.*)?$/.test(spec))
        skip = "Installed from git or a URL, not from the npm registry. Skipped.";

      deps.push({ name, lookupName, type, range: spec, current, source, note, skip });
    }
  }

  const notes = [];
  if (!lock.file && otherLocks.length) {
    notes.push(
      `Found ${otherLocks.map((p) => p.split(/[\\/]/).pop()).join(", ")} but no package-lock.json. Versions come from node_modules when installed.`,
    );
  }
  if (!existsSync(join(dir, "node_modules"))) {
    notes.push("No node_modules folder found. Versions are read from the lockfile or package.json instead.");
  }

  return {
    dir,
    name: typeof pkg.name === "string" ? pkg.name : null,
    packageManagerLock: lock.file,
    deps,
    notes,
    prod,
  };
}
