import { mapLimit, HttpError } from "./http.js";
import { fetchPackument, inspectPackument, changelogUrl } from "./registry.js";
import { queryBatch, fetchVulns, summarizeVuln, severityRank } from "./osv.js";
import { diffVersions, compareVersions, isValidVersion } from "./semver.js";

export const FRESH_DAYS = 7;
/** A publisher change counts as a warning only if the latest release is younger than this. */
export const RECENT_PUBLISHER_DAYS = FRESH_DAYS;
const DAY = 24 * 60 * 60 * 1000;

export const RISK_LABELS = {
  patch: "Safe update",
  minor: "Probably safe",
  major: "Can break things",
  prerelease: "Probably safe",
  "up-to-date": "Up to date",
  ahead: "Newer than latest",
  unknown: "Unknown",
};

/** Supply-chain red flags comparing current and latest. */
export function detectRedFlags(info, { now, isOutdated }) {
  const flags = [];
  if (!info || !info.latest) return flags;

  let latestAgeDays = null;
  if (info.latestPublished) {
    const ageMs = now - Date.parse(info.latestPublished);
    const ageDays = ageMs / DAY;
    if (Number.isFinite(ageDays)) latestAgeDays = ageDays;
    if (Number.isFinite(ageDays) && ageDays < FRESH_DAYS) {
      flags.push({
        type: "fresh",
        level: "warning",
        ageDays: Math.max(0, Math.floor(ageDays)),
        published: info.latestPublished,
        message: `The latest version was published ${describeAge(ageDays)}. Brand new versions are sometimes hijacked, so waiting a few days is safer.`,
      });
    }
  }

  if (!isOutdated) return flags;

  // Publishers: a warning only when the latest publisher was not a known maintainer
  // when your version was published. Trusted publishing ("GitHub Actions") is resolved
  // to the human approver in publisherOf().
  const cur = info.currentPublisher;
  const lat = info.latestPublisher;
  const knownBefore = new Set([
    ...(info.currentMaintainers || []),
    ...(cur && cur.publisher ? [cur.publisher] : []),
  ]);
  if (lat && lat.publisher && knownBefore.size && !knownBefore.has(lat.publisher)) {
    const before = cur && cur.publisher ? cur.publisher : [...knownBefore].join(", ");
    flags.push({
      type: "publisher-changed",
      // A new publisher on a release that has been public for a week or more has had
      // time to be noticed, so it is shown as "good to know" instead of a warning.
      // Combined with a brand new release it is a real warning sign.
      level: latestAgeDays !== null && latestAgeDays < RECENT_PUBLISHER_DAYS ? "warning" : "info",
      latestAgeDays: latestAgeDays === null ? null : Math.floor(latestAgeDays),
      from: before,
      to: lat.publisher,
      message: `The latest version was published by "${lat.publisher}"${
        lat.automated ? " (via trusted publishing)" : ""
      }, who was not a maintainer when your version was published (published by "${before}"). Often a normal handover, but hijacks also start with a new publisher.`,
    });
  } else if (lat && lat.automated && !lat.publisher && cur && !cur.automated) {
    flags.push({
      type: "trusted-publishing",
      level: "info",
      message: `The latest version was published automatically by ${lat.account || "CI"} (trusted publishing), while your version was published by "${cur.publisher}". This is common and usually safe.`,
    });
  }

  if (info.currentMaintainers && info.latestMaintainers) {
    const added = info.latestMaintainers.filter((m) => !info.currentMaintainers.includes(m));
    const removed = info.currentMaintainers.filter((m) => !info.latestMaintainers.includes(m));
    if (added.length || removed.length) {
      const parts = [];
      if (added.length) parts.push(`added: ${added.join(", ")}`);
      if (removed.length) parts.push(`removed: ${removed.join(", ")}`);
      flags.push({
        type: "maintainers-changed",
        level: "info",
        added,
        removed,
        message: `The maintainer list changed since your version (${parts.join("; ")}). This is common over time.`,
      });
    }
  }

  if (info.currentScripts && info.latestScripts) {
    const added = Object.keys(info.latestScripts).filter((k) => !(k in info.currentScripts));
    const changed = Object.keys(info.latestScripts).filter(
      (k) => k in info.currentScripts && info.currentScripts[k] !== info.latestScripts[k],
    );
    if (added.length) {
      flags.push({
        type: "install-script-added",
        level: "warning",
        scripts: added,
        message: `The latest version adds ${added.map((s) => `"${s}"`).join(" and ")} script${added.length > 1 ? "s" : ""}, which ${added.length > 1 ? "run" : "runs"} automatically when the package is installed. Recent npm worms spread this way.`,
      });
    }
    if (changed.length) {
      flags.push({
        type: "install-script-changed",
        level: "warning",
        scripts: changed,
        message: `The ${changed.map((s) => `"${s}"`).join(" and ")} script changed since your version. It runs automatically on install.`,
      });
    }
  }
  return flags;
}

export function describeAge(days) {
  if (days < 1 / 24) return "less than an hour ago";
  if (days < 1) {
    const h = Math.max(1, Math.floor(days * 24));
    return `${h} hour${h === 1 ? "" : "s"} ago`;
  }
  const d = Math.floor(days);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

/** Beginner friendly advice line. */
export function adviceFor(pkg) {
  const flags = pkg.redFlags || [];
  const serious = flags.filter((f) => f.level === "warning" && f.type !== "fresh");
  const fresh = flags.some((f) => f.type === "fresh");
  const vulns = pkg.security?.issues ?? [];
  const hasSec = vulns.length > 0;
  const latestFixesAll = hasSec && pkg.security.latestFixes === "all";
  const worst = hasSec ? vulns[0].severity : null;
  const severe = worst === "critical" || worst === "high" || vulns.some((v) => v.malware);

  if (pkg.error) return "Could not check this package right now. Try again later.";
  if (pkg.skipped) return "Nothing to do here. This package does not come from the npm registry.";

  if (pkg.risk === "up-to-date" || pkg.risk === "ahead") {
    if (hasSec) return "You have the latest version, but it has a known security issue. Watch for a fix from the maintainers.";
    if (fresh) return "You are up to date. The latest version is very new, so keep an eye on it.";
    return "Nothing to do. You are on the latest version.";
  }

  if (serious.length) {
    if (hasSec && severe && latestFixesAll)
      return "Your version has a serious security issue, but the latest version looks unusual. Check the package page or ask a developer before updating.";
    return "Wait before updating. The latest version has warning signs. Check the package page on npm first.";
  }
  if (fresh) {
    if (hasSec && severe && latestFixesAll)
      return "Your version has a serious security issue. Update, but check the npm page for warnings first, because the latest version is very new.";
    const age = flags.find((f) => f.type === "fresh").ageDays ?? 0;
    const left = Math.max(1, FRESH_DAYS - age);
    return `Wait about ${left} more ${left === 1 ? "day" : "days"}. The latest version is very new.`;
  }
  if (hasSec && latestFixesAll) {
    if (pkg.risk === "major")
      return "Plan an update soon: your version has known security issues that the latest fixes. It is a big update, so test your project afterwards.";
    return "Update soon. Your version has known security issues that the latest version fixes.";
  }
  if (hasSec) {
    return "Your version has known security issues. Check the advisory links to see which version fixes them.";
  }
  if (pkg.risk === "major")
    return "Only update when you can test your project. Read the changelog first, because big updates can break things.";
  if (pkg.risk === "minor" || pkg.risk === "prerelease")
    return "Probably safe to update. Run your project afterwards to make sure everything still works.";
  if (pkg.risk === "patch") return "Safe to update whenever it suits you.";
  return "Check this package manually. Its version numbers could not be compared.";
}

export async function analyzeProject(project, { fetch, now = Date.now(), concurrency = 6, timeoutMs = 15000 } = {}) {
  const warnings = [...project.notes];
  const targets = project.deps.filter((d) => !d.skip);

  // 1. Registry lookups
  let registryFailures = 0;
  let offlineFailures = 0;
  const infos = await mapLimit(targets, concurrency, async (dep) => {
    try {
      const doc = await fetchPackument(fetch, dep.lookupName, { timeoutMs });
      if (doc.notFound) return { notFound: true };
      return inspectPackument(doc, dep.current);
    } catch (err) {
      registryFailures++;
      if (err instanceof HttpError && err.offline) offlineFailures++;
      return { failed: true, reason: err.message };
    }
  });
  const infoByName = new Map(targets.map((d, i) => [d.name, infos[i]]));

  const registryDown = targets.length > 0 && registryFailures === targets.length;
  if (registryDown) {
    warnings.push(
      offlineFailures === registryFailures
        ? "Could not reach the npm registry. Check your internet connection. Showing local versions only."
        : "The npm registry returned errors. Try again later. Showing local versions only.",
    );
  } else if (registryFailures) {
    warnings.push(`Could not look up ${registryFailures} ${registryFailures === 1 ? "package" : "packages"} on the npm registry.`);
  }

  // 2. Build preliminary results
  const packages = project.deps.map((dep) => {
    const base = {
      name: dep.name,
      type: dep.type,
      range: dep.range,
      current: dep.current,
      currentSource: dep.source,
      note: dep.note,
      latest: null,
      risk: "unknown",
      riskLabel: RISK_LABELS.unknown,
      description: null,
      changelog: null,
      publishedLatest: null,
      security: { checked: false, issues: [], latestFixes: null },
      redFlags: [],
      skipped: dep.skip ?? null,
      error: null,
    };
    if (dep.skip) return base;
    const info = infoByName.get(dep.name);
    if (!info || info.failed) {
      base.error = info ? `Registry lookup failed (${info.reason})` : "Registry lookup failed";
      return base;
    }
    if (info.notFound) {
      base.error = "Not found on the npm registry";
      return base;
    }
    base._info = info;
    base.latest = info.latest;
    base.description = info.description;
    base.publishedLatest = info.latestPublished;
    base.deprecated = info.latestDeprecated;
    const link = changelogUrl(info.repoUrl, dep.lookupName);
    base.changelog = link.url;
    base.changelogKind = link.kind;
    if (!dep.current) {
      base.note = base.note ?? "Could not tell which version you have. Run npm install, then try again.";
      base.risk = "unknown";
    } else if (info.latest && isValidVersion(info.latest)) {
      base.risk = diffVersions(dep.current, info.latest).kind;
      base.zeroX = diffVersions(dep.current, info.latest).zeroX;
    }
    base.riskLabel = RISK_LABELS[base.risk] ?? RISK_LABELS.unknown;
    if (base.risk === "major" && base.zeroX) base.riskLabel = "Can break things";
    return base;
  });

  const isOutdated = (p) => ["patch", "minor", "major", "prerelease"].includes(p.risk);

  // 3. OSV checks for current versions, plus latest versions of outdated packages
  const pairs = [];
  const index = [];
  for (const p of packages) {
    if (p.skipped || !p.current) continue;
    pairs.push({ name: p.lookupName ?? p.name, version: p.current });
    index.push({ p, which: "current" });
    if (isOutdated(p) && p.latest && p.latest !== p.current) {
      pairs.push({ name: p.lookupName ?? p.name, version: p.latest });
      index.push({ p, which: "latest" });
    }
  }
  // lookupName is not stored on result; map from deps
  const lookup = new Map(project.deps.map((d) => [d.name, d.lookupName]));
  for (const q of pairs) q.name = lookup.get(q.name) ?? q.name;

  let osvOk = false;
  if (pairs.length) {
    try {
      const idLists = await queryBatch(fetch, pairs, { timeoutMs });
      const docs = await fetchVulns(fetch, idLists.flat(), { timeoutMs, concurrency });
      osvOk = true;
      index.forEach((entry, i) => {
        const ids = idLists[i];
        if (entry.which === "current") {
          const name = lookup.get(entry.p.name) ?? entry.p.name;
          const issues = ids
            .map((id) => docs.get(id))
            .filter((d) => d && !d.withdrawn)
            .map((d) => summarizeVuln(d, name, entry.p.latest));
          issues.sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || a.id.localeCompare(b.id));
          entry.p.security = { checked: true, issues, latestFixes: null };
        } else {
          entry.p._latestIds = new Set(ids);
        }
      });
      for (const p of packages) {
        if (!p.security.checked || !p.security.issues.length) continue;
        if (!isOutdated(p) || !p._latestIds) {
          p.security.latestFixes = isOutdated(p) ? null : "n/a";
          continue;
        }
        const remaining = p.security.issues.filter((v) => p._latestIds.has(v.id)).length;
        p.security.latestFixes = remaining === 0 ? "all" : remaining === p.security.issues.length ? "none" : "some";
        p.security.latestRemaining = remaining;
      }
    } catch (err) {
      warnings.push(
        err instanceof HttpError && err.offline
          ? "Could not reach OSV.dev to check security issues. Security results are missing."
          : `OSV.dev security check failed (${err.message}). Security results are missing.`,
      );
    }
  } else {
    osvOk = true;
  }

  // 4. Red flags and advice
  for (const p of packages) {
    if (p._info) p.redFlags = detectRedFlags(p._info, { now, isOutdated: isOutdated(p) });
    if (p._info && !p._info.currentFound && p.current && !p.error) {
      p.note = p.note ?? `Your version ${p.current} is not on the registry anymore (it may have been removed).`;
    }
    p.advice = adviceFor(p);
    delete p._info;
    delete p._latestIds;
    if (p.deprecated) p.note = `This package is deprecated: ${p.deprecated}`;
    delete p.deprecated;
  }

  const outdated = packages.filter(isOutdated);
  const summary = {
    total: packages.length,
    outdated: outdated.length,
    upToDate: packages.filter((p) => p.risk === "up-to-date" || p.risk === "ahead").length,
    byRisk: {
      patch: outdated.filter((p) => p.risk === "patch").length,
      minor: outdated.filter((p) => p.risk === "minor" || p.risk === "prerelease").length,
      major: outdated.filter((p) => p.risk === "major").length,
    },
    packagesWithSecurityIssues: packages.filter((p) => p.security.issues.length > 0).length,
    securityIssues: packages.reduce((n, p) => n + p.security.issues.length, 0),
    packagesWithRedFlags: packages.filter((p) => p.redFlags.some((f) => f.level !== "info")).length,
    redFlags: packages.reduce((n, p) => n + p.redFlags.filter((f) => f.level !== "info").length, 0),
    unchecked: packages.filter((p) => p.error || (!p.skipped && p.risk === "unknown")).length,
    securityChecked: osvOk,
  };

  return {
    tool: "deps-explained",
    project: { name: project.name, dir: project.dir },
    generatedAt: new Date(now).toISOString(),
    summary,
    packages,
    warnings,
  };
}

export { compareVersions };
