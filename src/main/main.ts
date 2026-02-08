import { app, BrowserWindow, ipcMain, shell } from "electron";
import updater from "electron-updater";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as pty from "@lydell/node-pty";
import { loginGeminiCli, loginOpenAICodex } from "@mariozechner/pi-ai";
import type {
  ClaudeStartResult,
  CodexOAuthResult,
  GeminiOAuthResult,
  GatewayStatus,
  SessionSummary,
  SimpleClawConfig,
  TelegramBindRequest,
  TelegramBindResult,
  WhatsAppLoginResult,
  WhatsAppLogoutResult
} from "../shared/ipc";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;

const GATEWAY_PORT = 18789;
const GATEWAY_STOP_TIMEOUT_MS = 5000;
const APP_FORCE_EXIT_TIMEOUT_MS = 8000;
const SESSION_STORE_RELATIVE = ["agents", "main", "sessions", "sessions.json"];

const logBuffer: string[] = [];
const MAX_LOG_LINES = 2000;
const whatsappDebugBuffer: string[] = [];
const MAX_WHATSAPP_LOG_LINES = 500;

let mainWindow: BrowserWindow | null = null;
type GatewayServerHandle = {
  close: (opts?: { reason?: string; restartExpectedMs?: number | null }) => Promise<void>;
};

let gatewayServer: GatewayServerHandle | null = null;
let gatewayStartedAt: number | undefined;
let lastGatewayError: string | undefined;
let appShutdownInProgress = false;

let claudePty: pty.IPty | null = null;
let claudeLoginUrl: string | undefined;
let codexInputResolver: ((value: string) => void) | null = null;
let codexInputRejecter: ((err: Error) => void) | null = null;

function pushLog(line: string) {
  logBuffer.push(line);
  if (logBuffer.length > MAX_LOG_LINES) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_LINES);
  }
  mainWindow?.webContents.send("gateway:log", line);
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
  mainWindow?.webContents.send("whatsapp:debug", line);
}

function emitGatewayStatus() {
  mainWindow?.webContents.send("gateway:status", getGatewayStatus());
}

function getResourceRoot(): string {
  if (isDev) {
    return path.resolve(__dirname, "..", "..", "resources");
  }
  return process.resourcesPath;
}

function getOpenClawRoot(): string {
  // In dev mode, use the parent openclaw project directly to avoid permission issues
  if (isDev) {
    // dist/main/main.mjs (or src/main/*) -> repo root
    return path.resolve(__dirname, "..", "..", "..");
  }
  return path.join(getResourceRoot(), "openclaw");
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

function getAuthProfilesPath(): string {
  return path.join(getAgentDir(), "auth-profiles.json");
}

function getSessionStorePath(): string {
  return path.join(getStateDir(), ...SESSION_STORE_RELATIVE);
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
  await fs.mkdir(path.join(getStateDir(), "agents", "main", "sessions"), {
    recursive: true
  });
}

function randomToken() {
  return crypto.randomBytes(24).toString("hex");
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

function getGatewayToken(config: Record<string, unknown>): string | undefined {
  const gateway = config.gateway as Record<string, unknown> | undefined;
  const auth = gateway?.auth as Record<string, unknown> | undefined;
  const token = auth?.token;
  return typeof token === "string" ? token : undefined;
}

async function ensureDefaultConfig() {
  await ensureDirs();
  const current = await readConfig();
  const gatewayToken = getGatewayToken(current) ?? randomToken();
  if (!configExists()) {
    await writeConfig({
      gateway: {
        mode: "local",
        bind: "loopback",
        port: GATEWAY_PORT,
        auth: { token: gatewayToken }
      },
      agents: {
        defaults: {
          model: {
            primary: "anthropic/claude-opus-4-5"
          }
        }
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
    if (stripLegacyConfig(next)) changed = true;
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
  const modulePath = path.join(getOpenClawRoot(), "dist", relativePath);
  const moduleUrl = pathToFileURL(modulePath).href;
  return (await import(moduleUrl)) as T;
}

async function startGateway(): Promise<GatewayStatus> {
  if (gatewayServer) return getGatewayStatus();
  await ensureDefaultConfig();

  // Log startup details for debugging
  console.log(`[gateway] Starting gateway (in-process)...`);
  console.log(`[gateway] OpenClaw root: ${getOpenClawRoot()}`);
  console.log(`[gateway] State dir: ${getStateDir()}`);
  console.log(`[gateway] Config path: ${getConfigPath()}`);

  pushLog(`[gateway] Starting gateway (in-process)...`);
  pushLog(`[gateway] OpenClaw root: ${getOpenClawRoot()}`);
  pushLog(`[gateway] State dir: ${getStateDir()}`);
  pushLog(`[gateway] Config path: ${getConfigPath()}`);

  try {
    applyOpenClawEnv();
    const { startGatewayServer } = await importOpenClawDist<{
      startGatewayServer: (
        port: number,
        opts?: { bind?: "loopback" | "lan" | "tailnet" | "auto" | "custom" }
      ) => Promise<GatewayServerHandle>;
    }>("gateway/server.js");

    gatewayServer = await startGatewayServer(GATEWAY_PORT, { bind: "loopback" });
    gatewayStartedAt = Date.now();
    lastGatewayError = undefined;

    pushLog(`[gateway] Running in-process (pid=${process.pid})`);
    console.log(`[gateway] Running in-process (pid=${process.pid})`);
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

async function recycleGatewayIfRunning(reason: string): Promise<{ recycled: boolean; error?: string }> {
  if (!gatewayServer) {
    return { recycled: false };
  }

  try {
    await stopGateway();
  } catch (err) {
    return { recycled: false, error: `Failed to stop gateway (${reason}): ${String(err)}` };
  }

  try {
    await startGateway();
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
  const match = output.match(/https?:\/\/\S+/g);
  if (!match) return undefined;
  return match.find((url) => url.includes("claude.ai")) ?? match[0];
}

async function startClaudeSetupToken(): Promise<ClaudeStartResult> {
  if (claudePty) return { loginUrl: claudeLoginUrl, message: "setup-token already running" };
  claudeLoginUrl = undefined;
  claudePty = pty.spawn("claude", ["setup-token"], {
    name: "xterm-256color",
    cols: 80,
    rows: 30,
    cwd: getStateDir(),
    env: buildGatewayEnv()
  });
  claudePty.onData((data) => {
    pushLog(`[claude] ${data.trim()}`);
    const url = parseClaudeLoginUrl(data);
    if (url && !claudeLoginUrl) {
      claudeLoginUrl = url;
      mainWindow?.webContents.send("auth:claude:url", url);
    }
  });
  claudePty.onExit(() => {
    claudePty = null;
  });
  return { loginUrl: claudeLoginUrl };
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

async function updateAuthConfig(profileId: string, provider: string, mode: "token" | "oauth") {
  const config = await readConfig();
  const auth = (config.auth ?? {}) as Record<string, unknown>;
  const profiles = (auth.profiles ?? {}) as Record<string, unknown>;
  profiles[profileId] = { provider, mode };
  auth.profiles = profiles;
  config.auth = auth;
  await writeConfig(config);
}

async function updateDefaultModel(model: string) {
  const config = await readConfig();
  const agents = (config.agents ?? {}) as Record<string, unknown>;
  const defaults = (agents.defaults ?? {}) as Record<string, unknown>;
  const modelConfig = (defaults.model ?? {}) as Record<string, unknown>;
  modelConfig.primary = model;
  defaults.model = modelConfig;
  agents.defaults = defaults;
  config.agents = agents;
  await writeConfig(config);
}

async function submitClaudeToken(token: string) {
  const error = validateClaudeToken(token);
  if (error) return { ok: false, error };
  const profileId = "anthropic:default";
  await upsertAuthProfile(profileId, {
    type: "token",
    provider: "anthropic",
    token: token.trim()
  });
  await updateAuthConfig(profileId, "anthropic", "token");
  await updateDefaultModel("anthropic/claude-opus-4-5");
  return { ok: true };
}

async function startCodexOAuth(): Promise<CodexOAuthResult> {
  try {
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
    await updateDefaultModel("openai-codex/gpt-5.2");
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
    await updateDefaultModel("google-gemini-cli/gemini-3-pro-preview");
    return { ok: true };
  } catch (err) {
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

async function whatsappLoginStart(options?: { force?: boolean }): Promise<WhatsAppLoginResult> {
  try {
    await ensureDefaultConfig();
    applyOpenClawEnv();
    const runtime = createWhatsAppRuntime();
    pushWhatsAppDebug(`[whatsapp] loginStart force=${Boolean(options?.force)}`);
    const { startWebLoginWithQr } = await importOpenClawDist<{
      startWebLoginWithQr: (opts?: {
        timeoutMs?: number;
        force?: boolean;
        accountId?: string;
        runtime?: { log: typeof console.log; error: typeof console.error; exit: (code: number) => never };
      }) => Promise<{ qrDataUrl?: string; message: string }>;
    }>("web/login-qr.js");
    const result = await startWebLoginWithQr({
      force: Boolean(options?.force),
      runtime
    });
    return {
      qrDataUrl: result.qrDataUrl,
      status: result.message
    };
  } catch (err) {
    return { error: String(err) };
  }
}

async function whatsappLoginWait(): Promise<WhatsAppLoginResult> {
  try {
    await ensureDefaultConfig();
    applyOpenClawEnv();
    const runtime = createWhatsAppRuntime();
    pushWhatsAppDebug("[whatsapp] loginWait");
    const { waitForWebLogin } = await importOpenClawDist<{
      waitForWebLogin: (opts?: {
        timeoutMs?: number;
        accountId?: string;
        runtime?: { log: typeof console.log; error: typeof console.error; exit: (code: number) => never };
      }) => Promise<{ connected: boolean; message: string }>;
    }>("web/login-qr.js");
    const result = await waitForWebLogin({ runtime });
    return {
      status: result.connected ? "logged_in" : result.message
    };
  } catch (err) {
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

async function setAllowlist(numbers: string[]) {
  const config = await readConfig();
  const channels = (config.channels ?? {}) as Record<string, unknown>;
  const whatsapp = (channels.whatsapp ?? {}) as Record<string, unknown>;
  whatsapp.dmPolicy = "allowlist";
  whatsapp.allowFrom = numbers;
  channels.whatsapp = whatsapp;
  config.channels = channels;
  await writeConfig(config);
}

function normalizeTelegramAllowFromEntry(value: string): string {
  return value.replace(/^(telegram|tg):/i, "").trim();
}

function isTelegramUsername(raw: string): boolean {
  const username = raw.startsWith("@") ? raw.slice(1) : raw;
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username);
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
    if (/^-?\d+$/.test(entry)) {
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

    const config = await readConfig();
    const channels = (config.channels ?? {}) as Record<string, unknown>;
    const telegram = (channels.telegram ?? {}) as Record<string, unknown>;
    telegram.enabled = true;
    telegram.botToken = botToken;
    telegram.dmPolicy = "allowlist";
    telegram.allowFrom = parsedAllowFrom.allowFrom;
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
      allowFrom: parsedAllowFrom.allowFrom,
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

async function getSimpleClawConfig(): Promise<SimpleClawConfig> {
  const config = await readConfig();
  const gateway = (config.gateway ?? {}) as Record<string, unknown>;
  const auth = (gateway.auth ?? {}) as Record<string, unknown>;
  const agents = (config.agents ?? {}) as Record<string, unknown>;
  const defaults = (agents.defaults ?? {}) as Record<string, unknown>;
  const model = (defaults.model ?? {}) as Record<string, unknown>;
  const channels = (config.channels ?? {}) as Record<string, unknown>;
  const whatsapp = (channels.whatsapp ?? {}) as Record<string, unknown>;
  const telegram = (channels.telegram ?? {}) as Record<string, unknown>;
  const whatsappConfigured = await hasConfiguredWhatsAppAuthState();
  return {
    gateway: {
      port: Number(gateway.port ?? GATEWAY_PORT)
    },
    auth: {
      token: typeof auth.token === "string" ? auth.token : undefined
    },
    models: {
      primary: typeof model.primary === "string" ? model.primary : undefined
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

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "..", "preload", "preload.cjs")
    }
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  if (isDev) {
    mainWindow.loadURL("http://localhost:5173");
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    const indexPath = path.join(__dirname, "..", "renderer", "index.html");
    mainWindow.loadFile(indexPath);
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
  ipcMain.handle("auth:codex:submit", (_event, input: string) => submitCodexInput(input));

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

  ipcMain.handle("sessions:recent", listRecentSessions);
  ipcMain.handle("config:get", getSimpleClawConfig);

  ipcMain.handle("shell:openExternal", (_event, url: string) => shell.openExternal(url));
}

function setupAutoUpdater() {
  const { autoUpdater } = updater;
  autoUpdater.autoDownload = true;
  autoUpdater.checkForUpdatesAndNotify();
}

app.on("window-all-closed", () => {
  void shutdownApp("window-all-closed");
});

app.whenReady().then(async () => {
  await ensureDefaultConfig();
  setupIpc();
  createWindow();
  setupAutoUpdater();
});
