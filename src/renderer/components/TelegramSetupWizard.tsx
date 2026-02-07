import React, { useEffect, useMemo, useState } from "react";
import type { TelegramBindRequest, TelegramBindResult } from "../../shared/ipc";

const TELEGRAM_BOT_FATHER_URL = "https://t.me/BotFather";

type TelegramSetupWizardProps = {
  initialToken?: string;
  initialAllowFrom?: string;
  onBind: (request: TelegramBindRequest) => Promise<TelegramBindResult>;
  onConfigured?: () => void;
};

const TELEGRAM_STEPS = ["Open BotFather", "Create your bot", "Bind in SimpleClaw"] as const;

function parseAllowFromInput(value: string): string[] {
  return value
    .split(/[\n,;]+/g)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function TelegramSetupWizard(props: TelegramSetupWizardProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [botToken, setBotToken] = useState(props.initialToken ?? "");
  const [allowFrom, setAllowFrom] = useState(props.initialAllowFrom ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [botUsername, setBotUsername] = useState<string | null>(null);

  useEffect(() => {
    if (!botToken && props.initialToken) {
      setBotToken(props.initialToken);
    }
  }, [props.initialToken, botToken]);

  useEffect(() => {
    if (!allowFrom && props.initialAllowFrom) {
      setAllowFrom(props.initialAllowFrom);
    }
  }, [props.initialAllowFrom, allowFrom]);

  const canSubmit = useMemo(
    () => botToken.trim().length > 0 && parseAllowFromInput(allowFrom).length > 0,
    [botToken, allowFrom]
  );

  const handleOpenBotFather = async () => {
    setError(null);
    try {
      await window.simpleclaw.openExternal(TELEGRAM_BOT_FATHER_URL);
    } catch {
      setError("Unable to open BotFather. Please open https://t.me/BotFather in your browser.");
    }
  };

  const handleBind = async () => {
    setStatus(null);
    setError(null);
    setBusy(true);
    const result = await props.onBind({
      botToken,
      allowFrom: parseAllowFromInput(allowFrom)
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? "Telegram binding failed.");
      return;
    }

    setStatus(result.status ?? "Telegram login binding saved.");
    setBotUsername(result.botUsername ?? null);
    if (result.allowFrom?.length) {
      setAllowFrom(result.allowFrom.join(", "));
    }

    if (props.onConfigured && !result.restartRequired) {
      setTimeout(() => {
        props.onConfigured?.();
      }, 700);
    }
  };

  return (
    <div className="telegram-setup-wizard">
      <h2 className="wizard-title">Connect Telegram</h2>
      <p className="wizard-subtitle">A simple guided setup for non-technical users.</p>

      <div className="telegram-step-indicator" role="list" aria-label="Telegram setup steps">
        {TELEGRAM_STEPS.map((step, index) => (
          <div
            key={step}
            role="listitem"
            className={`telegram-step-chip ${index === stepIndex ? "active" : index < stepIndex ? "done" : ""}`}
          >
            <span className="telegram-step-chip-index">{index + 1}</span>
            <span>{step}</span>
          </div>
        ))}
      </div>

      <div className="telegram-step-panel">
        {stepIndex === 0 && (
          <>
            <h3>Step 1. Open BotFather</h3>
            <p>
              Click the button below. We will open BotFather in your system browser so you can continue there.
            </p>
            <button className="wizard-button secondary" onClick={handleOpenBotFather}>
              Open BotFather ↗
            </button>
            <p className="wizard-hint">If Telegram is not logged in yet, sign in first.</p>
          </>
        )}

        {stepIndex === 1 && (
          <>
            <h3>Step 2. Create a bot and copy token</h3>
            <p>Inside BotFather:</p>
            <ol className="telegram-instruction-list">
              <li>Send <code>/newbot</code> and follow the naming prompts.</li>
              <li>Copy the bot token BotFather sends to you.</li>
              <li>If you already have a bot, use <code>/token</code> to get a fresh token.</li>
            </ol>
            <p className="wizard-hint">You will paste the token in the next step.</p>
          </>
        )}

        {stepIndex === 2 && (
          <>
            <h3>Step 3. Save Telegram in SimpleClaw</h3>
            <p>Paste your bot token and who is allowed to message your bot.</p>

            <div className="field telegram-field">
              <label htmlFor="telegram-token">Bot token</label>
              <input
                id="telegram-token"
                value={botToken}
                onChange={(event) => setBotToken(event.target.value)}
                placeholder="123456:ABCDEF..."
                className="wizard-input"
              />
            </div>

            <div className="field telegram-field">
              <label htmlFor="telegram-allow-from">Allowed users</label>
              <input
                id="telegram-allow-from"
                value={allowFrom}
                onChange={(event) => setAllowFrom(event.target.value)}
                placeholder="@username, 123456789"
                className="wizard-input"
              />
              <p className="wizard-hint">Use comma or new line. Example: <code>@alice, @bob</code>.</p>
            </div>

            <button className="wizard-button primary" onClick={handleBind} disabled={busy || !canSubmit}>
              {busy ? "Verifying Telegram..." : "Save Telegram Binding"}
            </button>

            {botUsername && <p className="wizard-hint">Verified bot: {botUsername}</p>}
          </>
        )}
      </div>

      <div className="telegram-step-actions">
        <button
          className="wizard-button secondary"
          onClick={() => setStepIndex((current) => Math.max(0, current - 1))}
          disabled={stepIndex === 0 || busy}
        >
          Back
        </button>
        <button
          className="wizard-button primary"
          onClick={() => setStepIndex((current) => Math.min(TELEGRAM_STEPS.length - 1, current + 1))}
          disabled={stepIndex === TELEGRAM_STEPS.length - 1 || busy}
        >
          Next
        </button>
      </div>

      {status && <p className="success-text">{status}</p>}
      {error && <p className="error-text">Error: {error}</p>}
    </div>
  );
}
