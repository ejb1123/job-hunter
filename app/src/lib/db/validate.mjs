// Server-side input validation for everything the web UI and CLI can write.
// Each helper returns the cleaned value or throws ValidationError — callers
// (server actions, scripts/jh) turn that into a message for the human; the
// table CHECK constraints are the backstop, not the first line.
export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

const fail = (msg) => {
  throw new ValidationError(msg);
};

const blank = (v) => v == null || (typeof v === "string" && v.trim() === "");

/** Trimmed single-line-ish string. opts: {max=500, required=false} */
export function str(v, label, { max = 500, required = false } = {}) {
  if (blank(v)) return required ? fail(`${label} is required`) : null;
  const s = String(v).trim();
  if (s.length > max) fail(`${label} is too long (${s.length} > ${max} characters)`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) fail(`${label} contains control characters`);
  return s;
}

/** Multi-line text (markdown bodies). Line endings normalized to \n. */
export function text(v, label, { max = 400_000, required = false } = {}) {
  if (blank(v)) return required ? fail(`${label} is required`) : "";
  const s = String(v).replace(/\r\n?/g, "\n");
  if (s.length > max) fail(`${label} is too long (${s.length} > ${max} characters)`);
  if (s.includes("\u0000")) fail(`${label} contains a NUL byte`);
  return s;
}

export function int(v, label, { min = -2147483648, max = 2147483647, required = false } = {}) {
  if (blank(v)) return required ? fail(`${label} is required`) : null;
  const n = Number(v);
  if (!Number.isInteger(n)) fail(`${label} must be a whole number`);
  if (n < min || n > max) fail(`${label} must be between ${min} and ${max}`);
  return n;
}

export function num(v, label, { min = -Infinity, max = Infinity, required = false } = {}) {
  if (blank(v)) return required ? fail(`${label} is required`) : null;
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`${label} must be a number`);
  if (n < min || n > max) fail(`${label} must be between ${min} and ${max}`);
  return n;
}

export function bool(v) {
  return v === true || v === "true" || v === "on" || v === "1" || v === 1;
}

export function oneOf(v, label, allowed, { required = false } = {}) {
  if (blank(v)) return required ? fail(`${label} is required`) : null;
  const s = String(v).trim();
  if (!allowed.includes(s)) fail(`${label} must be one of: ${allowed.join(", ")}`);
  return s;
}

/** Calendar date YYYY-MM-DD that actually exists. */
export function date(v, label, { required = false } = {}) {
  if (blank(v)) return required ? fail(`${label} is required`) : null;
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) fail(`${label} must be a date (YYYY-MM-DD)`);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) {
    fail(`${label} is not a real calendar date`);
  }
  return s;
}

/** http(s) URL only — these get rendered as links. */
export function url(v, label, { required = false, max = 2000 } = {}) {
  const s = str(v, label, { max, required });
  if (s == null) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    fail(`${label} is not a valid URL`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") fail(`${label} must be an http(s) URL`);
  return s;
}

export function email(v, label, { required = false } = {}) {
  const s = str(v, label, { max: 254, required });
  if (s == null) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail(`${label} is not a valid email address`);
  return s;
}

/** Lowercase id for slugs/keys: letters, digits, single dashes. */
export function slug(v, label, { required = true, max = 80, pattern = /^[a-z0-9][a-z0-9._-]*$/ } = {}) {
  const s = str(v, label, { max, required });
  if (s == null) return null;
  if (!pattern.test(s)) fail(`${label} may only contain lowercase letters, digits, dots and dashes`);
  if (s.includes("..")) fail(`${label} may not contain ".."`);
  return s;
}

/** Comma- or newline-separated list -> trimmed unique strings. */
export function list(v, label, { maxItems = 200, maxLen = 200 } = {}) {
  const items = (Array.isArray(v) ? v : String(v ?? "").split(/[\n,]/))
    .map((s) => String(s).trim())
    .filter(Boolean);
  if (items.length > maxItems) fail(`${label} has too many items (${items.length} > ${maxItems})`);
  for (const it of items) if (it.length > maxLen) fail(`${label}: "${it.slice(0, 30)}…" is too long`);
  return [...new Set(items)];
}
