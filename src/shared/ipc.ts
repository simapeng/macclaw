export type GatewayStatus = {
  running: boolean;
  pid?: number;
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

export type WhatsAppLoginResult = {
  qrDataUrl?: string;
  status?: string;
  error?: string;
};

export type WhatsAppLogoutResult = {
  ok: boolean;
  status?: string;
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

export type WhatsAppLoginStartOptions = {
  force?: boolean;
};

export type SimpleClawConfig = {
  gateway: {
    port: number;
  };
  auth: {
    token?: string;
  };
  models: {
    primary?: string;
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
    codexSubmit: (input: string) => Promise<void>;
  };
  whatsapp: {
    loginStart: (options?: WhatsAppLoginStartOptions) => Promise<WhatsAppLoginResult>;
    loginWait: () => Promise<WhatsAppLoginResult>;
    logout: () => Promise<WhatsAppLogoutResult>;
    setAllowlist: (numbers: string[]) => Promise<void>;
    debugLogs: () => Promise<string[]>;
    clearDebugLogs: () => Promise<void>;
  };
  telegram: {
    bindLogin: (request: TelegramBindRequest) => Promise<TelegramBindResult>;
  };
  sessions: {
    listRecent: () => Promise<SessionSummary[]>;
  };
  config: {
    get: () => Promise<SimpleClawConfig>;
  };
  openExternal: (url: string) => Promise<void>;
  onGatewayLog: (handler: (line: string) => void) => () => void;
  onGatewayStatus: (handler: (status: GatewayStatus) => void) => () => void;
  onWhatsAppDebugLog: (handler: (line: string) => void) => () => void;
};

declare global {
  interface Window {
    simpleclaw: SimpleClawApi;
  }
}
