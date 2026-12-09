// GET /api/assistant/threads — the thread list and today's usage.
import { requireLocal } from "../../../../lib/actions";
import { listAssistantThreads, assistantUsageToday } from "../../../../lib/db/index.mjs";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const denied = requireLocal(req);
  if (denied) return denied;
  const [threads, usage] = await Promise.all([listAssistantThreads(), assistantUsageToday()]);
  return Response.json({ threads, usage });
}
