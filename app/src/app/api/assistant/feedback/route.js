// POST /api/assistant/feedback — feedback from the user themselves: a thumbs-down on
// an assistant reply ({ messageId, threadId, comment? }) or free-form app
// feedback from the panel ({ kind, comment, page }). Filed with source "user".
import { requireLocal } from "../../../../lib/actions";
import { submitFeedback, one, ValidationError, FEEDBACK_KINDS } from "../../../../lib/db/index.mjs";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const denied = requireLocal(req);
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "malformed request" }, { status: 400 });
  const comment = String(body.comment ?? "").trim();
  const page = typeof body.page === "string" ? body.page.slice(0, 200) : "";
  try {
    let r;
    if (body.messageId != null) {
      const m = await one(
        "SELECT id, thread_id, content FROM assistant_messages WHERE id = $1 AND role = 'assistant'",
        [Number(body.messageId) || 0]
      );
      if (!m) return Response.json({ error: "That reply is no longer stored" }, { status: 404 });
      r = await submitFeedback({
        source: "user",
        kind: "assistant_behavior",
        area: "assistant reply",
        summary: comment ? comment.split("\n")[0].slice(0, 280) : `Thumbs down on a reply in thread ${m.thread_id} (message ${m.id})`,
        details: comment,
        evidence: { thread_id: m.thread_id, message_id: m.id, page, excerpt: m.content.slice(0, 600) },
      });
    } else {
      if (!comment) return Response.json({ error: "Write the feedback first" }, { status: 400 });
      r = await submitFeedback({
        source: "user",
        kind: FEEDBACK_KINDS.includes(body.kind) ? body.kind : "idea",
        area: page || "app",
        summary: comment.split("\n")[0].slice(0, 280),
        details: comment.includes("\n") || comment.length > 280 ? comment : "",
        evidence: { thread_id: body.threadId, page },
      });
    }
    return Response.json({ ok: true, id: r.id, created: r.created });
  } catch (e) {
    if (e instanceof ValidationError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
