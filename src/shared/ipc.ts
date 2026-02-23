export type GatewayStatus = {
  running: boolean;
  pid?: number;
  port?: number;
  startedAt?: number;
  lastError?: string;
};

export type SessionSummary = {
  sessionId: string;
  updatedAt: number;
  displayName?: string;
  channel?: string;
  lastTo?: string;
};

export type ClaudeStartResult = {
  loginUrl?: string;
  token?: string;
  message?: string;
};

export type ClaudeTokenResult = {
  ok: boolean;
  error?: string;
};

export type CodexOAuthResult = {
  ok: boolean;
  error?: string;
};

export type GeminiOAuthResult = {
  ok: boolean;
  error?: string;
};

export type AntigravityOAuthResult = {
  ok: boolean;
  error?: string;
};

export type ModelApiKeyProviderId = string;

export type ModelApiKeyProviderOption = {
  id: ModelApiKeyProviderId;
  label: string;
  description: string;
  envVar: string;
  profileId: string;
};

export type SetModelApiKeyRequest = {
  provider: ModelApiKeyProviderId;
  apiKey: string;
};

export type SetModelApiKeyResult = {
  ok: boolean;
  error?: string;
  profileId?: string;
  gatewayRecycled?: boolean;
};


export type WhatsAppLogoutResult = {
  ok: boolean;
  status?: string;
  error?: string;
};

export type WhatsAppAllowlistMutationResult = {
  ok: boolean;
  status?: string;
  allowFrom?: string[];
  error?: string;
};

export type TelegramBindRequest = {
  botToken: string;
  allowFrom: string[];
};

export type TelegramBindResult = {
  ok: boolean;
  status?: string;
  botUsername?: string;
  allowFrom?: string[];
  gatewayRecycled?: boolean;
  restartRequired?: boolean;
  error?: string;
};

export type TelegramCaptureIdRequest = {
  botToken: string;
  allowFrom: string[];
  waitSeconds?: number;
};

export type TelegramCaptureIdResult = {
  ok: boolean;
  allowFrom?: string[];
  unresolved?: string[];
  status?: string;
  diagnostics?: Record<string, string[]>;
  error?: string;
};

export type TelegramAllowlistMutationResult = {
  ok: boolean;
  status?: string;
  allowFrom?: string[];
  gatewayRecycled?: boolean;
  restartRequired?: boolean;
  error?: string;
};


export type AuthProfileSummary = {
  id: string;
  provider: string;
  mode?: "token" | "oauth" | "api_key";
  hasCredential: boolean;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  status?: "sending" | "sent" | "error";
  error?: string;
};

export type SendChatMessageRequest = {
  content: string;
  conversationId?: string;
};

export type SendChatMessageResult = {
  ok: boolean;
  message?: ChatMessage;
  error?: string;
};

export type BrowserExecutableInfo = {
  kind: "chrome" | "brave" | "edge" | "chromium" | "canary" | "custom";
  path: string;
  name: string;
};

export type BrowserDetectResult = {
  browsers: BrowserExecutableInfo[];
};

export type BrowserLaunchResult = {
  ok: boolean;
  error?: string;
};

export type BrowserStopResult = {
  ok: boolean;
  error?: string;
};

export type BrowserTestResult = {
  ok: boolean;
  error?: string;
  targetId?: string;
  url?: string;
  running?: boolean;
};

export type BrowserPickResult = {
  ok: boolean;
  browser?: BrowserExecutableInfo;
  error?: string;
};

export type BrowserControlStatus = {
  configured: boolean;
  running: boolean;
  browserKind?: string;
  browserPath?: string;
  cdpPort?: number;
};

export type ProFeatureKey =
  | "tts"
  | "googlePlaces"
  | "openaiImage"
  | "geminiImage"
  | "whisper"
  | "memory";

export type ProFeatureStatus = {
  key: ProFeatureKey;
  label: string;
  description: string;
  configured: boolean;
  getKeyUrl: string;
};

export type ProFeaturesConfig = {
  features: ProFeatureStatus[];
};

export type ProFeatureSetKeyResult = {
  ok: boolean;
  error?: string;
  gatewayRecycled?: boolean;
};

// ── MacClaw Pro ───────────────────────────────────────────────────────────────

export type MacClawProQuota = {
  used: number;
  limit: number;
  resetAt: string;
};

export type MacClawProState = {
  connected: boolean;
  tier?: string;
  expiresAt?: string;
  imageQuota?: MacClawProQuota;
  searchQuota?: MacClawProQuota;
  ttsQuota?: MacClawProQuota;
  sttQuota?: MacClawProQuota;
  placesQuota?: MacClawProQuota;
};

/** Which ProFeatureKey values are managed by MacClaw Pro (when connected) */
export const MACCLAW_PRO_COVERED_FEATURES: ProFeatureKey[] = [
  "tts",
  "googlePlaces",
  "openaiImage",
  "geminiImage",
  "whisper",
  "memory",
];

export type SkillInfo = {
  name: string;
  description: string;
  emoji?: string;
  source: "bundled" | "clawhub";
  active: boolean;
  reason?: string;
  slug: string;
};

export type SkillsListResult = {
  skills: SkillInfo[];
  bundledDirFound: boolean;
};

export type SkillInstallResult = {
  ok: boolean;
  error?: string;
  gatewayRecycled?: boolean;
  slug?: string;
  cancelled?: boolean;
};

export type SkillUninstallResult = {
  ok: boolean;
  error?: string;
  gatewayRecycled?: boolean;
};

export type SimpleClawConfig = {
  gateway: {
    port: number;
  };
  auth: {
    token?: string;
    profiles: AuthProfileSummary[];
  };
  whatsapp: {
    configured: boolean;
    allowFrom?: string[];
    dmPolicy?: string;
  };
  telegram: {
    configured: boolean;
    allowFrom?: string[];
    dmPolicy?: string;
  };
};

export type SimpleClawApi = {
  gateway: {
    start: () => Promise<GatewayStatus>;
    stop: () => Promise<GatewayStatus>;
    status: () => Promise<GatewayStatus>;
    logs: () => Promise<string[]>;
    clearLogs: () => Promise<void>;
  };
  auth: {
    claudeStart: () => Promise<ClaudeStartResult>;
    claudeSubmitToken: (token: string) => Promise<ClaudeTokenResult>;
    codexStart: () => Promise<CodexOAuthResult>;
    geminiStart: () => Promise<GeminiOAuthResult>;
    antigravityStart: () => Promise<AntigravityOAuthResult>;
    codexSubmit: (input: string) => Promise<void>;
    listModelApiKeyProviders: () => Promise<ModelApiKeyProviderOption[]>;
    setModelApiKey: (request: SetModelApiKeyRequest) => Promise<SetModelApiKeyResult>;
  };
  whatsapp: {
    logout: () => Promise<WhatsAppLogoutResult>;
    setAllowlist: (numbers: string[]) => Promise<WhatsAppAllowlistMutationResult>;
    debugLogs: () => Promise<string[]>;
    clearDebugLogs: () => Promise<void>;
  };
  telegram: {
    bindLogin: (request: TelegramBindRequest) => Promise<TelegramBindResult>;
    captureUserId: (request: TelegramCaptureIdRequest) => Promise<TelegramCaptureIdResult>;
    addAllowlistUser: (user: string) => Promise<TelegramAllowlistMutationResult>;
    removeAllowlistUser: (user: string) => Promise<TelegramAllowlistMutationResult>;
  };
  sessions: {
    listRecent: () => Promise<SessionSummary[]>;
  };
  config: {
    get: () => Promise<SimpleClawConfig>;
  };
  chat: {
    send: (request: SendChatMessageRequest) => Promise<SendChatMessageResult>;
    clearHistory: () => Promise<void>;
  };
  browser: {
    detect: () => Promise<BrowserDetectResult>;
    pick: () => Promise<BrowserPickResult>;
    launch: (browserPath: string) => Promise<BrowserLaunchResult>;
    test: () => Promise<BrowserTestResult>;
    stop: () => Promise<BrowserStopResult>;
    status: () => Promise<BrowserControlStatus>;
  };
  proFeatures: {
    getConfig: () => Promise<ProFeaturesConfig>;
    setKey: (feature: ProFeatureKey, apiKey: string) => Promise<ProFeatureSetKeyResult>;
    removeKey: (feature: ProFeatureKey) => Promise<ProFeatureSetKeyResult>;
  };
  skills: {
    list: () => Promise<SkillsListResult>;
    install: (slug: string) => Promise<SkillInstallResult>;
    installZip: () => Promise<SkillInstallResult>;
    uninstall: (slug: string) => Promise<SkillUninstallResult>;
  };
  macclawPro: {
    getState: () => Promise<MacClawProState>;
    disconnect: () => Promise<{ ok: boolean }>;
  };
  openExternal: (url: string) => Promise<void>;
  onGatewayLog: (handler: (line: string) => void) => () => void;
  onGatewayStatus: (handler: (status: GatewayStatus) => void) => () => void;
  onWhatsAppDebugLog: (handler: (line: string) => void) => () => void;
  onClaudeAuthUrl: (handler: (url: string) => void) => () => void;
  onClaudeAuthToken: (handler: (token: string) => void) => () => void;
  onChatMessage: (handler: (message: ChatMessage) => void) => () => void;
  onBrowserStatus: (handler: (status: BrowserControlStatus) => void) => () => void;
  onMacClawProStateChanged: (handler: (state: MacClawProState) => void) => () => void;
};

declare global {
  interface Window {
    simpleclaw: SimpleClawApi;
  }
}
