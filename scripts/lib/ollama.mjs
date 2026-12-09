// Ollama/Gemma backend — DELIBERATE STUB: the model
// layer is architected so a local extraction-tier model can drop in later,
// but Ollama is not installed and nothing may pretend to run.
//
// When this gets built for real:
//   - POST http://127.0.0.1:11434/api/generate (or /api/chat), model gemma.
//   - Local models cannot load Claude Code skills, so the prompt template
//     must embed the distilled no-ai-slop rules directly — that text already
//     lives in scripts/prompts/no-ai-slop-distilled.txt (shared with the
//     claude backend via llm.mjs slopRules()); nothing new to write.
//   - Extraction-tier tasks only (worksheet keyword extraction, posting
//     parsing). Judgment tasks (adjudication, drafting, audits) stay on the
//     claude-headless backend: they edit files and must follow the
//     grounding workflow, which needs tool use.
//   - Same contract as claude-headless.run(): resolve {ok, exitCode,
//     resultText}, throw {code} errors; no tool use, so the caller applies
//     the model's output itself.
//   - Privacy holds by construction: 127.0.0.1, nothing leaves the machine.

export async function run() {
  const err = new Error(
    "ollama backend is a stub: intended for extraction-tier tasks on a local " +
      "Gemma once Ollama is installed. Set the LLM backend to claude-headless " +
      "(Settings → Automation; the default) to run judgment steps."
  );
  err.code = "backend-unavailable";
  throw err;
}
