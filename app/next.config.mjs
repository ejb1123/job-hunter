/** @type {import('next').NextConfig} */
export default {
  // Don't auto-generate app/CLAUDE.md + app/AGENTS.md — the project
  // rules live in the repo-root CLAUDE.md and must not be shadowed.
  agentRules: false,
  // The launchd service serves app/.next. A build for testing must not
  // replace those files under the running service: build and start a
  // second instance with JOBHUNTER_DIST_DIR=.next-test instead.
  distDir: process.env.JOBHUNTER_DIST_DIR || ".next",
  // The Agent SDK finds its bundled Claude Code binary relative to its own
  // files in node_modules; bundling it into a route would break that lookup.
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"],
};
