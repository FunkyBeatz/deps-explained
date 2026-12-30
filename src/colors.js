const CODES = {
  bold: [1, 22],
  dim: [2, 22],
  underline: [4, 24],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  blue: [34, 39],
  magenta: [35, 39],
  cyan: [36, 39],
  gray: [90, 39],
};

/** Tiny ANSI helper. When disabled every function returns plain text. */
export function createColors(enabled) {
  const out = { enabled: Boolean(enabled) };
  for (const [name, [open, close]] of Object.entries(CODES)) {
    out[name] = (text) => (enabled ? `\u001b[${open}m${text}\u001b[${close}m` : String(text));
  }
  return out;
}

export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return String(text).replace(/\u001b\[[0-9;]*m/g, "");
}
