import { stripAnsi } from "./colors.js";

const RISK_ORDER = { major: 0, minor: 1, prerelease: 1, patch: 2, unknown: 3, ahead: 4, "up-to-date": 5 };

export function isOutdated(p) {
  return ["patch", "minor", "major", "prerelease"].includes(p.risk);
}

/** Outdated first, riskiest first, then packages with security issues. */
export function sortPackages(packages) {
  return packages.slice().sort((a, b) => {
    const sa = a.security.issues.length ? 0 : 1;
    const sb = b.security.issues.length ? 0 : 1;
    const oa = isOutdated(a) || a.error ? 0 : 1;
    const ob = isOutdated(b) || b.error ? 0 : 1;
    return (
      oa - ob ||
      sa - sb ||
      (RISK_ORDER[a.risk] ?? 3) - (RISK_ORDER[b.risk] ?? 3) ||
      a.name.localeCompare(b.name)
    );
  });
}

function riskColor(c, risk) {
  if (risk === "patch") return c.green;
  if (risk === "minor" || risk === "prerelease") return c.yellow;
  if (risk === "major") return c.red;
  if (risk === "up-to-date" || risk === "ahead") return c.green;
  return c.gray;
}

function sevColor(c, sev) {
  if (sev === "critical" || sev === "high") return c.red;
  if (sev === "moderate") return c.yellow;
  return c.gray;
}

function wrap(text, width, indent, contIndent = indent) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > width - indent.length) {
      lines.push((lines.length ? contIndent : indent) + line);
      line = w;
    } else {
      line = line ? line + " " + w : w;
    }
  }
  if (line) lines.push((lines.length ? contIndent : indent) + line);
  return lines;
}

function plural(n, one, many = one + "s") {
  return `${n} ${n === 1 ? one : many}`;
}

export function summaryLines(report, c) {
  const s = report.summary;
  const lines = [];
  if (s.total === 0) {
    lines.push("No dependencies found in package.json.");
    return lines;
  }
  lines.push(
    `${plural(s.total, "package")} checked, ${c.bold(String(s.outdated))} outdated, ${s.upToDate} up to date${
      s.unchecked ? `, ${s.unchecked} not checked` : ""
    }`,
  );
  if (s.outdated) {
    lines.push(
      "  " +
        [
          c.green(`${s.byRisk.patch} safe (patch)`),
          c.yellow(`${s.byRisk.minor} probably safe (minor)`),
          c.red(`${s.byRisk.major} can break things (major)`),
        ].join(c.dim("  |  ")),
    );
  }
  const sec = s.securityChecked
    ? s.securityIssues
      ? c.red(`${plural(s.securityIssues, "known security issue")} in ${plural(s.packagesWithSecurityIssues, "package")}`)
      : c.green("No known security issues in your versions")
    : c.gray("Security check unavailable");
  const flags = s.redFlags
    ? c.yellow(`${plural(s.redFlags, "supply-chain red flag")} in ${plural(s.packagesWithRedFlags, "package")}`)
    : c.green("No supply-chain red flags");
  lines.push("  " + sec + c.dim("  |  ") + flags);
  return lines;
}

export function formatReport(report, { colors: c, all = false, columns } = {}) {
  const width = Math.max(60, Math.min(columns || 90, 100));
  const out = [];
  const title = report.project.name ? ` for ${report.project.name}` : "";
  out.push("");
  out.push(c.bold(c.cyan("deps-explained")) + c.dim(title));
  out.push(c.dim("Outdated npm packages, explained in plain English."));
  out.push("");
  for (const l of summaryLines(report, c)) out.push(l);
  for (const w of report.warnings) out.push(c.yellow("! " + w));

  const sorted = sortPackages(report.packages);
  const shown = all ? sorted : sorted.filter((p) => isOutdated(p) || p.error || p.security.issues.length || (!p.skipped && p.risk === "unknown" && !p.skipped));
  const hidden = sorted.length - shown.length;

  for (const p of shown) {
    out.push("");
    out.push(c.dim("-".repeat(Math.min(width, 72))));
    const typeTag = p.type === "dev" ? c.dim(" (dev)") : p.type === "optional" ? c.dim(" (optional)") : "";
    const label = p.skipped ? c.gray("Skipped") : p.error ? c.gray("Could not check") : riskColor(c, p.risk)(p.riskLabel);
    out.push(`${c.bold(p.name)}${typeTag}  ${label}`);

    if (p.description) for (const l of wrap(p.description, width, "  ")) out.push(c.dim(l));

    if (p.skipped) {
      out.push(`  ${p.skipped}`);
    } else if (p.error) {
      out.push(`  ${p.error}`);
      if (p.current) out.push(`  You have: ${p.current}`);
    } else {
      const cur = p.current ?? "unknown";
      const src = p.currentSource && p.currentSource !== "node_modules" ? c.dim(` (from ${p.currentSource})`) : "";
      if (isOutdated(p)) {
        out.push(`  You have ${c.bold(cur)}${src}  ->  latest ${c.bold(p.latest ?? "?")}`);
        if (p.risk === "major" && p.zeroX) out.push(c.dim("  This package is below 1.0, so even a minor bump can break things."));
        if (p.changelog && p.risk !== "patch") {
          const what = p.changelogKind === "releases" ? "Release notes" : "Changes";
          out.push(`  ${what}: ${c.underline(p.changelog)}`);
        }
      } else {
        out.push(`  You have ${c.bold(cur)}${src}, latest is ${p.latest ?? "?"}`);
      }
    }
    if (p.note) for (const l of wrap("Note: " + p.note, width, "  ", "    ")) out.push(c.dim(l));

    const sec = p.security;
    if (sec.checked && sec.issues.length) {
      out.push(`  ${c.red("Security:")} ${plural(sec.issues.length, "known issue")} in your version ${p.current}`);
      for (const v of sec.issues.slice(0, 5)) {
        const sev = sevColor(c, v.severity)(v.severity.padEnd(8));
        const ids = v.alias ? `${v.id}, ${v.alias}` : v.id;
        const summary = v.summary ? `${v.summary} ` : "";
        const wrapped = wrap(`${summary}(${ids})`, width - 13, "");
        wrapped.forEach((l, i) => {
          out.push("    " + (i === 0 ? sev + " " : " ".repeat(9)) + l.trim());
        });
      }
      if (sec.issues.length > 5) out.push(c.dim(`    ...and ${sec.issues.length - 5} more: https://osv.dev/list?q=${encodeURIComponent(p.name)}`));
      if (isOutdated(p)) {
        if (sec.latestFixes === "all") out.push(`  ${c.green("The latest version fixes all of these. This is a good reason to update.")}`);
        else if (sec.latestFixes === "some")
          out.push(`  ${c.yellow(`The latest version fixes some of these (${sec.latestRemaining} still apply). `)}`);
        else if (sec.latestFixes === "none") out.push(`  ${c.yellow("The latest version does not fix these yet.")}`);
      }
    } else if (sec.checked && !p.skipped && !p.error && p.current) {
      out.push(`  ${c.dim("Security:")} ${c.dim("no known issues in your version")}`);
    }

    const warns = p.redFlags.filter((x) => x.level !== "info");
    const infos = p.redFlags.filter((x) => x.level === "info");
    if (warns.length) {
      out.push(`  ${c.yellow("Red flags:")}`);
      for (const x of warns) for (const l of wrap("! " + x.message, width, "    ", "      ")) out.push(c.yellow(l));
    }
    if (infos.length) {
      out.push(`  ${c.dim("Good to know:")}`);
      for (const x of infos) for (const l of wrap("- " + x.message, width, "    ", "      ")) out.push(c.dim(l));
    }

    wrap(p.advice, width - 2 - "What should I do? ".length, "", " ".repeat("What should I do? ".length)).forEach((l, i) => {
      out.push(i === 0 ? `  ${c.bold("What should I do?")} ${l.trim()}` : "  " + l);
    });
  }

  out.push("");
  out.push(c.dim("-".repeat(Math.min(width, 72))));
  if (hidden > 0) {
    out.push(c.dim(`${plural(hidden, "package")} hidden (up to date or skipped). Use --all to show them.`));
  }
  if (report.summary.outdated === 0 && report.summary.total > 0 && !report.warnings.length) {
    out.push(c.green("Everything is up to date."));
  }
  out.push(c.dim("Read-only: nothing was changed. Made by Webfrens (webfrens.com)"));
  out.push("");
  return out.join("\n");
}

export function formatJson(report, { all = false } = {}) {
  const sorted = sortPackages(report.packages);
  const packages = all
    ? sorted
    : sorted.filter((p) => isOutdated(p) || p.error || p.security.issues.length || (!p.skipped && p.risk === "unknown"));
  const clean = packages.map((p) => {
    const { zeroX, changelogKind, ...rest } = p;
    return { ...rest, outdated: isOutdated(p), ...(zeroX ? { zeroX: true } : {}) };
  });
  return JSON.stringify({ ...report, packages: clean }, null, 2) + "\n";
}

export { stripAnsi };
