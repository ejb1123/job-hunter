// POST /api/assistant/approve — the user's click on an approval card.
// Body: { id, decision: "approve" | "deny" }. The turn that is waiting on it
// (lib/assistant/run.mjs) continues or is told no.
import { requireLocal } from "../../../../lib/actions";
import { settleApproval } from "../../../../lib/assistant/run.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req) {
  const denied = requireLocal(req);
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  if (!body || typeof body.id !== "string" || !["approve", "deny"].includes(body.decision)) {
    return Response.json({ error: "expected { id, decision: approve | deny }" }, { status: 400 });
  }
  if (!settleApproval(body.id, body.decision)) {
    return Response.json({ error: "That request is no longer waiting (it timed out or the turn ended)." }, { status: 410 });
  }
  return Response.json({ ok: true });
}
