import { fetchJson, mapLimit } from "./http.js";
import { compareVersions, isValidVersion } from "./semver.js";

export const OSV_BATCH = "https://api.osv.dev/v1/querybatch";
export const OSV_VULN = "https://api.osv.dev/v1/vulns/";

/**
 * Query OSV for many package@version pairs. Returns an array of id arrays, same order.
 * Handles pagination tokens.
 */
export async function queryBatch(fetchImpl, pairs, { timeoutMs } = {}) {
  const ids = pairs.map(() => []);
  let pending = pairs.map((p, i) => ({ ...p, i, token: null }));
  for (let round = 0; pending.length && round < 10; round++) {
    const next = [];
    for (let start = 0; start < pending.length; start += 500) {
      const chunk = pending.slice(start, start + 500);
      const body = JSON.stringify({
        queries: chunk.map((q) => ({
          package: { name: q.name, ecosystem: "npm" },
          version: q.version,
          ...(q.token ? { page_token: q.token } : {}),
        })),
      });
      const res = await fetchJson(fetchImpl, OSV_BATCH, { method: "POST", body, timeoutMs });
      const results = Array.isArray(res.results) ? res.results : [];
      chunk.forEach((q, j) => {
        const r = results[j] || {};
        for (const v of r.vulns || []) if (v && v.id) ids[q.i].push(v.id);
        if (r.next_page_token) next.push({ ...q, token: r.next_page_token });
      });
    }
    pending = next;
  }
  return ids;
}

export async function fetchVulns(fetchImpl, idList, { timeoutMs, concurrency = 6 } = {}) {
  const unique = [...new Set(idList)];
  const docs = await mapLimit(unique, concurrency, async (id) => {
    try {
      return await fetchJson(fetchImpl, OSV_VULN + encodeURIComponent(id), { timeoutMs });
    } catch {
      return { id, summary: null, failed: true };
    }
  });
  return new Map(docs.map((d) => [d.id, d]));
}

const SEV_ORDER = { critical: 0, high: 1, moderate: 2, medium: 2, low: 3, unknown: 4 };

export function severityOf(doc) {
  const s = doc && doc.database_specific && doc.database_specific.severity;
  if (typeof s === "string") {
    const k = s.toLowerCase();
    if (k === "medium") return "moderate";
    if (["critical", "high", "moderate", "low"].includes(k)) return k;
  }
  // Fall back to CVSS base score if present.
  const cvss = Array.isArray(doc && doc.severity) ? doc.severity.find((x) => x && /CVSS/.test(x.type)) : null;
  if (cvss && typeof cvss.score === "string") {
    const m = /(?:^|\/)(\d+\.\d)(?:\/|$)/.exec(cvss.score) || /^(\d+(?:\.\d+)?)$/.exec(cvss.score);
    const n = m ? Number(m[1]) : NaN;
    if (!Number.isNaN(n)) {
      if (n >= 9) return "critical";
      if (n >= 7) return "high";
      if (n >= 4) return "moderate";
      if (n > 0) return "low";
    }
  }
  return "unknown";
}

export function severityRank(s) {
  return SEV_ORDER[s] ?? 4;
}

/** Fixed versions listed for this package in the advisory. */
export function fixedVersionsFor(doc, name) {
  const fixed = [];
  for (const aff of (doc && doc.affected) || []) {
    if (!aff.package || aff.package.ecosystem !== "npm" || aff.package.name !== name) continue;
    for (const range of aff.ranges || []) {
      for (const ev of range.events || []) {
        if (ev.fixed && isValidVersion(ev.fixed)) fixed.push(ev.fixed);
      }
    }
  }
  return fixed;
}

export function summarizeVuln(doc, name, latest) {
  const id = doc.id;
  const alias = Array.isArray(doc.aliases) ? doc.aliases.find((a) => /^CVE-/.test(a)) : null;
  const fixed = fixedVersionsFor(doc, name);
  let fixedIn = null;
  if (fixed.length) {
    fixedIn = fixed.slice().sort((a, b) => compareVersions(a, b))[0];
  }
  const malware = /^MAL-/.test(id);
  return {
    id,
    alias,
    severity: malware ? "critical" : severityOf(doc),
    summary: doc.summary || (malware ? "Known malicious package version" : null),
    malware,
    fixedIn,
    url: `https://osv.dev/vulnerability/${id}`,
    latest,
  };
}
