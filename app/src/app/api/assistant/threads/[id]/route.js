// GET    /api/assistant/threads/<id> — one thread with its timeline
// PATCH  { title }                   — rename
// DELETE                             — remove the thread and its messages
import { requireLocal } from "../../../../../lib/actions";
import {
  getAssistantThread, renameAssistantThread, deleteAssistantThread, ValidationError,
} from "../../../../../lib/db/index.mjs";

export const dynamic = "force-dynamic";

const guard = async (req, params, work) => {
  const denied = requireLocal(req);
  if (denied) return denied;
  try {
    return await work((await params).id);
  } catch (e) {
    if (e instanceof ValidationError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
};

export const GET = (req, { params }) =>
  guard(req, params, async (id) => {
    const thread = await getAssistantThread(id);
    if (!thread) return Response.json({ error: "No such thread" }, { status: 404 });
    const { session_id: _s, ...rest } = thread;
    return Response.json({ thread: rest });
  });

export const PATCH = (req, { params }) =>
  guard(req, params, async (id) => {
    const body = await req.json().catch(() => ({}));
    await renameAssistantThread(id, body.title);
    return Response.json({ ok: true });
  });

export const DELETE = (req, { params }) =>
  guard(req, params, async (id) => {
    await deleteAssistantThread(id);
    return Response.json({ ok: true });
  });
