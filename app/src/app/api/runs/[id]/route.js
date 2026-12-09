// GET /api/runs/<id> — run status + log tail (the /runs/<id> page polls this).
import { requireLocal } from "../../../../lib/actions";
import { getRun, runLogTail } from "../../../../lib/db/index.mjs";

export const dynamic = "force-dynamic";

export async function GET(req, { params }) {
  const denied = requireLocal(req);
  if (denied) return denied;
  const { id } = await params;
  const run = await getRun(id);
  if (!run) return Response.json({ error: "no such run" }, { status: 404 });
  return Response.json({ run, log: await runLogTail(id) });
}
