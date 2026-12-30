import { fetchJson, HttpError } from "./http.js";

export const REGISTRY = "https://registry.npmjs.org";

export function registryUrl(name) {
  // Scoped names must be encoded: @scope/name -> @scope%2Fname
  return `${REGISTRY}/${name.startsWith("@") ? name.replace("/", "%2F") : encodeURIComponent(name)}`;
}

export async function fetchPackument(fetchImpl, name, { timeoutMs } = {}) {
  try {
    return await fetchJson(fetchImpl, registryUrl(name), { timeoutMs });
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) {
      return { notFound: true };
    }
    throw err;
  }
}

const LIFECYCLE = ["preinstall", "install", "postinstall"];

export function lifecycleScripts(versionDoc) {
  const scripts = (versionDoc && versionDoc.scripts) || {};
  const out = {};
  for (const key of LIFECYCLE) {
    if (typeof scripts[key] === "string" && scripts[key].trim()) out[key] = scripts[key];
  }
  return out;
}

function userName(u) {
  if (!u) return null;
  if (typeof u === "string") return u;
  return typeof u.name === "string" ? u.name : null;
}

const AUTOMATION = new Set(["GitHub Actions", "npm-cli-bot", "GitLab CI"]);

/**
 * Who really published a version. With trusted publishing (OIDC) npm records
 * _npmUser as "GitHub Actions"; the human behind it is in _npmUser.approver, if any.
 * Fully automated trusted releases have no approver, so publisher is null.
 */
export function publisherOf(u) {
  if (!u) return { publisher: null, automated: false, account: null };
  const account = userName(u);
  const automated = AUTOMATION.has(account) || Boolean(u.trustedPublisher) || /oidc/i.test(u.email || "");
  if (automated) {
    const approver = u.approver && typeof u.approver.name === "string" ? u.approver.name : null;
    return { publisher: approver, automated: true, account };
  }
  return { publisher: account, automated: false, account };
}

function maintainerNames(list) {
  if (!Array.isArray(list)) return null;
  return list.map((m) => userName(m)).filter(Boolean).sort();
}

/** Turn a repository field into a https URL. */
export function normalizeRepoUrl(repository, homepage) {
  let url = null;
  if (typeof repository === "string") url = repository;
  else if (repository && typeof repository.url === "string") url = repository.url;
  if (!url && typeof homepage === "string") url = homepage;
  if (!url) return null;
  url = url.trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url}`;
  url = url
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^ssh:\/\/git@/, "https://")
    .replace(/^git@([^:]+):/, "https://$1/")
    .replace(/^http:\/\//, "https://");
  if (/^github:/.test(url)) url = url.replace(/^github:/, "https://github.com/");
  url = url.replace(/\.git$/, "").replace(/#.*$/, "");
  if (!/^https:\/\//.test(url)) return null;
  return url;
}

export function changelogUrl(repoUrl, name) {
  if (repoUrl) {
    const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)/.exec(repoUrl);
    if (m) return { url: `https://github.com/${m[1]}/${m[2]}/releases`, kind: "releases" };
    return { url: repoUrl, kind: "repository" };
  }
  return { url: `https://www.npmjs.com/package/${name}?activeTab=versions`, kind: "npm" };
}

/**
 * Extract the facts we need about current and latest from a packument.
 */
export function inspectPackument(doc, current) {
  const tags = doc["dist-tags"] || {};
  const latest = typeof tags.latest === "string" ? tags.latest : null;
  const versions = doc.versions || {};
  const time = doc.time || {};
  const latestDoc = latest ? versions[latest] : null;
  const currentDoc = current ? versions[current] : null;

  const latestPublished = latest && time[latest] ? time[latest] : null;

  const currentPublisher = currentDoc ? publisherOf(currentDoc._npmUser) : null;
  const latestPublisher = latestDoc ? publisherOf(latestDoc._npmUser) : null;
  const currentMaintainers = currentDoc ? maintainerNames(currentDoc.maintainers) : null;
  const latestMaintainers = latestDoc ? maintainerNames(latestDoc.maintainers) : null;

  const repoUrl = normalizeRepoUrl(
    (latestDoc && latestDoc.repository) || doc.repository,
    (latestDoc && latestDoc.homepage) || doc.homepage,
  );

  return {
    description: (latestDoc && latestDoc.description) || doc.description || null,
    latest,
    latestPublished,
    latestDeprecated: latestDoc && latestDoc.deprecated ? String(latestDoc.deprecated) : null,
    currentFound: Boolean(currentDoc),
    currentPublished: current && time[current] ? time[current] : null,
    currentPublisher,
    latestPublisher,
    currentMaintainers,
    latestMaintainers,
    currentScripts: currentDoc ? lifecycleScripts(currentDoc) : null,
    latestScripts: latestDoc ? lifecycleScripts(latestDoc) : null,
    repoUrl,
  };
}
