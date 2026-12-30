export class HttpError extends Error {
  constructor(message, { status = null, offline = false } = {}) {
    super(message);
    this.status = status;
    this.offline = offline;
  }
}

/** fetch with a timeout and friendly errors. */
export async function fetchJson(fetchImpl, url, { method = "GET", body, timeoutMs = 15000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      body,
      signal: controller.signal,
      headers: {
        accept: "application/json",
        "user-agent": "deps-explained (https://github.com/FunkyBeatz/deps-explained)",
        ...(body ? { "content-type": "application/json" } : {}),
        ...headers,
      },
    });
  } catch (err) {
    const aborted = err && (err.name === "AbortError" || controller.signal.aborted);
    throw new HttpError(aborted ? `Timed out after ${Math.round(timeoutMs / 1000)}s` : "Network error", {
      offline: true,
    });
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404) throw new HttpError("Not found", { status: 404 });
  if (!res.ok) throw new HttpError(`HTTP ${res.status}`, { status: res.status });
  try {
    return await res.json();
  } catch {
    throw new HttpError("Invalid response");
  }
}

/** Run tasks with a concurrency limit, keeping result order. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker);
  await Promise.all(workers);
  return results;
}
