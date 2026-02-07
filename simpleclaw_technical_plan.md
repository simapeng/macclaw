# SimpleClaw Electron App Technical Plan

## Scope Summary
- Target: macOS only, Apple Silicon (arm64)
- Electron: 40.1.0 (fixed)
- App is self-contained (no external Node install required)
- Gateway runs as a child process; closing the window quits the App and terminates the Gateway
- WhatsApp Web only (V1)
- Auth methods supported: Claude setup-token + OpenAI Codex OAuth
- Gemini CLI OAuth is **not** supported
- Config + credentials live in a private App directory

## Core Decisions (Confirmed)
- Gateway and all required binaries are bundled into the Electron app
- `OPENCLAW_STATE_DIR` is set to `app.getPath("userData")/openclaw`
- Claude CLI is bundled at build time via `curl -fsSL https://claude.ai/install.sh | bash`
- OpenAI Codex OAuth uses internal helper `loginOpenAICodex`, not CLI wizard
- WhatsApp login uses Gateway HTTP `tools/invoke` with `whatsapp_login`
- Default model order: prefer Claude first, then Codex

## Architecture Overview

### Process Model
- Electron main process spawns the OpenClaw Gateway as a child process
- The child process uses the bundled `openclaw.mjs` entry and `dist/**` runtime
- Window close -> App quit -> Gateway process is terminated

### Bundled Resources
- `resources/openclaw/`
  - `openclaw.mjs`
  - `dist/**`
  - `extensions/**`
- `resources/claude/claude`
  - Built-time extracted binary

### Environment Variables
Set when spawning Gateway:
- `OPENCLAW_STATE_DIR=<userData>/openclaw`
- `OPENCLAW_CONFIG_PATH=<userData>/openclaw/openclaw.json`
- `OPENCLAW_BUNDLED_PLUGINS_DIR=<resources>/openclaw/extensions`
- `PATH=<resources>/claude:<PATH>`

### Gateway Startup
- Command:
  - `openclaw.mjs gateway --bind loopback --port 18789`
- `cwd=<resources>/openclaw`
- `stdio=pipe` (capture logs)

## Data Layout
Private directory:
```
<userData>/openclaw/
  openclaw.json
  agents/main/agent/auth-profiles.json
  web/    # WhatsApp session data
```

## Config Strategy

### Default Config (First Launch)
```json5
{
  gateway: { mode: "local", bind: "loopback", port: 18789 },
  channels: { whatsapp: { enabled: true } },
  agents: {
    defaults: {
      model: { primary: "anthropic/claude-opus-4-5" }
    }
  }
}
```

### Auth Updates
- Claude setup-token -> `auth-profiles.json` (token)
- Codex OAuth -> `auth-profiles.json` (oauth)
- Sync `config.auth.profiles` accordingly

## Auth Flows

### Claude setup-token (PTY)
- Use `node-pty` in main process
- Run `claude setup-token`
- Parse output for URL and token
- UI shows:
  - Open login link button
  - Token input box (paste)
- Write into `auth-profiles.json` with provider `anthropic`

### OpenAI Codex OAuth
- Call `loginOpenAICodex` directly from Electron
- Open system browser for OAuth
- Write profile `openai-codex:default`
- Set default model: `openai-codex/gpt-5.2`

## WhatsApp QR Login

### Flow
- Call Gateway HTTP:
  - `POST /tools/invoke` with `whatsapp_login` + `action=start`
  - Render `qrDataUrl`
- Poll:
  - `POST /tools/invoke` with `action=wait`

### Allowlist
- UI asks for one or more phone numbers
- Write to config:
  - `channels.whatsapp.dmPolicy = "allowlist"`
  - `channels.whatsapp.allowFrom = [numbers]`

## Exit Behavior
- Close window => App quits
- App quit => Gateway child process terminated

## Updates
- App auto-update only
- Gateway is updated only via App update

## Open Questions (None)
All required decisions confirmed.

---

# Implementation Breakdown

## Phase 0: Repo + Base Setup
1. Create `simpleclaw/` Electron app scaffold
2. Pin Electron to `40.1.0`
3. Configure macOS arm64 build target

## Phase 1: Build Pipeline
4. Build OpenClaw (`pnpm build`)
5. Copy `openclaw.mjs` + `dist/**` -> `resources/openclaw/`
6. Build-time Claude CLI install -> copy to `resources/claude/`
7. Verify resource executability

## Phase 2: Gateway Process
8. Implement gateway spawn with env injection
9. Capture stdout/stderr for logs
10. Terminate child on app quit

## Phase 3: Config + State Init
11. Create `<userData>/openclaw` on launch
12. Write default `openclaw.json` if missing
13. Initialize `auth-profiles.json` if missing

## Phase 4: Claude Auth
14. node-pty session to run `claude setup-token`
15. Parse URL/token from output
16. Persist token to `auth-profiles.json`

## Phase 5: Codex OAuth
17. Integrate `loginOpenAICodex`
18. Persist OAuth profile + default model

## Phase 6: WhatsApp QR
19. Implement QR fetch via `/tools/invoke`
20. Poll for login completion
21. Apply `dmPolicy` + `allowFrom`

## Phase 7: UI
22. Dashboard: Gateway status + logs
23. Auth page: Claude + Codex
24. WhatsApp page: QR + allowlist

