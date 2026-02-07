# SimpleClaw

Standalone Electron app for running OpenClaw Gateway on macOS (arm64).

## Dev

1. Build OpenClaw at repo root:

```bash
pnpm build
```

2. Prepare resources:

```bash
cd simpleclaw
SIMPLECLAW_FETCH_CLAUDE=1 pnpm build:resources
```

3. Run app:

```bash
pnpm dev
```

## Build

```bash
cd simpleclaw
pnpm dist
```

## Update feed

Configured for Cloudflare R2 generic provider:

- `https://macclaw.app/simpleclaw/`
