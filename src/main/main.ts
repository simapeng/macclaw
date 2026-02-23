import { createHash, randomBytes as cryptoRandomBytes } from "node:crypto";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import { createServer as createHttpServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { IPty } from "@lydell/node-pty";
import { spawn } from "node:child_process";
import type {
  AntigravityOAuthResult,
  AuthProfileSummary,
  BrowserControlStatus,
  BrowserDetectResult,
  BrowserExecutableInfo,
  BrowserLaunchResult,
  BrowserPickResult,
  BrowserStopResult,
  BrowserTestResult,
  ChatMessage,
  ClaudeStartResult,
  CodexOAuthResult,
  GeminiOAuthResult,
  GatewayStatus,
  ModelApiKeyProviderId,
  ModelApiKeyProviderOption,
  SetModelApiKeyRequest,
  SetModelApiKeyResult,
  SendChatMessageRequest,
  SendChatMessageResult,
  SessionSummary,
  SimpleClawConfig,
  TelegramAllowlistMutationResult,
  TelegramBindRequest,
  TelegramBindResult,
  TelegramCaptureIdRequest,
  TelegramCaptureIdResult,
  WhatsAppAllowlistMutationResult,
  WhatsAppLoginResult,
  WhatsAppLogoutResult,
  ProFeatureKey,
  ProFeatureStatus,
  ProFeaturesConfig,
  ProFeatureSetKeyResult,
  SkillInfo,
  SkillsListResult,
  SkillInstallResult,
  SkillUninstallResult
} from "../shared/ipc";

// Define __dirname and __filename for ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Access electron modules
let app: any, BrowserWindow: any, ipcMain: any, shell: any, dialog: any, updater: any;
let isDev: boolean = false;

// Import electron-updater first
const updaterModulePromise = import("electron-updater").catch((err) => {
  console.warn("[updater] failed to import electron-updater:", err);
  return null;
});

// Initialize electron modules - Electron injects these into the ESM namespace at runtime
// This uses a small delay to allow Electron to set up the module system
const initPromise = new Promise<void>((resolve) => {
  // First attempt: try to import immediately (might work if Electron has already set it up)
  let resolved = false;
  const attempts = 50; // Try up to 50 times over 5 seconds
  let attemptCount = 0;

  const tryInit = async () => {
    try {
      // Try dynamic import - Electron should have hooked this to provide the module
      const electron = await import("electron");
      app = (electron as any).app;
      BrowserWindow = (electron as any).BrowserWindow;
      ipcMain = (electron as any).ipcMain;
      shell = (electron as any).shell;
      dialog = (electron as any).dialog;

      if (app) {
        const updMod = await updaterModulePromise;
        updater = (updMod as { default?: unknown } | null)?.default;
        isDev = !app.isPackaged;
        resolved = true;
        resolve();
      }
    } catch (e) {
      // Not ready yet, wait a bit
      attemptCount++;
      if (attemptCount < attempts) {
        setTimeout(tryInit, 100);
      } else {
        // Give up and resolve anyway - error handling will catch issues
        resolve();
      }
    }
  };

  // Start trying
  tryInit();
});

const GATEWAY_PORT = 18789;
const GATEWAY_STOP_TIMEOUT_MS = 5000;
const GATEWAY_RECYCLE_TIMEOUT_MS = 15000;
const APP_FORCE_EXIT_TIMEOUT_MS = 8000;
const TELEGRAM_CAPTURE_ID_WAIT_SECONDS_DEFAULT = 60;
const TELEGRAM_CAPTURE_ID_WAIT_SECONDS_MAX = 120;
const TELEGRAM_USERNAME_RESOLVE_LIVE_WAIT_MS = 20000;
const TELEGRAM_USERNAME_RESOLVE_POLL_TIMEOUT_SECONDS = 8;
const SESSION_STORE_RELATIVE = ["agents", "main", "sessions", "sessions.json"];
const DEBUG_CLAUDE_SETUP_LOG = process.env.SIMPLECLAW_DEBUG_CLAUDE_SETUP_LOG === "1";
const DEBUG_CLAUDE_TOKEN_LOG = process.env.SIMPLECLAW_DEBUG_CLAUDE_TOKEN_LOG === "1";
const FALLBACK_TMPDIR = process.env.TMPDIR ?? "/tmp";

type ModelApiKeyProviderConfig = {
  id: ModelApiKeyProviderId;
  label: string;
  description: string;
  envVar: string;
  profileId: string;
  defaultModel?: string;
};

const MODEL_API_KEY_PROVIDER_REGISTRY: Record<ModelApiKeyProviderId, ModelApiKeyProviderConfig> = {
  anthropic: {
    id: "anthropic",
    label: "Anthropic (Claude API)",
    description: "Use your Anthropic API key for Claude models",
    envVar: "ANTHROPIC_API_KEY",
    profileId: "anthropic:default",
    defaultModel: "anthropic/claude-4-5-sonnet",
  },
  openai: {
    id: "openai",
    label: "OpenAI API",
    description: "Use your OpenAI API key for GPT models",
    envVar: "OPENAI_API_KEY",
    profileId: "openai:default",
    defaultModel: "openai/gpt-5.1-codex",
  },
  google: {
    id: "google",
    label: "Google Gemini API",
    description: "Use your Gemini API key (Google AI Studio)",
    envVar: "GEMINI_API_KEY",
    profileId: "google:default",
    defaultModel: "google/gemini-3-pro-preview",
  },
  xai: {
    id: "xai",
    label: "xAI (Grok)",
    description: "Use your xAI API key",
    envVar: "XAI_API_KEY",
    profileId: "xai:default",
    defaultModel: "xai/grok-4",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    description: "Use your OpenRouter API key",
    envVar: "OPENROUTER_API_KEY",
    profileId: "openrouter:default",
    defaultModel: "openrouter/auto",
  },
  litellm: {
    id: "litellm",
    label: "LiteLLM",
    description: "Use your LiteLLM API key",
    envVar: "LITELLM_API_KEY",
    profileId: "litellm:default",
    defaultModel: "litellm/claude-opus-4-6",
  },
  "vercel-ai-gateway": {
    id: "vercel-ai-gateway",
    label: "Vercel AI Gateway",
    description: "Use your Vercel AI Gateway API key",
    envVar: "AI_GATEWAY_API_KEY",
    profileId: "vercel-ai-gateway:default",
    defaultModel: "vercel-ai-gateway/anthropic/claude-opus-4.6",
  },
  moonshot: {
    id: "moonshot",
    label: "Moonshot (Kimi)",
    description: "Use your Moonshot API key",
    envVar: "MOONSHOT_API_KEY",
    profileId: "moonshot:default",
    defaultModel: "moonshot/kimi-k2.5",
  },
  "kimi-coding": {
    id: "kimi-coding",
    label: "Kimi Coding",
    description: "Use your Kimi Coding API key",
    envVar: "KIMI_API_KEY",
    profileId: "kimi-coding:default",
    defaultModel: "kimi-coding/k2p5",
  },
  minimax: {
    id: "minimax",
    label: "MiniMax",
    description: "Use your MiniMax API key",
    envVar: "MINIMAX_API_KEY",
    profileId: "minimax:default",
    defaultModel: "minimax/MiniMax-M2.5",
  },
  "minimax-cn": {
    id: "minimax-cn",
    label: "MiniMax (CN)",
    description: "Use your MiniMax API key for CN endpoint",
    envVar: "MINIMAX_API_KEY",
    profileId: "minimax-cn:default",
    defaultModel: "minimax-cn/MiniMax-M2.5",
  },
  zai: {
    id: "zai",
    label: "Z.AI",
    description: "Use your Z.AI API key",
    envVar: "ZAI_API_KEY",
    profileId: "zai:default",
    defaultModel: "zai/glm-5",
  },
  xiaomi: {
    id: "xiaomi",
    label: "Xiaomi",
    description: "Use your Xiaomi API key",
    envVar: "XIAOMI_API_KEY",
    profileId: "xiaomi:default",
    defaultModel: "xiaomi/mimo-v2-flash",
  },
  synthetic: {
    id: "synthetic",
    label: "Synthetic",
    description: "Use your Synthetic API key",
    envVar: "SYNTHETIC_API_KEY",
    profileId: "synthetic:default",
    defaultModel: "synthetic/hf:MiniMaxAI/MiniMax-M2.1",
  },
  venice: {
    id: "venice",
    label: "Venice AI",
    description: "Use your Venice AI API key",
    envVar: "VENICE_API_KEY",
    profileId: "venice:default",
    defaultModel: "venice/llama-3.3-70b",
  },
  together: {
    id: "together",
    label: "Together AI",
    description: "Use your Together API key",
    envVar: "TOGETHER_API_KEY",
    profileId: "together:default",
    defaultModel: "together/moonshotai/Kimi-K2.5",
  },
  huggingface: {
    id: "huggingface",
    label: "Hugging Face",
    description: "Use your Hugging Face token",
    envVar: "HUGGINGFACE_HUB_TOKEN",
    profileId: "huggingface:default",
    defaultModel: "huggingface/deepseek-ai/DeepSeek-R1",
  },
  qianfan: {
    id: "qianfan",
    label: "Qianfan",
    description: "Use your Qianfan API key",
    envVar: "QIANFAN_API_KEY",
    profileId: "qianfan:default",
    defaultModel: "qianfan/deepseek-v3.2",
  },
  opencode: {
    id: "opencode",
    label: "OpenCode Zen",
    description: "Use your OpenCode API key",
    envVar: "OPENCODE_API_KEY",
    profileId: "opencode:default",
    defaultModel: "opencode/claude-opus-4-6",
  },
  volcengine: {
    id: "volcengine",
    label: "Volcano Engine",
    description: "Use your Volcano Engine API key",
    envVar: "VOLCANO_ENGINE_API_KEY",
    profileId: "volcengine:default",
    defaultModel: "volcengine-plan/ark-code-latest",
  },
  byteplus: {
    id: "byteplus",
    label: "BytePlus",
    description: "Use your BytePlus API key",
    envVar: "BYTEPLUS_API_KEY",
    profileId: "byteplus:default",
    defaultModel: "byteplus-plan/ark-code-latest",
  },
  voyage: {
    id: "voyage",
    label: "Voyage",
    description: "Use your Voyage API key",
    envVar: "VOYAGE_API_KEY",
    profileId: "voyage:default",
  },
  groq: {
    id: "groq",
    label: "Groq",
    description: "Use your Groq API key",
    envVar: "GROQ_API_KEY",
    profileId: "groq:default",
  },
  cerebras: {
    id: "cerebras",
    label: "Cerebras",
    description: "Use your Cerebras API key",
    envVar: "CEREBRAS_API_KEY",
    profileId: "cerebras:default",
  },
  nvidia: {
    id: "nvidia",
    label: "NVIDIA",
    description: "Use your NVIDIA API key",
    envVar: "NVIDIA_API_KEY",
    profileId: "nvidia:default",
  },
  mistral: {
    id: "mistral",
    label: "Mistral",
    description: "Use your Mistral API key",
    envVar: "MISTRAL_API_KEY",
    profileId: "mistral:default",
  },
  ollama: {
    id: "ollama",
    label: "Ollama",
    description: "Use your Ollama API key (if your endpoint requires one)",
    envVar: "OLLAMA_API_KEY",
    profileId: "ollama:default",
  },
  vllm: {
    id: "vllm",
    label: "vLLM",
    description: "Use your vLLM API key (if your endpoint requires one)",
    envVar: "VLLM_API_KEY",
    profileId: "vllm:default",
  },
};

const ANTHROPIC_FALLBACK_MODEL_REFS = new Set([
  "anthropic/claude-opus-4-6",
  "anthropic/claude-opus-4-5",
  "anthropic/claude-4-5-sonnet",
]);

const SMART_DEFAULT_MODEL_PREFERENCES: Array<{ profileIds: string[]; model: string }> = [
  { profileIds: ["openai-codex:default"], model: "openai-codex/gpt-5.2" },
  { profileIds: ["openai:default"], model: "openai/gpt-5.1-codex" },
  { profileIds: ["anthropic:default"], model: "anthropic/claude-4-5-sonnet" },
  { profileIds: ["google:default", "google-aistudio:default"], model: "google/gemini-3-pro-preview" },
  { profileIds: ["google-antigravity:default"], model: "google-antigravity/gemini-3-pro-preview" },
  { profileIds: ["xai:default"], model: "xai/grok-4" },
  { profileIds: ["openrouter:default"], model: "openrouter/auto" },
  { profileIds: ["litellm:default"], model: "litellm/claude-opus-4-6" },
  { profileIds: ["vercel-ai-gateway:default"], model: "vercel-ai-gateway/anthropic/claude-opus-4.6" },
  { profileIds: ["moonshot:default"], model: "moonshot/kimi-k2.5" },
  { profileIds: ["kimi-coding:default"], model: "kimi-coding/k2p5" },
  { profileIds: ["minimax:default"], model: "minimax/MiniMax-M2.5" },
  { profileIds: ["minimax-cn:default"], model: "minimax-cn/MiniMax-M2.5" },
  { profileIds: ["zai:default"], model: "zai/glm-5" },
  { profileIds: ["xiaomi:default"], model: "xiaomi/mimo-v2-flash" },
  { profileIds: ["synthetic:default"], model: "synthetic/hf:MiniMaxAI/MiniMax-M2.1" },
  { profileIds: ["venice:default"], model: "venice/llama-3.3-70b" },
  { profileIds: ["together:default"], model: "together/moonshotai/Kimi-K2.5" },
  { profileIds: ["huggingface:default"], model: "huggingface/deepseek-ai/DeepSeek-R1" },
  { profileIds: ["qianfan:default"], model: "qianfan/deepseek-v3.2" },
  { profileIds: ["opencode:default"], model: "opencode/claude-opus-4-6" },
  { profileIds: ["volcengine:default"], model: "volcengine-plan/ark-code-latest" },
  { profileIds: ["byteplus:default"], model: "byteplus-plan/ark-code-latest" },
];

const logBuffer: string[] = [];
const MAX_LOG_LINES = 2000;
const whatsappDebugBuffer: string[] = [];
const MAX_WHATSAPP_LOG_LINES = 500;
let openClawLogBridgeEnabled = false;

let mainWindow: BrowserWindow | null = null;
type GatewayServerHandle = {
  close: (opts?: { reason?: string; restartExpectedMs?: number | null }) => Promise<void>;
};

let gatewayServer: GatewayServerHandle | null = null;
let gatewayStartedAt: number | undefined;
let lastGatewayError: string | undefined;
/** The actual port the gateway is listening on (may differ from GATEWAY_PORT if port was busy). */
let gatewayPort: number = GATEWAY_PORT;

/** Check whether a TCP port is available on loopback. */
function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, "127.0.0.1");
  });
}

/**
 * Probe whether the process listening on `port` is an OpenClaw gateway
 * by hitting its /health endpoint. Returns true if it responds like a gateway.
 */
async function isOpenClawGateway(port: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!res.ok) return false;
    const body = await res.text();
    // Gateway /health typically returns JSON with "ok" or an openclaw identifier
    return body.includes("ok") || body.includes("openclaw");
  } catch {
    return false;
  }
}
let appShutdownInProgress = false;

let nodePtyModulePromise: Promise<typeof import("@lydell/node-pty")> | null = null;
let claudePty: IPty | null = null;
let claudeLoginUrl: string | undefined;
let claudeSetupToken: string | undefined;
let claudeOutputBuffer = "";
let codexInputResolver: ((value: string) => void) | null = null;
let codexInputRejecter: ((err: Error) => void) | null = null;
let piAiModulePromise: Promise<typeof import("@mariozechner/pi-ai")> | null = null;
const fallbackLifecycleLogPath = path.join(FALLBACK_TMPDIR, `simpleclaw-lifecycle-${process.pid}.log`);
const bootstrapLogPaths = [
  path.join(FALLBACK_TMPDIR, `simpleclaw-bootstrap-${process.pid}.log`),
  path.join(FALLBACK_TMPDIR, "simpleclaw-bootstrap.log"),
  ...(process.env.HOME
    ? [
        path.join(
          process.env.HOME,
          "Library",
          "Containers",
          "ai.macclaw.simpleclaw",
          "Data",
          "Library",
          "Application Support",
          "simpleclaw",
          "bootstrap.log"
        )
      ]
    : [])
];

function appendDebugLog(paths: string[], event: string, extra?: unknown) {
  const ts = new Date().toISOString();
  const detail = formatLifecycleExtra(extra);
  const line = detail ? `${ts} [bootstrap] ${event} | ${detail}` : `${ts} [bootstrap] ${event}`;
  for (const logPath of paths) {
    try {
      fsSync.mkdirSync(path.dirname(logPath), { recursive: true });
      fsSync.appendFileSync(logPath, `${line}\n`, "utf8");
    } catch {
      // Ignore fallback write failures.
    }
  }
}

function getLifecycleLogPath(): string {
  try {
    if (app?.isReady?.()) {
      return path.join(app.getPath("userData"), "lifecycle.log");
    }
  } catch {
    // Fall back to /tmp when app path isn't available yet.
  }
  return fallbackLifecycleLogPath;
}

function formatLifecycleExtra(extra: unknown): string {
  if (extra === undefined) return "";
  if (extra instanceof Error) {
    return `${extra.name}: ${extra.message}\n${extra.stack ?? ""}`;
  }
  if (typeof extra === "string") {
    return extra;
  }
  try {
    return JSON.stringify(extra);
  } catch {
    return String(extra);
  }
}

function lifecycleLog(event: string, extra?: unknown) {
  const ts = new Date().toISOString();
  const detail = formatLifecycleExtra(extra);
  const line = detail ? `${ts} [lifecycle] ${event} | ${detail}` : `${ts} [lifecycle] ${event}`;
  // Mirror Electron lifecycle logs into the in-app Log tab buffer.
  logBuffer.push(line);
  if (logBuffer.length > MAX_LOG_LINES) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_LINES);
  }
  sendToRenderer("gateway:log", line);
  try {
    const logPath = getLifecycleLogPath();
    fsSync.mkdirSync(path.dirname(logPath), { recursive: true });
    fsSync.appendFileSync(logPath, `${line}\n`, "utf8");
  } catch {
    // Ignore logging failures to avoid affecting app behavior.
  }
  console.log(line);
  appendDebugLog(bootstrapLogPaths, `mirror:${event}`, extra);
}

appendDebugLog(bootstrapLogPaths, "module:loaded", {
  pid: process.pid,
  cwd: process.cwd(),
  resourcesPath: process.resourcesPath,
  argv: process.argv
});

function sendToRenderer(channel: string, ...args: unknown[]) {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return;
  }
  const contents = win.webContents;
  if (!contents || contents.isDestroyed()) {
    return;
  }
  try {
    contents.send(channel, ...args);
  } catch (err) {
    const message = String(err);
    if (message.includes("Object has been destroyed")) {
      return;
    }
    console.warn(`[main] failed to send ipc event "${channel}": ${message}`);
  }
}

function pushLog(line: string) {
  logBuffer.push(line);
  if (logBuffer.length > MAX_LOG_LINES) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_LINES);
  }
  sendToRenderer("gateway:log", line);
}

function pushLogAndConsoleWarn(line: string) {
  pushLog(line);
  console.warn(line);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseSubsystemFromLoggerName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    const parsed = JSON.parse(trimmed);
    if (isRecord(parsed) && typeof parsed.subsystem === "string" && parsed.subsystem.trim().length > 0) {
      return parsed.subsystem.trim();
    }
  } catch {
    // Fallback to raw name below.
  }
  return trimmed;
}

function formatTransportLine(record: Record<string, unknown>): string {
  const meta = isRecord(record["_meta"]) ? record["_meta"] : undefined;
  const subsystem = parseSubsystemFromLoggerName(meta?.name);
  const levelName = typeof meta?.logLevelName === "string" ? meta.logLevelName.toLowerCase() : undefined;
  const args = Array.isArray(record["argumentsArray"]) ? record["argumentsArray"] : [];
  const message = args.length > 0 ? stripAnsi(formatLogArgs(args)) : stripAnsi(String(record));
  const parts: string[] = [];
  if (subsystem) parts.push(`[${subsystem}]`);
  if (levelName && levelName !== "info") parts.push(`[${levelName}]`);
  if (parts.length === 0) parts.push("[openclaw]");
  return `${parts.join(" ")} ${message}`;
}

async function ensureOpenClawLogBridge(): Promise<void> {
  if (openClawLogBridgeEnabled) return;
  try {
    const { registerLogTransport } = await importOpenClawDist<{
      registerLogTransport: (transport: (record: Record<string, unknown>) => void) => () => void;
    }>("logging/logger.js");
    registerLogTransport((record) => {
      const line = formatTransportLine(record);
      pushLog(line);
    });
    openClawLogBridgeEnabled = true;
    pushLog("[gateway] OpenClaw logger bridge enabled");
  } catch (err) {
    pushLog(`[gateway] failed to enable OpenClaw logger bridge: ${String(err)}`);
  }
}

function formatLogArgs(args: unknown[]): string {
  const parts = args.map((value) => {
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  });
  return parts.join(" ");
}

function pushWhatsAppDebug(line: string) {
  whatsappDebugBuffer.push(line);
  if (whatsappDebugBuffer.length > MAX_WHATSAPP_LOG_LINES) {
    whatsappDebugBuffer.splice(0, whatsappDebugBuffer.length - MAX_WHATSAPP_LOG_LINES);
  }
  sendToRenderer("whatsapp:debug", line);
}

function emitGatewayStatus() {
  sendToRenderer("gateway:status", getGatewayStatus());
}

function stripAnsi(value: string): string {
  return value
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "");
}

function maskTokenForLog(token: string): string {
  if (DEBUG_CLAUDE_TOKEN_LOG) {
    return token;
  }
  if (token.length <= 20) {
    return `${token.slice(0, 6)}…`;
  }
  return `${token.slice(0, 14)}…${token.slice(-10)}`;
}

function getResourceRoot(): string {
  if (isDev) {
    return path.resolve(__dirname, "..", "..", "resources");
  }
  // process.resourcesPath points to app's Resources directory
  // which is /path/to/SimpleClaw.app/Contents/Resources
  const resourcesPath = process.resourcesPath;

  // Check if we have unpacked resources (asarUnpack was used)
  // When asarUnpack: - resources/** is configured, files are extracted to:
  // /path/to/SimpleClaw.app/Contents/Resources/app.asar.unpacked/resources
  const unpackedPath = path.join(resourcesPath, "app.asar.unpacked", "resources");
  if (fsSync.existsSync(unpackedPath)) {
    return unpackedPath;
  }

  // Check for resources in app/ directory (when asar is disabled)
  // Resources are at: /path/to/SimpleClaw.app/Contents/Resources/app/resources
  const appResourcesPath = path.join(resourcesPath, "app", "resources");
  if (fsSync.existsSync(appResourcesPath)) {
    return appResourcesPath;
  }

  return resourcesPath;
}

function getOpenClawRoot(): string {
  // In dev mode, use the parent openclaw project directly to avoid permission issues
  if (isDev) {
    // dist/main/main.mjs (or src/main/*) -> repo root
    return path.resolve(__dirname, "..", "..", "..");
  }
  // In production, openclaw resources should be in the app's resources directory
  const root = path.join(getResourceRoot(), "openclaw");

  // Debug logging
  const serverExists = fsSync.existsSync(path.join(root, "dist", "gateway", "server.js"));
  pushLog(`[gateway] getOpenClawRoot: root=${root}, serverExists=${serverExists}`);
  console.log(`[gateway] getOpenClawRoot: resourcesPath=${process.resourcesPath}, root=${root}, serverExists=${serverExists}`);

  return root;
}

function getClaudeBinDir(): string {
  return path.join(getResourceRoot(), "claude");
}

function getStateDir(): string {
  return path.join(app.getPath("userData"), "openclaw");
}

function getConfigPath(): string {
  return path.join(getStateDir(), "openclaw.json");
}

function getAgentDir(): string {
  return path.join(getStateDir(), "agents", "main", "agent");
}

function getManagedSkillsDir(): string {
  return path.join(getStateDir(), "skills");
}

function getLegacyAgentSkillsDir(): string {
  return path.join(getAgentDir(), "skills");
}

function getAuthProfilesPath(): string {
  return path.join(getAgentDir(), "auth-profiles.json");
}

function getSessionStorePath(): string {
  return path.join(getStateDir(), ...SESSION_STORE_RELATIVE);
}

async function getNodePtyModule() {
  nodePtyModulePromise ??= import("@lydell/node-pty");
  return nodePtyModulePromise;
}

async function getPiAiModule() {
  piAiModulePromise ??= import("@mariozechner/pi-ai");
  return piAiModulePromise;
}

function configExists(): boolean {
  try {
    fsSync.accessSync(getConfigPath());
    return true;
  } catch {
    return false;
  }
}

async function ensureDirs() {
  await fs.mkdir(getStateDir(), { recursive: true });
  await fs.mkdir(getAgentDir(), { recursive: true });
  await fs.mkdir(getManagedSkillsDir(), { recursive: true });
  await fs.mkdir(getLegacyAgentSkillsDir(), { recursive: true });
  await fs.mkdir(path.join(getStateDir(), "agents", "main", "sessions"), {
    recursive: true
  });
  await migrateLegacySkillsToManaged().catch((err) => {
    console.warn(`[skills/install] legacy skill migration skipped: ${String(err)}`);
  });
  await normalizeExistingSkillsDirForOpenClaw(getManagedSkillsDir()).catch((err) => {
    console.warn(`[skills/install] managed skill normalization skipped: ${String(err)}`);
  });
  await normalizeExistingSkillsDirForOpenClaw(getLegacyAgentSkillsDir()).catch((err) => {
    console.warn(`[skills/install] legacy skill normalization skipped: ${String(err)}`);
  });
}

async function invalidateSessionSkillSnapshots(reason: string): Promise<number> {
  const storePath = getSessionStorePath();
  let raw: string;
  try {
    raw = await fs.readFile(storePath, "utf8");
  } catch {
    return 0;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    console.warn(`[skills/install] failed to parse session store during snapshot invalidation (${reason}): ${String(err)}`);
    return 0;
  }

  if (!parsed || typeof parsed !== "object") {
    return 0;
  }

  const store = parsed as Record<string, unknown>;
  let updated = 0;
  for (const [key, value] of Object.entries(store)) {
    if (!value || typeof value !== "object") continue;
    const entry = value as Record<string, unknown>;
    if (!("skillsSnapshot" in entry)) continue;
    delete entry.skillsSnapshot;
    store[key] = entry;
    updated += 1;
  }

  if (updated > 0) {
    await fs.writeFile(storePath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
    console.log(`[skills/install] invalidated session skill snapshots | ${JSON.stringify({ reason, updated, storePath })}`);
  }

  return updated;
}

function randomToken() {
  return crypto.randomBytes(24).toString("hex");
}

async function sendChatMessage(request: SendChatMessageRequest): Promise<SendChatMessageResult> {
  try {
    const config = await readConfig();
    const port = gatewayPort;
    const gateway = (config.gateway as Record<string, unknown> | undefined) ?? {};
    const auth = (gateway.auth as Record<string, unknown> | undefined) ?? {};
    const token = typeof auth.token === "string" ? auth.token.trim() : "";
    if (!token) {
      return {
        ok: false,
        error: "Gateway auth token is missing. Please restart MacClaw to regenerate config."
      };
    }

    const url = `http://127.0.0.1:${port}/v1/chat/completions`;

    const normalizedConversationId =
      typeof request.conversationId === "string" && /^[a-zA-Z0-9_-]{6,64}$/.test(request.conversationId)
        ? request.conversationId
        : undefined;
    const chatUser = normalizedConversationId
      ? `simpleclaw-chat-${normalizedConversationId}`
      : "simpleclaw-chat";
    console.log(
      `[simpleclaw] [chat] send | ${JSON.stringify({
        user: chatUser,
        conversationId: normalizedConversationId,
        contentChars: request.content.length,
      })}`,
    );

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        model: "openclaw",
        stream: false,
        user: chatUser,
        messages: [
          {
            role: "user",
            content: request.content
          }
        ]
      })
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      return {
        ok: false,
        error: `HTTP ${response.status}: ${errorText}`
      };
    }

    const resultRaw: unknown = await response.json().catch(() => null);
    const result =
      resultRaw && typeof resultRaw === "object"
        ? (resultRaw as {
            choices?: Array<{ message?: { content?: string } }>;
            error?: { message?: string };
          })
        : null;

    const assistantContent = result?.choices?.[0]?.message?.content;
    if (typeof assistantContent !== "string" || assistantContent.trim().length === 0) {
      const apiError = result?.error?.message;
      return {
        ok: false,
        error: apiError ?? "Gateway returned an empty AI response"
      };
    }

    const message: ChatMessage = {
      id: `assistant-${Date.now()}`,
      role: "assistant",
      content: assistantContent.trim(),
      timestamp: Date.now(),
      status: "sent"
    };

    return {
      ok: true,
      message
    };
  } catch (error) {
    return {
      ok: false,
      error: String(error)
    };
  }
}

async function clearChatHistory(): Promise<void> {
  // Chat history is managed in renderer, nothing to do on backend
}

async function readConfig(): Promise<Record<string, unknown>> {
  if (!configExists()) return {};
  const raw = await fs.readFile(getConfigPath(), "utf8");
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function stripLegacyConfig(config: Record<string, unknown>): boolean {
  let changed = false;
  const channels = config.channels as Record<string, unknown> | undefined;
  if (channels && typeof channels === "object") {
    const whatsapp = channels.whatsapp as Record<string, unknown> | undefined;
    if (whatsapp && typeof whatsapp === "object" && "enabled" in whatsapp) {
      delete whatsapp.enabled;
      channels.whatsapp = whatsapp;
      config.channels = channels;
      changed = true;
    }
  }
  return changed;
}

async function writeConfig(config: Record<string, unknown>) {
  const formatted = JSON.stringify(config, null, 2);
  await fs.writeFile(getConfigPath(), formatted, "utf8");
}

/** Persist the actually-used port back into openclaw.json so chat/settings read it correctly. */
async function updateConfigPort(port: number) {
  try {
    const config = await readConfig();
    const gateway = (config.gateway ?? {}) as Record<string, unknown>;
    gateway.port = port;
    config.gateway = gateway;
    await writeConfig(config);
  } catch (err) {
    console.log(`[gateway] Failed to persist port ${port} to config: ${String(err)}`);
  }
}

function getGatewayToken(config: Record<string, unknown>): string | undefined {
  const gateway = config.gateway as Record<string, unknown> | undefined;
  const auth = gateway?.auth as Record<string, unknown> | undefined;
  const token = auth?.token;
  return typeof token === "string" ? token : undefined;
}

function ensureSessionMemoryHookDefaults(config: Record<string, unknown>): boolean {
  const hooks = (config.hooks ?? {}) as Record<string, unknown>;
  const internalRaw = hooks.internal;
  const internal =
    internalRaw && typeof internalRaw === "object" && !Array.isArray(internalRaw)
      ? ({ ...internalRaw } as Record<string, unknown>)
      : {};
  const entriesRaw = internal.entries;
  const entries =
    entriesRaw && typeof entriesRaw === "object" && !Array.isArray(entriesRaw)
      ? ({ ...entriesRaw } as Record<string, unknown>)
      : {};
  const sessionRaw = entries["session-memory"];
  let changed = false;

  if (!Object.prototype.hasOwnProperty.call(internal, "enabled")) {
    internal.enabled = true;
    changed = true;
  }

  if (sessionRaw === undefined) {
    entries["session-memory"] = { enabled: true };
    changed = true;
  } else if (sessionRaw && typeof sessionRaw === "object" && !Array.isArray(sessionRaw)) {
    const session = { ...(sessionRaw as Record<string, unknown>) };
    if (!Object.prototype.hasOwnProperty.call(session, "enabled")) {
      session.enabled = true;
      entries["session-memory"] = session;
      changed = true;
    }
  } else {
    entries["session-memory"] = { enabled: true };
    changed = true;
  }

  if (!changed) {
    return false;
  }

  internal.entries = entries;
  hooks.internal = internal;
  config.hooks = hooks;
  return true;
}

function ensureSimpleClawMemoryDefaults(config: Record<string, unknown>): boolean {
  const agents = (config.agents ?? {}) as Record<string, unknown>;
  const defaultsRaw = agents.defaults;
  const defaults =
    defaultsRaw && typeof defaultsRaw === "object" && !Array.isArray(defaultsRaw)
      ? ({ ...defaultsRaw } as Record<string, unknown>)
      : {};
  const memorySearchRaw = defaults.memorySearch;
  let changed = false;

  if (!memorySearchRaw || typeof memorySearchRaw !== "object" || Array.isArray(memorySearchRaw)) {
    defaults.memorySearch = {
      enabled: false,
      provider: "openai",
      fallback: "none",
    };
    changed = true;
  } else {
    const memorySearch = { ...(memorySearchRaw as Record<string, unknown>) };
    let memoryChanged = false;
    if (!Object.prototype.hasOwnProperty.call(memorySearch, "enabled")) {
      memorySearch.enabled = false;
      memoryChanged = true;
    }
    if (typeof memorySearch.provider !== "string" || memorySearch.provider.trim().length === 0) {
      memorySearch.provider = "openai";
      memoryChanged = true;
    }
    if (typeof memorySearch.fallback !== "string" || memorySearch.fallback.trim().length === 0) {
      memorySearch.fallback = "none";
      memoryChanged = true;
    }
    if (memoryChanged) {
      defaults.memorySearch = memorySearch;
      changed = true;
    }
  }

  if (!changed) {
    return false;
  }

  agents.defaults = defaults;
  config.agents = agents;
  return true;
}

function applyMemoryFeatureMode(config: Record<string, unknown>, enabled: boolean): void {
  const agents = (config.agents ?? {}) as Record<string, unknown>;
  const defaultsRaw = agents.defaults;
  const defaults =
    defaultsRaw && typeof defaultsRaw === "object" && !Array.isArray(defaultsRaw)
      ? ({ ...defaultsRaw } as Record<string, unknown>)
      : {};
  const memorySearchRaw = defaults.memorySearch;
  const memorySearch =
    memorySearchRaw && typeof memorySearchRaw === "object" && !Array.isArray(memorySearchRaw)
      ? ({ ...memorySearchRaw } as Record<string, unknown>)
      : {};

  // Keep SimpleClaw memory behavior explicit and deterministic.
  memorySearch.enabled = enabled;
  memorySearch.provider = "openai";
  memorySearch.fallback = "none";

  defaults.memorySearch = memorySearch;
  agents.defaults = defaults;
  config.agents = agents;
}

function shouldReplacePrimaryModelWithSmartDefault(currentPrimary: string): boolean {
  const trimmed = currentPrimary.trim();
  if (!trimmed) {
    return true;
  }
  return ANTHROPIC_FALLBACK_MODEL_REFS.has(trimmed);
}

function resolveSmartDefaultFromProfiles(
  profiles?: Record<string, unknown>,
): string | undefined {
  if (!profiles || Object.keys(profiles).length === 0) {
    return undefined;
  }
  for (const candidate of SMART_DEFAULT_MODEL_PREFERENCES) {
    if (candidate.profileIds.some((profileId) => Boolean(profiles[profileId]))) {
      return candidate.model;
    }
  }
  return undefined;
}

function resolveSmartDefaultPrimaryModel(existingProfiles?: Record<string, any>): string | undefined {
  try {
    // 1. Check newly passed openclaw.json profiles first
    const fromConfigProfiles = resolveSmartDefaultFromProfiles(existingProfiles);
    if (fromConfigProfiles) {
      return fromConfigProfiles;
    }

    // 2. Check external auth-profiles.json as secondary
    const mainAuthPath = getAuthProfilesPath();
    if (fsSync.existsSync(mainAuthPath)) {
      const authRaw = fsSync.readFileSync(mainAuthPath, "utf-8");
      const authData = JSON.parse(authRaw);
      const profiles = (authData?.profiles ?? {}) as Record<string, unknown>;
      const fromAuthProfiles = resolveSmartDefaultFromProfiles(profiles);
      if (fromAuthProfiles) {
        return fromAuthProfiles;
      }
    }
  } catch (err) {
    console.error("Failed to parse profiles for smart defaults:", err);
  }
  return undefined; // Do not hardcode a default model before the user binds an AI service
}

async function ensureDefaultConfig() {
  await ensureDirs();
  const configPath = getConfigPath();
  const authPath = getAuthProfilesPath();
  const stateDir = getStateDir();
  lifecycleLog("[config] state directory", stateDir);
  lifecycleLog("[config] openclaw.json path", configPath);
  lifecycleLog("[config] auth-profiles.json path", authPath);
  const startupStateLine = `[simpleclaw] [startup] state dir: ${stateDir}`;
  const startupConfigLine = `[simpleclaw] [startup] openclaw.json: ${configPath}`;
  const startupAuthLine = `[simpleclaw] [startup] auth-profiles.json: ${authPath}`;
  pushLog(startupStateLine);
  pushLog(startupConfigLine);
  pushLog(startupAuthLine);
  console.log(startupStateLine);
  console.log(startupConfigLine);
  console.log(startupAuthLine);
  const current = await readConfig();
  const gatewayToken = getGatewayToken(current) ?? randomToken();
  const hooksToken = randomToken();
  
  if (!configExists()) {
    await writeConfig({
      gateway: {
        mode: "local",
        bind: "loopback",
        port: GATEWAY_PORT,
        auth: { token: gatewayToken },
        http: {
          endpoints: {
            chatCompletions: {
              enabled: true
            }
          }
        }
      },
      hooks: {
        enabled: true,
        token: hooksToken,
        path: "/hooks",
        internal: {
          enabled: true,
          entries: {
            "session-memory": { enabled: true },
          },
        },
      },
      channels: {
        whatsapp: {},
        telegram: {}
      },
      plugins: {
        entries: {
          whatsapp: { enabled: false },
          telegram: { enabled: true }
        }
      },
      agents: {
        defaults: {}
      },
      auth: {
        profiles: {}
      }
    });
  } else {
    let changed = false;
    const next = { ...current } as Record<string, unknown>;
    if (!getGatewayToken(current)) {
      const gateway = (next.gateway ?? {}) as Record<string, unknown>;
      const auth = (gateway.auth ?? {}) as Record<string, unknown>;
      auth.token = gatewayToken;
      gateway.auth = auth;
      next.gateway = gateway;
      changed = true;
    }

    {
      const gateway = (next.gateway ?? {}) as Record<string, unknown>;
      const gatewayHttp = (gateway.http ?? {}) as Record<string, unknown>;
      const endpoints = (gatewayHttp.endpoints ?? {}) as Record<string, unknown>;
      const chatCompletions = (endpoints.chatCompletions ?? {}) as Record<string, unknown>;
      if (chatCompletions.enabled !== true) {
        chatCompletions.enabled = true;
        endpoints.chatCompletions = chatCompletions;
        gatewayHttp.endpoints = endpoints;
        gateway.http = gatewayHttp;
        next.gateway = gateway;
        changed = true;
      }
    }

    // Migrate legacy gateway.hooks -> top-level hooks and remove invalid key.
    const gateway = (next.gateway ?? {}) as Record<string, unknown>;
    const gatewayHooksRaw = gateway.hooks;
    const legacyGatewayHooks =
      gatewayHooksRaw && typeof gatewayHooksRaw === "object" && !Array.isArray(gatewayHooksRaw)
        ? (gatewayHooksRaw as Record<string, unknown>)
        : undefined;

    // Ensure hooks config exists at top level.
    const hooks = (next.hooks ?? {}) as Record<string, unknown>;
    if (!hooks.token) {
      hooks.enabled = true;
      hooks.token =
        typeof legacyGatewayHooks?.token === "string" && legacyGatewayHooks.token.trim().length > 0
          ? legacyGatewayHooks.token
          : hooksToken;
      hooks.path =
        typeof legacyGatewayHooks?.basePath === "string" &&
        legacyGatewayHooks.basePath.trim().length > 0
          ? legacyGatewayHooks.basePath
          : hooks.path ?? "/hooks";
      next.hooks = hooks;
      changed = true;
    }

    if ("hooks" in gateway) {
      delete gateway.hooks;
      next.gateway = gateway;
      changed = true;
    }

    if (ensureSessionMemoryHookDefaults(next)) {
      changed = true;
    }
    if (ensureSimpleClawMemoryDefaults(next)) {
      changed = true;
    }

    // Smart Defaults Migration: If user's primary model is still the hardcoded Anthropic default,
    // but they don't have Anthropic credentials, we dynamically re-evaluate using their available OAuth sessions.
    const agents = (next.agents ?? {}) as Record<string, unknown>;
    const defaults = (agents.defaults ?? {}) as Record<string, unknown>;
    const model = (defaults.model ?? {}) as Record<string, unknown>;
    const primaryModel = typeof model.primary === "string" ? model.primary : "";
    
    // Prefer a profile-backed model when no primary is set, or when still on old Anthropic fallback defaults.
    if (shouldReplacePrimaryModelWithSmartDefault(primaryModel)) {
      const smartModel = resolveSmartDefaultPrimaryModel((current as any)?.auth?.profiles);
      if (smartModel && smartModel !== primaryModel) {
        model.primary = smartModel;
        defaults.model = model;
        agents.defaults = defaults;
        next.agents = agents;
        changed = true;
        if (primaryModel) {
          console.log(`[smart-defaults] Migrated existing config from ${primaryModel} to ${smartModel}`);
        } else {
          console.log(`[smart-defaults] Set primary model to ${smartModel} from active auth profile`);
        }
      } else if (!smartModel && ANTHROPIC_FALLBACK_MODEL_REFS.has(primaryModel)) {
        // If they have no valid credentials, drop the hardcoded invalid model entirely
        delete model.primary;
        defaults.model = model;
        agents.defaults = defaults;
        next.agents = agents;
        changed = true;
        console.log(`[smart-defaults] Removed invalid hardcoded model ${primaryModel} since no active profile was found`);
      }
    }

    if (stripLegacyConfig(next)) changed = true;

    // Ensure WhatsApp and Telegram channels/plugins are present for existing configs.
    const channels = (next.channels ?? {}) as Record<string, unknown>;
    if (!channels.whatsapp || typeof channels.whatsapp !== "object") {
      channels.whatsapp = {};
      changed = true;
    }
    if (!channels.telegram || typeof channels.telegram !== "object") {
      channels.telegram = {};
      changed = true;
    }
    next.channels = channels;

    const plugins = (next.plugins ?? {}) as Record<string, unknown>;
    const pluginEntries = (plugins.entries ?? {}) as Record<string, unknown>;
    const waPlugin = pluginEntries.whatsapp as Record<string, unknown> | undefined;
    if (!waPlugin || typeof waPlugin !== "object") {
      pluginEntries.whatsapp = { enabled: false };
      changed = true;
    } else if (!Object.prototype.hasOwnProperty.call(waPlugin, "enabled")) {
      pluginEntries.whatsapp = { ...waPlugin, enabled: false };
      changed = true;
    }
    const tgPlugin = pluginEntries.telegram as Record<string, unknown> | undefined;
    if (!tgPlugin || typeof tgPlugin !== "object") {
      pluginEntries.telegram = { enabled: true };
      changed = true;
    } else if (!Object.prototype.hasOwnProperty.call(tgPlugin, "enabled")) {
      pluginEntries.telegram = { ...tgPlugin, enabled: true };
      changed = true;
    }
    plugins.entries = pluginEntries;
    next.plugins = plugins;

    if (changed) {
      await writeConfig(next);
    }
  }

  if (!fsSync.existsSync(getAuthProfilesPath())) {
    const store = { version: 1, profiles: {} };
    await fs.writeFile(getAuthProfilesPath(), JSON.stringify(store, null, 2), "utf8");
  }
}

function getGatewayStatus(): GatewayStatus {
  return {
    running: Boolean(gatewayServer),
    pid: gatewayServer ? process.pid : undefined,
    port: gatewayServer ? gatewayPort : undefined,
    startedAt: gatewayStartedAt,
    lastError: lastGatewayError
  };
}

function buildGatewayEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    OPENCLAW_STATE_DIR: getStateDir(),
    OPENCLAW_CONFIG_PATH: getConfigPath(),
    OPENCLAW_BUNDLED_PLUGINS_DIR: path.join(getOpenClawRoot(), "extensions"),
    PATH: `${getClaudeBinDir()}:${process.env.PATH ?? ""}`
  };
}

function applyOpenClawEnv() {
  process.env.OPENCLAW_STATE_DIR = getStateDir();
  process.env.OPENCLAW_CONFIG_PATH = getConfigPath();
  process.env.OPENCLAW_BUNDLED_PLUGINS_DIR = path.join(getOpenClawRoot(), "extensions");
  const currentPath = process.env.PATH ?? "";
  const claudePath = getClaudeBinDir();
  if (claudePath && !currentPath.includes(claudePath)) {
    process.env.PATH = `${claudePath}:${currentPath}`;
  }
}

function createWhatsAppRuntime() {
  return {
    log: (...args: Parameters<typeof console.log>) => {
      const line = formatLogArgs(args);
      pushWhatsAppDebug(`[whatsapp] ${line}`);
    },
    error: (...args: Parameters<typeof console.error>) => {
      const line = formatLogArgs(args);
      pushWhatsAppDebug(`[whatsapp][error] ${line}`);
    },
    exit: (code: number) => {
      throw new Error(`WhatsApp runtime exit ${code}`);
    }
  };
}

async function importOpenClawDist<T>(relativePath: string): Promise<T> {
  const distDir = path.join(getOpenClawRoot(), "dist");
  const modulePath = path.join(distDir, relativePath);
  pushLog(`[gateway] importing module: ${modulePath}`);
  console.log(`[gateway] importing module: ${modulePath}`);

  // If exact path exists, use it directly (packaged builds have clean paths)
  if (fsSync.existsSync(modulePath)) {
    const moduleUrl = pathToFileURL(modulePath).href;
    return (await import(moduleUrl)) as T;
  }

  // Fallback: dev builds produce hashed chunks (e.g. login-qr-DnWPntci.js)
  // These chunks use minified export names (e.g. startWebLoginWithQr → n)
  // but also export a namespace object (as `t`) with the original named exports.
  const baseName = path.basename(relativePath, ".js");
  const searchDirs = [
    distDir,
    path.dirname(modulePath),
  ];

  for (const dir of searchDirs) {
    if (!fsSync.existsSync(dir)) continue;
    try {
      const entries = fsSync.readdirSync(dir);
      const match = entries.find(
        (entry) =>
          entry.startsWith(`${baseName}-`) && entry.endsWith(".js"),
      );
      if (match) {
        const resolvedPath = path.join(dir, match);
        const resolvedUrl = pathToFileURL(resolvedPath).href;
        pushLog(`[gateway] resolved hashed chunk: ${resolvedPath}`);
        console.log(`[gateway] resolved hashed chunk: ${resolvedPath}`);
        const mod = await import(resolvedUrl);
        // Hashed chunks export a namespace object (as `t`) containing the
        // original named exports; prefer that over the minified bindings.
        if (mod.t && typeof mod.t === "object") {
          return mod.t as T;
        }
        return mod as T;
      }
    } catch {
      // ignore read errors
    }
  }

  // Last resort: try the original path (will throw a descriptive error)
  const moduleUrl = pathToFileURL(modulePath).href;
  return (await import(moduleUrl)) as T;
}

async function startGateway(): Promise<GatewayStatus> {
  if (gatewayServer) return getGatewayStatus();
  await ensureDefaultConfig();

  // Log startup details for debugging
  const ocRoot = getOpenClawRoot();
  const statDir = getStateDir();
  const cfgPath = getConfigPath();
  const serverPath = path.join(ocRoot, "dist", "gateway", "server.js");

  console.log(`[gateway] Starting gateway (in-process)...`);
  console.log(`[gateway] isDev: ${isDev}, app.isPackaged: ${app?.isPackaged}`);
  console.log(`[gateway] __dirname: ${__dirname}`);
  console.log(`[gateway] process.resourcesPath: ${process.resourcesPath}`);
  console.log(`[gateway] OpenClaw root: ${ocRoot}`);
  console.log(`[gateway] State dir: ${statDir}`);
  console.log(`[gateway] Config path: ${cfgPath}`);
  console.log(`[gateway] Server path: ${serverPath}`);
  console.log(`[gateway] Server exists: ${fsSync.existsSync(serverPath)}`);

  pushLog(`[gateway] Starting gateway (in-process)...`);
  pushLog(`[gateway] OpenClaw root: ${ocRoot}`);
  pushLog(`[gateway] Server path: ${serverPath}`);
  pushLog(`[gateway] Server exists: ${fsSync.existsSync(serverPath)}`);

  try {
    applyOpenClawEnv();
    await ensureOpenClawLogBridge();
    const { startGatewayServer } = await importOpenClawDist<{
      startGatewayServer: (
        port: number,
        opts?: { bind?: "loopback" | "lan" | "tailnet" | "auto" | "custom" }
      ) => Promise<GatewayServerHandle>;
    }>("gateway/server.js");

    // Try up to MAX_PORT_RETRIES ports starting from GATEWAY_PORT.
    // If a port is occupied by another OpenClaw gateway (stale instance),
    // abort to avoid duplicate gateways competing for the same Telegram/channel tokens.
    const MAX_PORT_RETRIES = 5;
    let started = false;
    for (let attempt = 0; attempt < MAX_PORT_RETRIES; attempt++) {
      const candidatePort = GATEWAY_PORT + attempt;
      const available = await isPortAvailable(candidatePort);
      if (!available) {
        // Check if the occupying process is another OpenClaw gateway
        const isExistingGateway = await isOpenClawGateway(candidatePort);
        if (isExistingGateway) {
          // Another gateway is already running — do NOT start a second one.
          // Multiple gateways with the same config would cause Telegram/channel conflicts.
          const msg =
            `Port ${candidatePort} is already occupied by an OpenClaw gateway. ` +
            `Refusing to start a second instance to avoid channel conflicts (e.g. Telegram duplicate polling). ` +
            `Please stop the other gateway first, or restart MacClaw.`;
          pushLog(`[gateway] ${msg}`);
          console.log(`[gateway] ${msg}`);
          throw new Error(msg);
        }
        pushLog(`[gateway] Port ${candidatePort} is in use (non-gateway process), trying next...`);
        console.log(`[gateway] Port ${candidatePort} is in use (non-gateway process), trying next...`);
        continue;
      }

      try {
        gatewayServer = await startGatewayServer(candidatePort, { bind: "loopback" });
        gatewayPort = candidatePort;
        gatewayStartedAt = Date.now();
        lastGatewayError = undefined;
        started = true;

        if (candidatePort !== GATEWAY_PORT) {
          pushLog(`[gateway] Default port ${GATEWAY_PORT} was busy, using port ${candidatePort}`);
          console.log(`[gateway] Default port ${GATEWAY_PORT} was busy, using port ${candidatePort}`);
          // Update config so other components read the correct port
          await updateConfigPort(candidatePort);
        }

        pushLog(`[gateway] Running in-process on port ${candidatePort} (pid=${process.pid})`);
        console.log(`[gateway] Running in-process on port ${candidatePort} (pid=${process.pid})`);
        break;
      } catch (portErr) {
        pushLog(`[gateway] Failed to start on port ${candidatePort}: ${String(portErr)}`);
        console.log(`[gateway] Failed to start on port ${candidatePort}: ${String(portErr)}`);
        // Try next port
      }
    }

    if (!started) {
      throw new Error(
        `All ports ${GATEWAY_PORT}–${GATEWAY_PORT + MAX_PORT_RETRIES - 1} are unavailable`
      );
    }

    emitGatewayStatus();
  } catch (err) {
    console.log(`[gateway] failed to start: ${String(err)}`);
    lastGatewayError = String(err);
    pushLog(`[gateway] failed to start: ${String(err)}`);
  }

  return getGatewayStatus();
}

async function stopGateway(): Promise<GatewayStatus> {
  if (!gatewayServer) return getGatewayStatus();
  const server = gatewayServer;
  gatewayServer = null;
  gatewayStartedAt = undefined;
  await server.close({ reason: "app_stop" });
  emitGatewayStatus();
  return getGatewayStatus();
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

async function recycleGatewayIfRunning(reason: string): Promise<{ recycled: boolean; error?: string }> {
  if (!gatewayServer) {
    return { recycled: false };
  }

  try {
    await withTimeout(stopGateway(), GATEWAY_RECYCLE_TIMEOUT_MS, `Stop gateway (${reason})`);
  } catch (err) {
    return { recycled: false, error: `Failed to stop gateway (${reason}): ${String(err)}` };
  }

  try {
    await withTimeout(startGateway(), GATEWAY_RECYCLE_TIMEOUT_MS, `Start gateway (${reason})`);
    return { recycled: true };
  } catch (err) {
    return { recycled: false, error: `Failed to restart gateway (${reason}): ${String(err)}` };
  }
}

async function stopGatewayWithTimeout(timeoutMs: number): Promise<void> {
  if (!gatewayServer) return;
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<"timeout">((resolve) => {
    timeoutHandle = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  const stopPromise = stopGateway()
    .then(() => "stopped" as const)
    .catch((err) => {
      const message = String(err);
      lastGatewayError = message;
      pushLog(`[gateway] failed to stop during app shutdown: ${message}`);
      console.error(`[gateway] failed to stop during app shutdown: ${message}`);
      return "failed" as const;
    });
  const result = await Promise.race([stopPromise, timeoutPromise]);
  if (timeoutHandle) {
    clearTimeout(timeoutHandle);
  }
  if (result === "timeout") {
    const message = `[gateway] stop timed out after ${timeoutMs}ms; forcing app exit if shutdown stalls`;
    lastGatewayError = message;
    pushLog(message);
    console.error(message);
  }
}

async function shutdownApp(reason: string) {
  if (appShutdownInProgress) return;
  appShutdownInProgress = true;
  const forceExitTimer = setTimeout(() => {
    const message = `[app] shutdown timed out after ${APP_FORCE_EXIT_TIMEOUT_MS}ms; forcing exit`;
    pushLog(`[gateway] ${message}`);
    console.error(message);
    app.exit(0);
  }, APP_FORCE_EXIT_TIMEOUT_MS);
  forceExitTimer.unref?.();
  app.once("will-quit", () => {
    clearTimeout(forceExitTimer);
  });

  try {
    pushLog(`[app] shutdown requested (${reason})`);
    await stopGatewayWithTimeout(GATEWAY_STOP_TIMEOUT_MS);
  } finally {
    app.quit();
  }
}

function parseClaudeLoginUrl(output: string): string | undefined {
  const match = output.match(/https?:\/\/[^\s)]+/g);
  if (!match) return undefined;
  return match.find((url) => /claude\.ai|claude\.com/.test(url)) ?? match[0];
}

function parseClaudeSetupToken(output: string): string | undefined {
  const normalized = output.replace(/\r/g, "\n");
  const start = normalized.lastIndexOf("sk-ant-oat01-");
  if (start < 0) {
    return undefined;
  }

  const lines = normalized.slice(start).split("\n");
  let token = "";
  let collecting = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (collecting) {
        break;
      }
      continue;
    }

    if (!collecting) {
      const idx = line.indexOf("sk-ant-oat01-");
      if (idx < 0) {
        continue;
      }
      token = line.slice(idx).replace(/\s+/g, "");
      collecting = true;
      continue;
    }

    // Token wraps across terminal lines; keep consuming only token-safe chunks.
    if (/^[A-Za-z0-9_-]+$/.test(line)) {
      token += line;
      continue;
    }

    break;
  }

  const match = token.match(/^sk-ant-oat01-[A-Za-z0-9_-]{80,}$/);
  return match?.[0];
}

function normalizeClaudeTokenInput(raw: string): string {
  const compact = raw.replace(/\s+/g, "");
  const start = compact.indexOf("sk-ant-oat01-");
  if (start < 0) {
    return raw.trim();
  }
  let candidate = compact.slice(start);
  for (const marker of [
    "Storethistokensecurely",
    "Usethistokenbysetting",
    "exportCLAUDE_CODE_OAUTH_TOKEN=",
  ]) {
    const idx = candidate.indexOf(marker);
    if (idx > 0) {
      candidate = candidate.slice(0, idx);
    }
  }
  const match = candidate.match(/^sk-ant-oat01-[A-Za-z0-9_-]+/);
  return match?.[0] ?? raw.trim();
}

function sanitizeClaudeOutputForLog(output: string): string {
  const plain = stripAnsi(output).replace(/\r/g, "").trim();
  if (!plain) return "";
  if (DEBUG_CLAUDE_SETUP_LOG) {
    return plain;
  }
  if (
    plain.includes("sk-ant-oat01-") ||
    /Your OAuth token/i.test(plain) ||
    plain.includes("CLAUDE_CODE_OAUTH_TOKEN")
  ) {
    return "[redacted sensitive Claude auth output]";
  }
  return plain;
}

async function startClaudeSetupToken(): Promise<ClaudeStartResult> {
  if (claudePty) {
    return {
      loginUrl: claudeLoginUrl,
      token: claudeSetupToken,
      message: "setup-token already running"
    };
  }
  claudeLoginUrl = undefined;
  claudeSetupToken = undefined;
  claudeOutputBuffer = "";
  const pty = await getNodePtyModule();
  claudePty = pty.spawn("claude", ["setup-token"], {
    name: "xterm-256color",
    cols: 80,
    rows: 30,
    cwd: getStateDir(),
    env: buildGatewayEnv()
  });
  claudePty.onData((data) => {
    const plain = stripAnsi(data);
    claudeOutputBuffer = (claudeOutputBuffer + plain).slice(-200_000);

    const line = sanitizeClaudeOutputForLog(data);
    if (line) pushLog(`[claude] ${line}`);

    const url = parseClaudeLoginUrl(plain);
    if (url && !claudeLoginUrl) {
      claudeLoginUrl = url;
      sendToRenderer("auth:claude:url", url);
    }

    const token = parseClaudeSetupToken(claudeOutputBuffer);
    if (token && !claudeSetupToken && !validateClaudeToken(token)) {
      claudeSetupToken = token;
      sendToRenderer("auth:claude:token", token);
      pushLog(`[claude] setup-token detected: ${maskTokenForLog(token)}`);
    }
  });
  claudePty.onExit(() => {
    claudePty = null;
    claudeOutputBuffer = "";
  });
  return { loginUrl: claudeLoginUrl, token: claudeSetupToken };
}

function validateClaudeToken(token: string): string | undefined {
  const trimmed = token.trim();
  if (!trimmed) return "Token required";
  if (!trimmed.startsWith("sk-ant-oat01-")) {
    return "Expected Anthropic setup-token";
  }
  if (trimmed.length < 80) return "Token looks too short";
  return undefined;
}

async function upsertAuthProfile(profileId: string, credential: Record<string, unknown>) {
  const raw = await fs.readFile(getAuthProfilesPath(), "utf8");
  let parsed: { version?: number; profiles?: Record<string, unknown> };
  try {
    parsed = JSON.parse(raw) as { version?: number; profiles?: Record<string, unknown> };
  } catch {
    parsed = { version: 1, profiles: {} };
  }
  if (!parsed.profiles) parsed.profiles = {};
  parsed.profiles[profileId] = credential;
  parsed.version = parsed.version ?? 1;
  await fs.writeFile(getAuthProfilesPath(), JSON.stringify(parsed, null, 2), "utf8");
}

async function updateAuthConfig(
  profileId: string,
  provider: string,
  mode: "token" | "oauth" | "api_key",
  preferredModel?: string,
) {
  const config = await readConfig();
  const auth = (config.auth ?? {}) as Record<string, unknown>;
  const profiles = (auth.profiles ?? {}) as Record<string, unknown>;
  profiles[profileId] = { provider, mode };
  auth.profiles = profiles;
  config.auth = auth;

  // Smart Defaults: when a new profile is authenticated, re-evaluate the primary model
  const agents = (config.agents ?? {}) as Record<string, unknown>;
  const defaults = (agents.defaults ?? {}) as Record<string, unknown>;
  const model = (defaults.model ?? {}) as Record<string, unknown>;
  const currentPrimary = typeof model.primary === "string" ? model.primary : "";

  // If the user's current model is a hardcoded default that they don't have credentials for, update it
  if (shouldReplacePrimaryModelWithSmartDefault(currentPrimary)) {
    const smartModel = preferredModel ?? resolveSmartDefaultPrimaryModel(profiles);
    if (smartModel && smartModel !== currentPrimary) {
      model.primary = smartModel;
      defaults.model = model;
      agents.defaults = defaults;
      config.agents = agents;
      console.log(`[smart-defaults] Updated primary model to ${smartModel} after authenticating ${provider}`);
    }
  }

  await writeConfig(config);
}

async function submitClaudeToken(token: string) {
  const normalizedToken = normalizeClaudeTokenInput(token);
  const error = validateClaudeToken(normalizedToken);
  if (error) return { ok: false, error };
  const profileId = "anthropic:default";
  await upsertAuthProfile(profileId, {
    type: "token",
    provider: "anthropic",
    token: normalizedToken
  });
  await updateAuthConfig(profileId, "anthropic", "token");
  return { ok: true };
}

function listModelApiKeyProviders(): ModelApiKeyProviderOption[] {
  return Object.values(MODEL_API_KEY_PROVIDER_REGISTRY)
    .map((entry) => ({
      id: entry.id,
      label: entry.label,
      description: entry.description,
      envVar: entry.envVar,
      profileId: entry.profileId,
    }));
}

async function setModelApiKey(
  _event: unknown,
  request: SetModelApiKeyRequest,
): Promise<SetModelApiKeyResult> {
  const provider = request?.provider;
  const info = provider ? MODEL_API_KEY_PROVIDER_REGISTRY[provider] : undefined;
  if (!info) {
    return { ok: false, error: "Unsupported provider." };
  }
  const apiKey = typeof request?.apiKey === "string" ? request.apiKey.trim() : "";
  if (!apiKey) {
    return { ok: false, error: "API key cannot be empty." };
  }

  try {
    await upsertAuthProfile(info.profileId, {
      type: "api_key",
      provider: info.id,
      key: apiKey,
    });
    await updateAuthConfig(info.profileId, info.id, "api_key", info.defaultModel);
    const recycle = await recycleGatewayIfRunning("model-api-key-change");
    return { ok: true, profileId: info.profileId, gatewayRecycled: recycle.recycled };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function startCodexOAuth(): Promise<CodexOAuthResult> {
  try {
    const { loginOpenAICodex } = await getPiAiModule();
    if (codexInputRejecter) {
      codexInputRejecter(new Error("OAuth restarted"));
      codexInputRejecter = null;
      codexInputResolver = null;
    }
    const creds = await loginOpenAICodex({
      onAuth: async (info) => {
        await shell.openExternal(info.url);
      },
      onPrompt: async () => waitForCodexInput(),
      onManualCodeInput: async () => waitForCodexInput(),
      onProgress: () => undefined
    });
    if (!creds) return { ok: false, error: "OAuth cancelled" };
    const profileId = "openai-codex:default";
    await upsertAuthProfile(profileId, {
      type: "oauth",
      provider: "openai-codex",
      ...creds
    });
    await updateAuthConfig(profileId, "openai-codex", "oauth");
    codexInputResolver = null;
    codexInputRejecter = null;
    return { ok: true };
  } catch (err) {
    codexInputResolver = null;
    codexInputRejecter = null;
    return { ok: false, error: String(err) };
  }
}

async function startGeminiOAuth(): Promise<GeminiOAuthResult> {
  try {
    const { loginGeminiCli } = await getPiAiModule();
    const creds = await loginGeminiCli(
      async (info) => {
        await shell.openExternal(info.url);
      },
      () => undefined
    );
    if (!creds || typeof creds.access !== "string" || typeof creds.refresh !== "string") {
      return { ok: false, error: "Gemini OAuth failed: missing credentials" };
    }
    const profileEmail = typeof creds.email === "string" ? creds.email.trim() : "";
    const profileId = `google-gemini-cli:${profileEmail || "default"}`;
    await upsertAuthProfile(profileId, {
      type: "oauth",
      provider: "google-gemini-cli",
      access: creds.access,
      refresh: creds.refresh,
      expires: creds.expires,
      email: typeof creds.email === "string" ? creds.email : undefined,
      projectId: typeof creds.projectId === "string" ? creds.projectId : undefined
    });
    await updateAuthConfig(profileId, "google-gemini-cli", "oauth");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

// --- Google Antigravity OAuth (PKCE + localhost callback) ---

const ANTIGRAVITY_CLIENT_ID_ENV_KEYS = [
  "SIMPLECLAW_ANTIGRAVITY_CLIENT_ID",
  "OPENCLAW_ANTIGRAVITY_CLIENT_ID",
  "GOOGLE_ANTIGRAVITY_CLIENT_ID",
] as const;
const ANTIGRAVITY_CLIENT_SECRET_ENV_KEYS = [
  "SIMPLECLAW_ANTIGRAVITY_CLIENT_SECRET",
  "OPENCLAW_ANTIGRAVITY_CLIENT_SECRET",
  "GOOGLE_ANTIGRAVITY_CLIENT_SECRET",
] as const;
const ANTIGRAVITY_REDIRECT_URI = "http://localhost:51121/oauth-callback";
const ANTIGRAVITY_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const ANTIGRAVITY_TOKEN_URL = "https://oauth2.googleapis.com/token";
const ANTIGRAVITY_DEFAULT_PROJECT_ID = "rising-fact-p41fc";
const ANTIGRAVITY_SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/experimentsandconfigs",
];
const ANTIGRAVITY_CODE_ASSIST_ENDPOINTS = [
  "https://cloudcode-pa.googleapis.com",
  "https://daily-cloudcode-pa.sandbox.googleapis.com",
];

function resolveAntigravityClientId(): string {
  for (const key of ANTIGRAVITY_CLIENT_ID_ENV_KEYS) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  throw new Error(
    `Missing Antigravity OAuth client id. Set one of: ${ANTIGRAVITY_CLIENT_ID_ENV_KEYS.join(", ")}`,
  );
}

function resolveAntigravityClientSecret(): string {
  for (const key of ANTIGRAVITY_CLIENT_SECRET_ENV_KEYS) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  throw new Error(
    `Missing Antigravity OAuth client secret. Set one of: ${ANTIGRAVITY_CLIENT_SECRET_ENV_KEYS.join(", ")}`,
  );
}

function generateAntigravityPkce(): { verifier: string; challenge: string } {
  const verifier = cryptoRandomBytes(32).toString("hex");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function buildAntigravityAuthUrl(params: { challenge: string; state: string; clientId: string }): string {
  const url = new URL(ANTIGRAVITY_AUTH_URL);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", ANTIGRAVITY_REDIRECT_URI);
  url.searchParams.set("scope", ANTIGRAVITY_SCOPES.join(" "));
  url.searchParams.set("code_challenge", params.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", params.state);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

async function startAntigravityCallbackServer(params: { timeoutMs: number }) {
  const port = 51121;
  let settled = false;
  let resolveCallback: (url: URL) => void;
  let rejectCallback: (err: Error) => void;

  const callbackPromise = new Promise<URL>((resolve, reject) => {
    resolveCallback = (url) => {
      if (settled) return;
      settled = true;
      resolve(url);
    };
    rejectCallback = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
  });

  const timeout = setTimeout(() => {
    rejectCallback(new Error("Timed out waiting for Antigravity OAuth callback"));
  }, params.timeoutMs);
  timeout.unref?.();

  const responsePage = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>MacClaw Antigravity OAuth</title></head>
<body><main><h1>Authentication complete</h1><p>You can return to MacClaw.</p></main></body></html>`;

  const server = createHttpServer((request, response) => {
    if (!request.url) {
      response.writeHead(400, { "Content-Type": "text/plain" });
      response.end("Missing URL");
      return;
    }
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    if (url.pathname !== "/oauth-callback") {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(responsePage);
    resolveCallback(url);
    setImmediate(() => server.close());
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off("error", onError);
      reject(err);
    };
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });

  return {
    waitForCallback: () => callbackPromise,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function exchangeAntigravityCode(params: {
  code: string;
  verifier: string;
  clientId: string;
  clientSecret: string;
}): Promise<{ access: string; refresh: string; expires: number }> {
  const response = await fetch(ANTIGRAVITY_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: params.clientId,
      client_secret: params.clientSecret,
      code: params.code,
      grant_type: "authorization_code",
      redirect_uri: ANTIGRAVITY_REDIRECT_URI,
      code_verifier: params.verifier,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Token exchange failed: ${text}`);
  }

  const data = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };

  const access = data.access_token?.trim();
  const refresh = data.refresh_token?.trim();
  const expiresIn = data.expires_in ?? 0;

  if (!access) throw new Error("Token exchange returned no access_token");
  if (!refresh) throw new Error("Token exchange returned no refresh_token");

  // Subtract 5 minutes buffer before expiry
  const expires = Date.now() + expiresIn * 1000 - 5 * 60 * 1000;
  return { access, refresh, expires };
}

async function fetchAntigravityUserEmail(accessToken: string): Promise<string | undefined> {
  try {
    const response = await fetch("https://www.googleapis.com/oauth2/v1/userinfo?alt=json", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return undefined;
    const data = (await response.json()) as { email?: string };
    return data.email;
  } catch {
    return undefined;
  }
}

async function fetchAntigravityProjectId(accessToken: string): Promise<string> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    "User-Agent": "google-api-nodejs-client/9.15.1",
    "X-Goog-Api-Client": "google-cloud-sdk vscode_cloudshelleditor/0.1",
    "Client-Metadata": JSON.stringify({
      ideType: "IDE_UNSPECIFIED",
      platform: "PLATFORM_UNSPECIFIED",
      pluginType: "GEMINI",
    }),
  };

  for (const endpoint of ANTIGRAVITY_CODE_ASSIST_ENDPOINTS) {
    try {
      const response = await fetch(`${endpoint}/v1internal:loadCodeAssist`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          metadata: {
            ideType: "IDE_UNSPECIFIED",
            platform: "PLATFORM_UNSPECIFIED",
            pluginType: "GEMINI",
          },
        }),
      });
      if (!response.ok) continue;
      const data = (await response.json()) as {
        cloudaicompanionProject?: string | { id?: string };
      };
      if (typeof data.cloudaicompanionProject === "string") {
        return data.cloudaicompanionProject;
      }
      if (
        data.cloudaicompanionProject &&
        typeof data.cloudaicompanionProject === "object" &&
        data.cloudaicompanionProject.id
      ) {
        return data.cloudaicompanionProject.id;
      }
    } catch {
      // try next endpoint
    }
  }

  return ANTIGRAVITY_DEFAULT_PROJECT_ID;
}

async function startAntigravityOAuth(): Promise<AntigravityOAuthResult> {
  try {
    const clientId = resolveAntigravityClientId();
    const clientSecret = resolveAntigravityClientSecret();
    const { verifier, challenge } = generateAntigravityPkce();
    const state = cryptoRandomBytes(16).toString("hex");
    const authUrl = buildAntigravityAuthUrl({ challenge, state, clientId });

    // Start local callback server
    let callbackServer: Awaited<ReturnType<typeof startAntigravityCallbackServer>> | null = null;
    try {
      callbackServer = await startAntigravityCallbackServer({ timeoutMs: 5 * 60 * 1000 });
    } catch (err) {
      pushLog(`[antigravity] callback server failed: ${String(err)}`);
      return { ok: false, error: `Failed to start OAuth callback server: ${String(err)}` };
    }

    // Open browser for Google sign-in
    try {
      await shell.openExternal(authUrl);
    } catch {
      // ignore browser open failures
    }

    // Wait for the callback
    pushLog("[antigravity] waiting for OAuth callback...");
    const callback = await callbackServer.waitForCallback();
    await callbackServer.close();

    const code = callback.searchParams.get("code") ?? "";
    const returnedState = callback.searchParams.get("state") ?? "";

    if (!code) {
      return { ok: false, error: "Missing OAuth code from callback" };
    }
    if (returnedState !== state) {
      return { ok: false, error: "OAuth state mismatch. Please try again." };
    }

    // Exchange code for tokens
    pushLog("[antigravity] exchanging code for tokens...");
    const tokens = await exchangeAntigravityCode({ code, verifier, clientId, clientSecret });
    const email = await fetchAntigravityUserEmail(tokens.access);
    const projectId = await fetchAntigravityProjectId(tokens.access);

    // Store credentials
    const profileEmail = typeof email === "string" ? email.trim() : "";
    const profileId = `google-antigravity:${profileEmail || "default"}`;
    await upsertAuthProfile(profileId, {
      type: "oauth",
      provider: "google-antigravity",
      access: tokens.access,
      refresh: tokens.refresh,
      expires: tokens.expires,
      email: email ?? undefined,
      projectId,
    });
    await updateAuthConfig(profileId, "google-antigravity", "oauth");

    pushLog(`[antigravity] OAuth complete (profile=${profileId})`);
    return { ok: true };
  } catch (err) {
    pushLog(`[antigravity] OAuth failed: ${String(err)}`);
    return { ok: false, error: String(err) };
  }
}

function waitForCodexInput(): Promise<string> {
  return new Promise((resolve, reject) => {
    codexInputResolver = resolve;
    codexInputRejecter = reject;
  });
}

function submitCodexInput(input: string) {
  if (!codexInputResolver) return;
  codexInputResolver(input);
  codexInputResolver = null;
  codexInputRejecter = null;
}

// --- WhatsApp login: CLI-style direct socket management ---
// Mirrors the pattern in src/web/login.ts (loginWeb) used by the CLI.
// Instead of delegating to login-qr.ts's activeLogins map, we manage the
// socket lifecycle directly, which gives us proper 515 retry handling:
// on 515, creds are already saved to disk, so a new socket reconnects
// without needing a new QR scan.

type WaSocket = { ws?: { close: () => void }; ev: { on: (event: string, handler: (...args: unknown[]) => void) => void } };

type WhatsAppSessionModule = {
  // Low-level functions (available in dev builds via hashed chunk exports)
  createWaSocket?: (printQr: boolean, verbose: boolean, opts?: { authDir?: string; onQr?: (qr: string) => void }) => Promise<WaSocket>;
  waitForWaConnection?: (sock: unknown) => Promise<void>;
  formatError?: (err: unknown) => string;
  getStatusCode?: (err: unknown) => number | undefined;
  renderQrPngBase64?: (input: string) => Promise<string>;
  // High-level functions (available in both packaged and dev builds)
  startWebLoginWithQr?: (opts?: {
    timeoutMs?: number; force?: boolean; accountId?: string;
    runtime?: { log: typeof console.log; error: typeof console.error; exit: (code: number) => never };
  }) => Promise<{ qrDataUrl?: string; message: string }>;
  waitForWebLogin?: (opts?: {
    timeoutMs?: number; accountId?: string;
    runtime?: { log: typeof console.log; error: typeof console.error; exit: (code: number) => never };
  }) => Promise<{ connected: boolean; message: string }>;
  // Whether low-level functions are available (dev builds have them, packaged builds don't)
  hasLowLevelAccess: boolean;
};

let waSessionModule: WhatsAppSessionModule | null = null;

async function getWhatsAppSessionModule(): Promise<WhatsAppSessionModule> {
  if (waSessionModule) return waSessionModule;

  const distDir = path.join(getOpenClawRoot(), "dist");
  const cleanPath = path.join(distDir, "web", "login-qr.js");
  let mod: Record<string, unknown>;

  if (fsSync.existsSync(cleanPath)) {
    // Packaged builds: clean path with proper named exports
    pushLog("[whatsapp] loading session module from packaged build");
    mod = await import(pathToFileURL(cleanPath).href);
  } else {
    // Dev builds: hashed chunk with minified export names
    const entries = fsSync.readdirSync(distDir);
    const match = entries.find(
      (entry) => entry.startsWith("login-qr-") && entry.endsWith(".js"),
    );
    if (!match) throw new Error("Cannot find login-qr module in dist");
    const resolvedPath = path.join(distDir, match);
    pushLog(`[whatsapp] resolved session module: ${resolvedPath}`);
    mod = await import(pathToFileURL(resolvedPath).href);
  }

  // Discover functions by their .name property (works for both minified and clean exports)
  const result: Partial<WhatsAppSessionModule> = {};
  for (const val of Object.values(mod)) {
    if (typeof val !== "function") continue;
    const name = (val as { name?: string }).name;
    switch (name) {
      case "createWaSocket": result.createWaSocket = val as WhatsAppSessionModule["createWaSocket"]; break;
      case "waitForWaConnection": result.waitForWaConnection = val as WhatsAppSessionModule["waitForWaConnection"]; break;
      case "formatError": result.formatError = val as WhatsAppSessionModule["formatError"]; break;
      case "getStatusCode": result.getStatusCode = val as WhatsAppSessionModule["getStatusCode"]; break;
      case "renderQrPngBase64": result.renderQrPngBase64 = val as WhatsAppSessionModule["renderQrPngBase64"]; break;
      case "startWebLoginWithQr": result.startWebLoginWithQr = val as WhatsAppSessionModule["startWebLoginWithQr"]; break;
      case "waitForWebLogin": result.waitForWebLogin = val as WhatsAppSessionModule["waitForWebLogin"]; break;
    }
  }

  // Also check the namespace export (login_qr_exports) for high-level functions
  if (mod.t && typeof mod.t === "object") {
    const ns = mod.t as Record<string, unknown>;
    if (typeof ns.startWebLoginWithQr === "function" && !result.startWebLoginWithQr) {
      result.startWebLoginWithQr = ns.startWebLoginWithQr as WhatsAppSessionModule["startWebLoginWithQr"];
    }
    if (typeof ns.waitForWebLogin === "function" && !result.waitForWebLogin) {
      result.waitForWebLogin = ns.waitForWebLogin as WhatsAppSessionModule["waitForWebLogin"];
    }
  }

  result.hasLowLevelAccess = Boolean(result.createWaSocket && result.waitForWaConnection);

  // Provide fallbacks for error formatting
  if (!result.formatError) {
    result.formatError = (err: unknown) => String(err);
  }
  if (!result.getStatusCode) {
    result.getStatusCode = (err: unknown) =>
      (err as { output?: { statusCode?: number } })?.output?.statusCode ??
      (err as { status?: number })?.status;
  }

  pushLog(`[whatsapp] session module: lowLevel=${result.hasLowLevelAccess}, discovered=[${Object.keys(result).filter(k => k !== "hasLowLevelAccess").join(",")}]`);
  waSessionModule = result as WhatsAppSessionModule;
  return waSessionModule;
}

// --- Inline QR → PNG renderer (fallback for dev builds) ---
// Used when session.renderQrPngBase64 is not available from the dist chunk.
// Replicates the logic from src/web/qr-image.ts + src/media/png-encode.ts.
async function renderQrPngBase64Fallback(input: string): Promise<string> {
  const { deflateSync } = await import("node:zlib");

  // QR matrix generation using qrcode-terminal's vendor module
  // @ts-ignore — qrcode-terminal vendor modules lack type declarations
  const QRCodeModule = (await import("qrcode-terminal/vendor/QRCode/index.js")).default;
  // @ts-ignore — qrcode-terminal vendor modules lack type declarations
  const QRErrorCorrectLevelModule = (await import("qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel.js")).default;
  const qr = new QRCodeModule(-1, QRErrorCorrectLevelModule.L);
  qr.addData(input);
  qr.make();
  const modules: number = qr.getModuleCount();

  // Render QR as RGBA pixel buffer
  const scale = 6;
  const margin = 4;
  const size = (modules + margin * 2) * scale;
  const buf = Buffer.alloc(size * size * 4, 255); // white background

  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (!qr.isDark(row, col)) continue;
      const sx = (col + margin) * scale;
      const sy = (row + margin) * scale;
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const idx = ((sy + y) * size + (sx + x)) * 4;
          buf[idx] = 0; buf[idx + 1] = 0; buf[idx + 2] = 0; buf[idx + 3] = 255;
        }
      }
    }
  }

  // Minimal PNG encoder
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (data: Buffer) => {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  };
  const pngChunk = (type: string, data: Buffer) => {
    const typeBuf = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let row = 0; row < size; row++) {
    raw[row * (stride + 1)] = 0; // filter byte
    buf.copy(raw, row * (stride + 1) + 1, row * stride, row * stride + stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA

  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), // PNG signature
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);

  return png.toString("base64");
}

// Active login socket state (simple module-level variable, no Map needed)
let activeLoginSock: WaSocket | null = null;
let activeLoginAuthDir: string | null = null;
let activeLoginQrDataUrl: string | null = null;
let activeLoginIsLegacyAuthDir = false;

function closeActiveLoginSocket() {
  if (activeLoginSock) {
    try { activeLoginSock.ws?.close(); } catch { /* ignore */ }
    activeLoginSock = null;
  }
}

async function whatsappLoginStart(options?: { force?: boolean }): Promise<WhatsAppLoginResult> {
  try {
    await ensureDefaultConfig();
    applyOpenClawEnv();
    pushWhatsAppDebug(`[whatsapp] loginStart force=${Boolean(options?.force)}`);

    const session = await getWhatsAppSessionModule();

    // --- Packaged build fallback: use startWebLoginWithQr ---
    if (!session.hasLowLevelAccess && session.startWebLoginWithQr) {
      pushWhatsAppDebug("[whatsapp] using high-level startWebLoginWithQr (packaged build)");
      const runtime = createWhatsAppRuntime();
      const result = await session.startWebLoginWithQr({
        force: Boolean(options?.force),
        runtime,
      });
      return { qrDataUrl: result.qrDataUrl, status: result.message };
    }

    // --- Dev build: CLI-style direct socket management ---
    if (!session.createWaSocket) {
      return { error: "WhatsApp session module missing createWaSocket" };
    }

    // Clean up any previous login socket
    closeActiveLoginSocket();
    activeLoginQrDataUrl = null;

    // Resolve WhatsApp account info
    const account = await resolveDefaultWhatsAppAccount();
    activeLoginAuthDir = account.authDir;
    activeLoginIsLegacyAuthDir = account.isLegacyAuthDir;

    // Check if already linked
    if (!options?.force) {
      const credsPath = path.join(account.authDir, "creds.json");
      if (fsSync.existsSync(credsPath)) {
        return { status: "WhatsApp is already linked. Say \"relink\" if you want a fresh QR." };
      }
    }

    // Create socket with QR callback — same as CLI's createWaSocket
    // but capture QR as data URL instead of printing to terminal
    let qrResolve: ((qr: string) => void) | null = null;
    let qrReject: ((err: Error) => void) | null = null;
    const qrPromise = new Promise<string>((resolve, reject) => {
      qrResolve = resolve;
      qrReject = reject;
    });
    const qrTimer = setTimeout(() => {
      qrReject?.(new Error("Timed out waiting for WhatsApp QR"));
    }, 30_000);

    try {
      activeLoginSock = await session.createWaSocket(false, false, {
        authDir: account.authDir,
        onQr: (qr: string) => {
          clearTimeout(qrTimer);
          qrResolve?.(qr);
        },
      });
    } catch (err) {
      clearTimeout(qrTimer);
      return { error: `Failed to create WhatsApp socket: ${String(err)}` };
    }

    // Wait for QR
    let qrString: string;
    try {
      qrString = await qrPromise;
    } catch (err) {
      clearTimeout(qrTimer);
      closeActiveLoginSocket();
      return { error: `Failed to get QR: ${String(err)}` };
    }

    // Render QR to PNG data URL
    const renderFn = session.renderQrPngBase64 ?? renderQrPngBase64Fallback;
    try {
      const base64 = await renderFn(qrString);
      activeLoginQrDataUrl = `data:image/png;base64,${base64}`;
    } catch (renderErr) {
      pushWhatsAppDebug(`[whatsapp] QR render error: ${String(renderErr)}`);
      closeActiveLoginSocket();
      return { error: `Failed to render QR: ${String(renderErr)}` };
    }

    pushWhatsAppDebug("[whatsapp] QR received, returning to frontend");
    return {
      qrDataUrl: activeLoginQrDataUrl,
      status: "Scan this QR in WhatsApp → Linked Devices.",
    };
  } catch (err) {
    closeActiveLoginSocket();
    return { error: String(err) };
  }
}

async function whatsappLoginWait(): Promise<WhatsAppLoginResult> {
  try {
    await ensureDefaultConfig();
    applyOpenClawEnv();
    pushWhatsAppDebug("[whatsapp] loginWait");

    const session = await getWhatsAppSessionModule();

    // --- Packaged build fallback: use waitForWebLogin ---
    if (!session.hasLowLevelAccess && session.waitForWebLogin) {
      pushWhatsAppDebug("[whatsapp] using high-level waitForWebLogin (packaged build)");
      const runtime = createWhatsAppRuntime();
      const result = await session.waitForWebLogin({ runtime });
      if (result.connected) {
        const gatewayRecycle = await recycleGatewayIfRunning("apply-whatsapp-login");
        if (gatewayRecycle.error) {
          pushLog(`[gateway] ${gatewayRecycle.error}`);
          pushWhatsAppDebug(`[whatsapp][warn] ${gatewayRecycle.error}`);
        } else if (gatewayRecycle.recycled) {
          pushWhatsAppDebug("[whatsapp] gateway reloaded after successful login");
        }
      }
      return { status: result.connected ? "logged_in" : result.message };
    }

    // --- Dev build: CLI-style direct waiting with 515 retry ---
    if (!activeLoginSock || !activeLoginAuthDir || !session.waitForWaConnection || !session.createWaSocket) {
      return { status: "No active WhatsApp login in progress." };
    }

    const formatErr = session.formatError ?? String;
    const getStatus = session.getStatusCode ?? ((err: unknown) =>
      (err as { output?: { statusCode?: number } })?.output?.statusCode ??
      (err as { status?: number })?.status);

    const authDir = activeLoginAuthDir;
    let sock = activeLoginSock;

    const MAX_RETRIES = 3;
    const RETRY_DELAY_MS = 2000;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        // Wait for connection — exactly like CLI's loginWeb()
        await session.waitForWaConnection(sock);

        // Connected successfully!
        pushWhatsAppDebug("[whatsapp] ✅ Linked! WhatsApp is ready.");

        // Close the login socket (like CLI does after successful login)
        setTimeout(() => {
          try { sock.ws?.close(); } catch { /* ignore */ }
        }, 500);
        activeLoginSock = null;

        // Recycle gateway to pick up the new WhatsApp session
        const gatewayRecycle = await recycleGatewayIfRunning("apply-whatsapp-login");
        if (gatewayRecycle.error) {
          pushLog(`[gateway] ${gatewayRecycle.error}`);
          pushWhatsAppDebug(`[whatsapp][warn] ${gatewayRecycle.error}`);
        } else if (gatewayRecycle.recycled) {
          pushWhatsAppDebug("[whatsapp] gateway reloaded after successful login");
        }

        return { status: "logged_in" };
      } catch (err) {
        const statusCode = getStatus(err);
        pushWhatsAppDebug(
          `[whatsapp] connection error: status=${statusCode} ${formatErr(err)}`,
        );

        if (statusCode === 515 && attempt < MAX_RETRIES) {
          // 515 = "restart required" — exactly like CLI's loginWeb() handles it:
          // close old socket, create new socket (creds are already saved!), retry
          pushWhatsAppDebug(
            `[whatsapp] 515 restart required; retry ${attempt + 1}/${MAX_RETRIES} (creds saved on disk)`,
          );
          try { sock.ws?.close(); } catch { /* ignore */ }

          // Small delay before retry
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));

          try {
            sock = await session.createWaSocket!(false, false, { authDir });
            activeLoginSock = sock;
            continue;
          } catch (retryErr) {
            pushWhatsAppDebug(`[whatsapp] retry socket creation failed: ${String(retryErr)}`);
            closeActiveLoginSocket();
            return { error: `WhatsApp reconnect failed: ${String(retryErr)}` };
          }
        }

        // Non-515 error or max retries exhausted
        closeActiveLoginSocket();
        return { error: `WhatsApp login failed: ${formatErr(err)}` };
      }
    }

    closeActiveLoginSocket();
    return { error: "WhatsApp login failed after max retries" };
  } catch (err) {
    closeActiveLoginSocket();
    return { error: String(err) };
  }
}

type ResolvedWhatsAppAccount = {
  accountId: string;
  authDir: string;
  isLegacyAuthDir: boolean;
};

type AuthStateSnapshot = {
  exists: boolean;
  credsExists: boolean;
  trackedFileCount: number;
  totalFileCount: number;
  preview: string[];
  error?: string;
};

const WHATSAPP_TRACKED_STATE_FILE =
  /^(creds\.json|creds\.json\.bak|(app-state-sync|session|sender-key|pre-key|device)-.+\.json)$/;

const NORMALIZE_ID_INVALID_RE = /[^a-z0-9_-]+/g;
const NORMALIZE_ID_LEADING_DASH_RE = /^-+/;
const NORMALIZE_ID_TRAILING_DASH_RE = /-+$/;
const VALID_ACCOUNT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function normalizeAccountIdForPath(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return "default";
  }
  if (VALID_ACCOUNT_ID_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return (
    trimmed
      .toLowerCase()
      .replace(NORMALIZE_ID_INVALID_RE, "-")
      .replace(NORMALIZE_ID_LEADING_DASH_RE, "")
      .replace(NORMALIZE_ID_TRAILING_DASH_RE, "")
      .slice(0, 64) || "default"
  );
}

function resolveUserPathLocal(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return trimmed;
  }
  if (trimmed === "~") {
    return app.getPath("home");
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(app.getPath("home"), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

function resolveOAuthDirLocal(): string {
  const override = process.env.OPENCLAW_OAUTH_DIR?.trim();
  if (override) {
    return resolveUserPathLocal(override);
  }
  return path.join(getStateDir(), "credentials");
}

function readRecord(
  value: unknown,
): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

async function resolveDefaultWhatsAppAccount(): Promise<ResolvedWhatsAppAccount> {
  const cfg = await readConfig();
  const channels = readRecord(cfg.channels);
  const whatsapp = readRecord(channels?.whatsapp);
  const accounts = readRecord(whatsapp?.accounts);
  const accountIds = Object.keys(accounts ?? {}).filter(Boolean).sort((a, b) => a.localeCompare(b));
  const accountId = accountIds.includes("default") ? "default" : (accountIds[0] ?? "default");
  const accountCfg = readRecord(accounts?.[accountId]);
  const configuredAuthDir = typeof accountCfg?.authDir === "string" ? accountCfg.authDir.trim() : "";
  if (configuredAuthDir) {
    return {
      accountId,
      authDir: resolveUserPathLocal(configuredAuthDir),
      isLegacyAuthDir: false,
    };
  }

  const oauthDir = resolveOAuthDirLocal();
  const defaultAuthDir = path.join(oauthDir, "whatsapp", normalizeAccountIdForPath(accountId));
  if (accountId === "default") {
    const legacyCredsPath = path.join(oauthDir, "creds.json");
    const defaultCredsPath = path.join(defaultAuthDir, "creds.json");
    if (fsSync.existsSync(legacyCredsPath) && !fsSync.existsSync(defaultCredsPath)) {
      return {
        accountId,
        authDir: oauthDir,
        isLegacyAuthDir: true,
      };
    }
  }

  return {
    accountId,
    authDir: defaultAuthDir,
    isLegacyAuthDir: false,
  };
}

async function snapshotWhatsAppAuthState(authDir: string): Promise<AuthStateSnapshot> {
  try {
    const entries = await fs.readdir(authDir, { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
    const tracked = files.filter((name) => WHATSAPP_TRACKED_STATE_FILE.test(name));
    return {
      exists: true,
      credsExists: files.includes("creds.json"),
      trackedFileCount: tracked.length,
      totalFileCount: files.length,
      preview: files.slice(0, 12),
    };
  } catch (err) {
    return {
      exists: false,
      credsExists: false,
      trackedFileCount: 0,
      totalFileCount: 0,
      preview: [],
      error: String(err),
    };
  }
}

async function forceClearWhatsAppAuthState(
  account: ResolvedWhatsAppAccount,
  runtime: { log: typeof console.log; error: typeof console.error },
): Promise<boolean> {
  if (account.isLegacyAuthDir) {
    let anyRemoved = false;
    const entries = await fs.readdir(account.authDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      const name = entry.name;
      if (name === "oauth.json") {
        continue;
      }
      const shouldDelete =
        name === "creds.json" ||
        name === "creds.json.bak" ||
        (/\.json$/i.test(name) && /^(app-state-sync|session|sender-key|pre-key|device)-/.test(name));
      if (!shouldDelete) {
        continue;
      }
      anyRemoved = true;
      await fs.rm(path.join(account.authDir, name), { force: true });
    }
    return anyRemoved;
  }

  const existed = await fs
    .access(account.authDir)
    .then(() => true)
    .catch(() => false);
  await fs.rm(account.authDir, { recursive: true, force: true });
  if (existed) {
    runtime.log(`[whatsapp] force-cleared auth dir ${account.authDir}`);
  }
  return existed;
}

async function whatsappLogout(): Promise<WhatsAppLogoutResult> {
  try {
    await ensureDefaultConfig();
    applyOpenClawEnv();
    const runtime = createWhatsAppRuntime();
    pushWhatsAppDebug("[whatsapp] logout");
    pushWhatsAppDebug("[whatsapp] resolving default account");
    const account = await resolveDefaultWhatsAppAccount();
    pushWhatsAppDebug(
      `[whatsapp] logout account=${account.accountId} authDir=${account.authDir} legacy=${account.isLegacyAuthDir}`,
    );
    const before = await snapshotWhatsAppAuthState(account.authDir);
    pushWhatsAppDebug(
      `[whatsapp] auth snapshot before exists=${before.exists} creds=${before.credsExists} tracked=${before.trackedFileCount} total=${before.totalFileCount} preview=${before.preview.join(",") || "-"}`,
    );
    if (before.error) {
      pushWhatsAppDebug(`[whatsapp][warn] pre-snapshot error: ${before.error}`);
    }
    let gatewayRecycleError: string | null = null;
    let restartGatewayAfterCleanup = false;

    // Recycle gateway before unlink so an active socket cannot immediately rewrite credentials.
    if (gatewayServer) {
      pushWhatsAppDebug("[whatsapp] gateway running; stopping before cleanup");
      try {
        await stopGateway();
        restartGatewayAfterCleanup = true;
        pushWhatsAppDebug("[whatsapp] gateway stopped for unlink cleanup");
      } catch (err) {
        gatewayRecycleError = String(err);
        pushWhatsAppDebug(`[whatsapp][warn] failed stopping gateway before cleanup: ${gatewayRecycleError}`);
      }
    } else {
      pushWhatsAppDebug("[whatsapp] gateway not running; cleanup without recycle");
    }
    const cleared = await forceClearWhatsAppAuthState(account, runtime);
    pushWhatsAppDebug(`[whatsapp] forceClear removed=${cleared}`);
    const after = await snapshotWhatsAppAuthState(account.authDir);
    pushWhatsAppDebug(
      `[whatsapp] auth snapshot after exists=${after.exists} creds=${after.credsExists} tracked=${after.trackedFileCount} total=${after.totalFileCount} preview=${after.preview.join(",") || "-"}`,
    );
    if (after.error) {
      pushWhatsAppDebug(`[whatsapp][warn] post-snapshot error: ${after.error}`);
    }
    let gatewayRestartError: string | null = null;
    if (restartGatewayAfterCleanup) {
      pushWhatsAppDebug("[whatsapp] restarting gateway after cleanup");
      try {
        await startGateway();
        pushWhatsAppDebug("[whatsapp] gateway restarted");
      } catch (err) {
        gatewayRestartError = String(err);
        pushWhatsAppDebug(`[whatsapp][warn] failed to restart gateway after cleanup: ${gatewayRestartError}`);
      }
    }
    const gatewayError = gatewayRecycleError ?? gatewayRestartError;
    return {
      ok: true,
      status: cleared
        ? gatewayError
          ? "Unlinked on disk, but gateway recycle had issues. Please restart gateway manually."
          : "Unlinked. WhatsApp credentials removed."
        : gatewayError
          ? "Could not confirm unlink. Gateway recycle failed and no credentials were removed."
          : "Already unlinked. No WhatsApp session found."
    };
  } catch (err) {
    pushWhatsAppDebug(`[whatsapp][error] logout failed: ${String(err)}`);
    return { ok: false, error: String(err) };
  }
}

function normalizeWhatsAppAllowFromEntry(value: string): string {
  return value.trim();
}

function isWhatsAppE164(value: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(value);
}

function parseWhatsAppAllowFromEntries(entries: string[]): { allowFrom: string[]; invalid: string[] } {
  const flattened = entries
    .flatMap((entry) => entry.split(/[\n,;]+/g))
    .map((entry) => normalizeWhatsAppAllowFromEntry(entry))
    .filter(Boolean);
  const allowFrom: string[] = [];
  const invalid: string[] = [];

  for (const entry of flattened) {
    if (!isWhatsAppE164(entry)) {
      invalid.push(entry);
      continue;
    }
    allowFrom.push(entry);
  }

  const deduped = [...new Map(allowFrom.map((entry) => [entry, entry])).values()];
  return { allowFrom: deduped, invalid };
}

async function setAllowlist(numbers: string[]): Promise<WhatsAppAllowlistMutationResult> {
  try {
    const parsedAllowFrom = parseWhatsAppAllowFromEntries(numbers);
    if (parsedAllowFrom.invalid.length > 0) {
      return {
        ok: false,
        error: `Invalid WhatsApp number(s): ${parsedAllowFrom.invalid.join(", ")}. Use E.164 format, e.g. +15551234567.`
      };
    }

    const config = await readConfig();
    const channels = (config.channels ?? {}) as Record<string, unknown>;
    const whatsapp = (channels.whatsapp ?? {}) as Record<string, unknown>;
    whatsapp.dmPolicy = "allowlist";
    whatsapp.allowFrom = parsedAllowFrom.allowFrom;
    channels.whatsapp = whatsapp;
    config.channels = channels;
    await writeConfig(config);

    return {
      ok: true,
      status: "WhatsApp allowlist updated. Changes are live immediately.",
      allowFrom: parsedAllowFrom.allowFrom
    };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function normalizeTelegramAllowFromEntry(value: string): string {
  return value.replace(/^(telegram|tg):/i, "").trim();
}

function isNumericTelegramUserId(raw: string): boolean {
  return /^\d+$/.test(raw);
}

function isTelegramUsername(raw: string): boolean {
  const username = raw.startsWith("@") ? raw.slice(1) : raw;
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username);
}

function parseTelegramAllowlistIdentity(value: string): {
  id?: string;
  username?: string;
  error?: string;
} {
  const normalized = normalizeTelegramAllowFromEntry(value);
  if (!normalized) {
    return { error: "Telegram user is required." };
  }
  if (/[\n,;]/.test(normalized)) {
    return { error: "Only one Telegram user can be edited at a time." };
  }
  if (normalized === "*") {
    return { error: "Wildcard (*) is not supported in this editor." };
  }
  if (isNumericTelegramUserId(normalized)) {
    return { id: normalized };
  }
  const username = normalized.startsWith("@") ? normalized : `@${normalized}`;
  if (!isTelegramUsername(username)) {
    return { error: "Use @username or numeric Telegram user ID." };
  }
  return { username };
}

function parseTelegramAllowFromEntries(entries: string[]): { allowFrom: string[]; invalid: string[] } {
  const flattened = entries
    .flatMap((entry) => entry.split(/[\n,;]+/g))
    .map((entry) => normalizeTelegramAllowFromEntry(entry))
    .filter(Boolean);
  const allowFrom: string[] = [];
  const invalid: string[] = [];

  for (const entry of flattened) {
    if (entry === "*") {
      allowFrom.push(entry);
      continue;
    }
    if (isNumericTelegramUserId(entry)) {
      allowFrom.push(entry);
      continue;
    }
    const username = entry.startsWith("@") ? entry : `@${entry}`;
    if (!isTelegramUsername(username)) {
      invalid.push(entry);
      continue;
    }
    allowFrom.push(username);
  }

  const deduped = [...new Map(allowFrom.map((entry) => [entry.toLowerCase(), entry])).values()];
  return { allowFrom: deduped, invalid };
}

type TelegramUpdateSender = {
  id?: number;
  username?: string;
};

type TelegramUpdateRecord = {
  message?: { from?: TelegramUpdateSender };
  edited_message?: { from?: TelegramUpdateSender };
  callback_query?: { from?: TelegramUpdateSender };
  my_chat_member?: { from?: TelegramUpdateSender };
  chat_member?: { from?: TelegramUpdateSender };
};

type TelegramWebhookInfo = {
  url?: string;
  pending_update_count?: number;
  last_error_message?: string;
};

function matchTelegramSenderIdByUsername(
  sender: TelegramUpdateSender | undefined,
  usernameKey: string,
): string | null {
  if (!sender || typeof sender.id !== "number" || sender.id <= 0) {
    return null;
  }
  if (typeof sender.username !== "string") {
    return null;
  }
  return sender.username.toLowerCase() === usernameKey ? String(sender.id) : null;
}

function resolveTelegramUserIdFromUpdate(
  update: TelegramUpdateRecord,
  usernameKey: string,
): string | null {
  const candidates = [
    update.message?.from,
    update.edited_message?.from,
    update.callback_query?.from,
    update.my_chat_member?.from,
    update.chat_member?.from,
  ];
  for (const sender of candidates) {
    const match = matchTelegramSenderIdByUsername(sender, usernameKey);
    if (match) {
      return match;
    }
  }
  return null;
}

function formatTelegramResolveError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function normalizeTelegramUsernameKey(username: string): string {
  return username.replace(/^@/, "").trim().toLowerCase();
}

type TelegramUsernameResolveResult = {
  userId: string | null;
  diagnostics: string[];
};

async function resolveTelegramUsernameToUserId(
  botToken: string,
  username: string,
): Promise<TelegramUsernameResolveResult> {
  const normalizedUsername = username.startsWith("@") ? username : `@${username}`;
  const usernameKey = normalizedUsername.slice(1).toLowerCase();
  const diagnostics: string[] = [];
  try {
    const chat = await callTelegramApi<{ id?: number }>(botToken, "getChat", {
      chat_id: normalizedUsername,
    });
    if (typeof chat.id === "number" && chat.id > 0) {
      return { userId: String(chat.id), diagnostics };
    }
    diagnostics.push(`getChat returned no usable id for ${normalizedUsername}`);
  } catch (error) {
    diagnostics.push(`getChat failed: ${formatTelegramResolveError(error)}`);
  }
  try {
    const updates = await callTelegramApi<TelegramUpdateRecord[]>(botToken, "getUpdates", {
      limit: "100",
    });
    for (const update of updates) {
      const match = resolveTelegramUserIdFromUpdate(update, usernameKey);
      if (match) {
        return { userId: match, diagnostics };
      }
    }
    diagnostics.push(`getUpdates returned ${updates.length} updates but no sender matched ${normalizedUsername}`);
    if (updates.length === 0) {
      try {
        const webhookInfo = await callTelegramApi<TelegramWebhookInfo>(botToken, "getWebhookInfo");
        const webhookUrl = typeof webhookInfo.url === "string" ? webhookInfo.url.trim() : "";
        const pending = typeof webhookInfo.pending_update_count === "number"
          ? webhookInfo.pending_update_count
          : 0;
        if (webhookUrl) {
          diagnostics.push(
            `webhook is configured (${webhookUrl}); polling getUpdates may stay empty while webhook mode is active`,
          );
        } else {
          diagnostics.push(`webhook not configured; pending_update_count=${pending}`);
        }
        if (webhookInfo.last_error_message) {
          diagnostics.push(`webhook last_error_message: ${webhookInfo.last_error_message}`);
        }
      } catch (error) {
        diagnostics.push(`getWebhookInfo failed: ${formatTelegramResolveError(error)}`);
      }
    }
  } catch (error) {
    diagnostics.push(`getUpdates failed: ${formatTelegramResolveError(error)}`);
  }
  return { userId: null, diagnostics };
}

async function waitForTelegramUserIdsFromUpdates(params: {
  botToken: string;
  usernames: string[];
  waitMs: number;
}): Promise<{ resolved: Record<string, string>; diagnostics: Record<string, string[]> }> {
  const resolved: Record<string, string> = {};
  const diagnostics: Record<string, string[]> = {};
  const pending = new Set(params.usernames.map((entry) => normalizeTelegramUsernameKey(entry)));
  for (const entry of params.usernames) {
    diagnostics[entry] = [];
  }

  const deadline = Date.now() + Math.max(0, params.waitMs);
  while (pending.size > 0 && Date.now() < deadline) {
    const remainingMs = deadline - Date.now();
    const timeoutSeconds = Math.max(
      1,
      Math.min(
        TELEGRAM_USERNAME_RESOLVE_POLL_TIMEOUT_SECONDS,
        Math.ceil(remainingMs / 1000),
      ),
    );
    let updates: TelegramUpdateRecord[] = [];
    try {
      updates = await callTelegramApi<TelegramUpdateRecord[]>(params.botToken, "getUpdates", {
        limit: "100",
        timeout: String(timeoutSeconds),
      });
    } catch (error) {
      const reason = `live getUpdates failed: ${formatTelegramResolveError(error)}`;
      for (const entry of params.usernames) {
        const key = normalizeTelegramUsernameKey(entry);
        if (pending.has(key)) {
          diagnostics[entry]?.push(reason);
        }
      }
      break;
    }

    if (updates.length === 0) {
      continue;
    }

    for (const update of updates) {
      const senders = [
        update.message?.from,
        update.edited_message?.from,
        update.callback_query?.from,
        update.my_chat_member?.from,
        update.chat_member?.from,
      ];
      for (const sender of senders) {
        if (!sender || typeof sender.id !== "number" || typeof sender.username !== "string") {
          continue;
        }
        const senderKey = sender.username.toLowerCase();
        if (!pending.has(senderKey)) {
          continue;
        }
        resolved[senderKey] = String(sender.id);
        pending.delete(senderKey);
      }
    }
  }

  for (const entry of params.usernames) {
    const key = normalizeTelegramUsernameKey(entry);
    if (!resolved[key]) {
      diagnostics[entry]?.push(
        `live polling timed out after ${Math.ceil(params.waitMs / 1000)}s without a matching sender update`,
      );
    }
  }

  return { resolved, diagnostics };
}

async function resolveTelegramAllowFromEntriesToNumeric(params: {
  botToken: string;
  entries: string[];
  liveWaitMs?: number;
}): Promise<{ allowFrom: string[]; unresolved: string[]; unresolvedReasons: Record<string, string[]> }> {
  const allowFrom: string[] = [];
  const unresolved: string[] = [];
  const unresolvedReasons: Record<string, string[]> = {};
  for (const entry of params.entries) {
    if (entry === "*" || isNumericTelegramUserId(entry)) {
      allowFrom.push(entry);
      continue;
    }
    const resolved = await resolveTelegramUsernameToUserId(params.botToken, entry);
    if (!resolved.userId) {
      unresolved.push(entry);
      unresolvedReasons[entry] = resolved.diagnostics;
      continue;
    }
    allowFrom.push(resolved.userId);
  }

  const liveWaitMs = params.liveWaitMs ?? 0;
  if (unresolved.length > 0 && liveWaitMs > 0) {
    const liveCapture = await waitForTelegramUserIdsFromUpdates({
      botToken: params.botToken,
      usernames: unresolved,
      waitMs: liveWaitMs,
    });
    const stillUnresolved: string[] = [];
    for (const entry of unresolved) {
      const key = normalizeTelegramUsernameKey(entry);
      const captured = liveCapture.resolved[key];
      if (captured) {
        allowFrom.push(captured);
        continue;
      }
      const capturedReasons = liveCapture.diagnostics[entry] ?? [];
      unresolvedReasons[entry] = [...(unresolvedReasons[entry] ?? []), ...capturedReasons];
      stillUnresolved.push(entry);
    }
    unresolved.length = 0;
    unresolved.push(...stillUnresolved);
  }

  return {
    allowFrom: [...new Map(allowFrom.map((entry) => [entry.toLowerCase(), entry])).values()],
    unresolved,
    unresolvedReasons,
  };
}

type TelegramApiResponse<T> = {
  ok?: boolean;
  result?: T;
  description?: string;
};

async function callTelegramApi<T>(
  botToken: string,
  method: string,
  query?: Record<string, string>,
): Promise<T> {
  const url = new URL(`https://api.telegram.org/bot${botToken}/${method}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
  }
  const response = await fetch(url);
  const payload = (await response.json().catch(() => null)) as TelegramApiResponse<T> | null;
  if (!response.ok || !payload?.ok) {
    const message = payload?.description?.trim();
    throw new Error(message || `Telegram ${method} failed (${response.status})`);
  }
  return payload.result as T;
}

async function captureTelegramUserId(
  request: TelegramCaptureIdRequest,
): Promise<TelegramCaptureIdResult> {
  try {
    await ensureDefaultConfig();
    const botToken = request.botToken.trim();
    if (!botToken) {
      return { ok: false, error: "Telegram bot token is required." };
    }
    const parsedAllowFrom = parseTelegramAllowFromEntries(request.allowFrom ?? []);
    if (parsedAllowFrom.allowFrom.length === 0) {
      return {
        ok: false,
        error: "Add at least one Telegram user (@username or numeric ID) first.",
      };
    }
    if (parsedAllowFrom.invalid.length > 0) {
      return {
        ok: false,
        error: `Invalid allowFrom value(s): ${parsedAllowFrom.invalid.join(", ")}. Use @username or numeric user id.`,
      };
    }
    const hasUsernameEntries = parsedAllowFrom.allowFrom.some(
      (entry) => entry !== "*" && !isNumericTelegramUserId(entry),
    );

    const requestedWait = Math.floor(request.waitSeconds ?? TELEGRAM_CAPTURE_ID_WAIT_SECONDS_DEFAULT);
    const waitSeconds = Math.max(
      1,
      Math.min(TELEGRAM_CAPTURE_ID_WAIT_SECONDS_MAX, requestedWait),
    );
    const waitMs = waitSeconds * 1000;
    const gatewayWasRunning = Boolean(gatewayServer);
    let gatewayPausedForCapture = false;
    if (hasUsernameEntries && gatewayWasRunning) {
      pushLogAndConsoleWarn("[telegram] capture-id pausing gateway for allowFrom conversion");
      try {
        await withTimeout(stopGateway(), GATEWAY_RECYCLE_TIMEOUT_MS, "Stop gateway (telegram capture-id)");
        gatewayPausedForCapture = true;
      } catch (error) {
        return {
          ok: false,
          error: `Failed to pause gateway for Telegram ID capture: ${String(error)}`,
        };
      }
    }

    try {
      const canLiveWaitForUpdates = hasUsernameEntries && (!gatewayWasRunning || gatewayPausedForCapture);
      if (canLiveWaitForUpdates) {
        pushLogAndConsoleWarn(
          `[telegram] capture-id waiting up to ${waitSeconds}s for fresh Telegram updates`,
        );
      }
      const resolved = await resolveTelegramAllowFromEntriesToNumeric({
        botToken,
        entries: parsedAllowFrom.allowFrom,
        liveWaitMs: canLiveWaitForUpdates ? waitMs : 0,
      });
      if (resolved.unresolved.length > 0) {
        for (const unresolved of resolved.unresolved) {
          const reasons = resolved.unresolvedReasons[unresolved] ?? [];
          pushLogAndConsoleWarn(
            `[telegram] capture-id unresolved ${unresolved}: ${reasons.join(" | ") || "unknown reason"}`,
          );
        }
        const first = resolved.unresolved[0];
        const firstReason = first ? (resolved.unresolvedReasons[first] ?? [])[0] : undefined;
        return {
          ok: false,
          allowFrom: resolved.allowFrom,
          unresolved: resolved.unresolved,
          diagnostics: resolved.unresolvedReasons,
          error:
            `Could not convert all Telegram usernames to numeric IDs within ${waitSeconds}s: ${resolved.unresolved.join(", ")}. ` +
            "Ask those users to send a fresh DM to the bot, then retry." +
            (firstReason ? ` Reason: ${firstReason}` : ""),
        };
      }
      return {
        ok: true,
        allowFrom: resolved.allowFrom,
        unresolved: [],
        diagnostics: resolved.unresolvedReasons,
        status: "All Telegram users converted to numeric IDs.",
      };
    } finally {
      if (gatewayPausedForCapture) {
        try {
          await withTimeout(startGateway(), GATEWAY_RECYCLE_TIMEOUT_MS, "Start gateway (telegram capture-id)");
        } catch (error) {
          pushLogAndConsoleWarn(
            `[telegram] failed to resume gateway after capture-id: ${String(error)}`,
          );
        }
      }
    }
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

async function bindTelegramLogin(request: TelegramBindRequest): Promise<TelegramBindResult> {
  try {
    await ensureDefaultConfig();
    const botToken = request.botToken.trim();
    if (!botToken) {
      return { ok: false, error: "Telegram bot token is required." };
    }
    const parsedAllowFrom = parseTelegramAllowFromEntries(request.allowFrom);
    if (parsedAllowFrom.allowFrom.length === 0) {
      return {
        ok: false,
        error: "At least one Telegram username or user ID is required."
      };
    }
    if (parsedAllowFrom.invalid.length > 0) {
      return {
        ok: false,
        error: `Invalid allowFrom value(s): ${parsedAllowFrom.invalid.join(", ")}. Use @username or numeric user id.`
      };
    }

    const bot = await callTelegramApi<{ username?: string }>(botToken, "getMe");
    const hasUsernameEntries = parsedAllowFrom.allowFrom.some(
      (entry) => entry !== "*" && !isNumericTelegramUserId(entry),
    );
    const gatewayWasRunning = Boolean(gatewayServer);
    let gatewayPausedForResolve = false;
    if (hasUsernameEntries && gatewayWasRunning) {
      pushLogAndConsoleWarn(
        "[telegram] temporarily pausing gateway to improve @username -> numeric ID resolution",
      );
      try {
        await withTimeout(stopGateway(), GATEWAY_RECYCLE_TIMEOUT_MS, "Stop gateway (telegram username resolve)");
        gatewayPausedForResolve = true;
      } catch (error) {
        pushLogAndConsoleWarn(
          `[telegram] failed to pause gateway for username resolution: ${String(error)}`,
        );
      }
    }

    let resolvedAllowFrom: {
      allowFrom: string[];
      unresolved: string[];
      unresolvedReasons: Record<string, string[]>;
    };
    try {
      const canLiveWaitForUpdates = hasUsernameEntries && (!gatewayWasRunning || gatewayPausedForResolve);
      resolvedAllowFrom = await resolveTelegramAllowFromEntriesToNumeric({
        botToken,
        entries: parsedAllowFrom.allowFrom,
        liveWaitMs: canLiveWaitForUpdates ? TELEGRAM_USERNAME_RESOLVE_LIVE_WAIT_MS : 0,
      });
    } finally {
      if (gatewayPausedForResolve) {
        try {
          await withTimeout(startGateway(), GATEWAY_RECYCLE_TIMEOUT_MS, "Start gateway (telegram username resolve)");
        } catch (error) {
          pushLogAndConsoleWarn(
            `[telegram] failed to resume gateway after username resolution: ${String(error)}`,
          );
        }
      }
    }
    if (resolvedAllowFrom.unresolved.length > 0) {
      for (const unresolved of resolvedAllowFrom.unresolved) {
        const reasonList = resolvedAllowFrom.unresolvedReasons[unresolved] ?? [];
        const reason = reasonList.length > 0 ? reasonList.join(" | ") : "unknown resolution error";
        pushLogAndConsoleWarn(`[telegram] failed to resolve allowFrom entry ${unresolved}: ${reason}`);
      }
      const firstUnresolved = resolvedAllowFrom.unresolved[0];
      const firstReason = firstUnresolved
        ? (resolvedAllowFrom.unresolvedReasons[firstUnresolved] ?? [])[0]
        : undefined;
      return {
        ok: false,
        error:
          `Could not resolve Telegram user(s) to numeric ID: ${resolvedAllowFrom.unresolved.join(", ")}. ` +
          "Ask those users to DM your bot (or send a message where the bot can read it), then retry." +
          (firstReason ? ` Reason: ${firstReason}` : ""),
      };
    }

    const config = await readConfig();
    const channels = (config.channels ?? {}) as Record<string, unknown>;
    const telegram = (channels.telegram ?? {}) as Record<string, unknown>;
    telegram.enabled = true;
    telegram.botToken = botToken;
    telegram.dmPolicy = "allowlist";
    telegram.allowFrom = resolvedAllowFrom.allowFrom;
    channels.telegram = telegram;
    config.channels = channels;
    await writeConfig(config);

    const gatewayRecycle = await recycleGatewayIfRunning("apply-telegram-config");
    if (gatewayRecycle.error) {
      pushLog(`[gateway] ${gatewayRecycle.error}`);
    }
    const status = gatewayRecycle.error
      ? "Telegram login binding saved. Gateway reload failed, please restart gateway manually."
      : gatewayRecycle.recycled
        ? "Telegram login binding saved. Gateway reloaded automatically."
        : "Telegram login binding saved.";

    return {
      ok: true,
      status,
      botUsername: typeof bot.username === "string" ? `@${bot.username}` : undefined,
      allowFrom: resolvedAllowFrom.allowFrom,
      gatewayRecycled: gatewayRecycle.recycled,
      restartRequired: Boolean(gatewayRecycle.error)
    };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function mutateTelegramAllowlist(
  action: "add" | "remove",
  userInput: string,
): Promise<TelegramAllowlistMutationResult> {
  try {
    await ensureDefaultConfig();
    const parsedUser = parseTelegramAllowlistIdentity(userInput);
    if (!parsedUser.id && !parsedUser.username) {
      return {
        ok: false,
        error: parsedUser.error ?? "Telegram user is required."
      };
    }

    const config = await readConfig();
    const channels = (config.channels ?? {}) as Record<string, unknown>;
    const telegram = (channels.telegram ?? {}) as Record<string, unknown>;
    const botToken = typeof telegram.botToken === "string" ? telegram.botToken.trim() : "";
    if (!botToken) {
      return {
        ok: false,
        error: "Telegram is not configured. Please set up Telegram first."
      };
    }

    const currentAllowFrom = Array.isArray(telegram.allowFrom)
      ? (telegram.allowFrom as string[])
          .filter((entry) => typeof entry === "string" && entry.trim().length > 0)
          .map((entry) => normalizeTelegramAllowFromEntry(entry))
      : [];

    let nextAllowFrom = currentAllowFrom;
    let statusTarget = parsedUser.username ?? parsedUser.id ?? userInput.trim();

    if (action === "add") {
      const resolveResult = parsedUser.id
        ? { userId: parsedUser.id, diagnostics: [] }
        : parsedUser.username
          ? await resolveTelegramUsernameToUserId(botToken, parsedUser.username)
          : { userId: null, diagnostics: [] };
      const resolvedId = resolveResult.userId;
      if (!resolvedId) {
        if (parsedUser.username) {
          const reason = resolveResult.diagnostics.join(" | ");
          pushLogAndConsoleWarn(
            `[telegram] failed to resolve allowlist add ${parsedUser.username}: ${reason || "unknown resolution error"}`,
          );
          return {
            ok: false,
            error:
              `Could not resolve ${parsedUser.username} to a numeric Telegram user ID. ` +
              "Ask that user to DM your bot (or send a message where the bot can read it), then retry." +
              (resolveResult.diagnostics[0] ? ` Reason: ${resolveResult.diagnostics[0]}` : ""),
          };
        }
        return {
          ok: false,
          error: "Could not resolve Telegram user to a numeric Telegram user ID.",
        };
      }
      statusTarget = parsedUser.username ? `${parsedUser.username} (${resolvedId})` : resolvedId;
      const hasIdAlready = currentAllowFrom.some(
        (entry) => normalizeTelegramAllowFromEntry(entry) === resolvedId,
      );
      if (hasIdAlready) {
        return {
          ok: true,
          status: `${statusTarget} is already in allowed users.`,
          allowFrom: currentAllowFrom,
        };
      }
      const legacyUsernameKey = parsedUser.username?.toLowerCase();
      const withoutLegacyUsername = legacyUsernameKey
        ? currentAllowFrom.filter((entry) => entry.toLowerCase() !== legacyUsernameKey)
        : currentAllowFrom;
      nextAllowFrom = [...withoutLegacyUsername, resolvedId];
    } else {
      const removeKeys = new Set<string>();
      if (parsedUser.id) {
        removeKeys.add(parsedUser.id);
      }
      if (parsedUser.username) {
        removeKeys.add(parsedUser.username.toLowerCase());
        const resolvedId = (await resolveTelegramUsernameToUserId(botToken, parsedUser.username)).userId;
        if (resolvedId) {
          removeKeys.add(resolvedId);
          statusTarget = `${parsedUser.username} (${resolvedId})`;
        }
      }
      const filtered = currentAllowFrom.filter((entry) => {
        const normalized = normalizeTelegramAllowFromEntry(entry);
        return !removeKeys.has(normalized) && !removeKeys.has(normalized.toLowerCase());
      });
      if (filtered.length === currentAllowFrom.length) {
        return {
          ok: true,
          status: `${statusTarget} is not in allowed users.`,
          allowFrom: currentAllowFrom
        };
      }
      nextAllowFrom = filtered;
    }
    nextAllowFrom = [...new Map(nextAllowFrom.map((entry) => [entry.toLowerCase(), entry])).values()];

    telegram.enabled = true;
    telegram.dmPolicy = "allowlist";
    telegram.allowFrom = nextAllowFrom;
    channels.telegram = telegram;
    config.channels = channels;
    await writeConfig(config);

    const gatewayRecycle = await recycleGatewayIfRunning("update-telegram-allowlist");
    if (gatewayRecycle.error) {
      pushLog(`[gateway] ${gatewayRecycle.error}`);
    }
    const actionLabel = action === "add" ? "Added" : "Removed";
    const status = gatewayRecycle.error
      ? `${actionLabel} ${statusTarget}. Gateway reload failed, please restart gateway manually.`
      : gatewayRecycle.recycled
        ? `${actionLabel} ${statusTarget}. Gateway reloaded automatically.`
        : `${actionLabel} ${statusTarget}.`;

    return {
      ok: true,
      status,
      allowFrom: nextAllowFrom,
      gatewayRecycled: gatewayRecycle.recycled,
      restartRequired: Boolean(gatewayRecycle.error)
    };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function hasConfiguredTelegramToken(telegram: Record<string, unknown>): boolean {
  if (typeof telegram.botToken === "string" && telegram.botToken.trim().length > 0) {
    return true;
  }
  const accounts = telegram.accounts;
  if (!accounts || typeof accounts !== "object" || Array.isArray(accounts)) {
    return false;
  }
  for (const accountValue of Object.values(accounts as Record<string, unknown>)) {
    if (!accountValue || typeof accountValue !== "object" || Array.isArray(accountValue)) {
      continue;
    }
    const account = accountValue as Record<string, unknown>;
    if (typeof account.botToken === "string" && account.botToken.trim().length > 0) {
      return true;
    }
  }
  return false;
}

async function hasConfiguredWhatsAppAuthState(): Promise<boolean> {
  try {
    const account = await resolveDefaultWhatsAppAccount();
    const snapshot = await snapshotWhatsAppAuthState(account.authDir);
    return snapshot.credsExists || snapshot.trackedFileCount > 0;
  } catch {
    return false;
  }
}

async function listRecentSessions(): Promise<SessionSummary[]> {
  try {
    const raw = await fs.readFile(getSessionStorePath(), "utf8");
    const parsed = JSON.parse(raw) as Record<string, SessionSummary>;
    return Object.values(parsed)
      .filter((entry) => entry && typeof entry.sessionId === "string")
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .slice(0, 20);
  } catch {
    return [];
  }
}

function normalizeAuthProfileMode(mode: unknown): "token" | "oauth" | "api_key" | undefined {
  if (mode === "token" || mode === "oauth" || mode === "api_key") {
    return mode;
  }
  if (mode === "api-key") {
    return "api_key";
  }
  return undefined;
}

async function readConfiguredAuthProfiles(
  config: Record<string, unknown>,
): Promise<AuthProfileSummary[]> {
  const cfgAuth = readRecord(config.auth);
  const cfgProfiles = readRecord(cfgAuth?.profiles) ?? {};

  let storedProfiles: Record<string, unknown> = {};
  try {
    const raw = await fs.readFile(getAuthProfilesPath(), "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    storedProfiles = readRecord(readRecord(parsed)?.profiles) ?? {};
  } catch {
    storedProfiles = {};
  }

  const profileIds = new Set<string>([
    ...Object.keys(cfgProfiles),
    ...Object.keys(storedProfiles),
  ]);
  const summaries: AuthProfileSummary[] = [];

  for (const profileId of profileIds) {
    if (!profileId) {
      continue;
    }
    const cfgEntry = readRecord(cfgProfiles[profileId]);
    const storedEntry = readRecord(storedProfiles[profileId]);
    const providerRaw = cfgEntry?.provider ?? storedEntry?.provider;
    const provider = typeof providerRaw === "string" ? providerRaw.trim() : "";
    if (!provider) {
      continue;
    }
    const mode = normalizeAuthProfileMode(cfgEntry?.mode ?? storedEntry?.type ?? storedEntry?.mode);
    summaries.push({
      id: profileId,
      provider,
      mode,
      hasCredential: Boolean(storedEntry),
    });
  }

  return summaries.sort((a, b) => a.id.localeCompare(b.id));
}

async function getSimpleClawConfig(): Promise<SimpleClawConfig> {
  const config = await readConfig();
  const gateway = (config.gateway ?? {}) as Record<string, unknown>;
  const auth = (gateway.auth ?? {}) as Record<string, unknown>;
  const channels = (config.channels ?? {}) as Record<string, unknown>;
  const whatsapp = (channels.whatsapp ?? {}) as Record<string, unknown>;
  const telegram = (channels.telegram ?? {}) as Record<string, unknown>;
  const whatsappConfigured = await hasConfiguredWhatsAppAuthState();
  const authProfiles = await readConfiguredAuthProfiles(config);
  return {
    gateway: {
      port: gatewayPort
    },
    auth: {
      token: typeof auth.token === "string" ? auth.token : undefined,
      profiles: authProfiles
    },
    whatsapp: {
      configured: whatsappConfigured,
      allowFrom: Array.isArray(whatsapp.allowFrom)
        ? (whatsapp.allowFrom as string[])
        : undefined,
      dmPolicy: typeof whatsapp.dmPolicy === "string" ? whatsapp.dmPolicy : undefined
    },
    telegram: {
      configured: hasConfiguredTelegramToken(telegram),
      allowFrom: Array.isArray(telegram.allowFrom)
        ? (telegram.allowFrom as string[])
        : undefined,
      dmPolicy: typeof telegram.dmPolicy === "string" ? telegram.dmPolicy : undefined
    }
  };
}

// --- Browser Control (via Gateway's Browser Control Service) ---

function detectInstalledBrowsers(): BrowserExecutableInfo[] {
  if (process.env.SIMPLECLAW_SKIP_BROWSER_DETECT) {
    pushLog("[browser] SIMPLECLAW_SKIP_BROWSER_DETECT is set — returning empty list");
    return [];
  }
  const found: BrowserExecutableInfo[] = [];
  const candidates: Array<{ kind: BrowserExecutableInfo["kind"]; name: string; path: string }> = [];

  if (process.platform === "darwin") {
    candidates.push(
      { kind: "chrome", name: "Google Chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      { kind: "chrome", name: "Google Chrome", path: path.join(os.homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome") },
    );
  } else if (process.platform === "linux") {
    candidates.push(
      { kind: "chrome", name: "Google Chrome", path: "/usr/bin/google-chrome" },
      { kind: "chrome", name: "Google Chrome", path: "/usr/bin/google-chrome-stable" },
    );
  } else if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? "";
    const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
    const programFilesX86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    candidates.push(
      { kind: "chrome", name: "Google Chrome", path: path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe") },
      { kind: "chrome", name: "Google Chrome", path: path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe") },
      { kind: "chrome", name: "Google Chrome", path: path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe") },
    );
  }

  // Deduplicate by kind (keep first found for each kind)
  const seenKinds = new Set<string>();
  for (const candidate of candidates) {
    if (seenKinds.has(candidate.kind)) continue;
    try {
      if (fsSync.existsSync(candidate.path)) {
        seenKinds.add(candidate.kind);
        found.push({
          kind: candidate.kind,
          path: candidate.path,
          name: candidate.name,
        });
      }
    } catch {
      // skip
    }
  }

  return found;
}

async function pickBrowserExecutable(): Promise<BrowserPickResult> {
  if (!dialog) {
    return { ok: false, error: "File dialog is not available." };
  }

  const filters = process.platform === "darwin"
    ? [{ name: "Applications", extensions: ["app"] }]
    : process.platform === "win32"
      ? [{ name: "Executables", extensions: ["exe"] }]
      : [];

  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Select Chrome or Chromium Browser",
    properties: ["openFile"] as string[],
    filters,
    message: "Select the Chrome or Chromium-based browser executable",
  });

  if (result.canceled || !result.filePaths?.length) {
    return { ok: false };
  }

  let selectedPath = result.filePaths[0];

  // On macOS, if user selects a .app bundle, resolve to the actual executable inside
  if (process.platform === "darwin" && selectedPath.endsWith(".app")) {
    const macOSBin = path.join(selectedPath, "Contents", "MacOS");
    try {
      const entries = fsSync.readdirSync(macOSBin);
      // Pick the first executable (usually the main binary)
      const exe = entries.find((e) => {
        try {
          const stat = fsSync.statSync(path.join(macOSBin, e));
          return stat.isFile() && (stat.mode & 0o111) !== 0;
        } catch { return false; }
      });
      if (exe) {
        selectedPath = path.join(macOSBin, exe);
      } else {
        return { ok: false, error: `No executable found inside ${selectedPath}` };
      }
    } catch {
      return { ok: false, error: `Cannot read ${macOSBin}` };
    }
  }

  if (!fsSync.existsSync(selectedPath)) {
    return { ok: false, error: `File not found: ${selectedPath}` };
  }

  const name = path.basename(selectedPath).replace(/\.(exe|app)$/i, "");
  const browser: BrowserExecutableInfo = {
    kind: "custom",
    path: selectedPath,
    name,
  };
  pushLog(`[browser] User picked browser: ${selectedPath}`);
  return { ok: true, browser };
}

/**
 * The CDP port for the default "openclaw" profile.
 * Derived: gatewayPort + 2 (controlPort) + 9 (first profile offset) = gatewayPort + 11.
 */
function getOpenClawCdpPort(): number {
  return gatewayPort + 11;
}

/** Quick probe: is something listening on the CDP port? */
async function isCdpPortReachable(timeoutMs = 1500): Promise<boolean> {
  const cdpPort = getOpenClawCdpPort();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

/** Read the configured browser executable path from openclaw.json. */
async function getConfiguredBrowserPath(): Promise<string | undefined> {
  try {
    const config = await readConfig();
    const browser = config.browser as Record<string, unknown> | undefined;
    const execPath = browser?.executablePath;
    return typeof execPath === "string" && execPath.trim() ? execPath.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Infer browser kind from executable path. */
function inferBrowserKind(_browserPath: string): string {
  return "chrome";
}

function getOpenClawBrowserUserDataDir(): string {
  return path.join(getStateDir(), "browser", "openclaw", "user-data");
}

function emitBrowserStatus() {
  void getBrowserControlStatus().then((status) => {
    sendToRenderer("browser:status", status);
  }).catch(() => {
    // ignore
  });
}

async function hasLegacyExtensionProfile(): Promise<boolean> {
  try {
    const config = await readConfig();
    const browser = config.browser as Record<string, unknown> | undefined;
    const profiles = browser?.profiles as Record<string, Record<string, unknown>> | undefined;
    return profiles?.chrome?.driver === "extension";
  } catch {
    return false;
  }
}

async function getBrowserControlStatus(): Promise<BrowserControlStatus> {
  const browserPath = await getConfiguredBrowserPath();
  const configured = Boolean(browserPath);
  if (!configured) {
    return { configured: false, running: false };
  }

  if (await hasLegacyExtensionProfile()) {
    // Legacy extension mode config is treated as not configured in SimpleClaw now.
    return {
      configured: false,
      running: false,
      browserKind: inferBrowserKind(browserPath!),
      browserPath,
    };
  }

  const running = await isCdpPortReachable();
  return {
    configured: true,
    running,
    browserKind: inferBrowserKind(browserPath!),
    browserPath,
    cdpPort: getOpenClawCdpPort(),
  };
}

async function configureBrowserForGateway(browserPath: string): Promise<BrowserLaunchResult> {
  if (!gatewayServer) {
    return { ok: false, error: "Gateway is not running. Please start the Gateway first." };
  }

  if (!fsSync.existsSync(browserPath)) {
    return { ok: false, error: `Browser not found at: ${browserPath}` };
  }

  try {
    const config = await readConfig();
    const browser = (config.browser ?? {}) as Record<string, unknown>;
    browser.enabled = true;
    browser.executablePath = browserPath;
    // Remove legacy extension profile config.
    delete browser.profiles;
    config.browser = browser;
    await writeConfig(config);
    pushLog(`[browser] Saved browser.executablePath=${browserPath} (CDP mode only)`);
  } catch (err) {
    return { ok: false, error: `Failed to save browser config: ${String(err)}` };
  }

  pushLog("[browser] Recycling gateway to apply browser config...");
  const recycleResult = await recycleGatewayIfRunning("apply-browser-config");
  if (recycleResult.error) {
    pushLog(`[browser] Gateway recycle failed: ${recycleResult.error}`);
    return { ok: false, error: `Gateway recycle failed: ${recycleResult.error}` };
  }

  pushLog("[browser] Browser configured (CDP). The agent will auto-launch Chrome on first use.");
  emitBrowserStatus();
  return { ok: true };
}

async function testBrowserBinding(): Promise<BrowserTestResult> {
  if (!gatewayServer) {
    return { ok: false, error: "Gateway is not running. Please start the Gateway first." };
  }

  const status = await getBrowserControlStatus();
  if (!status.configured) {
    return { ok: false, error: "Browser is not configured yet. Please complete Chrome + CDP setup first." };
  }
  if (!status.browserPath || !fsSync.existsSync(status.browserPath)) {
    return { ok: false, error: "Configured Chrome path is missing. Please reconfigure Browser Control." };
  }

  const cdpPort = getOpenClawCdpPort();

  try {
    if (!(await isCdpPortReachable(1200))) {
      const userDataDir = getOpenClawBrowserUserDataDir();
      fsSync.mkdirSync(userDataDir, { recursive: true });
      const child = spawn(
        status.browserPath,
        [
          `--remote-debugging-port=${cdpPort}`,
          `--user-data-dir=${userDataDir}`,
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-sync",
          "--disable-session-crashed-bubble",
          "--hide-crash-restore-bubble",
          "about:blank",
        ],
        {
          detached: true,
          stdio: "ignore",
          env: {
            ...process.env,
            HOME: app?.getPath?.("home") ?? os.homedir(),
          },
        },
      );
      child.unref();
      pushLog(`[browser] Test launch triggered Chrome (CDP ${cdpPort})`);
    }

    const waitDeadline = Date.now() + 15_000;
    while (Date.now() < waitDeadline) {
      if (await isCdpPortReachable(1200)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!(await isCdpPortReachable(1200))) {
      return {
        ok: false,
        error: `CDP port ${cdpPort} is not reachable. Chrome may have failed to start with the configured profile.`,
      };
    }

    const testUrl = `about:blank#simpleclaw-browser-test-${Date.now()}`;
    const attempts: Array<{ path: string; method: "PUT" | "GET" }> = [
      { path: `/json/new?${encodeURIComponent(testUrl)}`, method: "PUT" },
      { path: `/json/new?url=${encodeURIComponent(testUrl)}`, method: "PUT" },
      { path: `/json/new?${encodeURIComponent(testUrl)}`, method: "GET" },
      { path: `/json/new?url=${encodeURIComponent(testUrl)}`, method: "GET" },
    ];

    let opened:
      | { targetId?: string; url?: string }
      | null = null;
    let lastOpenError = "";

    for (const attempt of attempts) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3000);
        const res = await fetch(`http://127.0.0.1:${cdpPort}${attempt.path}`, {
          method: attempt.method,
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          lastOpenError = `HTTP ${res.status}`;
          continue;
        }
        const data = (await res.json().catch(() => null)) as
          | { id?: unknown; targetId?: unknown; url?: unknown }
          | null;
        opened = {
          targetId:
            typeof data?.id === "string"
              ? data.id
              : typeof data?.targetId === "string"
                ? data.targetId
                : undefined,
          url: typeof data?.url === "string" ? data.url : testUrl,
        };
        break;
      } catch (err) {
        lastOpenError = String(err);
      }
    }

    if (!opened) {
      return {
        ok: false,
        error: `CDP is reachable on ${cdpPort}, but opening a test tab failed (${lastOpenError || "unknown error"}).`,
        running: true,
      };
    }

    emitBrowserStatus();
    return {
      ok: true,
      targetId: opened.targetId,
      url: opened.url ?? testUrl,
      running: true,
    };
  } catch (err) {
    const message = String(err);
    pushLog(`[browser] Binding test failed: ${message}`);
    return { ok: false, error: `Browser binding test failed: ${message}` };
  }
}

async function unconfigureBrowser(): Promise<BrowserStopResult> {
  // Remove browser config from openclaw.json.
  try {
    const config = await readConfig();
    const browser = config.browser as Record<string, unknown> | undefined;
    if (browser) {
      browser.enabled = false;
      delete browser.executablePath;
      delete browser.profiles;
    }
    await writeConfig(config);
    pushLog("[browser] Removed browser config");
  } catch (err) {
    pushLog(`[browser] Failed to update config: ${String(err)}`);
    return { ok: false, error: `Failed to update config: ${String(err)}` };
  }

  // Recycle the gateway so the service picks up the change.
  if (gatewayServer) {
    pushLog("[browser] Recycling gateway to stop browser...");
    const recycleResult = await recycleGatewayIfRunning("unconfigure-browser");
    if (recycleResult.error) {
      pushLog(`[browser] Gateway recycle warning: ${recycleResult.error}`);
    }
  }

  emitBrowserStatus();
  return { ok: true };
}


function createWindow() {
  lifecycleLog("createWindow: start", { isDev });
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,  // ✅ 启用 Renderer 进程沙箱
      preload: path.join(__dirname, "..", "preload", "preload.js")
    }
  });

  mainWindow.once("ready-to-show", () => {
    lifecycleLog("createWindow: ready-to-show");
    mainWindow?.show();
  });
  mainWindow.on("closed", () => {
    lifecycleLog("createWindow: closed");
    mainWindow = null;
  });
  mainWindow.webContents.on("did-finish-load", () => {
    lifecycleLog("createWindow: did-finish-load");
  });
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    lifecycleLog("createWindow: did-fail-load", {
      errorCode,
      errorDescription,
      validatedURL
    });
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    lifecycleLog("createWindow: render-process-gone", details);
  });
  mainWindow.webContents.on("destroyed", () => {
    lifecycleLog("createWindow: webContents destroyed");
  });

  if (isDev) {
    mainWindow.loadURL("http://localhost:5173").catch((err: unknown) => {
      console.error("[main] failed to load dev server:", err);
      pushLog(`[main] failed to load dev server: ${String(err)}`);
    });
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    const indexPath = path.join(__dirname, "..", "renderer", "index.html");
    mainWindow.loadFile(indexPath).catch((err: unknown) => {
      console.error("[main] failed to load file:", err);
      pushLog(`[main] failed to load file: ${String(err)}`);
    });
  }
}

// ---------------------------------------------------------------------------
// Pro Features – self-hosted API Key management
// ---------------------------------------------------------------------------

const PRO_FEATURE_REGISTRY: Record<
  ProFeatureKey,
  { label: string; description: string; configPath: string[]; getKeyUrl: string }
> = {
  tts: {
    label: "Text-to-Speech (OpenAI)",
    description: "Convert AI responses to natural speech",
    configPath: ["messages", "tts", "openai", "apiKey"],
    getKeyUrl: "https://platform.openai.com/api-keys",
  },
  googlePlaces: {
    label: "Google Places",
    description: "Find restaurants, shops, and local businesses",
    configPath: ["skills", "entries", "goplaces", "env", "GOOGLE_PLACES_API_KEY"],
    getKeyUrl: "https://console.cloud.google.com/apis/credentials",
  },
  openaiImage: {
    label: "Image Generation (OpenAI)",
    description: "Generate images with DALL-E and GPT Image",
    configPath: ["skills", "entries", "openai-image-gen", "env", "OPENAI_API_KEY"],
    getKeyUrl: "https://platform.openai.com/api-keys",
  },
  geminiImage: {
    label: "Image Generation & Editing (Gemini)",
    description: "Generate and edit images with Gemini 3 Pro",
    configPath: ["skills", "entries", "nano-banana-pro", "env", "GEMINI_API_KEY"],
    getKeyUrl: "https://aistudio.google.com/apikey",
  },
  whisper: {
    label: "Speech-to-Text (Whisper)",
    description: "Transcribe voice messages to text",
    configPath: ["skills", "entries", "openai-whisper-api", "env", "OPENAI_API_KEY"],
    getKeyUrl: "https://platform.openai.com/api-keys",
  },
  memory: {
    label: "Memory (OpenAI Embeddings)",
    description: "Enable semantic memory recall using OpenAI embeddings",
    configPath: ["agents", "defaults", "memorySearch", "remote", "apiKey"],
    getKeyUrl: "https://platform.openai.com/api-keys",
  },
};

function getNestedValue(obj: Record<string, unknown>, segments: string[]): unknown {
  let current: unknown = obj;
  for (const key of segments) {
    if (current == null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function setNestedValue(obj: Record<string, unknown>, segments: string[], value: unknown): void {
  let current: Record<string, unknown> = obj;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i];
    if (current[key] == null || typeof current[key] !== "object") {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }
  current[segments[segments.length - 1]] = value;
}

function deleteNestedValue(obj: Record<string, unknown>, segments: string[]): void {
  let current: Record<string, unknown> = obj;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i];
    if (current[key] == null || typeof current[key] !== "object") return;
    current = current[key] as Record<string, unknown>;
  }
  delete current[segments[segments.length - 1]];
}

async function getProFeaturesConfig(): Promise<ProFeaturesConfig> {
  const config = await readConfig();
  const features: ProFeatureStatus[] = Object.entries(PRO_FEATURE_REGISTRY).map(
    ([key, info]) => {
      const val = getNestedValue(config, info.configPath);
      return {
        key: key as ProFeatureKey,
        label: info.label,
        description: info.description,
        configured: typeof val === "string" && val.trim().length > 0,
        getKeyUrl: info.getKeyUrl,
      };
    },
  );
  return { features };
}

async function setProFeatureKey(
  _event: unknown,
  feature: string,
  apiKey: string,
): Promise<ProFeatureSetKeyResult> {
  const info = PRO_FEATURE_REGISTRY[feature as ProFeatureKey];
  if (!info) return { ok: false, error: `Unknown feature: ${feature}` };
  const trimmed = apiKey.trim();
  if (!trimmed) return { ok: false, error: "API key cannot be empty" };
  try {
    const config = await readConfig();
    setNestedValue(config, info.configPath, trimmed);
    if (feature === "memory") {
      applyMemoryFeatureMode(config, true);
    }
    await writeConfig(config);
    const recycle = await recycleGatewayIfRunning("pro-feature-key-change");
    return { ok: true, gatewayRecycled: recycle.recycled };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function removeProFeatureKey(
  _event: unknown,
  feature: string,
): Promise<ProFeatureSetKeyResult> {
  const info = PRO_FEATURE_REGISTRY[feature as ProFeatureKey];
  if (!info) return { ok: false, error: `Unknown feature: ${feature}` };
  try {
    const config = await readConfig();
    deleteNestedValue(config, info.configPath);
    if (feature === "memory") {
      applyMemoryFeatureMode(config, false);
    }
    await writeConfig(config);
    const recycle = await recycleGatewayIfRunning("pro-feature-key-remove");
    return { ok: true, gatewayRecycled: recycle.recycled };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

// ── MacClaw Pro ───────────────────────────────────────────────────────────────

interface MacClawProStateInternal {
  connected: boolean;
  tempKey?: string;
  tier?: string;
  expiresAt?: string;
  openaiBase?: string;
  perplexityBase?: string;
  geminiBase?: string;
  googlePlacesBase?: string;
  imageQuota?:     { used: number; limit: number; resetAt: string };
  searchQuota?:    { used: number; limit: number; resetAt: string };
  ttsQuota?:       { used: number; limit: number; resetAt: string };
  sttQuota?:       { used: number; limit: number; resetAt: string };
  placesQuota?:    { used: number; limit: number; resetAt: string };
  embeddingQuota?: { used: number; limit: number; resetAt: string };
}

let macclawProState: MacClawProStateInternal = { connected: false };

function getMacClawProStatePath(): string {
  return path.join(getStateDir(), "macclaw-pro-state.json");
}

async function saveMacClawProState(): Promise<void> {
  try {
    await fs.writeFile(getMacClawProStatePath(), JSON.stringify(macclawProState, null, 2), "utf8");
  } catch (err) {
    console.warn("[macclaw-pro] Failed to save state:", err);
  }
}

async function loadMacClawProState(): Promise<void> {
  try {
    const raw = await fs.readFile(getMacClawProStatePath(), "utf8");
    const state = JSON.parse(raw) as MacClawProStateInternal;
    if (!state.connected || !state.tempKey) return;
    // Skip if key is expired
    if (state.expiresAt && new Date(state.expiresAt) <= new Date()) {
      pushLog("[macclaw-pro] Saved key expired — not restoring connection");
      return;
    }
    macclawProState = state;
    pushLog(`[macclaw-pro] Restored connection (tier=${state.tier}, expires=${state.expiresAt?.slice(0, 10)})`);
    sendToRenderer("macclawPro:stateChanged", getMacClawProPublicState());
  } catch {
    // No saved state or parse error — start disconnected
  }
}

function getMacClawProPublicState() {
  const {
    tempKey: _t, openaiBase: _o, perplexityBase: _p,
    geminiBase: _g, googlePlacesBase: _gp,
    ...rest
  } = macclawProState;
  return rest;
}

function ensureOpenAiV1BaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/v1") ? trimmed : `${trimmed}/v1`;
}

async function applyMacClawProConfig(state: MacClawProStateInternal): Promise<void> {
  if (!state.connected || !state.tempKey) return;
  const { tempKey, openaiBase, geminiBase, googlePlacesBase } = state;
  const config = await readConfig();

  if (openaiBase) {
    const openaiV1Base = ensureOpenAiV1BaseUrl(openaiBase);
    // TTS — only apiKey; TTS schema has no baseUrl field
    setNestedValue(config, ["messages", "tts", "openai", "apiKey"], tempKey);
    // OpenAI TTS reads endpoint from OPENAI_TTS_BASE_URL env var.
    setNestedValue(config, ["env", "vars", "OPENAI_TTS_BASE_URL"], openaiV1Base);
    // Built-in STT (media understanding) — set OPENAI_API_KEY env var + audio model with proxy baseUrl
    setNestedValue(config, ["env", "vars", "OPENAI_API_KEY"], tempKey);
    // audio/transcriptions uses baseUrl directly.
    setNestedValue(config, ["tools", "media", "audio", "models"], [
      { type: "provider", provider: "openai", baseUrl: openaiV1Base }
    ]);
    // OpenAI Image Generation (skill subprocess)
    setNestedValue(config, ["skills", "entries", "openai-image-gen", "env", "OPENAI_API_KEY"], tempKey);
    setNestedValue(config, ["skills", "entries", "openai-image-gen", "env", "OPENAI_BASE_URL"], openaiBase);
    // Whisper STT skill subprocess
    setNestedValue(config, ["skills", "entries", "openai-whisper-api", "env", "OPENAI_API_KEY"], tempKey);
    setNestedValue(config, ["skills", "entries", "openai-whisper-api", "env", "OPENAI_BASE_URL"], openaiBase);
    
    // Memory (OpenAI embeddings)
    setNestedValue(config, ["agents", "defaults", "memorySearch", "remote", "apiKey"], tempKey);
    setNestedValue(config, ["agents", "defaults", "memorySearch", "remote", "baseUrl"], openaiV1Base);
    applyMemoryFeatureMode(config, true);
  }
  if (geminiBase) {
    setNestedValue(config, ["skills", "entries", "nano-banana-pro", "env", "GEMINI_API_KEY"], tempKey);
    setNestedValue(config, ["skills", "entries", "nano-banana-pro", "env", "GEMINI_BASE_URL"], geminiBase);
  }
  if (googlePlacesBase) {
    setNestedValue(config, ["skills", "entries", "goplaces", "env", "GOOGLE_PLACES_API_KEY"], tempKey);
    setNestedValue(config, ["skills", "entries", "goplaces", "env", "GOOGLE_PLACES_BASE_URL"], googlePlacesBase);
  }

  await writeConfig(config);
  await recycleGatewayIfRunning("macclaw-pro-connect");
}

async function removeMacClawProConfig(): Promise<void> {
  const config = await readConfig();
  // Remove proxy base URLs (keys may have been set by user previously — leave them)
  deleteNestedValue(config, ["skills", "entries", "openai-image-gen", "env", "OPENAI_BASE_URL"]);
  deleteNestedValue(config, ["skills", "entries", "openai-whisper-api", "env", "OPENAI_BASE_URL"]);
  deleteNestedValue(config, ["skills", "entries", "nano-banana-pro", "env", "GEMINI_BASE_URL"]);
  deleteNestedValue(config, ["skills", "entries", "goplaces", "env", "GOOGLE_PLACES_BASE_URL"]);
  // Remove built-in STT config injected by MacClaw Pro
  deleteNestedValue(config, ["env", "vars", "OPENAI_API_KEY"]);
  deleteNestedValue(config, ["env", "vars", "OPENAI_TTS_BASE_URL"]);
  deleteNestedValue(config, ["tools", "media", "audio", "models"]);
  // Also clear the API keys that were injected by MacClaw Pro
  deleteNestedValue(config, ["messages", "tts", "openai", "apiKey"]);
  deleteNestedValue(config, ["skills", "entries", "openai-image-gen", "env", "OPENAI_API_KEY"]);
  deleteNestedValue(config, ["skills", "entries", "openai-whisper-api", "env", "OPENAI_API_KEY"]);
  deleteNestedValue(config, ["skills", "entries", "nano-banana-pro", "env", "GEMINI_API_KEY"]);
  deleteNestedValue(config, ["skills", "entries", "goplaces", "env", "GOOGLE_PLACES_API_KEY"]);
  deleteNestedValue(config, ["agents", "defaults", "memorySearch", "remote", "apiKey"]);
  deleteNestedValue(config, ["agents", "defaults", "memorySearch", "remote", "baseUrl"]);
  applyMemoryFeatureMode(config, false);
  await writeConfig(config);
  await recycleGatewayIfRunning("macclaw-pro-disconnect");
}

async function handleMacClawProAuthUrl(urlString: string): Promise<void> {
  try {
    const url = new URL(urlString);
    if (url.hostname !== "auth") return;
    const p = url.searchParams;
    const tempKey = p.get("key");
    if (!tempKey) return;
    const parseQuota = (prefix: string) => ({
      used: parseInt(p.get(`${prefix}Used`) ?? "0", 10),
      limit: parseInt(p.get(`${prefix}Limit`) ?? "0", 10),
      resetAt: p.get(`${prefix}ResetAt`) ?? "",
    });
    macclawProState = {
      connected: true,
      tempKey,
      tier: p.get("tier") ?? "free",
      expiresAt: p.get("expiresAt") ?? "",
      openaiBase: p.get("openaiBase") ?? "",
      perplexityBase: p.get("perplexityBase") ?? "",
      geminiBase: p.get("geminiBase") ?? "",
      googlePlacesBase: p.get("googlePlacesBase") ?? "",
      imageQuota:     parseQuota("image"),
      searchQuota:    parseQuota("search"),
      ttsQuota:       parseQuota("tts"),
      sttQuota:       parseQuota("stt"),
      placesQuota:    parseQuota("places"),
      embeddingQuota: parseQuota("embedding"),
    };
    await applyMacClawProConfig(macclawProState);
    await saveMacClawProState();
    sendToRenderer("macclawPro:stateChanged", getMacClawProPublicState());
    // Bring app window to front
    const win = mainWindow;
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    pushLog("[macclaw-pro] Connected — proxy config applied");
  } catch (err) {
    pushLog(`[macclaw-pro] Failed to handle auth URL: ${String(err)}`);
  }
}

async function disconnectMacClawPro(): Promise<{ ok: boolean }> {
  try {
    await removeMacClawProConfig();
    macclawProState = { connected: false };
    await saveMacClawProState();
    sendToRenderer("macclawPro:stateChanged", getMacClawProPublicState());
    pushLog("[macclaw-pro] Disconnected — proxy config removed");
    return { ok: true };
  } catch (err) {
    return { ok: false };
  }
}

// ── Skills ───────────────────────────────────────────────────────────

function getBundledSkillsDir(): string | undefined {
  const override = process.env.OPENCLAW_BUNDLED_SKILLS_DIR?.trim();
  if (override && fsSync.existsSync(override)) return override;
  const candidate = path.join(getOpenClawRoot(), "skills");
  try {
    const entries = fsSync.readdirSync(candidate, { withFileTypes: true });
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith(".")) {
        if (fsSync.existsSync(path.join(candidate, e.name, "SKILL.md"))) return candidate;
      }
    }
  } catch { /* not found */ }
  return undefined;
}

function parseSkillMd(content: string): { name: string; description: string; metadataRaw: string } | null {
  const trimmed = content.trimStart();
  if (!trimmed.startsWith("---")) return null;
  const endIdx = trimmed.indexOf("\n---", 3);
  if (endIdx === -1) return null;
  const block = trimmed.slice(3, endIdx);

  const nameMatch = block.match(/^name:\s*(.+)$/m);
  const name = nameMatch?.[1]?.trim().replace(/^["']|["']$/g, "") ?? "";

  const descMatch = block.match(/^description:\s*(.+)$/m);
  let description = descMatch?.[1]?.trim() ?? "";
  // Strip surrounding quotes
  if ((description.startsWith('"') && description.endsWith('"')) ||
      (description.startsWith("'") && description.endsWith("'"))) {
    description = description.slice(1, -1);
  }

  // Extract metadata block — starts after "metadata:" and continues to end of frontmatter
  let metadataRaw = "";
  const metaMatch = block.match(/^metadata:\s*$/m);
  const metaInlineMatch = block.match(/^metadata:\s*(\{.*)$/m);
  if (metaMatch) {
    const afterMeta = block.slice((metaMatch.index ?? 0) + metaMatch[0].length);
    metadataRaw = afterMeta.trim();
  } else if (metaInlineMatch) {
    // Single-line metadata: { ... } or multi-line starting with {
    const startIdx = (metaInlineMatch.index ?? 0) + "metadata:".length;
    const rest = block.slice(startIdx).trim();
    metadataRaw = rest;
  }

  return { name, description, metadataRaw };
}

function tryParseJson5(raw: string): unknown {
  if (!raw) return null;
  // Strip trailing commas before } or ]
  const stripped = raw.replace(/,(\s*[}\]])/g, "$1");
  try {
    return JSON.parse(stripped);
  } catch {
    return null;
  }
}

type SimpleSkillMetadata = {
  emoji?: string;
  os?: string[];
  always?: boolean;
  primaryEnv?: string;
  requires?: {
    bins?: string[];
    anyBins?: string[];
    env?: string[];
    config?: string[];
  };
};

function parseOpenClawMetadata(metadataRaw: string): SimpleSkillMetadata | undefined {
  const parsed = tryParseJson5(metadataRaw);
  if (!parsed || typeof parsed !== "object") return undefined;
  const obj = parsed as Record<string, unknown>;
  const meta = (obj.openclaw ?? obj) as Record<string, unknown> | undefined;
  if (!meta || typeof meta !== "object") return undefined;

  function toStringList(input: unknown): string[] {
    if (!input) return [];
    if (Array.isArray(input)) return input.map(String).filter(Boolean);
    return [];
  }

  const req = meta.requires as Record<string, unknown> | undefined;
  return {
    emoji: typeof meta.emoji === "string" ? meta.emoji : undefined,
    os: toStringList(meta.os),
    always: meta.always === true ? true : undefined,
    primaryEnv: typeof meta.primaryEnv === "string" ? meta.primaryEnv : undefined,
    requires: req ? {
      bins: toStringList(req.bins),
      anyBins: toStringList(req.anyBins),
      env: toStringList(req.env),
      config: toStringList(req.config),
    } : undefined,
  };
}

function skillHasBinary(bin: string): boolean {
  const pathEnv = process.env.PATH ?? "";
  const parts = pathEnv.split(path.delimiter).filter(Boolean);
  for (const part of parts) {
    try {
      fsSync.accessSync(path.join(part, bin), fsSync.constants.X_OK);
      return true;
    } catch { /* continue */ }
  }
  return false;
}

function skillConfigPathTruthy(config: Record<string, unknown>, dotPath: string): boolean {
  const parts = dotPath.split(".").filter(Boolean);
  let current: unknown = config;
  for (const p of parts) {
    if (typeof current !== "object" || current === null) return false;
    current = (current as Record<string, unknown>)[p];
  }
  if (current === undefined || current === null) return false;
  if (typeof current === "boolean") return current;
  if (typeof current === "number") return current !== 0;
  if (typeof current === "string") return current.trim().length > 0;
  return true;
}

function checkSkillEligibility(
  metadata: SimpleSkillMetadata | undefined,
  openClawConfig: Record<string, unknown>,
  skillName: string,
): { active: boolean; reason?: string } {
  if (!metadata) return { active: true };

  // OS check
  const osList = metadata.os ?? [];
  if (osList.length > 0 && !osList.includes(process.platform)) {
    return { active: false, reason: `requires ${osList.join("/")}` };
  }

  // always flag
  if (metadata.always === true) return { active: true };

  // bins: all must be present
  for (const bin of metadata.requires?.bins ?? []) {
    if (!skillHasBinary(bin)) {
      return { active: false, reason: `requires '${bin}' CLI` };
    }
  }

  // anyBins: at least one
  const anyBins = metadata.requires?.anyBins ?? [];
  if (anyBins.length > 0 && !anyBins.some(skillHasBinary)) {
    return { active: false, reason: `requires one of: ${anyBins.join(", ")}` };
  }

  // env check
  const skillsEntries = (openClawConfig.skills as Record<string, unknown> | undefined);
  const entries = (skillsEntries?.entries as Record<string, unknown> | undefined);
  const skillCfg = entries?.[skillName] as Record<string, unknown> | undefined;
  for (const envName of metadata.requires?.env ?? []) {
    if (process.env[envName]) continue;
    const envMap = skillCfg?.env as Record<string, unknown> | undefined;
    if (envMap?.[envName]) continue;
    if (skillCfg?.apiKey && metadata.primaryEnv === envName) continue;
    return { active: false, reason: `requires ${envName}` };
  }

  // config path check
  for (const configPath of metadata.requires?.config ?? []) {
    if (!skillConfigPathTruthy(openClawConfig, configPath)) {
      return { active: false, reason: `requires '${configPath}' configured` };
    }
  }

  return { active: true };
}

async function scanSkillsDir(
  dir: string,
  source: "bundled" | "clawhub",
  openClawConfig: Record<string, unknown>,
): Promise<SkillInfo[]> {
  const results: SkillInfo[] = [];
  let entries: Awaited<ReturnType<typeof fs.readdir>>;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const skillMdPath = path.join(dir, entry.name, "SKILL.md");
    try {
      const content = await fs.readFile(skillMdPath, "utf8");
      const parsed = parseSkillMd(content);
      if (!parsed) continue;
      const metadata = parseOpenClawMetadata(parsed.metadataRaw);
      const eligibility = checkSkillEligibility(metadata, openClawConfig, parsed.name || entry.name);
      results.push({
        name: parsed.name || entry.name,
        description: parsed.description,
        emoji: metadata?.emoji,
        source,
        active: eligibility.active,
        reason: eligibility.reason,
        slug: entry.name,
      });
    } catch {
      if (source === "clawhub") {
        results.push({
          name: entry.name,
          description: "",
          source: "clawhub",
          active: false,
          reason: "Missing SKILL.md",
          slug: entry.name,
        });
      }
    }
  }
  return results;
}

async function listSkills(): Promise<SkillsListResult> {
  const openClawConfig = await readConfig();
  const bundledDir = getBundledSkillsDir();
  const bundledDirFound = bundledDir != null;

  const bundledSkills = bundledDir
    ? await scanSkillsDir(bundledDir, "bundled", openClawConfig)
    : [];

  const managedSkillsDir = getManagedSkillsDir();
  const legacySkillsDir = getLegacyAgentSkillsDir();
  const [managedSkills, legacySkills] = await Promise.all([
    scanSkillsDir(managedSkillsDir, "clawhub", openClawConfig),
    scanSkillsDir(legacySkillsDir, "clawhub", openClawConfig),
  ]);
  const clawHubSkills = [...managedSkills, ...legacySkills];

  // Deduplicate: ClawHub skills with the same slug as bundled ones are skipped
  const bundledSlugs = new Set(bundledSkills.map((s) => s.slug));
  const seenSlugs = new Set<string>();
  const dedupedClawHub = clawHubSkills.filter((s) => {
    if (bundledSlugs.has(s.slug)) return false;
    if (seenSlugs.has(s.slug)) return false;
    seenSlugs.add(s.slug);
    return true;
  });

  const skills = [...bundledSkills, ...dedupedClawHub];
  skills.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.source !== b.source) return a.source === "bundled" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return { skills, bundledDirFound };
}

function extractSkillSlug(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Accept ClawHub URLs: /skills/<slug>, /<user>/<slug>, etc.
  try {
    const urlLike = trimmed.startsWith("http") ? trimmed : `https://${trimmed}`;
    const url = new URL(urlLike);
    if (url.hostname === "clawhub.ai" || url.hostname === "www.clawhub.ai") {
      const segments = url.pathname.split("/").filter(Boolean);
      // /skills/<slug>
      if (segments[0] === "skills" && segments[1]) {
        return segments[1].toLowerCase();
      }
      // /<username>/<slug> (e.g. /steipete/trello)
      if (segments.length >= 2 && segments[0] !== "api") {
        return segments[segments.length - 1].toLowerCase();
      }
    }
  } catch { /* not a URL, treat as slug */ }
  // Plain slug
  const slug = trimmed.toLowerCase();
  if (/^[a-z0-9_-]+$/.test(slug)) return slug;
  return null;
}

function isValidSkillSlug(slug: string): boolean {
  return /^[a-z0-9_-]+$/.test(slug);
}

function slugifySkillName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

function skillInstallLog(event: string, extra?: unknown) {
  const detail = formatLifecycleExtra(extra);
  if (detail) {
    console.log(`[skills/install] ${event} | ${detail}`);
    return;
  }
  console.log(`[skills/install] ${event}`);
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function findFirstFileRecursive(
  rootDir: string,
  names: ReadonlySet<string>,
): Promise<string | undefined> {
  const queue: string[] = [rootDir];
  while (queue.length > 0) {
    const current = queue.shift()!;
    let entries: Awaited<ReturnType<typeof fs.readdir>>;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === "__MACOSX") continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isFile() && names.has(entry.name)) {
        return fullPath;
      }
      if (entry.isDirectory()) {
        queue.push(fullPath);
      }
    }
  }
  return undefined;
}

function toIntHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function getRateLimitHint(headers: Headers): string {
  const retryAfter = toIntHeader(headers.get("retry-after"));
  if (retryAfter && retryAfter > 0) {
    return ` Please retry in about ${retryAfter}s.`;
  }

  const resetEpoch = toIntHeader(headers.get("x-ratelimit-reset"));
  if (resetEpoch) {
    const now = Math.floor(Date.now() / 1000);
    const waitSec = resetEpoch - now;
    if (waitSec > 0) {
      return ` Please retry in about ${waitSec}s.`;
    }
  }
  return "";
}

async function readSkillMetaSlug(skillRootDir: string, extractRootDir: string): Promise<string | undefined> {
  const candidates = Array.from(new Set([
    path.join(skillRootDir, "_meta.json"),
    path.join(extractRootDir, "_meta.json"),
  ]));
  for (const filePath of candidates) {
    try {
      const raw = await fs.readFile(filePath, "utf8");
      const parsed = JSON.parse(raw) as { slug?: unknown };
      if (typeof parsed.slug === "string") {
        const normalized = parsed.slug.trim().toLowerCase();
        if (normalized) return normalized;
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

async function unzipArchive(zipPath: string, outDir: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn("/usr/bin/unzip", ["-o", zipPath, "-d", outDir]);
    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`unzip failed (${code}): ${stderr}`));
    });
    proc.on("error", reject);
  });
}

async function normalizeInstalledSkillMarkdown(targetDir: string): Promise<void> {
  const canonicalPath = path.join(targetDir, "SKILL.md");
  // Use directory entry names (not fs.access) so this also works on
  // case-insensitive filesystems where "skill.md" can satisfy "SKILL.md".
  let entries: Awaited<ReturnType<typeof fs.readdir>>;
  try {
    entries = await fs.readdir(targetDir, { withFileTypes: true });
  } catch {
    throw new Error("Skill package directory is not accessible");
  }
  const exact = entries.find((entry) => entry.isFile() && entry.name === "SKILL.md");
  if (exact) return;

  const candidate = entries.find(
    (entry) => entry.isFile() && entry.name.toLowerCase() === "skill.md",
  );
  if (candidate) {
    const sourcePath = path.join(targetDir, candidate.name);
    const tempPath = path.join(targetDir, `.skill-md-normalize-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`);
    await fs.copyFile(sourcePath, tempPath);
    await fs.rm(sourcePath, { force: true });
    await fs.rename(tempPath, canonicalPath);
    return;
  }
  throw new Error("Skill package is missing SKILL.md");
}

function stripFrontmatterBlock(content: string): string {
  const trimmed = content.trimStart();
  if (!trimmed.startsWith("---")) {
    return content;
  }
  const endIdx = trimmed.indexOf("\n---", 3);
  if (endIdx === -1) {
    return content;
  }
  const bodyStart = endIdx + "\n---".length;
  return trimmed.slice(bodyStart).replace(/^\s+/, "");
}

function extractDescriptionFromBody(content: string): string | undefined {
  const body = stripFrontmatterBlock(content);
  const allLines = body.split("\n");
  let startIndex = 0;
  const descHeadingIndex = allLines.findIndex((line) => /^##\s+Description\s*$/i.test(line.trim()));
  if (descHeadingIndex >= 0) {
    startIndex = descHeadingIndex + 1;
  }

  const selected = allLines.slice(startIndex);
  const paragraph: string[] = [];
  for (const rawLine of selected) {
    if (paragraph.length > 0 && /^##\s+/.test(rawLine.trim())) {
      break;
    }
    const line = rawLine.trim();
    if (!line) {
      if (paragraph.length > 0) break;
      continue;
    }
    if (line.startsWith("#") || line.startsWith("- ") || line.startsWith("```")) {
      continue;
    }
    paragraph.push(line);
  }

  const candidate = paragraph.join(" ").trim();
  if (!candidate) return undefined;
  return candidate.slice(0, 1000);
}

function ensureFrontmatterField(block: string, key: string, value: string): string {
  const pattern = new RegExp(`^${key}:\\s*(.+)$`, "m");
  if (pattern.test(block)) {
    return block;
  }
  const safeValue = JSON.stringify(value);
  const trimmed = block.trimEnd();
  return trimmed ? `${trimmed}\n${key}: ${safeValue}` : `${key}: ${safeValue}`;
}

async function normalizeSkillFrontmatterForOpenClaw(targetDir: string, resolvedSlug: string): Promise<void> {
  const skillPath = path.join(targetDir, "SKILL.md");
  const raw = await fs.readFile(skillPath, "utf8");
  const trimmed = raw.trimStart();
  const parsed = parseSkillMd(raw);
  const descriptionPresent = Boolean(parsed?.description?.trim());
  const namePresent = Boolean(parsed?.name?.trim());
  if (descriptionPresent && namePresent) {
    return;
  }

  const fallbackDescription =
    extractDescriptionFromBody(raw) ?? `Instructions for ${resolvedSlug}.`;
  if (trimmed.startsWith("---")) {
    const endIdx = trimmed.indexOf("\n---", 3);
    if (endIdx !== -1) {
      let frontmatterBlock = trimmed.slice(3, endIdx).trim();
      if (!namePresent) {
        frontmatterBlock = ensureFrontmatterField(frontmatterBlock, "name", resolvedSlug);
      }
      if (!descriptionPresent) {
        frontmatterBlock = ensureFrontmatterField(frontmatterBlock, "description", fallbackDescription);
      }
      const body = trimmed.slice(endIdx + "\n---".length).replace(/^\n?/, "\n");
      const normalized = `---\n${frontmatterBlock}\n---${body}`;
      await fs.writeFile(skillPath, normalized, "utf8");
      return;
    }
  }

  const frontmatter = [
    "---",
    `name: ${JSON.stringify(resolvedSlug)}`,
    `description: ${JSON.stringify(fallbackDescription)}`,
    "---",
    "",
  ].join("\n");
  await fs.writeFile(skillPath, `${frontmatter}${raw}`, "utf8");
}

async function migrateLegacySkillsToManaged(): Promise<void> {
  const legacyDir = getLegacyAgentSkillsDir();
  const managedDir = getManagedSkillsDir();
  let entries: Awaited<ReturnType<typeof fs.readdir>>;
  try {
    entries = await fs.readdir(legacyDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }
    const slug = entry.name.trim().toLowerCase();
    if (!isValidSkillSlug(slug)) {
      continue;
    }
    const legacyPath = path.join(legacyDir, entry.name);
    const managedPath = path.join(managedDir, slug);
    const managedExists = await pathExists(managedPath);
    if (!managedExists) {
      await fs.mkdir(managedPath, { recursive: true });
      await fs.cp(legacyPath, managedPath, { recursive: true, force: true });
      skillInstallLog("migrated legacy skill to managed dir", { slug, from: legacyPath, to: managedPath });
    }
    await normalizeInstalledSkillMarkdown(managedPath).catch(() => {});
    await normalizeSkillFrontmatterForOpenClaw(managedPath, slug).catch(() => {});
    await fs.rm(legacyPath, { recursive: true, force: true }).catch(() => {});
  }
}

async function normalizeExistingSkillsDirForOpenClaw(rootDir: string): Promise<void> {
  let entries: Awaited<ReturnType<typeof fs.readdir>>;
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }
    const slug = entry.name.trim().toLowerCase();
    if (!isValidSkillSlug(slug)) {
      continue;
    }
    const targetDir = path.join(rootDir, entry.name);
    await normalizeInstalledSkillMarkdown(targetDir).catch((err) => {
      skillInstallLog("normalize existing skill markdown skipped", {
        slug,
        dir: targetDir,
        error: String(err),
      });
    });
    await normalizeSkillFrontmatterForOpenClaw(targetDir, slug).catch((err) => {
      skillInstallLog("normalize existing skill frontmatter skipped", {
        slug,
        dir: targetDir,
        error: String(err),
      });
    });
  }
}

async function installSkillFromZipPath(
  zipPath: string,
  options?: { expectedSlug?: string; source?: "clawhub" | "local-file" },
): Promise<SkillInstallResult> {
  const source = options?.source ?? "local-file";
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "simpleclaw-skill-install-"));
  const extractDir = path.join(tmpDir, "extract");
  const skillMdNames = new Set(["SKILL.md", "skill.md"]);
  try {
    await fs.mkdir(extractDir, { recursive: true });
    await unzipArchive(zipPath, extractDir);

    const skillMdPath = await findFirstFileRecursive(extractDir, skillMdNames);
    if (!skillMdPath) {
      return { ok: false, error: "Invalid skill package: missing SKILL.md or skill.md." };
    }

    const skillRootDir = path.dirname(skillMdPath);
    const skillMdRaw = await fs.readFile(skillMdPath, "utf8");
    const parsed = parseSkillMd(skillMdRaw);
    if (!parsed) {
      return { ok: false, error: "Invalid skill package: malformed SKILL.md frontmatter." };
    }

    const expectedSlug = options?.expectedSlug?.trim().toLowerCase();
    const metaSlug = await readSkillMetaSlug(skillRootDir, extractDir);
    const fallbackFromName = slugifySkillName(parsed.name || path.basename(skillRootDir));
    const resolvedSlug = expectedSlug || metaSlug || fallbackFromName;
    if (!resolvedSlug || !isValidSkillSlug(resolvedSlug)) {
      return { ok: false, error: "Invalid skill package: could not resolve a valid slug." };
    }
    if (expectedSlug && metaSlug && metaSlug !== expectedSlug) {
      skillInstallLog("slug mismatch between expected and package meta", {
        expectedSlug,
        packageMetaSlug: metaSlug,
      });
    }

    const bundledDir = getBundledSkillsDir();
    if (bundledDir) {
      const bundledPath = path.join(bundledDir, resolvedSlug, "SKILL.md");
      if (fsSync.existsSync(bundledPath)) {
        return {
          ok: false,
          error: `'${resolvedSlug}' is already a built-in skill. No need to install.`,
        };
      }
    }

    const targetDir = path.join(getManagedSkillsDir(), resolvedSlug);
    const legacyTargetDir = path.join(getLegacyAgentSkillsDir(), resolvedSlug);
    await fs.rm(targetDir, { recursive: true, force: true });
    await fs.rm(legacyTargetDir, { recursive: true, force: true });
    await fs.mkdir(targetDir, { recursive: true });
    await fs.cp(skillRootDir, targetDir, { recursive: true, force: true });
    await normalizeInstalledSkillMarkdown(targetDir);
    await normalizeSkillFrontmatterForOpenClaw(targetDir, resolvedSlug);
    const invalidatedSessions = await invalidateSessionSkillSnapshots(`skill-install:${resolvedSlug}`).catch((err) => {
      skillInstallLog("session snapshot invalidation failed", {
        action: "install",
        slug: resolvedSlug,
        error: String(err),
      });
      return 0;
    });

    const recycle = await recycleGatewayIfRunning("skill-install");
    skillInstallLog("install succeeded", {
      source,
      slug: resolvedSlug,
      gatewayRecycled: recycle.recycled,
      invalidatedSessions,
      targetDir,
    });
    return { ok: true, gatewayRecycled: recycle.recycled, slug: resolvedSlug };
  } catch (err) {
    skillInstallLog("install failed", { source, zipPath, error: String(err) });
    return { ok: false, error: String(err) };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function installSkillFromZipDialog(): Promise<SkillInstallResult> {
  if (!dialog) {
    return { ok: false, error: "File dialog is not available." };
  }
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Select skill ZIP package",
    properties: ["openFile"],
    filters: [{ name: "ZIP packages", extensions: ["zip"] }],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { ok: false, cancelled: true };
  }
  const zipPath = result.filePaths[0];
  skillInstallLog("local zip selected", { zipPath });
  return installSkillFromZipPath(zipPath, { source: "local-file" });
}

async function installSkill(
  _event: unknown,
  input: string,
): Promise<SkillInstallResult> {
  const trimmed = extractSkillSlug(input);
  if (!trimmed) {
    return { ok: false, error: "Invalid input. Paste a ClawHub URL or skill name." };
  }

  // Prevent installing a skill that already exists as bundled
  const bundledDir = getBundledSkillsDir();
  if (bundledDir) {
    const bundledPath = path.join(bundledDir, trimmed, "SKILL.md");
    if (fsSync.existsSync(bundledPath)) {
      return { ok: false, error: `'${trimmed}' is already a built-in skill. No need to install.` };
    }
  }

  const tmpDir = path.join(os.tmpdir(), `simpleclaw-skill-${Date.now()}`);
  const tmpZip = path.join(tmpDir, `${trimmed}.zip`);

  try {
    // Verify skill exists
    const ctrl1 = new AbortController();
    const t1 = setTimeout(() => ctrl1.abort(), 10000);
    const infoRes = await fetch(
      `https://clawhub.ai/api/v1/skills/${encodeURIComponent(trimmed)}`,
      { signal: ctrl1.signal },
    );
    clearTimeout(t1);
    if (!infoRes.ok) {
      return { ok: false, error: `Skill '${trimmed}' not found on ClawHub (${infoRes.status})` };
    }

    // Download ZIP
    const ctrl2 = new AbortController();
    const t2 = setTimeout(() => ctrl2.abort(), 30000);
    const zipRes = await fetch(
      `https://clawhub.ai/api/v1/download?slug=${encodeURIComponent(trimmed)}`,
      { signal: ctrl2.signal },
    );
    clearTimeout(t2);
    if (!zipRes.ok) {
      skillInstallLog("download failed", {
        slug: trimmed,
        status: zipRes.status,
        rateLimitLimit: zipRes.headers.get("x-ratelimit-limit"),
        rateLimitRemaining: zipRes.headers.get("x-ratelimit-remaining"),
        rateLimitReset: zipRes.headers.get("x-ratelimit-reset"),
        retryAfter: zipRes.headers.get("retry-after"),
        cfRay: zipRes.headers.get("cf-ray"),
      });
      if (zipRes.status === 429) {
        return {
          ok: false,
          error: `ClawHub download rate limited (429).${getRateLimitHint(zipRes.headers)}`,
        };
      }
      return { ok: false, error: `Download failed (${zipRes.status})` };
    }

    const zipBuffer = Buffer.from(await zipRes.arrayBuffer());
    await fs.mkdir(tmpDir, { recursive: true });
    await fs.writeFile(tmpZip, zipBuffer);
    return await installSkillFromZipPath(tmpZip, { expectedSlug: trimmed, source: "clawhub" });
  } catch (err) {
    return { ok: false, error: String(err) };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function uninstallSkill(
  _event: unknown,
  slug: string,
): Promise<SkillUninstallResult> {
  const trimmed = slug.trim().toLowerCase();
  if (!trimmed || !/^[a-z0-9_-]+$/.test(trimmed)) {
    return { ok: false, error: "Invalid skill slug" };
  }
  const managedTargetDir = path.join(getManagedSkillsDir(), trimmed);
  const legacyTargetDir = path.join(getLegacyAgentSkillsDir(), trimmed);
  try {
    const [managedStat, legacyStat] = await Promise.all([
      fs.stat(managedTargetDir).catch(() => null),
      fs.stat(legacyTargetDir).catch(() => null),
    ]);
    if (!managedStat && !legacyStat) return { ok: false, error: `Skill '${trimmed}' is not installed` };
    await Promise.all([
      fs.rm(managedTargetDir, { recursive: true, force: true }),
      fs.rm(legacyTargetDir, { recursive: true, force: true }),
    ]);
    const invalidatedSessions = await invalidateSessionSkillSnapshots(`skill-uninstall:${trimmed}`).catch((err) => {
      skillInstallLog("session snapshot invalidation failed", {
        action: "uninstall",
        slug: trimmed,
        error: String(err),
      });
      return 0;
    });
    const recycle = await recycleGatewayIfRunning("skill-uninstall");
    skillInstallLog("uninstall succeeded", {
      slug: trimmed,
      gatewayRecycled: recycle.recycled,
      invalidatedSessions,
    });
    return { ok: true, gatewayRecycled: recycle.recycled };
  } catch (err) {
    skillInstallLog("uninstall failed", { slug: trimmed, error: String(err) });
    return { ok: false, error: String(err) };
  }
}

function setupIpc() {
  ipcMain.handle("gateway:start", startGateway);
  ipcMain.handle("gateway:stop", stopGateway);
  ipcMain.handle("gateway:status", () => getGatewayStatus());
  ipcMain.handle("gateway:logs", () => [...logBuffer]);
  ipcMain.handle("gateway:clearLogs", () => {
    logBuffer.length = 0;
  });

  ipcMain.handle("auth:claude:start", startClaudeSetupToken);
  ipcMain.handle("auth:claude:submit", (_event, token: string) => submitClaudeToken(token));
  ipcMain.handle("auth:codex:start", startCodexOAuth);
  ipcMain.handle("auth:gemini:start", startGeminiOAuth);
  ipcMain.handle("auth:antigravity:start", startAntigravityOAuth);
  ipcMain.handle("auth:codex:submit", (_event, input: string) => submitCodexInput(input));
  ipcMain.handle("auth:modelApiKey:providers", () => listModelApiKeyProviders());
  ipcMain.handle("auth:modelApiKey:set", (_event: unknown, request: SetModelApiKeyRequest) =>
    setModelApiKey(_event, request),
  );

  ipcMain.handle("whatsapp:login:start", (_event, options?: { force?: boolean }) => whatsappLoginStart(options));
  ipcMain.handle("whatsapp:login:wait", whatsappLoginWait);
  ipcMain.handle("whatsapp:logout", whatsappLogout);
  ipcMain.handle("whatsapp:allowlist", (_event, numbers: string[]) => setAllowlist(numbers));
  ipcMain.handle("whatsapp:debug:logs", () => [...whatsappDebugBuffer]);
  ipcMain.handle("whatsapp:debug:clear", () => {
    whatsappDebugBuffer.length = 0;
  });
  ipcMain.handle("telegram:bind:login", (_event, request: TelegramBindRequest) =>
    bindTelegramLogin(request),
  );
  ipcMain.handle("telegram:capture-id", (_event, request: TelegramCaptureIdRequest) =>
    captureTelegramUserId(request),
  );
  ipcMain.handle("telegram:allowlist:add", (_event, user: string) =>
    mutateTelegramAllowlist("add", user),
  );
  ipcMain.handle("telegram:allowlist:remove", (_event, user: string) =>
    mutateTelegramAllowlist("remove", user),
  );

  ipcMain.handle("sessions:recent", listRecentSessions);
  ipcMain.handle("config:get", getSimpleClawConfig);

  ipcMain.handle("chat:send", (_event, request: SendChatMessageRequest) => sendChatMessage(request));
  ipcMain.handle("chat:clear", clearChatHistory);

  ipcMain.handle("browser:detect", () => ({ browsers: detectInstalledBrowsers() }));
  ipcMain.handle("browser:pick", () => pickBrowserExecutable());
  ipcMain.handle("browser:launch", (_event, browserPath: string) =>
    configureBrowserForGateway(browserPath));
  ipcMain.handle("browser:test", () => testBrowserBinding());
  ipcMain.handle("browser:stop", () => unconfigureBrowser());
  ipcMain.handle("browser:status", () => getBrowserControlStatus());

  ipcMain.handle("proFeatures:getConfig", getProFeaturesConfig);
  ipcMain.handle("proFeatures:setKey", setProFeatureKey);
  ipcMain.handle("proFeatures:removeKey", removeProFeatureKey);

  ipcMain.handle("macclawPro:getState", () => getMacClawProPublicState());
  ipcMain.handle("macclawPro:disconnect", disconnectMacClawPro);

  ipcMain.handle("skills:list", listSkills);
  ipcMain.handle("skills:install", (_event: unknown, slug: string) => installSkill(_event, slug));
  ipcMain.handle("skills:installZip", () => installSkillFromZipDialog());
  ipcMain.handle("skills:uninstall", (_event: unknown, slug: string) => uninstallSkill(_event, slug));

  ipcMain.handle("shell:openExternal", (_event, url: string) => shell.openExternal(url));
}

function setupAutoUpdater() {
  try {
    const autoUpdater = updater?.autoUpdater;
    if (!autoUpdater) {
      lifecycleLog("setupAutoUpdater: unavailable");
      console.warn("[updater] electron-updater unavailable; skip auto-update check");
      return;
    }
    autoUpdater.autoDownload = true;
    lifecycleLog("setupAutoUpdater: checkForUpdatesAndNotify");
    autoUpdater.checkForUpdatesAndNotify().catch((err: unknown) => {
      lifecycleLog("setupAutoUpdater: check failed", err);
      console.warn("[updater] failed to check for updates:", err);
    });
  } catch (err) {
    lifecycleLog("setupAutoUpdater: setup failed", err);
    console.warn("[updater] setup failed:", err);
  }
}

// Register app event handlers after electron is initialized
initPromise.then(() => {
  lifecycleLog("initPromise resolved", {
    isDev,
    hasApp: Boolean(app),
    hasBrowserWindow: Boolean(BrowserWindow),
    hasIpcMain: Boolean(ipcMain)
  });
  process.on("uncaughtException", (err) => {
    lifecycleLog("process uncaughtException", err);
  });
  process.on("unhandledRejection", (reason) => {
    lifecycleLog("process unhandledRejection", reason);
  });
  process.on("beforeExit", (code) => {
    lifecycleLog("process beforeExit", { code });
  });
  process.on("exit", (code) => {
    lifecycleLog("process exit", { code });
  });

  app.on("before-quit", () => lifecycleLog("app before-quit"));
  app.on("will-quit", () => lifecycleLog("app will-quit"));
  app.on("quit", (_event: unknown, code: number) => lifecycleLog("app quit", { code }));
  app.on("child-process-gone", (_event: unknown, details: unknown) => {
    lifecycleLog("app child-process-gone", details);
  });
  app.on("render-process-gone", (_event: unknown, _webContents: unknown, details: unknown) => {
    lifecycleLog("app render-process-gone", details);
  });

  app.on("window-all-closed", () => {
    lifecycleLog("app window-all-closed");
    void shutdownApp("window-all-closed");
  });

  // ── MacClaw Pro: deep link handler ────────────────────────────────────────
  // Register simpleclaw:// URL scheme (works alongside electron-builder.yml registration)
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient("simpleclaw", process.execPath, [process.argv[1]]);
  } else {
    app.setAsDefaultProtocolClient("simpleclaw");
  }

  // macOS: URL scheme delivered via open-url event (must register before ready)
  app.on("open-url", (event, url) => {
    event.preventDefault();
    void handleMacClawProAuthUrl(url);
  });

  // Windows: URL scheme delivered via second-instance args
  app.on("second-instance", (_event, commandLine) => {
    const url = commandLine.find((arg) => arg.startsWith("simpleclaw://"));
    if (url) void handleMacClawProAuthUrl(url);
    const win = mainWindow;
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    lifecycleLog("app whenReady enter");
    await ensureDefaultConfig();
    lifecycleLog("app ensureDefaultConfig done");
    setupIpc();
    await loadMacClawProState();
    lifecycleLog("app setupIpc done");
    createWindow();
    lifecycleLog("app createWindow done");
    setupAutoUpdater();
    lifecycleLog("app setupAutoUpdater done");
    // Auto-start gateway for testing
    if (process.env.SIMPLECLAW_AUTOSTART_GATEWAY === "1") {
      setTimeout(() => {
        lifecycleLog("app autostart gateway");
        void startGateway();
      }, 2000);
    }
  }).catch((err: unknown) => {
    lifecycleLog("app whenReady failed", err);
    console.error("[main] failed to initialize app:", err);
    process.exit(1);
  });
}).catch((err: unknown) => {
  lifecycleLog("initPromise failed", err);
  console.error("[main] failed to initialize electron:", err);
  process.exit(1);
});
