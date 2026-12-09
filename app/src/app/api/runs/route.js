// GET /api/runs — recent runs (newest first).
import { requireLocal } from "../../../lib/actions";
import { listRuns } from "../../../lib/db/index.mjs";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const denied = requireLocal(req);
  if (denied) return denied;
  return Response.json({ runs: await listRuns() });
}
