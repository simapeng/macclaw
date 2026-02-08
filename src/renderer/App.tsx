import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ClaudeStartResult,
  GatewayStatus,
  SessionSummary,
  SimpleClawConfig,
  TelegramBindRequest,
  TelegramBindResult,
  WhatsAppLoginResult
} from "../shared/ipc";
import { TelegramSetupWizard } from "./components/TelegramSetupWizard";

type AIProvider = "claude" | "chatgpt" | "gemini" | null;
type Channel = "whatsapp" | "telegram" | null;
type WizardStep = "welcome" | "ai" | "ai-login" | "channel" | "channel-login" | "complete";

const TABS = ["Dashboard", "Models", "Channels", "Chat"] as const;
type Tab = (typeof TABS)[number];
const QR_REFRESH_SECONDS = 120;

export default function App() {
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
  const [sessions, setSessions] = useState<SessionSummary[]>([]);

  const [claudeInfo, setClaudeInfo] = useState<ClaudeStartResult>({});
  const [claudeToken, setClaudeToken] = useState("");
  const [claudeStatus, setClaudeStatus] = useState<string | null>(null);

  const [codexStatus, setCodexStatus] = useState<string | null>(null);
  const [geminiStatus, setGeminiStatus] = useState<string | null>(null);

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
const [telegramToken, setTelegramToken] = useState("");
const [telegramAllowFrom, setTelegramAllowFrom] = useState("");
const [telegramStatus, setTelegramStatus] = useState<string | null>(null);
const [telegramError, setTelegramError] = useState<string | null>(null);
const [telegramBusy, setTelegramBusy] = useState(false);
const [telegramBotUsername, setTelegramBotUsername] = useState<string | null>(null);
const [modelsView, setModelsView] = useState<"select" | "login" | "manage">("select");
  const [channelsView, setChannelsView] = useState<"select" | "login">("select");
  const [telegramSettingsMode, setTelegramSettingsMode] = useState<"status" | "setup">("setup");
  const [whatsappDebugEnabled, setWhatsAppDebugEnabled] = useState(false);
  const [whatsappDebugLogs, setWhatsAppDebugLogs] = useState<string[]>([]);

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
        throw new Error("Unlink is unavailable. Please restart SimpleClaw.");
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
    let cleanupLog: (() => void) | null = null;
    let cleanupStatus: (() => void) | null = null;

    const init = async () => {
      const [status, cfg, initialLogs, recentSessions] = await Promise.all([
        window.simpleclaw.gateway.status(),
        window.simpleclaw.config.get(),
        window.simpleclaw.gateway.logs(),
        window.simpleclaw.sessions.listRecent()
      ]);
      setGateway(status);
      setConfig(cfg);
      setLogs(initialLogs);
      setSessions(recentSessions);
      // Detect AI login status from models.primary
      const hasAIConfigured = !!cfg.models.primary;
      const hasWhatsAppConfigured = cfg.whatsapp.configured || !!(cfg.whatsapp.allowFrom?.length);
      const hasTelegramConfigured = cfg.telegram.configured;

      if (hasAIConfigured) {
        const normalizedModel = cfg.models.primary?.toLowerCase() ?? "";
        // Detect which AI is configured
        if (normalizedModel.includes("anthropic") || normalizedModel.includes("claude")) {
          setSelectedAI("claude");
        } else if (normalizedModel.includes("google-gemini-cli") || normalizedModel.includes("gemini")) {
          setSelectedAI("gemini");
        } else if (normalizedModel.includes("openai") || normalizedModel.includes("gpt")) {
          setSelectedAI("chatgpt");
        }

        const configuredChannel: Channel = hasWhatsAppConfigured
          ? "whatsapp"
          : hasTelegramConfigured
            ? "telegram"
            : null;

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

    return () => {
      cleanupLog?.();
      cleanupStatus?.();
    };
  }, []);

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

  const gatewayStatusLabel = gateway.running ? "Running" : "Stopped";
  const showHeader = tab === "Dashboard" || tab === "Chat";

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

  const handleClaudeStart = async () => {
    setClaudeStatus(null);
    const result = await window.simpleclaw.auth.claudeStart();
    setClaudeInfo(result);
  };

  const handleClaudeSubmit = async (onSuccess?: () => void) => {
    setClaudeStatus(null);
    const result = await window.simpleclaw.auth.claudeSubmitToken(claudeToken);
    if (!result.ok) {
      setClaudeStatus(result.error ?? "Invalid token");
      return;
    }
    setClaudeStatus("Login successful!");
    setClaudeToken("");
    if (onSuccess) {
      setTimeout(() => {
        onSuccess();
      }, 1000);
    }
  };

  const handleCodexStart = async (onSuccess?: () => void) => {
    setCodexStatus(null);
    const result = await window.simpleclaw.auth.codexStart();
    if (!result.ok) {
      setCodexStatus(result.error ?? "Login failed");
      return;
    }
    setCodexStatus("Login successful!");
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
    if (onSuccess) {
      setTimeout(() => {
        onSuccess();
      }, 1000);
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

  const isAIConfigured = useCallback((ai: AIProvider): boolean => {
    if (!config?.models.primary) return false;
    const normalizedModel = config.models.primary.toLowerCase();
    if (ai === "chatgpt") {
      return normalizedModel.includes("openai") || normalizedModel.includes("gpt");
    }
    if (ai === "claude") {
      return normalizedModel.includes("anthropic") || normalizedModel.includes("claude");
    }
    if (ai === "gemini") {
      return normalizedModel.includes("google-gemini-cli") || normalizedModel.includes("gemini");
    }
    return false;
  }, [config]);

  const getAIName = useCallback((ai: AIProvider): string => {
    if (ai === "claude") return "Claude";
    if (ai === "chatgpt") return "ChatGPT";
    if (ai === "gemini") return "Gemini";
    return "Not set";
  }, []);

  const handleSelectAI = (ai: AIProvider, mode: "wizard" | "settings") => {
    setSelectedAI(ai);
    if (mode === "wizard") {
      setWizardStep("ai-login");
    } else {
      // Check if AI is already configured
      const configured = isAIConfigured(ai);
      setModelsView(configured ? "manage" : "login");
    }
  };

  const handleSelectChannel = (channel: Channel, mode: "wizard" | "settings") => {
    setSelectedChannel(channel);
    if (channel === "telegram") {
      if (mode === "wizard") {
        setTelegramSettingsMode("setup");
        setWizardStep("channel-login");
      } else {
        setTelegramSettingsMode(config?.telegram.configured ? "status" : "setup");
        setChannelsView("login");
      }
      return;
    }
    if (channel === "whatsapp") {
      setQr({});
      setQrLastUpdatedAt(null);
      setQrCountdown(QR_REFRESH_SECONDS);
      if (mode === "wizard") {
        setWizardStep("channel-login");
      } else {
        setChannelsView("login");
      }
      handleQrStart();
    }
  };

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
            <button className="choice-card" onClick={() => params.onSelectAI("claude")}>
              <div className="choice-icon">🟣</div>
              <div className="choice-name">Claude</div>
              <div className="choice-provider">Anthropic</div>
            </button>
            <button className="choice-card" onClick={() => params.onSelectAI("chatgpt")}>
              <div className="choice-icon">🟢</div>
              <div className="choice-name">ChatGPT</div>
              <div className="choice-provider">OpenAI</div>
            </button>
            <button className="choice-card" onClick={() => params.onSelectAI("gemini")}>
              <div className="choice-icon">🔵</div>
              <div className="choice-name">Gemini</div>
              <div className="choice-provider">Google</div>
            </button>
          </div>

          <p className="wizard-hint">Requires an active Claude, ChatGPT, or Gemini subscription</p>
        </>
      ) : params.view === "manage" ? (
        <>
          <h2 className="wizard-title">
            {getAIName(selectedAI)} Connected ✓
          </h2>
          <p className="wizard-subtitle">Your AI assistant is configured and ready</p>

          <div className="login-steps">
            <div className="stat">
              <strong>Current Model</strong>
              <span>{config?.models.primary ?? "Unknown"}</span>
            </div>
            <div className="stat">
              <strong>Status</strong>
              <span className="success-text">Active</span>
            </div>
          </div>

          <button
            className="wizard-button secondary"
            onClick={() => setModelsView("login")}
          >
            Re-authenticate
          </button>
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

                {claudeInfo.loginUrl && (
                  <>
                    <div className="login-step">
                      <span className="step-number">2</span>
                      <span>Complete login in your browser</span>
                    </div>
                    <button className="wizard-button secondary" onClick={handleOpenClaude}>
                      Open Login Page ↗
                    </button>

                    <div className="login-step">
                      <span className="step-number">3</span>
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
                <p className={claudeStatus.includes("successful") ? "success-text" : "error-text"}>
                  {claudeStatus}
                </p>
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
          ) : (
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
            <button className="choice-card" onClick={() => params.onSelectChannel("whatsapp")}>
              <div className="choice-icon">💬</div>
              <div className="choice-name">WhatsApp</div>
              <div className="choice-provider">Scan to connect</div>
            </button>
            <button className="choice-card" onClick={() => params.onSelectChannel("telegram")}>
              <div className="choice-icon">✈️</div>
              <div className="choice-name">Telegram</div>
              <div className="choice-provider">Bot token + allowlist</div>
            </button>
          </div>
        </>
      ) : (
        <>
          {selectedChannel === "telegram" ? (
            params.flow === "settings" && config?.telegram.configured && telegramSettingsMode === "status" ? (
              <div className="login-steps">
                <h2 className="wizard-title">Telegram Connected</h2>
                <p className="wizard-subtitle">Your Telegram bot is already configured and active.</p>
                <div className="running-info compact">
                  <div className="info-item">
                    <span className="info-label">DM Policy</span>
                    <span className="info-value">{config.telegram.dmPolicy ?? "allowlist"}</span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">Allowed users</span>
                    <span className="info-value">
                      {config.telegram.allowFrom?.length ? config.telegram.allowFrom.join(", ") : "None"}
                    </span>
                  </div>
                </div>
                <button className="wizard-button secondary" onClick={() => setTelegramSettingsMode("setup")}>
                  Reconfigure Telegram
                </button>
              </div>
            ) : (
              <TelegramSetupWizard
                initialAllowFrom={(config?.telegram.allowFrom ?? []).join(", ")}
                onBind={bindTelegramLogin}
                onConfigured={params.onQrContinue}
              />
            )
          ) : (
            <>
              <h2 className="wizard-title">Connect WhatsApp</h2>
              <p className="wizard-subtitle">Open WhatsApp &gt; Linked Devices &gt; Link a device, then scan.</p>
              <p className="wizard-hint">Keep this window open while you scan. Use the in-app scanner, not the camera.</p>
              <p className="wizard-hint">Auto-refresh pauses while we wait for your scan.</p>

              <div className="qr-container">
                {qr.qrDataUrl ? (
                  <img src={qr.qrDataUrl} alt="WhatsApp QR Code" className="qr-image" />
                ) : qrAlreadyLinked ? (
                  <div className="qr-placeholder linked">
                    <div className="qr-placeholder-title">Already linked</div>
                    <div className="qr-placeholder-subtitle">No QR is needed unless you relink.</div>
                  </div>
                ) : qrUnlinked ? (
                  <div className="qr-placeholder">
                    <div className="qr-placeholder-title">Not linked</div>
                    <div className="qr-placeholder-subtitle">Click "Refresh QR Code" to link again.</div>
                  </div>
                ) : (
                  <div className="qr-placeholder">
                    <span>Loading...</span>
                  </div>
                )}
              </div>

              <div className="qr-meta">
                <div className="qr-meta-row">
                  <span className="qr-meta-label">Last updated</span>
                  <span className="qr-meta-value">{qrLastUpdatedLabel}</span>
                </div>
                <div className="qr-meta-row">
                  <span className="qr-meta-label">Auto-refresh in</span>
                  <span className="qr-meta-value">{qr.qrDataUrl ? qrCountdownLabel : "—"}</span>
                </div>
              </div>

              {qr.status && <p className="status-text">Status: {qr.status}</p>}
              {qr.status?.includes("already linked") && (
                <p className="wizard-hint">Click "Refresh QR Code" if you want to relink this device.</p>
              )}
              {qr.error && <p className="error-text">Error: {qr.error}</p>}

              <div className="qr-action-footer">
                <div className="qr-main-actions">
                  <button className="wizard-button secondary" onClick={() => handleQrStart(true)} disabled={qrBusy}>
                    Refresh QR Code
                  </button>
                  <button
                    className="wizard-button primary"
                    onClick={qrAlreadyLinked ? () => handleQrContinue(params.onQrContinue) : handleQrWait}
                    disabled={qrChecking || (!qr.qrDataUrl && !qrAlreadyLinked)}
                  >
                    {qrAlreadyLinked ? "Continue" : "I've Scanned It"}
                  </button>
                </div>
                <div className="qr-sub-actions">
                  <button
                    className="link-action danger"
                    onClick={handleWhatsAppUnlink}
                    disabled={qrBusy}
                  >
                    {qrBusy ? "Working…" : "Unlink Device"}
                  </button>
                </div>
              </div>
            </>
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
            SimpleClaw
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
                <p>Gateway: {gatewayStatusLabel}</p>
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
              <div className="card grid">
                <h3>Status</h3>
                <div className={`status-indicator ${gateway.running ? "running" : "stopped"}`}>
                  <span className="status-dot"></span>
                  <span className="status-text">{gatewayStatusLabel}</span>
                </div>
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
                      {selectedChannel === "whatsapp" ? "WhatsApp" : selectedChannel === "telegram" ? "Telegram" : "Not set"}
                    </span>
                  </div>
                </div>
                <button className={`button ${gateway.running ? "secondary" : ""}`} onClick={handleGatewayToggle}>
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
                onBack: modelsView === "login" ? () => setModelsView("select") : undefined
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
            <div className="card grid">
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <h3>Gateway Logs</h3>
                <button className="button secondary" onClick={() => window.simpleclaw.gateway.clearLogs()}>
                  Clear
                </button>
              </div>
              <div className="logs">
                {logs.length ? logs.join("\n") : "No logs yet"}
              </div>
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
            <div className="wizard-icon">🐾</div>
            <h1 className="wizard-title">SimpleClaw</h1>
            <p className="wizard-subtitle">Your AI assistant, always by your side</p>
            <p className="wizard-description">Just two steps to get started</p>
            <button className="wizard-button primary" onClick={() => setWizardStep("ai")}>
              Get Started →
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

        {/* Channel Login (WhatsApp QR) Step */}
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
              Chat with {getAIName(selectedAI)} via {selectedChannel === "whatsapp" ? "WhatsApp" : "Telegram"}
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
