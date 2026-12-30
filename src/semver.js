/**
 * Minimal semver helpers. Enough for npm versions, no dependencies.
 */

const SEMVER_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function parseVersion(input) {
  if (typeof input !== "string") return null;
  const m = SEMVER_RE.exec(input.trim());
  if (!m) return null;
  return {
    raw: input.trim(),
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split(".") : [],
  };
}

function compareIds(a, b) {
  const an = /^\d+$/.test(a);
  const bn = /^\d+$/.test(b);
  if (an && bn) return Math.sign(Number(a) - Number(b));
  if (an) return -1; // numeric identifiers are lower than non-numeric
  if (bn) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Returns -1, 0 or 1. Throws if either version is invalid. */
export function compareVersions(a, b) {
  const pa = typeof a === "object" && a ? a : parseVersion(a);
  const pb = typeof b === "object" && b ? b : parseVersion(b);
  if (!pa || !pb) throw new Error(`Invalid version: ${!pa ? a : b}`);
  for (const key of ["major", "minor", "patch"]) {
    if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1;
  }
  const ap = pa.prerelease;
  const bp = pb.prerelease;
  if (ap.length === 0 && bp.length === 0) return 0;
  if (ap.length === 0) return 1; // release > prerelease
  if (bp.length === 0) return -1;
  const len = Math.max(ap.length, bp.length);
  for (let i = 0; i < len; i++) {
    if (ap[i] === undefined) return -1;
    if (bp[i] === undefined) return 1;
    const c = compareIds(ap[i], bp[i]);
    if (c !== 0) return c;
  }
  return 0;
}

export function isValidVersion(v) {
  return parseVersion(v) !== null;
}

/**
 * Classify the jump from current to latest.
 * Returns one of: "up-to-date", "ahead", "patch", "minor", "major", "prerelease", "unknown".
 * Note: for 0.x versions a minor bump is treated as "major" because it may break things.
 */
export function diffVersions(current, latest) {
  const c = parseVersion(current);
  const l = parseVersion(latest);
  if (!c || !l) return { kind: "unknown", zeroX: false };
  const cmp = compareVersions(c, l);
  if (cmp === 0) return { kind: "up-to-date", zeroX: false };
  if (cmp > 0) return { kind: "ahead", zeroX: false };
  if (l.major !== c.major) return { kind: "major", zeroX: false };
  if (l.minor !== c.minor) {
    if (c.major === 0) return { kind: "major", zeroX: true };
    return { kind: "minor", zeroX: false };
  }
  if (l.patch !== c.patch) return { kind: "patch", zeroX: false };
  // Same numbers, prerelease differs (e.g. 2.0.0-beta.1 -> 2.0.0)
  return { kind: "prerelease", zeroX: false };
}

/**
 * Pull a concrete version out of a declared range, used only as a last resort.
 * "^4.17.15" -> "4.17.15". Returns null for "*", "latest", git urls, etc.
 */
export function versionFromRange(range) {
  if (typeof range !== "string") return null;
  let r = range.trim();
  if (r.startsWith("npm:")) {
    const at = r.lastIndexOf("@");
    r = at > 4 ? r.slice(at + 1) : "";
  }
  if (/\s\|\||\s-\s/.test(r)) return null; // unions and hyphen ranges are ambiguous
  const m = /^(?:\^|~|>=|=|v)?\s*(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(r);
  if (!m) return null;
  const v = m[1].replace(/^v/, "");
  return isValidVersion(v) ? v : null;
}

/** For "npm:real-name@^1.0.0" aliases, return the real package name. */
export function aliasTarget(range) {
  if (typeof range !== "string" || !range.startsWith("npm:")) return null;
  const rest = range.slice(4);
  if (rest.startsWith("@")) {
    const slash = rest.indexOf("/");
    if (slash === -1) return null;
    const at = rest.indexOf("@", slash);
    return at === -1 ? rest : rest.slice(0, at);
  }
  const at = rest.indexOf("@");
  return at === -1 ? rest : rest.slice(0, at);
}
