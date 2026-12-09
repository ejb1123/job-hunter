// Shared wrapper for server actions (app/actions.js): the localhost guard,
// then the work, with validation failures turned into a message for the form
// instead of a crash. Every write the web UI makes goes through here; the
// values themselves are validated in lib/db/ (validate.mjs) and by the table
// constraints.
import { headers } from "next/headers";
import { ValidationError } from "./db/index.mjs";
import { localViolation } from "./actions";

/**
 * run(formData, async (f, formData) => message?) -> { ok, message } | { error }
 * `f` is the form as a plain object (last value wins per name).
 */
export async function run(formData, work) {
  try {
    const h = await headers();
    const why = localViolation((name) => h.get(name));
    if (why) return { error: why };
    if (!(formData instanceof FormData)) return { error: "malformed request" };
    const f = {};
    for (const [k, val] of formData.entries()) if (typeof val === "string") f[k] = val;
    const message = await work(f, formData);
    return { ok: true, message: message ?? "Saved" };
  } catch (e) {
    if (e instanceof ValidationError) return { error: e.message };
    // Constraint violations that slipped past validation: say so plainly.
    if (typeof e?.code === "string" && /^23/.test(e.code)) {
      return { error: `The database refused that change (${e.constraint ?? e.code}).` };
    }
    console.error("[action] unexpected failure:", e);
    return { error: `Something went wrong: ${e?.message ?? e}` };
  }
}
