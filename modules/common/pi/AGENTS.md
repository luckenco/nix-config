# PI AGENT CONFIG

Pi configuration root at `~/.pi`. `agent/settings.json` managed keys, `agent/mcp.json`, `agent/web-search.json` tool exposure, `agent/extensions/codex-fast.ts`, `agent/prompts/*.md`, and `~/.pi/AGENTS.md` are managed by Nix (see `modules/common/pi.nix` in `~/Code/nix-config`) - edit them there, not here. Keep this file at `~/.pi/AGENTS.md` rather than `~/.pi/agent/AGENTS.md` so Pi loads it only when working inside `~/.pi` instead of injecting it across all projects.

## Structure

- `agent/settings.json` - models, theme, and npm packages (`pi-web-access`, `@plannotator/pi-extension`), plus `+codemode`.
- `agent/web-search.json` - `pi-web-access` settings (`toolExposure: "deferred"`, `toolActivation: "none"`, so web tools run via `codemode` without per-turn schema bloat) merged non-destructively with any provider credentials.
- `agent/extensions/codex-fast.ts` - OpenAI ChatGPT OAuth `serviceTier: "priority"` toggle (`/fast`), with runtime state in `agent/extensions/codex-fast.json`.
- `agent/prompts/` - zero-overhead slash prompt templates (`/implement`, `/handoff`, `/verify-pr`, `/blast-radius`).
- `agent-breakdown` (and `pi-breakdown` shortcut) - standalone CLIs installed on `PATH` by `pi.nix` that aggregate device-wide token/session usage across Pi, Codex, Antigravity, Claude Code, OMP, and OpenCode (plus `~/traces`) using the Kitty graphics protocol in Rex/Ghostty.

## Skills

- `~/.agents/skills/` - canonical cross-agent skills directory, natively discovered by Pi, Antigravity, and Codex. Do not duplicate or symlink `~/.agents/skills/*` into `~/.pi/agent/skills/`.
- Prefer repo-local `.agents/skills/` for framework or project-specific skills, and set `disable-model-invocation: true` on manual-only skills so they pay zero always-on prompt tax.

## MCP

Servers (`linear`, `chrome-devtools`) are configured in `agent/mcp.json` using Pi's default `"codemode"` exposure so scripts query them via `api()` without `tool_search` schema dumps. Manage OAuth with `pi mcp login|logout` (`agent/mcp-auth.json`).

## Runtime state

Never edit, print, or commit: `auth.json`, `models-store.json`, `mcp-auth.json`, `web-search.json` secrets, `mcp.log*`, `trust.json`, `sessions/`, `.DS_Store`.
