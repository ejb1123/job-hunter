// GET /api/files/<id> — serve a rendered file (PDF / Typst source) that is
// registered in generated_files. The id is the only input: the path comes
// from the registry and getFile() refuses anything resolving outside the
// repo. Localhost-only like every other route.
import fs from "node:fs";
import path from "node:path";
import { requireLocal } from "../../../../lib/actions";
import { getFile } from "../../../../lib/db/index.mjs";

export const dynamic = "force-dynamic";

const TYPES = { ".pdf": "application/pdf", ".typ": "text/plain; charset=utf-8", ".png": "image/png" };

export async function GET(req, { params }) {
  const denied = requireLocal(req);
  if (denied) return denied;
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) return Response.json({ error: "bad file id" }, { status: 400 });
  const f = await getFile(id);
  if (!f) return Response.json({ error: "no such file" }, { status: 404 });
  if (!f.exists) return Response.json({ error: `registered but missing on disk: ${f.path}` }, { status: 404 });
  const ext = path.extname(f.abs).toLowerCase();
  const name = path.basename(f.abs).replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(fs.readFileSync(f.abs), {
    headers: {
      "content-type": TYPES[ext] ?? "application/octet-stream",
      "content-disposition": `inline; filename="${name}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
