/// <reference types="vite/client" />
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BrowserControlStatus,
  BrowserExecutableInfo,
  ChatMessage,
  ClaudeStartResult,
  GatewayStatus,
  MacClawProState,
  ModelApiKeyProviderId,
  ModelApiKeyProviderOption,
  ProFeatureKey,
  ProFeaturesConfig,
  ProFeatureStatus,
  SessionSummary,
  SimpleClawConfig,
  SkillsListResult,
  TelegramAllowlistMutationResult,
  TelegramBindRequest,
  TelegramBindResult,
  TelegramCaptureIdRequest,
  TelegramCaptureIdResult,
  WhatsAppAllowlistMutationResult,
  WhatsAppLoginResult
} from "../shared/ipc";
import { MACCLAW_PRO_COVERED_FEATURES } from "../shared/ipc";
import { TelegramSetupWizard } from "./components/TelegramSetupWizard";
import clawLogo from "./assets/claw.png";

const MACCLAW_PRO_BASE = import.meta.env.VITE_MACCLAW_PRO_URL ?? "https://macclaw.app";

type AIProvider = "claude" | "chatgpt" | "gemini" | "antigravity" | null;
type Channel = "whatsapp" | "telegram" | null;
type WizardStep = "welcome" | "ai" | "ai-login" | "channel" | "channel-login" | "complete";

const TABS = ["Dashboard", "Models", "Channels", "Chat", "Browser", "Pro Features", "Skills", "Log"] as const;
type Tab = (typeof TABS)[number];
const QR_REFRESH_SECONDS = 120;
const AI_OPTIONS: Exclude<AIProvider, null>[] = ["claude", "chatgpt", "gemini", "antigravity"];
const AI_DISPLAY_NAME: Record<Exclude<AIProvider, null>, string> = {
  claude: "Claude",
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  antigravity: "Antigravity"
};
const AI_PROVIDER_NAME: Record<Exclude<AIProvider, null>, string> = {
  claude: "Anthropic",
  chatgpt: "OpenAI",
  gemini: "Google",
  antigravity: "Google Cloud"
};
const AI_PROVIDER_IDS: Record<Exclude<AIProvider, null>, string[]> = {
  claude: ["anthropic"],
  chatgpt: ["openai-codex", "openai"],
  gemini: ["google-gemini-cli", "google", "google-aistudio"],
  antigravity: ["google-antigravity"]
};
const MODEL_KEY_PROVIDER_TO_AI: Partial<Record<ModelApiKeyProviderId, Exclude<AIProvider, null>>> = {
  anthropic: "claude",
  openai: "chatgpt",
  google: "gemini",
};
const DEFAULT_MODEL_API_KEY_PROVIDERS: ModelApiKeyProviderOption[] = [
  {
    id: "anthropic",
    label: "Anthropic (Claude API)",
    description: "Use your Anthropic API key for Claude models",
    envVar: "ANTHROPIC_API_KEY",
    profileId: "anthropic:default",
  },
  {
    id: "openai",
    label: "OpenAI API",
    description: "Use your OpenAI API key for GPT models",
    envVar: "OPENAI_API_KEY",
    profileId: "openai:default",
  },
  {
    id: "google",
    label: "Google Gemini API",
    description: "Use your Gemini API key (Google AI Studio)",
    envVar: "GEMINI_API_KEY",
    profileId: "google:default",
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    description: "Use your xAI API key",
    envVar: "XAI_API_KEY",
    profileId: "xai:default",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    description: "Use your OpenRouter API key",
    envVar: "OPENROUTER_API_KEY",
    profileId: "openrouter:default",
  },
  {
    id: "litellm",
    label: "LiteLLM",
    description: "Use your LiteLLM API key",
    envVar: "LITELLM_API_KEY",
    profileId: "litellm:default",
  },
  {
    id: "vercel-ai-gateway",
    label: "Vercel AI Gateway",
    description: "Use your Vercel AI Gateway API key",
    envVar: "AI_GATEWAY_API_KEY",
    profileId: "vercel-ai-gateway:default",
  },
  {
    id: "moonshot",
    label: "Moonshot (Kimi)",
    description: "Use your Moonshot API key",
    envVar: "MOONSHOT_API_KEY",
    profileId: "moonshot:default",
  },
  {
    id: "kimi-coding",
    label: "Kimi Coding",
    description: "Use your Kimi Coding API key",
    envVar: "KIMI_API_KEY",
    profileId: "kimi-coding:default",
  },
  {
    id: "minimax",
    label: "MiniMax",
    description: "Use your MiniMax API key",
    envVar: "MINIMAX_API_KEY",
    profileId: "minimax:default",
  },
  {
    id: "minimax-cn",
    label: "MiniMax (CN)",
    description: "Use your MiniMax API key for CN endpoint",
    envVar: "MINIMAX_API_KEY",
    profileId: "minimax-cn:default",
  },
  {
    id: "zai",
    label: "Z.AI",
    description: "Use your Z.AI API key",
    envVar: "ZAI_API_KEY",
    profileId: "zai:default",
  },
  {
    id: "xiaomi",
    label: "Xiaomi",
    description: "Use your Xiaomi API key",
    envVar: "XIAOMI_API_KEY",
    profileId: "xiaomi:default",
  },
  {
    id: "synthetic",
    label: "Synthetic",
    description: "Use your Synthetic API key",
    envVar: "SYNTHETIC_API_KEY",
    profileId: "synthetic:default",
  },
  {
    id: "venice",
    label: "Venice AI",
    description: "Use your Venice AI API key",
    envVar: "VENICE_API_KEY",
    profileId: "venice:default",
  },
  {
    id: "together",
    label: "Together AI",
    description: "Use your Together API key",
    envVar: "TOGETHER_API_KEY",
    profileId: "together:default",
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    description: "Use your Hugging Face token",
    envVar: "HUGGINGFACE_HUB_TOKEN",
    profileId: "huggingface:default",
  },
  {
    id: "qianfan",
    label: "Qianfan",
    description: "Use your Qianfan API key",
    envVar: "QIANFAN_API_KEY",
    profileId: "qianfan:default",
  },
  {
    id: "opencode",
    label: "OpenCode Zen",
    description: "Use your OpenCode API key",
    envVar: "OPENCODE_API_KEY",
    profileId: "opencode:default",
  },
  {
    id: "volcengine",
    label: "Volcano Engine",
    description: "Use your Volcano Engine API key",
    envVar: "VOLCANO_ENGINE_API_KEY",
    profileId: "volcengine:default",
  },
  {
    id: "byteplus",
    label: "BytePlus",
    description: "Use your BytePlus API key",
    envVar: "BYTEPLUS_API_KEY",
    profileId: "byteplus:default",
  },
  {
    id: "voyage",
    label: "Voyage",
    description: "Use your Voyage API key",
    envVar: "VOYAGE_API_KEY",
    profileId: "voyage:default",
  },
  {
    id: "groq",
    label: "Groq",
    description: "Use your Groq API key",
    envVar: "GROQ_API_KEY",
    profileId: "groq:default",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    description: "Use your Cerebras API key",
    envVar: "CEREBRAS_API_KEY",
    profileId: "cerebras:default",
  },
  {
    id: "nvidia",
    label: "NVIDIA",
    description: "Use your NVIDIA API key",
    envVar: "NVIDIA_API_KEY",
    profileId: "nvidia:default",
  },
  {
    id: "mistral",
    label: "Mistral",
    description: "Use your Mistral API key",
    envVar: "MISTRAL_API_KEY",
    profileId: "mistral:default",
  },
  {
    id: "ollama",
    label: "Ollama",
    description: "Use your Ollama API key (if your endpoint requires one)",
    envVar: "OLLAMA_API_KEY",
    profileId: "ollama:default",
  },
  {
    id: "vllm",
    label: "vLLM",
    description: "Use your vLLM API key (if your endpoint requires one)",
    envVar: "VLLM_API_KEY",
    profileId: "vllm:default",
  },
];

function getAuthProfilesForAI(
  cfg: SimpleClawConfig | null,
  ai: Exclude<AIProvider, null>,
): NonNullable<SimpleClawConfig["auth"]["profiles"]> {
  if (!cfg) {
    return [];
  }
  const profiles = Array.isArray(cfg.auth?.profiles) ? cfg.auth.profiles : [];
  const providerIds = new Set(AI_PROVIDER_IDS[ai]);
  return profiles.filter(
    (profile) => profile.hasCredential && typeof profile.provider === "string" && providerIds.has(profile.provider),
  );
}

function hasConnectedAuthProfile(cfg: SimpleClawConfig | null, ai: Exclude<AIProvider, null>): boolean {
  return getAuthProfilesForAI(cfg, ai).length > 0;
}

function isTelegramUsername(value: string): boolean {
  const username = value.startsWith("@") ? value.slice(1) : value;
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username);
}

function parseTelegramAllowlistInput(value: string): { normalized?: string; error?: string } {
  const normalized = value.replace(/^(telegram|tg):/i, "").trim();
  if (!normalized) {
    return { error: "Telegram user is required." };
  }
  if (normalized === "*") {
    return { error: "Wildcard (*) is not supported in this editor." };
  }
  if (/^\d+$/.test(normalized)) {
    return { normalized };
  }
  const username = normalized.startsWith("@") ? normalized : `@${normalized}`;
  if (!isTelegramUsername(username)) {
    return { error: "Use @username or numeric Telegram user ID." };
  }
  return { normalized: username };
}

function normalizeWhatsAppE164(value: string): string {
  return value.trim();
}

function isWhatsAppE164(value: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(value);
}

function createChatConversationId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function App() {
  const isDevRenderer = import.meta.env.DEV;
  // Wizard state
  const [wizardStep, setWizardStep] = useState<WizardStep>("welcome");
  const [selectedAI, setSelectedAI] = useState<AIProvider>(null);
  const [selectedChannel, setSelectedChannel] = useState<Channel>(null);
  const [isConfigured, setIsConfigured] = useState(false);

  // Original state
  const [tab, setTab] = useState<Tab>("Dashboard");
  const [gateway, setGateway] = useState<GatewayStatus>({ running: false });
  const [config, setConfig] = useState<SimpleClawConfig | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [logFilter, setLogFilter] = useState("");
  const [logAutoScroll, setLogAutoScroll] = useState(true);
  const logEndRef = useRef<HTMLDivElement>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);

  const [claudeInfo, setClaudeInfo] = useState<ClaudeStartResult>({});
  const [claudeToken, setClaudeToken] = useState("");
  const [claudeStatus, setClaudeStatus] = useState<string | null>(null);
  const claudeAutoTokenRef = useRef<string | null>(null);
  const [claudeDebugTokenMemory, setClaudeDebugTokenMemory] = useState<string>("");
  const claudeDebugToken = claudeDebugTokenMemory || claudeInfo.token || claudeToken;

  const [codexStatus, setCodexStatus] = useState<string | null>(null);
  const [geminiStatus, setGeminiStatus] = useState<string | null>(null);
  const [antigravityStatus, setAntigravityStatus] = useState<string | null>(null);
  const [modelApiKeyProviders, setModelApiKeyProviders] = useState<ModelApiKeyProviderOption[]>(
    DEFAULT_MODEL_API_KEY_PROVIDERS,
  );
  const [modelApiKeyExpanded, setModelApiKeyExpanded] = useState(false);
  const [modelApiKeyProviderId, setModelApiKeyProviderId] = useState<ModelApiKeyProviderId>("anthropic");
  const [modelApiKeyInput, setModelApiKeyInput] = useState("");
  const [modelApiKeySaving, setModelApiKeySaving] = useState(false);
  const [modelApiKeyShow, setModelApiKeyShow] = useState(false);
  const [modelApiKeyNotice, setModelApiKeyNotice] = useState<string | null>(null);

  const [qr, setQr] = useState<WhatsAppLoginResult>({});
  const [qrCountdown, setQrCountdown] = useState(QR_REFRESH_SECONDS);
  const [qrLastUpdatedAt, setQrLastUpdatedAt] = useState<number | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrChecking, setQrChecking] = useState(false);
  const qrWaitTokenRef = useRef(0);
  const qrAutoWaitStartedRef = useRef(false);
  const autoStartTriggeredRef = useRef(false);
  const viewsInitializedRef = useRef(false);
  const settingsQrDetectRef = useRef(false);
  const [modelsView, setModelsView] = useState<"select" | "login" | "manage">("select");
  const [channelsView, setChannelsView] = useState<"select" | "login">("select");
  const [telegramSettingsMode, setTelegramSettingsMode] = useState<"status" | "setup">("setup");
  const [telegramAllowlistEditorOpen, setTelegramAllowlistEditorOpen] = useState(false);
  const [telegramAllowlistInput, setTelegramAllowlistInput] = useState("");
  const [telegramAllowlistStatus, setTelegramAllowlistStatus] = useState<string | null>(null);
  const [telegramAllowlistError, setTelegramAllowlistError] = useState<string | null>(null);
  const [telegramAllowlistBusy, setTelegramAllowlistBusy] = useState(false);
  const [whatsappAllowlistEditorOpen, setWhatsAppAllowlistEditorOpen] = useState(false);
  const [whatsappAllowlistInput, setWhatsAppAllowlistInput] = useState("");
  const [whatsappAllowlistStatus, setWhatsAppAllowlistStatus] = useState<string | null>(null);
  const [whatsappAllowlistError, setWhatsAppAllowlistError] = useState<string | null>(null);
  const [whatsappAllowlistBusy, setWhatsAppAllowlistBusy] = useState(false);
  const [whatsappDebugEnabled, setWhatsAppDebugEnabled] = useState(false);
  const [whatsappDebugLogs, setWhatsAppDebugLogs] = useState<string[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatConversationId, setChatConversationId] = useState<string>(() => createChatConversationId());
  const chatContainerRef = useRef<HTMLDivElement>(null);

  // Browser control state
  type BrowserWizardStep = "home" | "detect" | "select" | "configuring" | "ready";
  const [browserStep, setBrowserStep] = useState<BrowserWizardStep>("home");
  const [detectedBrowsers, setDetectedBrowsers] = useState<BrowserExecutableInfo[]>([]);
  const [selectedBrowser, setSelectedBrowser] = useState<BrowserExecutableInfo | null>(null);
  const [browserStatus, setBrowserStatus] = useState<BrowserControlStatus>({ configured: false, running: false });
  const [browserDetecting, setBrowserDetecting] = useState(false);
  const [browserConfiguring, setBrowserConfiguring] = useState(false);
  const [browserTesting, setBrowserTesting] = useState(false);
  const [browserUnbinding, setBrowserUnbinding] = useState(false);
  const [browserNotice, setBrowserNotice] = useState<string | null>(null);
  const [browserError, setBrowserError] = useState<string | null>(null);

  // Pro Features state
  const [proFeaturesConfig, setProFeaturesConfig] = useState<ProFeaturesConfig | null>(null);
  const [proFeatureEditKey, setProFeatureEditKey] = useState<ProFeatureKey | null>(null);
  const [proFeatureKeyInput, setProFeatureKeyInput] = useState("");
  const [proFeatureSaving, setProFeatureSaving] = useState(false);
  const [proFeatureShowKey, setProFeatureShowKey] = useState(false);
  const [proFeatureNotice, setProFeatureNotice] = useState<string | null>(null);
  // MacClaw Pro state
  const [macclawProState, setMacclawProState] = useState<MacClawProState>({ connected: false });
  const [macclawProDisconnecting, setMacclawProDisconnecting] = useState(false);
  const [proKeysExpanded, setProKeysExpanded] = useState(false);

  // Skills state
  const [skillsData, setSkillsData] = useState<SkillsListResult | null>(null);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillInstalling, setSkillInstalling] = useState(false);
  const [skillNotice, setSkillNotice] = useState<string | null>(null);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [skillUninstallingSlug, setSkillUninstallingSlug] = useState<string | null>(null);
  const [skillFilter, setSkillFilter] = useState("");

  const qrCountdownLabel = useMemo(() => {
    const minutes = Math.floor(qrCountdown / 60).toString().padStart(2, "0");
    const seconds = Math.floor(qrCountdown % 60).toString().padStart(2, "0");
    return `${minutes}:${seconds}`;
  }, [qrCountdown]);

  const qrLastUpdatedLabel = useMemo(() => {
    if (!qrLastUpdatedAt) return "—";
    return new Date(qrLastUpdatedAt).toLocaleTimeString();
  }, [qrLastUpdatedAt]);

  const qrAlreadyLinked = useMemo(
    () => Boolean(qr.status?.toLowerCase().includes("already linked")),
    [qr.status]
  );
  const qrUnlinked = useMemo(
    () => Boolean(qr.status?.toLowerCase().includes("unlinked")),
    [qr.status]
  );
  const telegramAllowedUsers = useMemo(() => config?.telegram.allowFrom ?? [], [config]);
  const whatsappAllowedUsers = useMemo(() => config?.whatsapp.allowFrom ?? [], [config]);

  const refreshConfig = useCallback(async (): Promise<SimpleClawConfig> => {
    const next = await window.simpleclaw.config.get();
    setConfig(next);
    return next;
  }, []);

  const isAIConfigured = useCallback(
    (ai: AIProvider): boolean => {
      if (!ai) {
        return false;
      }
      return hasConnectedAuthProfile(config, ai);
    },
    [config],
  );

  const getAIAuthProfiles = useCallback(
    (ai: Exclude<AIProvider, null>) => getAuthProfilesForAI(config, ai),
    [config],
  );

  const selectedModelApiKeyProvider = useMemo(() => {
    return (
      modelApiKeyProviders.find((provider) => provider.id === modelApiKeyProviderId) ??
      modelApiKeyProviders[0] ??
      null
    );
  }, [modelApiKeyProviders, modelApiKeyProviderId]);

  const configuredModelApiKeyProviderIds = useMemo(() => {
    const profiles = config?.auth?.profiles ?? [];
    const supportedProviderIds = new Set(modelApiKeyProviders.map((provider) => provider.id));
    const providerIds = new Set<ModelApiKeyProviderId>();
    for (const profile of profiles) {
      const provider = profile.provider;
      if (
        profile.hasCredential &&
        (profile.mode === "api_key" || profile.mode === "token" || profile.mode === "oauth") &&
        typeof provider === "string" &&
        provider.length > 0 &&
        supportedProviderIds.has(provider)
      ) {
        providerIds.add(provider);
      }
    }
    return providerIds;
  }, [config, modelApiKeyProviders]);

  const configuredModelApiKeyProviderCount = useMemo(() => {
    return configuredModelApiKeyProviderIds.size;
  }, [configuredModelApiKeyProviderIds]);

  const hasAnyModelApiKeyProfile = useMemo(() => {
    return configuredModelApiKeyProviderCount > 0;
  }, [configuredModelApiKeyProviderCount]);

  const selectedModelApiKeyProviderConfigured = useMemo(() => {
    const profiles = config?.auth?.profiles ?? [];
    return profiles.some(
      (profile) =>
        profile.hasCredential &&
        profile.provider === modelApiKeyProviderId &&
        (profile.mode === "api_key" || profile.mode === "token" || profile.mode === "oauth"),
    );
  }, [config, modelApiKeyProviderId]);

  const handleQrContinue = (onContinue?: () => void) => {
    if (onContinue) {
      onContinue();
      return;
    }
    setWizardStep("complete");
  };

  const handleQrStart = async (force = false) => {
    qrWaitTokenRef.current += 1;
    qrAutoWaitStartedRef.current = false;
    setQrChecking(false);
    setQrBusy(true);
    setQr((prev) => ({
      ...prev,
      error: undefined,
      status: force ? "Refreshing QR..." : "Loading QR..."
    }));
    const result = await window.simpleclaw.whatsapp.loginStart({ force });
    setQrBusy(false);
    setQr(result);
    if (result.qrDataUrl) {
      setQrLastUpdatedAt(Date.now());
      setQrCountdown(QR_REFRESH_SECONDS);
    }
  };

  const qrFlowActive =
    selectedChannel === "whatsapp" && (wizardStep === "channel-login" || channelsView === "login");
  const startQrWait = useCallback(
    async (source: "auto" | "manual") => {
      if (qrChecking) return;
      const token = qrWaitTokenRef.current;
      setQrChecking(true);
      setQr((prev) => ({
        ...prev,
        error: undefined,
        status: source === "auto" ? "Waiting for scan..." : "Checking login status..."
      }));
      const result = await window.simpleclaw.whatsapp.loginWait();
      if (qrWaitTokenRef.current !== token) {
        return;
      }
      setQrChecking(false);
      setQr(result);
      if (result.status === "logged_in") {
        setTimeout(() => {
          setWizardStep("complete");
        }, 1000);
        return;
      }
      if (source === "auto" && qrFlowActive && result.status?.includes("Still waiting for the QR scan")) {
        setTimeout(() => {
          if (qrWaitTokenRef.current === token) {
            void startQrWait("auto");
          }
        }, 1000);
      }
    },
    [qrChecking, qrFlowActive]
  );

  const handleQrWait = async () => {
    await startQrWait("manual");
  };

  const handleWhatsAppUnlink = async () => {
    const confirmed = window.confirm("Unlink WhatsApp from this device? This deletes stored credentials.");
    if (!confirmed) return;
    qrWaitTokenRef.current += 1;
    qrAutoWaitStartedRef.current = false;
    setQrChecking(false);
    setQrBusy(true);
    setQr({ status: "Unlinking...", error: undefined });
    try {
      const logout = window.simpleclaw.whatsapp.logout;
      if (typeof logout !== "function") {
        throw new Error("Unlink is unavailable. Please restart MacClaw.");
      }
      const result = await logout();
      setQrBusy(false);
      if (!result.ok) {
        setQr({ error: result.error ?? "Unlink failed." });
        return;
      }
      setQr({ status: result.status ?? "Unlinked. Refresh QR Code to link again." });
      setQrLastUpdatedAt(null);
      setQrCountdown(QR_REFRESH_SECONDS);
    } catch (err) {
      setQrBusy(false);
      setQr({ error: String(err) });
    }
  };

  const bindTelegramLogin = useCallback(
    async (request: TelegramBindRequest): Promise<TelegramBindResult> => {
      const result = await window.simpleclaw.telegram.bindLogin(request);
      if (!result.ok) return result;
      setTelegramSettingsMode("status");
      setConfig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          telegram: {
            ...prev.telegram,
            configured: true,
            allowFrom: result.allowFrom ?? prev.telegram.allowFrom,
            dmPolicy: "allowlist"
          }
        };
      });
      return result;
    },
    []
  );

  const captureTelegramUserId = useCallback(
    async (request: TelegramCaptureIdRequest): Promise<TelegramCaptureIdResult> =>
      window.simpleclaw.telegram.captureUserId(request),
    [],
  );

  const applyTelegramAllowlistMutation = useCallback((result: TelegramAllowlistMutationResult) => {
    if (!result.allowFrom) {
      return;
    }
    setConfig((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        telegram: {
          ...prev.telegram,
          allowFrom: result.allowFrom,
          dmPolicy: "allowlist"
        }
      };
    });
  }, []);

  const applyWhatsAppAllowlistMutation = useCallback((result: WhatsAppAllowlistMutationResult) => {
    if (!result.allowFrom) {
      return;
    }
    setConfig((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        whatsapp: {
          ...prev.whatsapp,
          allowFrom: result.allowFrom,
          dmPolicy: "allowlist"
        }
      };
    });
  }, []);

  const openTelegramAllowlistEditor = () => {
    setTelegramAllowlistStatus(null);
    setTelegramAllowlistError(null);
    setTelegramAllowlistInput("");
    setTelegramAllowlistEditorOpen(true);
  };

  const closeTelegramAllowlistEditor = () => {
    if (telegramAllowlistBusy) {
      return;
    }
    setTelegramAllowlistEditorOpen(false);
    setTelegramAllowlistStatus(null);
    setTelegramAllowlistError(null);
    setTelegramAllowlistInput("");
  };

  const openWhatsAppAllowlistEditor = () => {
    setWhatsAppAllowlistStatus(null);
    setWhatsAppAllowlistError(null);
    setWhatsAppAllowlistInput("");
    setWhatsAppAllowlistEditorOpen(true);
  };

  const closeWhatsAppAllowlistEditor = () => {
    if (whatsappAllowlistBusy) {
      return;
    }
    setWhatsAppAllowlistEditorOpen(false);
    setWhatsAppAllowlistStatus(null);
    setWhatsAppAllowlistError(null);
    setWhatsAppAllowlistInput("");
  };

  const handleTelegramAllowlistAdd = useCallback(async () => {
    if (telegramAllowlistBusy) {
      return;
    }
    const parsed = parseTelegramAllowlistInput(telegramAllowlistInput);
    if (!parsed.normalized) {
      setTelegramAllowlistError(parsed.error ?? "Use @username or numeric Telegram user ID.");
      setTelegramAllowlistStatus(null);
      return;
    }

    setTelegramAllowlistBusy(true);
    setTelegramAllowlistStatus(null);
    setTelegramAllowlistError(null);
    try {
      const result = await window.simpleclaw.telegram.addAllowlistUser(parsed.normalized);
      if (!result.ok) {
        setTelegramAllowlistError(result.error ?? "Failed to add allowed user.");
        return;
      }
      applyTelegramAllowlistMutation(result);
      setTelegramAllowlistInput("");
      setTelegramAllowlistStatus(result.status ?? `Added ${parsed.normalized}.`);
    } catch (err) {
      setTelegramAllowlistError(String(err));
    } finally {
      setTelegramAllowlistBusy(false);
    }
  }, [telegramAllowlistBusy, telegramAllowlistInput, applyTelegramAllowlistMutation]);

  const handleTelegramAllowlistRemove = useCallback(
    async (username: string) => {
      if (telegramAllowlistBusy) {
        return;
      }
      setTelegramAllowlistBusy(true);
      setTelegramAllowlistStatus(null);
      setTelegramAllowlistError(null);
      try {
        const result = await window.simpleclaw.telegram.removeAllowlistUser(username);
        if (!result.ok) {
          setTelegramAllowlistError(result.error ?? "Failed to remove allowed user.");
          return;
        }
        applyTelegramAllowlistMutation(result);
        setTelegramAllowlistStatus(result.status ?? `Removed ${username}.`);
      } catch (err) {
        setTelegramAllowlistError(String(err));
      } finally {
        setTelegramAllowlistBusy(false);
      }
    },
    [telegramAllowlistBusy, applyTelegramAllowlistMutation],
  );

  const handleWhatsAppAllowlistAdd = useCallback(async () => {
    if (whatsappAllowlistBusy) {
      return;
    }
    const phone = normalizeWhatsAppE164(whatsappAllowlistInput);
    if (!phone || !isWhatsAppE164(phone)) {
      setWhatsAppAllowlistError("Only E.164 phone numbers are supported. Example: +15551234567");
      setWhatsAppAllowlistStatus(null);
      return;
    }

    const alreadyExists = whatsappAllowedUsers.includes(phone);
    if (alreadyExists) {
      setWhatsAppAllowlistStatus(`${phone} is already in allowed users.`);
      setWhatsAppAllowlistError(null);
      return;
    }

    setWhatsAppAllowlistBusy(true);
    setWhatsAppAllowlistStatus(null);
    setWhatsAppAllowlistError(null);
    try {
      const nextAllowFrom = [...whatsappAllowedUsers, phone];
      const result = await window.simpleclaw.whatsapp.setAllowlist(nextAllowFrom);
      if (!result.ok) {
        setWhatsAppAllowlistError(result.error ?? "Failed to update WhatsApp allowlist.");
        return;
      }
      applyWhatsAppAllowlistMutation(result);
      setWhatsAppAllowlistInput("");
      setWhatsAppAllowlistStatus(result.status ?? `Added ${phone}.`);
    } catch (err) {
      setWhatsAppAllowlistError(String(err));
    } finally {
      setWhatsAppAllowlistBusy(false);
    }
  }, [whatsappAllowlistBusy, whatsappAllowlistInput, whatsappAllowedUsers, applyWhatsAppAllowlistMutation]);

  const handleWhatsAppAllowlistRemove = useCallback(
    async (phone: string) => {
      if (whatsappAllowlistBusy) {
        return;
      }
      setWhatsAppAllowlistBusy(true);
      setWhatsAppAllowlistStatus(null);
      setWhatsAppAllowlistError(null);
      try {
        const nextAllowFrom = whatsappAllowedUsers.filter((entry) => entry !== phone);
        const result = await window.simpleclaw.whatsapp.setAllowlist(nextAllowFrom);
        if (!result.ok) {
          setWhatsAppAllowlistError(result.error ?? "Failed to update WhatsApp allowlist.");
          return;
        }
        applyWhatsAppAllowlistMutation(result);
        setWhatsAppAllowlistStatus(result.status ?? `Removed ${phone}.`);
      } catch (err) {
        setWhatsAppAllowlistError(String(err));
      } finally {
        setWhatsAppAllowlistBusy(false);
      }
    },
    [whatsappAllowlistBusy, whatsappAllowedUsers, applyWhatsAppAllowlistMutation],
  );

  useEffect(() => {
    if (!qrFlowActive) return;
    if (!qr.qrDataUrl) return;
    setQrCountdown(QR_REFRESH_SECONDS);
    const timer = setInterval(() => {
      setQrCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [qrFlowActive, qr.qrDataUrl]);

  useEffect(() => {
    if (qrFlowActive) return;
    qrWaitTokenRef.current += 1;
    qrAutoWaitStartedRef.current = false;
    setQrChecking(false);
  }, [qrFlowActive]);

  useEffect(() => {
    if (!qrFlowActive) return;
    if (!qr.qrDataUrl) return;
    if (qrCountdown > 0) return;
    if (qrBusy || qrChecking) return;
    void handleQrStart(true);
  }, [qrFlowActive, qr.qrDataUrl, qrCountdown, qrBusy, qrChecking]);

  useEffect(() => {
    if (!qrFlowActive) return;
    if (!qr.qrDataUrl) return;
    if (qrBusy || qrChecking) return;
    if (qrAutoWaitStartedRef.current) return;
    qrAutoWaitStartedRef.current = true;
    void startQrWait("auto");
  }, [qrFlowActive, qr.qrDataUrl, qrBusy, qrChecking, startQrWait]);

  useEffect(() => {
    if (wizardStep !== "channel-login") return;
    if (selectedChannel !== "whatsapp") return;
    if (!qrAlreadyLinked) return;
    const timer = setTimeout(() => {
      setWizardStep("complete");
    }, 400);
    return () => clearTimeout(timer);
  }, [wizardStep, selectedChannel, qrAlreadyLinked]);

  useEffect(() => {
    if (channelsView !== "login" || selectedChannel !== "whatsapp") {
      settingsQrDetectRef.current = false;
      return;
    }
    if (settingsQrDetectRef.current) return;
    if (qr.qrDataUrl || qr.status) return;
    if (qrBusy || qrChecking) return;
    settingsQrDetectRef.current = true;
    void handleQrStart(false);
  }, [channelsView, selectedChannel, qr.qrDataUrl, qr.status, qrBusy, qrChecking]);

  useEffect(() => {
    if (selectedChannel === "telegram" && telegramSettingsMode === "status") {
      return;
    }
    setTelegramAllowlistEditorOpen(false);
  }, [selectedChannel, telegramSettingsMode]);

  useEffect(() => {
    if (selectedChannel === "whatsapp" && channelsView === "login") {
      return;
    }
    setWhatsAppAllowlistEditorOpen(false);
  }, [selectedChannel, channelsView]);

  useEffect(() => {
    let cleanupLog: (() => void) | null = null;
    let cleanupStatus: (() => void) | null = null;
    let cleanupClaudeUrl: (() => void) | null = null;
    let cleanupClaudeToken: (() => void) | null = null;

    const init = async () => {
      const [status, cfg, initialLogs, recentSessions, apiKeyProviders] = await Promise.all([
        window.simpleclaw.gateway.status(),
        window.simpleclaw.config.get(),
        window.simpleclaw.gateway.logs(),
        window.simpleclaw.sessions.listRecent(),
        window.simpleclaw.auth.listModelApiKeyProviders().catch(() => DEFAULT_MODEL_API_KEY_PROVIDERS),
      ]);
      setGateway(status);
      setConfig(cfg);
      setLogs(initialLogs);
      setSessions(recentSessions);
      setModelApiKeyProviders(
        apiKeyProviders.length > 0 ? apiKeyProviders : DEFAULT_MODEL_API_KEY_PROVIDERS,
      );
      const connectedAIs = AI_OPTIONS.filter((ai) => hasConnectedAuthProfile(cfg, ai));
      const hasAIConfigured = connectedAIs.length > 0;
      const hasTelegramConfigured = cfg.telegram.configured;

      if (hasAIConfigured) {
        const defaultAI = connectedAIs[0] ?? null;
        if (defaultAI) {
          setSelectedAI(defaultAI);
        }

        const configuredChannel: Channel = hasTelegramConfigured ? "telegram" : null;

        if (configuredChannel) {
          setSelectedChannel(configuredChannel);
          setIsConfigured(true);
          setModelsView("login");
          setChannelsView("login");
          viewsInitializedRef.current = true;
        } else {
          // AI configured but no channel configured yet.
          setWizardStep("channel");
        }
      }
      // Otherwise stay at welcome step
    };

    init();

    cleanupLog = window.simpleclaw.onGatewayLog((line) => {
      setLogs((prev) => [...prev, line]);
    });
    cleanupStatus = window.simpleclaw.onGatewayStatus((status) => setGateway(status));
    cleanupClaudeUrl = window.simpleclaw.onClaudeAuthUrl((url) => {
      setClaudeInfo((prev) => ({ ...prev, loginUrl: url }));
    });
    cleanupClaudeToken = window.simpleclaw.onClaudeAuthToken((token) => {
      if (claudeAutoTokenRef.current === token) {
        return;
      }
      claudeAutoTokenRef.current = token;
      setClaudeDebugTokenMemory(token);
      setClaudeInfo((prev) => ({ ...prev, token }));
      setClaudeToken(token);
      setClaudeStatus("Finishing Claude login...");
      void submitClaudeTokenAndAdvance(token);
    });

    return () => {
      cleanupLog?.();
      cleanupStatus?.();
      cleanupClaudeUrl?.();
      cleanupClaudeToken?.();
    };
  }, []);

  useEffect(() => {
    if (modelApiKeyProviders.length === 0) {
      return;
    }
    const exists = modelApiKeyProviders.some((provider) => provider.id === modelApiKeyProviderId);
    if (!exists) {
      setModelApiKeyProviderId(modelApiKeyProviders[0]!.id);
    }
  }, [modelApiKeyProviders, modelApiKeyProviderId]);

  useEffect(() => {
    if (!whatsappDebugEnabled) return;
    let cleanup: (() => void) | null = null;
    const init = async () => {
      const logs = await window.simpleclaw.whatsapp.debugLogs();
      setWhatsAppDebugLogs(logs);
      cleanup = window.simpleclaw.onWhatsAppDebugLog((line) => {
        setWhatsAppDebugLogs((prev) => [...prev, line]);
      });
    };
    init();
    return () => cleanup?.();
  }, [whatsappDebugEnabled]);

  useEffect(() => {
    const cleanup = window.simpleclaw.onChatMessage((message) => {
      setChatMessages((prev) => [...prev, message]);
    });
    return cleanup;
  }, []);

  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [chatMessages]);

  const isGatewayConflict = Boolean(
    gateway.lastError && gateway.lastError.includes("already occupied by an OpenClaw gateway")
  );
  const gatewayStatusLabel = gateway.running
    ? "Running"
    : isGatewayConflict
      ? "Conflict"
      : "Stopped";
  const showHeader = tab === "Dashboard" || tab === "Chat" || tab === "Browser" || tab === "Pro Features" || tab === "Skills" || tab === "Log";

  const filteredLogs = useMemo(() => {
    if (!logFilter.trim()) return logs;
    const lower = logFilter.toLowerCase();
    return logs.filter((line) => line.toLowerCase().includes(lower));
  }, [logs, logFilter]);

  useEffect(() => {
    if (logAutoScroll && tab === "Log") {
      logEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [filteredLogs, logAutoScroll, tab]);

  useEffect(() => {
    if (!isConfigured) return;
    if (autoStartTriggeredRef.current) return;
    if (gateway.running) {
      autoStartTriggeredRef.current = true;
      return;
    }
    autoStartTriggeredRef.current = true;
    const run = async () => {
      const status = await window.simpleclaw.gateway.start();
      setGateway(status);
    };
    run();
  }, [isConfigured, gateway.running]);

  useEffect(() => {
    if (!isConfigured) return;
    if (viewsInitializedRef.current) return;
    setModelsView("select");
    setChannelsView(selectedChannel ? "login" : "select");
    viewsInitializedRef.current = true;
  }, [isConfigured, selectedAI, selectedChannel]);

  useEffect(() => {
    if (!isConfigured) return;
    if (tab === "Models") {
      setModelsView("select");
    }
    if (tab === "Channels") {
      setChannelsView("select");
    }
  }, [isConfigured, tab]);

  // Load Pro Features config when tab is selected
  useEffect(() => {
    if (!isConfigured || tab !== "Pro Features") return;
    window.simpleclaw.proFeatures.getConfig().then(setProFeaturesConfig).catch(() => {});
  }, [isConfigured, tab]);

  // Load MacClaw Pro state on init and subscribe to changes
  useEffect(() => {
    if (!isConfigured) return;
    window.simpleclaw.macclawPro.getState().then(setMacclawProState).catch(() => {});
    const cleanup = window.simpleclaw.onMacClawProStateChanged((state) => {
      setMacclawProState(state);
      // Refresh Pro Features config so badges update
      window.simpleclaw.proFeatures.getConfig().then(setProFeaturesConfig).catch(() => {});
    });
    return cleanup;
  }, [isConfigured]);

  // Load Skills list when tab is selected
  useEffect(() => {
    if (!isConfigured || tab !== "Skills") return;
    setSkillsLoading(true);
    setSkillError(null);
    window.simpleclaw.skills.list()
      .then(setSkillsData)
      .catch((err: unknown) => setSkillError(String(err)))
      .finally(() => setSkillsLoading(false));
  }, [isConfigured, tab]);

  const handleSkillInstallZip = useCallback(async () => {
    setSkillInstalling(true);
    setSkillError(null);
    setSkillNotice(null);
    try {
      const result = await window.simpleclaw.skills.installZip();
      if (result.cancelled) {
        return;
      }
      if (result.ok) {
        const installedSlug = result.slug ?? "skill";
        setSkillNotice(`Installed '${installedSlug}' successfully${result.gatewayRecycled ? " — gateway restarted" : ""}`);
        const fresh = await window.simpleclaw.skills.list();
        setSkillsData(fresh);
      } else {
        setSkillError(result.error ?? "Install failed");
      }
    } catch (err) {
      setSkillError(String(err));
    } finally {
      setSkillInstalling(false);
    }
  }, []);

  const handleSkillUninstall = useCallback(async (slug: string) => {
    setSkillUninstallingSlug(slug);
    setSkillError(null);
    setSkillNotice(null);
    try {
      const result = await window.simpleclaw.skills.uninstall(slug);
      if (result.ok) {
        setSkillNotice(`Uninstalled '${slug}'${result.gatewayRecycled ? " — gateway restarted" : ""}`);
        const fresh = await window.simpleclaw.skills.list();
        setSkillsData(fresh);
      } else {
        setSkillError(result.error ?? "Uninstall failed");
      }
    } catch (err) {
      setSkillError(String(err));
    } finally {
      setSkillUninstallingSlug(null);
    }
  }, []);

  const handleProFeatureSave = async () => {
    if (!proFeatureEditKey || !proFeatureKeyInput.trim()) return;
    setProFeatureSaving(true);
    setProFeatureNotice(null);
    try {
      const result = await window.simpleclaw.proFeatures.setKey(proFeatureEditKey, proFeatureKeyInput);
      if (result.ok) {
        setProFeatureNotice("API key saved" + (result.gatewayRecycled ? " — gateway restarted" : ""));
        setProFeatureEditKey(null);
        setProFeatureKeyInput("");
        setProFeatureShowKey(false);
        const updated = await window.simpleclaw.proFeatures.getConfig();
        setProFeaturesConfig(updated);
      } else {
        setProFeatureNotice(result.error ?? "Failed to save");
      }
    } catch (err) {
      setProFeatureNotice(String(err));
    } finally {
      setProFeatureSaving(false);
    }
  };

  const handleProFeatureRemove = async (feature: ProFeatureKey) => {
    setProFeatureSaving(true);
    setProFeatureNotice(null);
    try {
      const result = await window.simpleclaw.proFeatures.removeKey(feature);
      if (result.ok) {
        setProFeatureNotice("API key removed" + (result.gatewayRecycled ? " — gateway restarted" : ""));
        setProFeatureEditKey(null);
        setProFeatureKeyInput("");
        setProFeatureShowKey(false);
        const updated = await window.simpleclaw.proFeatures.getConfig();
        setProFeaturesConfig(updated);
      } else {
        setProFeatureNotice(result.error ?? "Failed to remove");
      }
    } catch (err) {
      setProFeatureNotice(String(err));
    } finally {
      setProFeatureSaving(false);
    }
  };

  const PRO_FEATURE_ICONS: Record<ProFeatureKey, string> = {
    tts: "🔊",
    googlePlaces: "📍",
    openaiImage: "🎨",
    geminiImage: "✨",
    whisper: "🎙️",
    memory: "🧠",
  };

  const sessionRows = useMemo(() => {
    return sessions.map((entry) => (
      <div key={entry.sessionId} className="stat">
        <strong>{entry.displayName ?? entry.sessionId}</strong>
        <span>Updated: {new Date(entry.updatedAt).toLocaleString()}</span>
        <span>Channel: {entry.channel ?? "unknown"}</span>
      </div>
    ));
  }, [sessions]);

  // Handlers
  const handleGatewayToggle = async () => {
    if (gateway.running) {
      const status = await window.simpleclaw.gateway.stop();
      setGateway(status);
    } else {
      const status = await window.simpleclaw.gateway.start();
      setGateway(status);
    }
  };

  const submitClaudeTokenAndAdvance = useCallback(async (tokenValue: string, onSuccess?: () => void) => {
    if (tokenValue) {
      setClaudeDebugTokenMemory(tokenValue);
    }
    setClaudeStatus(null);
    const result = await window.simpleclaw.auth.claudeSubmitToken(tokenValue);
    if (!result.ok) {
      setClaudeStatus(result.error ?? "Invalid token");
      return false;
    }
    setClaudeStatus("Login successful!");
    setClaudeToken("");
    await refreshConfig();
    setSelectedAI("claude");
    setModelsView("manage");
    if (onSuccess) {
      setTimeout(() => {
        onSuccess();
      }, 500);
    } else {
      setTimeout(() => {
        setWizardStep((prev) => (prev === "ai-login" ? "channel" : prev));
      }, 500);
    }
    return true;
  }, [refreshConfig]);

  const handleClaudeStart = async () => {
    setClaudeStatus(null);
    const result = await window.simpleclaw.auth.claudeStart();
    setClaudeInfo(result);
    if (result.token) {
      if (claudeAutoTokenRef.current === result.token) {
        return;
      }
      claudeAutoTokenRef.current = result.token;
      setClaudeToken(result.token);
      setClaudeStatus("Finishing Claude login...");
      void submitClaudeTokenAndAdvance(result.token);
    }
  };

  const handleClaudeSubmit = async (onSuccess?: () => void) => {
    const tokenValue = claudeToken.trim();
    await submitClaudeTokenAndAdvance(tokenValue, onSuccess);
  };

  const handleCodexStart = async (onSuccess?: () => void) => {
    setCodexStatus(null);
    const result = await window.simpleclaw.auth.codexStart();
    if (!result.ok) {
      setCodexStatus(result.error ?? "Login failed");
      return;
    }
    setCodexStatus("Login successful!");
    await refreshConfig();
    setSelectedAI("chatgpt");
    setModelsView("manage");
    if (onSuccess) {
      setTimeout(() => {
        onSuccess();
      }, 1000);
    }
  };

  const handleGeminiStart = async (onSuccess?: () => void) => {
    setGeminiStatus(null);
    const result = await window.simpleclaw.auth.geminiStart();
    if (!result.ok) {
      setGeminiStatus(result.error ?? "Login failed");
      return;
    }
    setGeminiStatus("Login successful!");
    await refreshConfig();
    setSelectedAI("gemini");
    setModelsView("manage");
    if (onSuccess) {
      setTimeout(() => {
        onSuccess();
      }, 1000);
    }
  };

  const handleAntigravityStart = async (onSuccess?: () => void) => {
    setAntigravityStatus(null);
    const result = await window.simpleclaw.auth.antigravityStart();
    if (!result.ok) {
      setAntigravityStatus(result.error ?? "Login failed");
      return;
    }
    setAntigravityStatus("Login successful!");
    await refreshConfig();
    setSelectedAI("antigravity");
    setModelsView("manage");
    if (onSuccess) {
      setTimeout(() => {
        onSuccess();
      }, 1000);
    }
  };

  const handleModelApiKeySave = async () => {
    const apiKey = modelApiKeyInput.trim();
    if (!apiKey || modelApiKeySaving) {
      return;
    }
    setModelApiKeySaving(true);
    setModelApiKeyNotice(null);
    try {
      const result = await window.simpleclaw.auth.setModelApiKey({
        provider: modelApiKeyProviderId,
        apiKey,
      });
      if (!result.ok) {
        setModelApiKeyNotice(result.error ?? "Failed to save API key.");
        return;
      }
      setModelApiKeyNotice(
        `API key saved for ${selectedModelApiKeyProvider?.label ?? modelApiKeyProviderId}${
          result.gatewayRecycled ? " — gateway restarted" : ""
        }`,
      );
      setModelApiKeyInput("");
      setModelApiKeyShow(false);
      const targetAI = MODEL_KEY_PROVIDER_TO_AI[modelApiKeyProviderId];
      if (targetAI) {
        setSelectedAI(targetAI);
      }
      await refreshConfig();
      if (wizardStep === "ai") {
        setWizardStep("channel");
      }
    } catch (err) {
      setModelApiKeyNotice(String(err));
    } finally {
      setModelApiKeySaving(false);
    }
  };

  const handleClearWhatsAppDebug = async () => {
    await window.simpleclaw.whatsapp.clearDebugLogs();
    setWhatsAppDebugLogs([]);
  };

  const handleOpenClaude = async () => {
    if (claudeInfo.loginUrl) {
      await window.simpleclaw.openExternal(claudeInfo.loginUrl);
    }
  };

  const getAIName = useCallback((ai: AIProvider): string => {
    return ai ? AI_DISPLAY_NAME[ai] : "Not set";
  }, []);

  const handleSelectAI = (ai: AIProvider, mode: "wizard" | "settings") => {
    setSelectedAI(ai);
    if (mode === "wizard") {
      const configured = isAIConfigured(ai);
      setWizardStep(configured ? "channel" : "ai-login");
    } else {
      // Check if AI is already configured
      const configured = isAIConfigured(ai);
      setModelsView(configured ? "manage" : "login");
    }
  };

  const handleSelectChannel = (channel: Channel, mode: "wizard" | "settings") => {
    if (channel !== "telegram") {
      return;
    }
    setSelectedChannel(channel);
    if (mode === "wizard") {
      setTelegramSettingsMode("setup");
      setWizardStep("channel-login");
    } else {
      setTelegramSettingsMode(config?.telegram.configured ? "status" : "setup");
      setChannelsView("login");
    }
  };

  const handleSendChatMessage = async () => {
    const content = chatInput.trim();
    if (!content || chatSending) return;
    const startsNewSession = /^\/(new|reset)\b/i.test(content);
    const requestConversationId = startsNewSession ? createChatConversationId() : chatConversationId;
    if (startsNewSession) {
      setChatConversationId(requestConversationId);
    }

    // Add user message to chat
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content,
      timestamp: Date.now(),
      status: "sent"
    };
    setChatMessages((prev) => [...prev, userMessage]);
    setChatInput("");
    setChatSending(true);

    try {
      const result = await window.simpleclaw.chat.send({
        content,
        conversationId: requestConversationId,
      });
      if (!result.ok) {
        // Add error message
        const errorMessage: ChatMessage = {
          id: `error-${Date.now()}`,
          role: "assistant",
          content: result.error ?? "Failed to send message",
          timestamp: Date.now(),
          status: "error",
          error: result.error
        };
        setChatMessages((prev) => [...prev, errorMessage]);
        return;
      }
      const assistantMessage = result.message;
      if (assistantMessage) {
        setChatMessages((prev) => [...prev, assistantMessage]);
      }
    } catch (err) {
      const errorMessage: ChatMessage = {
        id: `error-${Date.now()}`,
        role: "assistant",
        content: String(err),
        timestamp: Date.now(),
        status: "error",
        error: String(err)
      };
      setChatMessages((prev) => [...prev, errorMessage]);
    } finally {
      setChatSending(false);
    }
  };

  const handleClearChat = async () => {
    setChatMessages([]);
    setChatConversationId(createChatConversationId());
    await window.simpleclaw.chat.clearHistory();
  };

  // --- Browser Control Handlers ---
  const BROWSER_ICONS: Record<string, string> = {
    chrome: "🌐",
  };

  const BROWSER_DOWNLOAD_LINKS: Array<{ name: string; url: string; icon: string }> = [
    { name: "Google Chrome", url: "https://www.google.com/chrome/", icon: "🌐" },
  ];

  const handleBrowserDetect = useCallback(async () => {
    setBrowserDetecting(true);
    setBrowserError(null);
    setBrowserNotice(null);
    try {
      // First check if browser is already configured
      const status = await window.simpleclaw.browser.status();
      setBrowserStatus(status);
      if (status.configured) {
        setBrowserStep("ready");
        setBrowserDetecting(false);
        return;
      }

      const result = await window.simpleclaw.browser.detect();
      setDetectedBrowsers(result.browsers);
      if (result.browsers.length > 0) {
        setBrowserStep("detect");
      } else {
        setBrowserStep("detect");
      }
    } catch (err) {
      setBrowserError(String(err));
    } finally {
      setBrowserDetecting(false);
    }
  }, []);

  const handleBrowserConfigureCdp = useCallback(async (browser: BrowserExecutableInfo) => {
    if (!gateway.running) {
      setBrowserError("Gateway must be running before configuring Browser Control. Please start the Gateway first.");
      return;
    }
    setSelectedBrowser(browser);
    setBrowserConfiguring(true);
    setBrowserError(null);
    setBrowserNotice(null);
    setBrowserStep("configuring");
    try {
      const result = await window.simpleclaw.browser.launch(browser.path);
      if (!result.ok) {
        setBrowserError(result.error ?? "Failed to configure browser");
        setBrowserStep("select");
      } else {
        const status = await window.simpleclaw.browser.status();
        setBrowserStatus(status);
        setBrowserStep("ready");
      }
    } catch (err) {
      setBrowserError(String(err));
      setBrowserStep("select");
    } finally {
      setBrowserConfiguring(false);
    }
  }, [gateway.running]);

  const handleBrowserPick = useCallback(async () => {
    setBrowserError(null);
    try {
      const result = await window.simpleclaw.browser.pick();
      if (result.ok && result.browser) {
        void handleBrowserConfigureCdp(result.browser);
      } else if (result.error) {
        setBrowserError(result.error);
      }
    } catch (err) {
      setBrowserError(String(err));
    }
  }, [handleBrowserConfigureCdp]);

  const handleBrowserGoHome = useCallback(() => {
    setBrowserError(null);
    setBrowserNotice(null);
    setBrowserStep("home");
  }, []);

  const handleBrowserTestBinding = useCallback(async () => {
    if (!gateway.running) {
      setBrowserError("Gateway must be running before testing Browser Control.");
      return;
    }
    setBrowserTesting(true);
    setBrowserError(null);
    setBrowserNotice(null);
    try {
      const result = await window.simpleclaw.browser.test();
      if (!result.ok) {
        setBrowserError(result.error ?? "Browser binding test failed.");
        return;
      }
      const nextStatus = await window.simpleclaw.browser.status().catch(() => null);
      if (nextStatus) {
        setBrowserStatus(nextStatus);
      }
      const targetText = result.targetId ? `tab ${result.targetId}` : "a test tab";
      const runningText = result.running ? "CDP is reachable." : "Tab opened, but CDP status is still warming up.";
      setBrowserNotice(`Test passed: opened ${targetText}${result.url ? ` (${result.url})` : ""}. ${runningText}`);
    } catch (err) {
      setBrowserError(String(err));
    } finally {
      setBrowserTesting(false);
    }
  }, [gateway.running]);

  const handleBrowserUnbind = useCallback(async () => {
    setBrowserUnbinding(true);
    setBrowserError(null);
    setBrowserNotice(null);
    try {
      const result = await window.simpleclaw.browser.stop();
      if (!result.ok) {
        setBrowserError(result.error ?? "Failed to unbind browser");
        return;
      }
      setBrowserStatus({ configured: false, running: false });
      setSelectedBrowser(null);
      setDetectedBrowsers([]);
      setBrowserStep("home");
    } catch (err) {
      setBrowserError(String(err));
    } finally {
      setBrowserUnbinding(false);
    }
  }, []);

  // Listen for browser status updates
  useEffect(() => {
    const cleanup = window.simpleclaw.onBrowserStatus((status) => {
      setBrowserStatus(status);
      if (status.configured) {
        setBrowserStep("ready");
      } else {
        setBrowserStep((prev) => (prev === "ready" ? "home" : prev));
      }
    });
    return cleanup;
  }, []);

  // Auto-detect browsers when tab is selected
  useEffect(() => {
    if (tab !== "Browser") return;
    if (browserStep === "detect" && detectedBrowsers.length === 0) {
      void handleBrowserDetect();
    }
  }, [tab, browserStep, detectedBrowsers.length, handleBrowserDetect]);

  const handleComplete = async () => {
    setIsConfigured(true);
    autoStartTriggeredRef.current = true;
    // Start gateway automatically
    const status = await window.simpleclaw.gateway.start();
    setGateway(status);
  };

  // Step indicator component
  const StepIndicator = ({ current }: { current: number }) => (
    <div className="step-indicator">
      {[0, 1, 2, 3].map((step) => (
        <div key={step} className={`step-dot ${step === current ? "active" : step < current ? "completed" : ""}`} />
      ))}
    </div>
  );

  const renderModelsWizard = (params: {
    view: "select" | "login" | "manage";
    onSelectAI: (ai: AIProvider) => void;
    onBack?: () => void;
    onSuccess?: () => void;
    footer?: React.ReactNode;
  }) => (
    <div className="wizard-step fade-in">
      {params.onBack && (
        <button className="back-button" onClick={params.onBack}>← Back</button>
      )}
      {params.view === "select" ? (
        <>
          <h2 className="wizard-title">Choose Your AI</h2>
          <p className="wizard-subtitle">Select the AI service you're subscribed to</p>

          <div className="choice-grid">
            {[
              { id: "claude" as const, icon: "🟣" },
              { id: "chatgpt" as const, icon: "🟢" },
              { id: "gemini" as const, icon: "🔵" },
              { id: "antigravity" as const, icon: "🟡" },
            ].map((item) => {
              const profiles = getAIAuthProfiles(item.id);
              const connected = profiles.length > 0;
              return (
                <button className="choice-card" key={item.id} onClick={() => params.onSelectAI(item.id)}>
                  <div className="choice-icon">{item.icon}</div>
                  <div className="choice-name">{AI_DISPLAY_NAME[item.id]}</div>
                  <div className="choice-provider">{AI_PROVIDER_NAME[item.id]}</div>
                  <div className="choice-meta">
                    <span className={`choice-status ${connected ? "connected" : "disconnected"}`}>
                      {connected
                        ? `Connected (${profiles.length} profile${profiles.length > 1 ? "s" : ""})`
                        : "Login required"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="model-keys-section">
            <button
              className="model-keys-toggle"
              type="button"
              onClick={() => {
                setModelApiKeyExpanded((prev) => !prev);
                setModelApiKeyNotice(null);
              }}
            >
              <span className="model-keys-toggle-title">
                {modelApiKeyExpanded ? "▾" : "▸"} Use your own API Key
              </span>
              {hasAnyModelApiKeyProfile && !modelApiKeyExpanded ? (
                <span className="model-keys-active-count">
                  {configuredModelApiKeyProviderCount} configured
                </span>
              ) : null}
            </button>

            {!modelApiKeyExpanded ? (
              <p className="model-keys-collapsed-hint">
                Optional advanced setup. Most users can just use subscription login above.
              </p>
            ) : (
              <div className="model-keys-panel">
                <p className="model-keys-description">
                  Select a provider and paste your API key. This is optional and only for advanced users.
                </p>
                {selectedModelApiKeyProviderConfigured ? (
                  <p className="status-text">Current provider already has a saved key.</p>
                ) : null}
                <div className="field">
                  <label htmlFor="model-api-key-provider">Provider</label>
                  <select
                    id="model-api-key-provider"
                    className="wizard-select"
                    value={modelApiKeyProviderId}
                    onChange={(event) => {
                      setModelApiKeyProviderId(event.target.value);
                      setModelApiKeyNotice(null);
                    }}
                    disabled={modelApiKeySaving}
                  >
                    {modelApiKeyProviders.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="model-api-key-input">
                    API Key {selectedModelApiKeyProvider ? `(${selectedModelApiKeyProvider.envVar})` : ""}
                  </label>
                  <div className="model-keys-input-row">
                    <input
                      id="model-api-key-input"
                      type={modelApiKeyShow ? "text" : "password"}
                      value={modelApiKeyInput}
                      onChange={(event) => setModelApiKeyInput(event.target.value)}
                      placeholder="Paste your API key here"
                      className="wizard-input"
                      disabled={modelApiKeySaving}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          void handleModelApiKeySave();
                        }
                      }}
                    />
                    <button
                      className="model-keys-toggle-vis"
                      type="button"
                      onClick={() => setModelApiKeyShow((prev) => !prev)}
                      title={modelApiKeyShow ? "Hide" : "Show"}
                      disabled={modelApiKeySaving}
                    >
                      {modelApiKeyShow ? "🙈" : "👁️"}
                    </button>
                  </div>
                </div>

                <div className="model-keys-actions">
                  <button
                    className="wizard-button primary"
                    disabled={modelApiKeySaving || !modelApiKeyInput.trim()}
                    onClick={() => void handleModelApiKeySave()}
                  >
                    {modelApiKeySaving ? "Saving..." : "Save Key"}
                  </button>
                  {selectedModelApiKeyProvider ? (
                    <p className="model-keys-provider-hint">
                      {selectedModelApiKeyProvider.description}
                    </p>
                  ) : null}
                </div>

                {modelApiKeyNotice ? (
                  <p
                    className={
                      /(failed|error|unsupported|empty)/i.test(modelApiKeyNotice)
                        ? "error-text"
                        : "success-text"
                    }
                  >
                    {modelApiKeyNotice}
                  </p>
                ) : null}
              </div>
            )}
          </div>

          <p className="wizard-hint">
            Use subscription login above, or open advanced settings to use your own API key.
          </p>
        </>
      ) : params.view === "manage" ? (
        <>
          {(() => {
            const selected = selectedAI ?? "chatgpt";
            const profiles = getAIAuthProfiles(selected);
            const connected = profiles.length > 0;
            return (
              <>
                <h2 className="wizard-title">
                  {AI_DISPLAY_NAME[selected]} {connected ? "Connected ✓" : "Login Required"}
                </h2>
                <p className="wizard-subtitle">
                  {connected
                    ? "This provider is logged in and available."
                    : "Please log in to enable this provider."}
                </p>

                <div className="login-steps">
                  <div className="stat">
                    <strong>Auth Profiles</strong>
                    <span>{connected ? profiles.map((profile) => profile.id).join(", ") : "None"}</span>
                  </div>
                  <div className="stat">
                    <strong>Status</strong>
                    <span className={connected ? "success-text" : "error-text"}>
                      {connected ? "Connected" : "Login required"}
                    </span>
                  </div>
                </div>
                {isDevRenderer && selected === "claude" && claudeDebugToken && (
                  <div className="stat" style={{ marginTop: 12 }}>
                    <strong>Dev: detected setup-token</strong>
                    <code style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
                      {claudeDebugToken}
                    </code>
                  </div>
                )}
                <p className="wizard-hint">Model selection is manual per session. Use /model in chat.</p>

                <button
                  className="wizard-button secondary"
                  onClick={() => setModelsView("login")}
                >
                  Re-authenticate
                </button>
              </>
            );
          })()}
        </>
      ) : (
        <>
          {selectedAI === "claude" ? (
            <>
              <h2 className="wizard-title">Log in to Claude</h2>
              <p className="wizard-subtitle">Follow these steps to connect your Claude account</p>

              <div className="login-steps">
                <div className="login-step">
                  <span className="step-number">1</span>
                  <span>Click the button below to start</span>
                </div>
                <button className="wizard-button secondary" onClick={handleClaudeStart}>
                  Start Login Process
                </button>
                <p className="button-hint">Opens in your browser</p>

                {(claudeInfo.loginUrl || claudeToken) && (
                  <>
                    {claudeInfo.loginUrl && (
                      <>
                        <div className="login-step">
                          <span className="step-number">2</span>
                          <span>Complete login in your browser</span>
                        </div>
                        <button className="wizard-button secondary" onClick={handleOpenClaude}>
                          Open Login Page ↗
                        </button>
                      </>
                    )}

                    <div className="login-step">
                      <span className="step-number">{claudeInfo.loginUrl ? "3" : "2"}</span>
                      <span>Paste the token you received</span>
                    </div>
                    <div className="field">
                      <input
                        value={claudeToken}
                        onChange={(event) => setClaudeToken(event.target.value)}
                        placeholder="Paste token here..."
                        className="wizard-input"
                      />
                    </div>
                    <button className="wizard-button primary" onClick={() => handleClaudeSubmit(params.onSuccess)}>
                      Confirm Login
                    </button>
                  </>
                )}
              </div>

              {claudeStatus && (
                <p
                  className={
                    claudeStatus.toLowerCase().includes("successful")
                      ? "success-text"
                      : /(invalid|error|failed|required|expected)/i.test(claudeStatus)
                        ? "error-text"
                        : "status-text"
                  }
                >
                  {claudeStatus}
                </p>
              )}
              {isDevRenderer && claudeDebugToken && (
                <div className="stat" style={{ marginTop: 12 }}>
                  <strong>Dev: detected setup-token</strong>
                  <code style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
                    {claudeDebugToken}
                  </code>
                </div>
              )}
            </>
          ) : selectedAI === "chatgpt" ? (
            <>
              <h2 className="wizard-title">Log in to ChatGPT</h2>
              <p className="wizard-subtitle">Sign in with your OpenAI account</p>

              <button className="wizard-button primary large" onClick={() => handleCodexStart(params.onSuccess)}>
                Sign in with OpenAI
              </button>
              <p className="button-hint">Opens in your browser</p>

              {codexStatus && (
                <p
                  className={
                    codexStatus.includes("successful")
                      ? "success-text"
                      : codexStatus.includes("failed")
                        ? "error-text"
                        : ""
                  }
                >
                  {codexStatus}
                </p>
              )}

              {codexStatus?.includes("failed") && (
                <button className="wizard-button secondary" onClick={() => handleCodexStart(params.onSuccess)} style={{ marginTop: 16 }}>
                  Try Again
                </button>
              )}
            </>
          ) : selectedAI === "gemini" ? (
            <>
              <h2 className="wizard-title">Log in to Gemini</h2>
              <p className="wizard-subtitle">Sign in with your Google account</p>

              <button className="wizard-button primary large" onClick={() => handleGeminiStart(params.onSuccess)}>
                Sign in with Google
              </button>
              <p className="button-hint">Opens in your browser</p>

              {geminiStatus && (
                <p
                  className={
                    geminiStatus.includes("successful")
                      ? "success-text"
                      : geminiStatus.includes("failed")
                        ? "error-text"
                        : ""
                  }
                >
                  {geminiStatus}
                </p>
              )}

              {geminiStatus?.includes("failed") && (
                <button className="wizard-button secondary" onClick={() => handleGeminiStart(params.onSuccess)} style={{ marginTop: 16 }}>
                  Try Again
                </button>
              )}
            </>
          ) : (
            <>
              <h2 className="wizard-title">Log in to Antigravity</h2>
              <p className="wizard-subtitle">Sign in with your Google Cloud account</p>

              <button className="wizard-button primary large" onClick={() => handleAntigravityStart(params.onSuccess)}>
                Sign in with Google Cloud
              </button>
              <p className="button-hint">Opens in your browser (OAuth + PKCE)</p>

              {antigravityStatus && (
                <p
                  className={
                    antigravityStatus.includes("successful")
                      ? "success-text"
                      : antigravityStatus.includes("failed")
                        ? "error-text"
                        : ""
                  }
                >
                  {antigravityStatus}
                </p>
              )}

              {antigravityStatus?.includes("failed") && (
                <button className="wizard-button secondary" onClick={() => handleAntigravityStart(params.onSuccess)} style={{ marginTop: 16 }}>
                  Try Again
                </button>
              )}
            </>
          )}
        </>
      )}
      {params.footer}
    </div>
  );

  const renderChannelsWizard = (params: {
    view: "select" | "login";
    flow: "wizard" | "settings";
    onSelectChannel: (channel: Channel) => void;
    onBack?: () => void;
    onQrContinue?: () => void;
    footer?: React.ReactNode;
  }) => (
    <div className="wizard-step fade-in">
      {params.onBack && (
        <button className="back-button" onClick={params.onBack}>← Back</button>
      )}
      {params.view === "select" ? (
        <>
          <h2 className="wizard-title">Choose Message Source</h2>
          <p className="wizard-subtitle">How would you like to receive AI messages?</p>

          <div className="choice-grid">
            <button className="choice-card" onClick={() => params.onSelectChannel("telegram")}>
              <div className="choice-icon">✈️</div>
              <div className="choice-name">Telegram</div>
              <div className="choice-provider">Bot token + allowlist</div>
            </button>
          </div>
        </>
      ) : (
        <>
          {params.flow === "settings" && config?.telegram.configured && telegramSettingsMode === "status" ? (
            <div className="login-steps">
              <h2 className="wizard-title">Telegram Connected</h2>
              <p className="wizard-subtitle">Your Telegram bot is already configured and active.</p>
              <div className="running-info compact">
                <div className="info-item">
                  <span className="info-label">DM Policy</span>
                  <span className="info-value">{config.telegram.dmPolicy ?? "allowlist"}</span>
                </div>
                <div className="info-item">
                  <div className="info-label-row">
                    <span className="info-label">Allowed users</span>
                    <button className="link-action" onClick={openTelegramAllowlistEditor}>
                      Edit
                    </button>
                  </div>
                  <span className="info-value">
                    {telegramAllowedUsers.length ? telegramAllowedUsers.join(", ") : "None"}
                  </span>
                </div>
              </div>
              <p className="wizard-hint">Allowlist changes require restarting MacClaw to take effect.</p>
              <button className="wizard-button secondary" onClick={() => setTelegramSettingsMode("setup")}>
                Reconfigure Telegram
              </button>
              {telegramAllowlistEditorOpen && (
                <div
                  className="allowlist-modal-overlay"
                  role="presentation"
                  onClick={closeTelegramAllowlistEditor}
                >
                  <div
                    className="allowlist-modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Edit Telegram allowed users"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <h3 className="allowlist-modal-title">Edit Allowed Users</h3>
                    <p className="wizard-hint allowlist-modal-hint">Add one Telegram user at a time: @username or numeric user ID.</p>

                    <div className="field">
                      <label htmlFor="telegram-allowlist-input">Add user</label>
                      <div className="allowlist-add-row">
                        <input
                          id="telegram-allowlist-input"
                          value={telegramAllowlistInput}
                          onChange={(event) => setTelegramAllowlistInput(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              void handleTelegramAllowlistAdd();
                            }
                          }}
                          placeholder="@alice or 123456789"
                          className="wizard-input"
                          disabled={telegramAllowlistBusy}
                        />
                        <button
                          className="wizard-button primary"
                          onClick={() => void handleTelegramAllowlistAdd()}
                          disabled={telegramAllowlistBusy}
                        >
                          {telegramAllowlistBusy ? "Saving..." : "Add"}
                        </button>
                      </div>
                    </div>

                    <div className="allowlist-list">
                      {telegramAllowedUsers.length ? (
                        telegramAllowedUsers.map((entry) => (
                          <div key={entry.toLowerCase()} className="allowlist-item">
                            <span className="allowlist-item-name">{entry}</span>
                            <button
                              className="link-action danger"
                              onClick={() => void handleTelegramAllowlistRemove(entry)}
                              disabled={telegramAllowlistBusy}
                            >
                              Remove
                            </button>
                          </div>
                        ))
                      ) : (
                        <p className="wizard-hint">No allowed users configured.</p>
                      )}
                    </div>

                    {telegramAllowlistStatus && <p className="success-text">{telegramAllowlistStatus}</p>}
                    {telegramAllowlistError && <p className="error-text">Error: {telegramAllowlistError}</p>}

                    <div className="allowlist-modal-actions">
                      <button
                        className="wizard-button secondary"
                        onClick={closeTelegramAllowlistEditor}
                        disabled={telegramAllowlistBusy}
                      >
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <TelegramSetupWizard
              initialAllowFrom={(config?.telegram.allowFrom ?? []).join(", ")}
              onBind={bindTelegramLogin}
              onCaptureUserId={captureTelegramUserId}
              onConfigured={params.onQrContinue}
            />
          )}
        </>
      )}
      {params.footer}
    </div>
  );

  // Render advanced mode (post-onboarding UI)
  if (isConfigured) {
    return (
      <div className="app">
        <aside className="sidebar">
          <div className="brand">
            MacClaw
          </div>
          <nav className="nav">
            {TABS.map((label) => (
              <button
                key={label}
                className={tab === label ? "active" : ""}
                onClick={() => setTab(label)}
              >
                {label}
              </button>
            ))}
          </nav>
        </aside>
        <main className="main">
          {showHeader && (
            <div className="header">
              <div>
                <h1>{tab}</h1>
                <p className={isGatewayConflict ? "gateway-conflict-hint" : ""}>
                  Gateway: {gatewayStatusLabel}
                  {isGatewayConflict && " — another instance is running"}
                </p>
              </div>
              {tab !== "Dashboard" && (
                <button className="button" onClick={handleGatewayToggle}>
                  {gateway.running ? "Stop Gateway" : "Start Gateway"}
                </button>
              )}
            </div>
          )}

          {tab === "Dashboard" && (
            <div className="grid two">
              <div className="card grid">
                <h3>Recent Sessions</h3>
                {sessionRows.length ? sessionRows : <p>No sessions yet</p>}
              </div>
              <div className="card status-card">
                <h3>Status</h3>
                <div className={`status-indicator ${gateway.running ? "running" : isGatewayConflict ? "conflict" : "stopped"}`}>
                  <span className="status-dot"></span>
                  <span className="status-text">{gatewayStatusLabel}</span>
                </div>
                {isGatewayConflict && (
                  <div className="gateway-conflict-banner">
                    <span className="conflict-icon">⚠️</span>
                    <div className="conflict-text">
                      <strong>Gateway conflict detected</strong>
                      <p>Another OpenClaw gateway is already running on this machine. Please close the other instance before starting a new one.</p>
                    </div>
                  </div>
                )}
                {!isGatewayConflict && gateway.lastError && !gateway.running && (
                  <div className="gateway-error-banner">
                    <span className="conflict-icon">❌</span>
                    <div className="conflict-text">
                      <strong>Gateway failed to start</strong>
                      <p>{gateway.lastError}</p>
                    </div>
                  </div>
                )}
                <div className="running-info compact">
                  <div className="info-item">
                    <span className="info-label">AI Assistant</span>
                    <span className="info-value">
                      {getAIName(selectedAI)}
                    </span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">Message Source</span>
                    <span className="info-value">
                      {selectedChannel === "telegram" ? "Telegram" : "Not set"}
                    </span>
                  </div>
                </div>
                <button className={`button ${gateway.running ? "danger" : "primary"}`} onClick={handleGatewayToggle}>
                  {gateway.running ? "Stop Gateway" : "Start Gateway"}
                </button>
              </div>
            </div>
          )}

          {tab === "Models" && (
            <div className="wizard-embed">
              {renderModelsWizard({
                view: modelsView,
                onSelectAI: (ai) => handleSelectAI(ai, "settings"),
                onBack: modelsView !== "select" ? () => setModelsView("select") : undefined
              })}
            </div>
          )}

          {tab === "Channels" && (
            <div className="wizard-embed">
              {renderChannelsWizard({
                view: channelsView,
                flow: "settings",
                onSelectChannel: (channel) => handleSelectChannel(channel, "settings"),
                onBack: channelsView === "login" ? () => setChannelsView("select") : undefined,
                onQrContinue: () => setChannelsView("select")
              })}
            </div>
          )}

          {tab === "Chat" && (
            <div className="chat-container">
              <div className="chat-header">
                <div>
                  <h3>AI Chat Test</h3>
                  <p className="chat-subtitle">Test your AI assistant configuration</p>
                </div>
                <button className="button secondary" onClick={handleClearChat}>
                  Clear History
                </button>
              </div>
              
              <div className="chat-messages" ref={chatContainerRef}>
                {chatMessages.length === 0 ? (
                  <div className="chat-empty">
                    <div className="chat-empty-icon">💬</div>
                    <p className="chat-empty-title">Start a conversation</p>
                    <p className="chat-empty-subtitle">Send a message to test your AI assistant</p>
                  </div>
                ) : (
                  <>
                    {chatMessages.map((msg) => (
                      <div key={msg.id} className={`chat-message ${msg.role}`}>
                        <div className="chat-message-header">
                          <span className="chat-message-role">
                            {msg.role === "user" ? "You" : "AI Assistant"}
                          </span>
                          <span className="chat-message-time">
                            {new Date(msg.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="chat-message-content">
                          {msg.content}
                        </div>
                        {msg.status === "error" && msg.error && (
                          <div className="chat-message-error">
                            Error: {msg.error}
                          </div>
                        )}
                      </div>
                    ))}
                    {chatSending && (
                      <div className="chat-message assistant chat-typing">
                        <div className="chat-message-header">
                          <span className="chat-message-role">AI Assistant</span>
                        </div>
                        <div className="chat-typing-indicator">
                          <span className="typing-dot"></span>
                          <span className="typing-dot"></span>
                          <span className="typing-dot"></span>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="chat-input-container">
                <input
                  className="chat-input"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendChatMessage();
                    }
                  }}
                  placeholder="Type your message..."
                  disabled={chatSending || !gateway.running}
                />
                <button
                  className="button primary chat-send-button"
                  onClick={() => void handleSendChatMessage()}
                  disabled={chatSending || !chatInput.trim() || !gateway.running}
                >
                  {chatSending ? "Sending..." : "Send"}
                </button>
              </div>

              {!gateway.running && (
                <div className="chat-warning">
                  ⚠️ Gateway is not running. Start the gateway to send messages.
                </div>
              )}
            </div>
          )}

          {tab === "Browser" && (
            <div className="browser-dashboard">
              {/* Home State */}
              {browserStep === "home" && (
                <div className="browser-hero fade-in">
                  <div className="browser-hero-icon">🌐</div>
                  <h2>Browser Control</h2>
                  <p>
                    Give your AI the power to browse the web.
                    <br />
                    It can search, click, and navigate pages for you—safely and automatically.
                  </p>
                  <div className="browser-login-hint">
                    <div className="browser-login-hint-icon">🔑</div>
                    <div className="browser-login-hint-text">
                      <strong>Important:</strong> For websites that require login (e.g. Twitter, GitHub, Gmail),
                      please sign in manually in the MacClaw browser first. The AI will then reuse your
                      logged-in session—your credentials are never shared with the AI model.
                    </div>
                  </div>
                  <div className="browser-hero-actions">
                    <button className="wizard-button primary large" onClick={() => void handleBrowserDetect()}>
                      Initialize Browser 🚀
                    </button>
                    {browserStatus.configured && (
                      <button
                        className="wizard-button secondary large"
                        onClick={() => setBrowserStep("ready")}
                      >
                        Open Dashboard
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Step: Detecting / No browsers found */}
              {browserStep === "detect" && (
                <div className="browser-hero fade-in">
                  <div className="browser-home-actions">
                    <button className="back-simple" onClick={handleBrowserGoHome}>
                      ← Back
                    </button>
                  </div>
                  
                  <h2>Select Browser</h2>
                  <p>OpenClaw needs Google Chrome to perform browser automation.</p>

                  {browserDetecting ? (
                    <div className="scanning-overlay-container">
                      <div className="scanning-overlay"></div>
                      <div className="browser-spinner large"></div>
                      <p style={{ marginTop: 20, zIndex: 1, position: 'relative' }}>Scanning your system for Chrome...</p>
                    </div>
                  ) : detectedBrowsers.length === 0 ? (
                    <div className="browser-not-found">
                       <p className="wizard-hint" style={{ marginBottom: 24 }}>
                        We couldn't find Google Chrome in standard locations.
                      </p>
                      <div className="browser-download-grid">
                        {BROWSER_DOWNLOAD_LINKS.map((link) => (
                          <button
                            key={link.name}
                            className="browser-download-card"
                            onClick={() => window.simpleclaw.openExternal(link.url)}
                          >
                            <span className="browser-download-icon">{link.icon}</span>
                            <span className="browser-download-name">{link.name}</span>
                            <span className="browser-download-hint">Download ↗</span>
                          </button>
                        ))}
                      </div>
                      <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
                        <button className="wizard-button primary" onClick={handleBrowserPick}>
                          Select Manually…
                        </button>
                        <button className="wizard-button secondary" onClick={handleBrowserDetect}>
                          Try Scanning Again
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Step: Select a browser */
                    <div className="browser-grid-container fade-in">
                      {detectedBrowsers.map((browser) => (
                        <div
                          key={browser.path}
                          className="browser-card"
                          onClick={() => void handleBrowserConfigureCdp(browser)}
                        >
                          <div className="browser-card-icon">
                            {BROWSER_ICONS[browser.kind] ?? "🌐"}
                          </div>
                          <h3>{browser.name}</h3>
                          <p>{browser.path}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {browserError && <p className="error-text" style={{ marginTop: 20 }}>{browserError}</p>}
                </div>
              )}

              {/* Step: Configuring */}
              {browserStep === "configuring" && (
                <div className="browser-hero fade-in">
                  <div className="browser-spinner large"></div>
                  <h2 style={{ marginTop: 24 }}>Configuring...</h2>
                  <p>Setting up secure remote debugging profile for {selectedBrowser?.name ?? "Chrome"}.</p>
                </div>
              )}

              {/* Step: Ready (Dashboard) */}
              {browserStep === "ready" && (
                <div className="fade-in browser-ready-layout">
                  {/* Status Hero */}
                  <div className="browser-ready-hero">
                    <div className="browser-ready-hero-bg"></div>
                    <div className="browser-ready-hero-content">
                      <div className={`browser-ready-indicator ${browserStatus.running ? "active" : "idle"}`}>
                        <div className="browser-ready-dot"></div>
                        <span>{browserStatus.running ? "Connected" : "Idle"}</span>
                      </div>
                      <h2>
                        {browserStatus.browserKind
                          ? (browserStatus.browserKind.charAt(0).toUpperCase() + browserStatus.browserKind.slice(1))
                          : "Browser"} Control
                      </h2>
                      <p className="browser-ready-subtitle">
                        Isolated profile with remote debugging on port <strong>{browserStatus.cdpPort ?? "—"}</strong>
                      </p>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="browser-ready-actions">
                    <button
                      className="wizard-button primary"
                      onClick={() => void handleBrowserTestBinding()}
                      disabled={browserTesting || browserUnbinding}
                    >
                      {browserTesting ? "Testing..." : "Test Connection"}
                    </button>
                    <button
                      className="wizard-button danger"
                      onClick={() => void handleBrowserUnbind()}
                      disabled={browserUnbinding || browserTesting}
                    >
                      {browserUnbinding ? "Unbinding..." : "Unbind Browser"}
                    </button>
                  </div>

                  {browserNotice && <p className="success-text browser-ready-notice">{browserNotice}</p>}
                  {browserError && <p className="error-text browser-ready-notice">{browserError}</p>}

                  {/* Login Guide Banner */}
                  <div className="browser-login-banner">
                    <div className="browser-login-banner-header">
                      <span className="browser-login-banner-icon">🔑</span>
                      <h4>How to automate sites that require login</h4>
                    </div>
                    <ol className="browser-login-steps">
                      <li>Click <strong>"Test Connection"</strong> above to open the MacClaw browser</li>
                      <li>In the MacClaw browser, navigate to the website you want to automate (e.g. twitter.com)</li>
                      <li>Log in with your account <strong>manually</strong> — just like you normally would</li>
                      <li>Once logged in, go to <strong>Chat</strong> and ask the AI to perform tasks on that site</li>
                    </ol>
                    <p className="browser-login-banner-note">
                      Your credentials stay in the browser and are <strong>never</strong> shared with the AI.
                      The login session persists across restarts, so you only need to sign in once.
                    </p>
                  </div>

                  {/* Feature Cards */}
                  <div className="browser-ready-features">
                    <div className="browser-ready-feature-card">
                      <div className="browser-ready-feature-icon">💬</div>
                      <h4>Natural Language</h4>
                      <p>Tell the AI what to do in Chat. Example: "Search GitHub for openclaw"</p>
                    </div>
                    <div className="browser-ready-feature-card">
                      <div className="browser-ready-feature-icon">🔒</div>
                      <h4>Sandboxed</h4>
                      <p>Separate profile keeps your personal cookies and history safe.</p>
                    </div>
                    <div className="browser-ready-feature-card">
                      <div className="browser-ready-feature-icon">🔑</div>
                      <h4>Manual Login First</h4>
                      <p>Sign in to sites yourself in this browser. The AI reuses your session — no passwords shared.</p>
                    </div>
                    <div className="browser-ready-feature-card">
                      <div className="browser-ready-feature-icon">💾</div>
                      <h4>Persistent Sessions</h4>
                      <p>Logins inside the AI browser are saved across restarts. Sign in once, automate many times.</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "Log" && (
            <div className="log-container fade-in">
              <div className="log-toolbar">
                <input
                  className="log-search"
                  type="text"
                  placeholder="Filter logs..."
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                />
                <label className="log-autoscroll-label">
                  <input
                    type="checkbox"
                    checked={logAutoScroll}
                    onChange={(e) => setLogAutoScroll(e.target.checked)}
                  />
                  Auto-scroll
                </label>
                <button
                  className="button secondary"
                  onClick={async () => {
                    await window.simpleclaw.gateway.clearLogs();
                    setLogs([]);
                  }}
                >
                  Clear Logs
                </button>
              </div>
              <div className="log-count">{filteredLogs.length} lines{logFilter && ` (filtered from ${logs.length})`}</div>
              <div className="logs log-viewer">
                {filteredLogs.length === 0 ? (
                  <div className="log-empty">No logs yet. Start the gateway to see log output.</div>
                ) : (
                  filteredLogs.map((line, i) => (
                    <div key={i} className="log-line">
                      <span className="log-line-number">{i + 1}</span>
                      <span className="log-line-content">{line}</span>
                    </div>
                  ))
                )}
                <div ref={logEndRef} />
              </div>
            </div>
          )}

          {tab === "Pro Features" && (
            <div className="pro-features-container fade-in">

              {/* ── MacClaw Pro section ── */}
              {macclawProState.connected ? (
                /* Connected state */
                <div className="macclaw-pro-section connected">
                  <div className="macclaw-pro-section-header">
                    <div className="macclaw-pro-section-title">
                      <span className="macclaw-pro-dot" />
                      <span className="macclaw-pro-label">🐾 MacClaw Pro</span>
                      <span className="macclaw-pro-tier-badge">{macclawProState.tier ?? "free"}</span>
                    </div>
                    <button
                      className="wizard-button secondary danger small"
                      disabled={macclawProDisconnecting}
                      onClick={async () => {
                        setMacclawProDisconnecting(true);
                        await window.simpleclaw.macclawPro.disconnect();
                        const updated = await window.simpleclaw.proFeatures.getConfig();
                        setProFeaturesConfig(updated);
                        setMacclawProDisconnecting(false);
                      }}
                    >
                      {macclawProDisconnecting ? "Disconnecting..." : "Disconnect"}
                    </button>
                  </div>
                  <p className="macclaw-pro-section-desc">
                    6 AI services are managed automatically — no API keys needed.
                    You can still override individual services below.
                  </p>
                  <div className="macclaw-pro-services-row">
                    {["🎨", "🔍", "🌐", "🔊", "🎙️", "📍"].map((icon, i) => (
                      <span key={i} className="macclaw-pro-service-chip">{icon}</span>
                    ))}
                  </div>
                </div>
              ) : (
                /* Not connected — main CTA */
                <div className="macclaw-pro-section">
                  <div className="macclaw-pro-cta-content">
                    <div className="macclaw-pro-cta-icon">🐾</div>
                    <div className="macclaw-pro-cta-text">
                      <h3>Enable AI features instantly with MacClaw Pro</h3>
                      <p>
                        MacClaw Pro manages all 6 AI services for you — image generation, web search,
                        scraping, voice, and more. No API keys to configure, no separate accounts.
                      </p>
                      <ul className="macclaw-pro-cta-bullets">
                        <li>✓ 6 AI services activated in one click</li>
                        <li>✓ Monthly quotas, resets automatically</li>
                        <li>✓ Free plan available — no credit card required</li>
                      </ul>
                    </div>
                  </div>
                  <div className="macclaw-pro-cta-actions">
                    <button
                      className="wizard-button primary large"
                      onClick={() => window.simpleclaw.openExternal(`${MACCLAW_PRO_BASE}/dashboard`)}
                    >
                      Connect MacClaw Pro
                    </button>
                    <button
                      className="pro-feature-link-button"
                      onClick={() => window.simpleclaw.openExternal(`${MACCLAW_PRO_BASE}/#pricing`)}
                    >
                      View plans ↗
                    </button>
                  </div>
                  <p className="macclaw-pro-cta-hint">
                    After signing in, click <strong>Connect MacClaw App</strong> in your dashboard
                    — the app configures itself automatically.
                  </p>
                </div>
              )}

              {/* ── Advanced: own API keys (collapsible) ── */}
              {proFeatureNotice && (
                <div className="pro-feature-notice">{proFeatureNotice}</div>
              )}
              <div className="pro-keys-section">
                <button
                  className="pro-keys-toggle"
                  onClick={() => {
                    setProKeysExpanded(!proKeysExpanded);
                    setProFeatureEditKey(null);
                    setProFeatureKeyInput("");
                    setProFeatureNotice(null);
                  }}
                >
                  <span className="pro-keys-toggle-title">
                    {proKeysExpanded ? "▾" : "▸"} Use your own API keys
                  </span>
                  {!proKeysExpanded && (proFeaturesConfig?.features ?? []).some(f => f.configured) && (
                    <span className="pro-keys-active-count">
                      {(proFeaturesConfig?.features ?? []).filter(f => f.configured).length} active
                    </span>
                  )}
                </button>
                {!proKeysExpanded && (
                  <p className="pro-keys-collapsed-hint">
                    Prefer to manage your own keys? Configure them here instead of, or alongside, MacClaw Pro.
                  </p>
                )}
                {proKeysExpanded && (
                  <div className="pro-features-grid">
                    {(proFeaturesConfig?.features ?? []).map((feature) => {
                      const isEditing = proFeatureEditKey === feature.key;
                      const coveredByPro = macclawProState.connected && MACCLAW_PRO_COVERED_FEATURES.includes(feature.key);
                      return (
                        <div
                          key={feature.key}
                          className={`pro-feature-card ${feature.configured ? "configured" : ""} ${isEditing ? "expanded" : ""} ${coveredByPro && !feature.configured ? "macclaw-pro-managed" : ""}`}
                        >
                          <div
                            className="pro-feature-card-header"
                            onClick={() => {
                              if (isEditing) {
                                setProFeatureEditKey(null);
                                setProFeatureKeyInput("");
                                setProFeatureShowKey(false);
                              } else {
                                setProFeatureEditKey(feature.key);
                                setProFeatureKeyInput("");
                                setProFeatureShowKey(false);
                                setProFeatureNotice(null);
                              }
                            }}
                          >
                            <span className="pro-feature-icon">
                              {PRO_FEATURE_ICONS[feature.key] ?? "⚡"}
                            </span>
                            <div className="pro-feature-info">
                              <h4>{feature.label}</h4>
                              <p>{feature.description}</p>
                            </div>
                            {coveredByPro && !feature.configured ? (
                              <span className="pro-feature-badge macclaw-pro">MacClaw Pro</span>
                            ) : (
                              <span className={`pro-feature-badge ${feature.configured ? "active" : ""}`}>
                                {feature.configured ? "Active" : "Not Set"}
                              </span>
                            )}
                          </div>
                          {isEditing && (
                            <div className="pro-feature-card-body">
                              {coveredByPro && !feature.configured && (
                                <p className="pro-feature-managed-note">
                                  Managed by MacClaw Pro. Enter your own key below to override.
                                </p>
                              )}
                              <div className="pro-feature-key-row">
                                <input
                                  type={proFeatureShowKey ? "text" : "password"}
                                  className="pro-feature-key-input"
                                  placeholder="Paste your API key here"
                                  value={proFeatureKeyInput}
                                  onChange={(e) => setProFeatureKeyInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") void handleProFeatureSave();
                                  }}
                                  autoFocus
                                />
                                <button
                                  className="pro-feature-toggle-vis"
                                  onClick={() => setProFeatureShowKey(!proFeatureShowKey)}
                                  title={proFeatureShowKey ? "Hide" : "Show"}
                                >
                                  {proFeatureShowKey ? "🙈" : "👁️"}
                                </button>
                              </div>
                              <div className="pro-feature-actions">
                                <button
                                  className="wizard-button primary"
                                  disabled={proFeatureSaving || !proFeatureKeyInput.trim()}
                                  onClick={() => void handleProFeatureSave()}
                                >
                                  {proFeatureSaving ? "Saving..." : "Save Key"}
                                </button>
                                {feature.configured && (
                                  <button
                                    className="wizard-button secondary danger"
                                    disabled={proFeatureSaving}
                                    onClick={() => void handleProFeatureRemove(feature.key)}
                                  >
                                    Remove
                                  </button>
                                )}
                                <button
                                  className="pro-feature-link-button"
                                  onClick={() => window.simpleclaw.openExternal(feature.getKeyUrl)}
                                >
                                  Get API Key ↗
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "Skills" && (
            <div className="skills-container fade-in">
              {skillsData && (
                <div className="skills-summary">
                  <span>Active: {skillsData.skills.filter(s => s.active).length}</span>
                  <span className="skills-summary-sep">|</span>
                  <span>Inactive: {skillsData.skills.filter(s => !s.active).length}</span>
                  <span className="skills-summary-sep">|</span>
                  <span>ClawHub: {skillsData.skills.filter(s => s.source === "clawhub").length}</span>
                  {!skillsData.bundledDirFound && (
                    <span className="skills-warning">Bundled skills not found</span>
                  )}
                </div>
              )}

              <div className="skills-install-bar">
                <button
                  className="wizard-button primary"
                  onClick={() => void handleSkillInstallZip()}
                  disabled={skillInstalling}
                >
                  {skillInstalling ? "Installing..." : "Install ZIP"}
                </button>
                <button
                  className="skills-browse-button"
                  onClick={() => window.simpleclaw.openExternal("https://clawhub.ai")}
                >
                  Browse ClawHub
                </button>
              </div>
              <div className="skills-install-note">Download a skill ZIP from ClawHub, then choose it here.</div>

              {skillNotice && <div className="skills-notice">{skillNotice}</div>}
              {skillError && <div className="skills-error">{skillError}</div>}

              <div className="skills-filter-bar">
                <input
                  className="skills-filter-input"
                  type="text"
                  placeholder="Filter skills..."
                  value={skillFilter}
                  onChange={(e) => setSkillFilter(e.target.value)}
                />
                {skillFilter && (
                  <button className="skills-filter-clear" onClick={() => setSkillFilter("")}>&times;</button>
                )}
              </div>

              {skillsLoading && <p className="skills-loading">Loading skills...</p>}

              {skillsData && !skillsLoading && (() => {
                const q = skillFilter.toLowerCase().trim();
                const filtered = q
                  ? skillsData.skills.filter(s =>
                      s.name.toLowerCase().includes(q) ||
                      s.slug.toLowerCase().includes(q) ||
                      s.description.toLowerCase().includes(q))
                  : skillsData.skills;
                return (
                <div className="skills-list">
                  {filtered.length === 0 && (
                    <p className="skills-empty">{q ? "No skills match your filter." : "No skills found. Install one from ClawHub above."}</p>
                  )}
                  {filtered.map((skill) => (
                    <div
                      key={`${skill.source}:${skill.slug}`}
                      className={`skill-card ${skill.active ? "active" : "inactive"} ${skill.source === "clawhub" ? "clawhub" : ""}`}
                    >
                      <div className="skill-card-left">
                        <span className="skill-emoji">{skill.emoji ?? "🔧"}</span>
                        <div className="skill-info">
                          <div className="skill-name-row">
                            <span className="skill-name">{skill.name}</span>
                            <span className={`skill-badge ${skill.active ? "active" : "inactive"}`}>
                              {skill.active ? "Active" : "Inactive"}
                            </span>
                            <span className="skill-source-tag">
                              {skill.source === "clawhub" ? "ClawHub" : "Built-in"}
                            </span>
                          </div>
                          {skill.description && (
                            <p className="skill-description">{skill.description}</p>
                          )}
                          {!skill.active && skill.reason && (
                            <p className="skill-inactive-reason">{skill.reason}</p>
                          )}
                        </div>
                      </div>
                      {skill.source === "clawhub" && (
                        <button
                          className="wizard-button secondary danger skill-uninstall-btn"
                          onClick={() => void handleSkillUninstall(skill.slug)}
                          disabled={skillUninstallingSlug === skill.slug}
                        >
                          {skillUninstallingSlug === skill.slug ? "..." : "Uninstall"}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                );
              })()}
            </div>
          )}
        </main>
      </div>
    );
  }

  // Wizard mode
  return (
    <div className="app wizard-app">
      <div className="wizard-container">
        {/* Welcome Step */}
        {wizardStep === "welcome" && (
          <div className="wizard-step fade-in">
            <div className="wizard-icon">
              <img
                className="wizard-icon-image"
                src={clawLogo}
                alt="MacClaw logo"
              />
            </div>
            <h1 className="wizard-title">MacClaw</h1>
            <p className="wizard-subtitle" style={{ marginBottom: "28px" }}>Security Recommendation</p>
            
            <div className="security-recommendation-box">
              <div className="security-recommendation-icon">🛡️</div>
              <div className="security-recommendation-content">
                <p>
                  For safer use of MacClaw, we highly recommend creating a <strong>separate macOS user account</strong> to run it.
                </p>
                <p>
                  This ensures MacClaw retains the necessary permissions to control the system, while safely <strong>isolating and protecting</strong> your private data.
                </p>
              </div>
            </div>

            <button className="wizard-button primary" onClick={() => setWizardStep("ai")}>
              I Understand
            </button>
            <StepIndicator current={0} />
          </div>
        )}

        {/* AI Selection Step */}
        {wizardStep === "ai" && (
          renderModelsWizard({
            view: "select",
            onSelectAI: (ai) => handleSelectAI(ai, "wizard"),
            onBack: () => setWizardStep("welcome"),
            footer: <StepIndicator current={1} />
          })
        )}

        {/* AI Login Step */}
        {wizardStep === "ai-login" && (
          renderModelsWizard({
            view: "login",
            onSelectAI: (ai) => handleSelectAI(ai, "wizard"),
            onBack: () => setWizardStep("ai"),
            onSuccess: () => setWizardStep("channel"),
            footer: <StepIndicator current={1} />
          })
        )}

        {/* Channel Selection Step */}
        {wizardStep === "channel" && (
          renderChannelsWizard({
            view: "select",
            flow: "wizard",
            onSelectChannel: (channel) => handleSelectChannel(channel, "wizard"),
            onBack: () => setWizardStep("ai"),
            footer: <StepIndicator current={2} />
          })
        )}

        {/* Channel Setup Step */}
        {wizardStep === "channel-login" && (
          renderChannelsWizard({
            view: "login",
            flow: "wizard",
            onSelectChannel: (channel) => handleSelectChannel(channel, "wizard"),
            onBack: () => setWizardStep("channel"),
            onQrContinue: () => setWizardStep("complete"),
            footer: <StepIndicator current={2} />
          })
        )}

        {/* Complete Step */}
        {wizardStep === "complete" && (
          <div className="wizard-step fade-in">
            <div className="wizard-icon success">✅</div>
            <h1 className="wizard-title">You're All Set!</h1>
            <p className="wizard-subtitle">Your AI assistant is ready</p>
            <p className="wizard-description">
              Chat with {getAIName(selectedAI)} via Telegram
            </p>

            <button className="wizard-button primary large" onClick={handleComplete}>
              Start Using 🚀
            </button>

            <StepIndicator current={3} />
          </div>
        )}
      </div>
    </div>
  );
}
