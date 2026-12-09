// POST /api/assistant/briefing — write (or rewrite) today's briefing. One
// assistant turn; the Today page reads the stored copy on every load.
import { requireLocal } from "../../../../lib/actions";
import { generateBriefing } from "../../../../lib/assistant/briefing.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req) {
  const denied = requireLocal(req);
  if (denied) return denied;
  try {
    const briefing = await generateBriefing({ source: "manual" });
    return Response.json({ briefing });
  } catch (e) {
    const expected = e?.code === "quota-exceeded" || e?.code === "run-failed";
    if (!expected) console.error("[assistant] briefing failed:", e);
    return Response.json({ error: e?.message ?? String(e), code: e?.code ?? "crashed" }, { status: e?.code === "quota-exceeded" ? 429 : 500 });
  }
}
