// POST /api/watchlist/check {company} — mark a local-watchlist company as
// checked today (watchlist.last_checked). Localhost + same-origin only, like
// every action route.
import { requireLocal } from "../../../../lib/actions";
import { markWatchlistChecked } from "../../../../lib/db/index.mjs";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const denied = requireLocal(req);
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const company = typeof body.company === "string" ? body.company.trim() : "";
  if (!company || company.length > 120) {
    return Response.json({ error: "expected {company: <watchlist name>}" }, { status: 400 });
  }
  const date = await markWatchlistChecked(company);
  if (!date) return Response.json({ error: `"${company}" is not on the watchlist` }, { status: 404 });
  return Response.json({ ok: true, company, last_checked: date });
}
