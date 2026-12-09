// GET /api/nav — the counts shown in the sidebar. Read-only.
import { requireLocal } from "../../../lib/actions";
import { loadAttention } from "../../../lib/attention";
import { feedbackCounts } from "../../../lib/db/index.mjs";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const denied = requireLocal(req);
  if (denied) return denied;
  const [a, fb] = await Promise.all([loadAttention(), feedbackCounts()]);
  return Response.json({
    attention: a.attention,
    active: a.active,
    postings: a.postings.length,
    facts: a.openFacts.length,
    feedback: fb.open,
  });
}
