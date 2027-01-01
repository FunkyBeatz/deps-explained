# deps-explained

[![CI](https://github.com/FunkyBeatz/deps-explained/actions/workflows/ci.yml/badge.svg)](https://github.com/FunkyBeatz/deps-explained/actions/workflows/ci.yml)

**Outdated npm packages explained in plain English. No AI, no login.**

![deps-explained terminal output](docs/screenshot.png)

Saw a "new version available" notice, or `npm outdated` showing a table you don't understand? `deps-explained` tells you, for each outdated package, what it does, how risky the update is, whether your version has known security issues, and whether the newest version shows supply-chain warning signs. It only reads. It never changes your files.

## Quick start

Run it inside your project folder (the one with `package.json`):

```bash
npx github:FunkyBeatz/deps-explained
```

It runs straight from GitHub: no npm account needed. The first run downloads it; later runs reuse the cache. Nothing is installed permanently. You need Node.js 18 or newer.

### Options

| Option | What it does |
| --- | --- |
| `--json` | Print the report as JSON, for scripts and tools |
| `--all` | Also show packages that are already up to date |
| `--prod` | Skip `devDependencies` |
| `--no-color` | Turn off colors (`NO_COLOR` is respected too) |
| `--ci` | Exit with code 1 if known security issues are found |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show the version |

You can also pass a folder: `npx github:FunkyBeatz/deps-explained ./my-app`.

Flags go after the GitHub package name, for example: `npx github:FunkyBeatz/deps-explained --json`.

By default the exit code is 0, because the report is informational.

## What you need

- Run it from your project's root folder (the one with `package.json`).
- Node.js 18 or newer.
- Ideally run `npm install` first so `node_modules` or a lockfile exists.
- It only checks npm/JavaScript projects, not Python or other languages.

## Try it in 30 seconds

1. Make a tiny sample project (works on Windows, macOS, and Linux):

```bash
mkdir deps-explained-demo
cd deps-explained-demo
```

2. Save this as `package.json` in that folder:

```json
{
  "name": "deps-explained-demo",
  "private": true,
  "dependencies": {
    "lodash": "4.17.15",
    "axios": "0.21.0",
    "express": "4.17.1"
  },
  "devDependencies": {
    "minimist": "1.2.0"
  }
}
```

3. Install, then run the tool:

```bash
npm install
npx github:FunkyBeatz/deps-explained
```

## What you see per package

- **What it does**: the package description from the npm registry.
- **Versions**: the version you have and the latest version.
- **Risk label**: how likely the update is to break your project.
- **Release notes**: a link to the changelog or GitHub releases.
- **Security**: known security issues in *your* version, with severity, and whether the latest version fixes them.
- **Red flags**: supply-chain warning signs on the latest version.
- **Good to know**: changes that are usually harmless, such as a maintainer list that changed over the years.
- **What should I do?**: one short line of advice.

The version you have is read from `node_modules/<package>/package.json`. If the package is not installed, `package-lock.json` is used, then the version in `package.json`.

## Risk labels

| Update type | Label | Meaning |
| --- | --- | --- |
| Patch (`1.2.3` to `1.2.4`) | **Safe update** | Bug fixes only. Very unlikely to break anything. |
| Minor (`1.2.3` to `1.3.0`) | **Probably safe** | New features, old features keep working. Give your project a quick test. |
| Major (`1.2.3` to `2.0.0`) | **Can break things** | Big changes are allowed. Read the release notes and test well. |

Packages below version 1.0 (like `0.21.1`) are special: a minor bump can break things, so it gets **Can break things**.

## Security checks

Your installed version is checked against [OSV.dev](https://osv.dev), a free, open database of known vulnerabilities. For each issue you see the severity (critical, high, moderate, low), a short summary and the advisory IDs. The tool also checks the latest version, so it can tell you if updating fixes the problems.

## Supply-chain checks

Recent npm attacks, such as the 2025 Shai-Hulud worm and hijacked packages, often show a few patterns. `deps-explained` looks for them on the latest version:

- **Very new release**: the latest version was published less than 7 days ago. Waiting a few days is safer, because hijacked versions are often found and removed quickly.
- **New publisher**: the latest version was published by someone who was not a maintainer when your version was published. This is often a normal handover, so it is only a warning when the latest release is also less than 7 days old. Releases made through npm trusted publishing (shown as "GitHub Actions") are matched to the person who approved them.
- **Maintainer list changed**: shown as "Good to know", because this is common over time.
- **Install scripts**: the latest version adds or changes a `preinstall`, `install` or `postinstall` script. These scripts run automatically when a package is installed, and recent worms used them to spread.

These are warning signs, not proof that something is wrong.

## Privacy

- **Read-only**: never edits `package.json`, lockfiles or `node_modules`, and never installs or updates anything.
- **No AI**, no login, no API keys, no telemetry.
- **Zero dependencies**.
- Only contacts `registry.npmjs.org` (package info) and `api.osv.dev` (security issues). It sends package names and versions, never your code.

## FAQ

**My framework says "New version available". What does that mean?**
Some tools, like Astro, show a notice when a newer version of the framework exists. That is only a hint. Run `npx github:FunkyBeatz/deps-explained` in the same project to see if that update is a safe patch, a minor update, or a major update that can break things, and whether it fixes security issues.

**Does this update my packages?**
No. It only explains. You decide what to update, for example with `npm install package@latest`.

**Why does it say "Wait"?**
The latest version is very new or has warning signs. Waiting a few days gives the community time to spot problems.

**It says a package is "Can break things" but I need the security fix. What now?**
Update on a separate branch or copy of your project, read the release notes, and test your app before keeping the update.

**Does it work with yarn, pnpm or bun?**
It reads versions from `node_modules`, so it works after installing with any of them. Without `node_modules`, it reads `package-lock.json`, or falls back to the version range in `package.json`.

**Why is a package marked "Could not check"?**
It may not exist on the npm registry, be installed from git, or the registry could not be reached. Check your internet connection and try again.

**Can I use it in CI?**
Yes. Use `--json` for machine-readable output and `--ci` to fail when known security issues are found.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `No package.json found in ...` | You are not in a Node project folder. `cd` into the folder that has `package.json`. Python and other projects are not supported. |
| `npm error could not determine executable to run` | Use `npx github:FunkyBeatz/deps-explained`, not `npx deps-explained`. |
| Versions look wrong or missing | The tool reads installed versions from `node_modules` first, then `package-lock.json`, then the range in `package.json`. Without `npm install`, it falls back to the lockfile or that range, so versions may be approximate. Run `npm install` first when you can. |
| Security or latest-version info is missing | The tool needs internet to reach the public npm registry (`registry.npmjs.org`) and OSV (`api.osv.dev`). |

## Development

```bash
git clone https://github.com/FunkyBeatz/deps-explained.git
cd deps-explained
npm test
node bin/deps-explained.js --help
```

## License

MIT © FunkyBeatz

---

<sub>Made by [Webfrens](https://webfrens.com)</sub>
