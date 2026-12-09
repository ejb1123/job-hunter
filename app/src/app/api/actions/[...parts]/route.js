// POST /api/actions/<action>[/<id>] — start a pipeline action as a tracked
// run. Localhost + same-origin only (lib/actions.requireLocal); the action
// whitelist and id validation live in lib/actions.startRun. Returns the run
// id; watch it at /runs/<id> or GET /api/runs/<id>.
import { requireLocal, startRun } from "../../../../lib/actions";

export const dynamic = "force-dynamic";

export async function POST(req, { params }) {
  const denied = requireLocal(req);
  if (denied) return denied;

  const { parts } = await params;
  const [action, arg, ...rest] = parts ?? [];
  if (!action || rest.length) {
    return Response.json({ error: "expected /api/actions/<action>[/<id>]" }, { status: 400 });
  }
  const res = startRun(action, arg);
  if (res.error) return Response.json({ error: res.error }, { status: res.status });
  return Response.json({ id: res.id, watch: `/runs/${res.id}` }, { status: 202 });
}
