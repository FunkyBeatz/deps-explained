import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createColors } from "./colors.js";
import { readProject, ProjectError } from "./project.js";
import { analyzeProject } from "./analyze.js";
import { formatReport, formatJson } from "./format.js";

export const HELP = `deps-explained - outdated npm packages explained in plain English

Usage
  npx github:FunkyBeatz/deps-explained [options] [folder]

Options
  --json        Print machine-readable JSON instead of text
  --all         Also list packages that are already up to date
  --prod        Skip devDependencies
  --no-color    Turn off colors (NO_COLOR is respected too)
  --ci          Exit with code 1 if known security issues are found
  -h, --help    Show this help
  -v, --version Show the version number

What it does
  Reads your package.json and lockfile, looks up each package on the
  npm registry and checks OSV.dev for known security issues.
  It never changes files, never installs anything, needs no login
  and uses no AI.

Exit codes
  0  finished (the report is informational)
  1  could not run (for example no package.json), or --ci found security issues
`;

export function parseArgs(argv) {
  const opts = {
    json: false,
    all: false,
    prod: false,
    color: true,
    ci: false,
    help: false,
    version: false,
    dir: null,
  };
  for (const arg of argv) {
    switch (arg) {
      case "--json": opts.json = true; break;
      case "--all": opts.all = true; break;
      case "--prod": case "--production": opts.prod = true; break;
      case "--no-color": case "--no-colors": opts.color = false; break;
      case "--ci": opts.ci = true; break;
      case "-h": case "--help": opts.help = true; break;
      case "-v": case "--version": opts.version = true; break;
      default:
        if (arg.startsWith("-")) return { error: `Unknown option: ${arg}` };
        if (opts.dir) return { error: "Please give only one folder." };
        opts.dir = arg;
    }
  }
  return { opts };
}

export function readVersion() {
  const pkgPath = fileURLToPath(new URL("../package.json", import.meta.url));
  return JSON.parse(readFileSync(pkgPath, "utf8")).version;
}

/** Run the CLI. Returns the exit code. Streams and env are injectable for tests. */
export async function main(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;
  const fetchImpl = io.fetch ?? globalThis.fetch;

  const parsed = parseArgs(argv);
  if (parsed.error) {
    stderr.write(`${parsed.error}\nRun "deps-explained --help" for usage.\n`);
    return 1;
  }
  const opts = parsed.opts;
  if (opts.help) {
    stdout.write(HELP);
    return 0;
  }
  if (opts.version) {
    stdout.write(`${readVersion()}\n`);
    return 0;
  }

  const dir = resolve(io.cwd ?? process.cwd(), opts.dir ?? ".");
  let project;
  try {
    project = readProject(dir, { prod: opts.prod });
  } catch (err) {
    if (err instanceof ProjectError) {
      stderr.write(`deps-explained: ${err.message}\n`);
      return 1;
    }
    throw err;
  }

  const colorEnabled =
    opts.color &&
    !opts.json &&
    !env.NO_COLOR &&
    env.TERM !== "dumb" &&
    Boolean(stdout.isTTY || env.FORCE_COLOR);
  const colors = createColors(colorEnabled);

  const report = await analyzeProject(project, {
    fetch: fetchImpl,
    now: io.now ?? Date.now(),
    concurrency: 6,
    timeoutMs: 15000,
  });

  if (opts.json) {
    stdout.write(formatJson(report, { all: opts.all }));
  } else {
    stdout.write(formatReport(report, { colors, all: opts.all, columns: stdout.columns }));
  }

  if (opts.ci && report.summary.securityIssues > 0) return 1;
  return 0;
}
