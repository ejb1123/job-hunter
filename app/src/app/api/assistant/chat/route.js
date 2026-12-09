// POST /api/assistant/chat — one assistant turn, streamed back as
// newline-delimited JSON events (lib/assistant/run.mjs lists them).
// Body: { threadId?, message, context? }. Localhost + same-origin only.
// Closing the connection (Stop, or the tab going away) aborts the turn.
import { requireLocal } from "../../../../lib/actions";
import { ValidationError } from "../../../../lib/db/index.mjs";
import { runTurn } from "../../../../lib/assistant/run.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req) {
  const denied = requireLocal(req);
  if (denied) return denied;
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "malformed request" }, { status: 400 });
  }

  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());
  const enc = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream({
    start(controller) {
      const emit = (event) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(event) + "\n"));
        } catch {
          closed = true;
        }
      };
      runTurn({ threadId: body.threadId ?? null, message: body.message, context: body.context, emit, signal: abort.signal })
        .catch((e) => {
          const expected = e instanceof ValidationError || e?.code === "quota-exceeded";
          if (!expected) console.error("[assistant] turn crashed:", e);
          emit({ t: "error", code: e?.code ?? (expected ? "invalid" : "crashed"), message: expected ? e.message : `Something went wrong: ${e?.message ?? e}` });
          emit({ t: "done", status: "error" });
        })
        .finally(() => {
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              /* already closed by the client */
            }
          }
        });
    },
    cancel() {
      closed = true;
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
