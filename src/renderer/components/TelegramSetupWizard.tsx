import React, { useEffect, useMemo, useState } from "react";
import type {
  TelegramBindRequest,
  TelegramBindResult,
  TelegramCaptureIdRequest,
  TelegramCaptureIdResult,
} from "../../shared/ipc";

const TELEGRAM_BOT_FATHER_URL = "https://t.me/BotFather";
const CAPTURE_ID_WAIT_SECONDS = 60;

type TelegramSetupWizardProps = {
  initialToken?: string;
  initialAllowFrom?: string;
  onBind: (request: TelegramBindRequest) => Promise<TelegramBindResult>;
  onCaptureUserId: (request: TelegramCaptureIdRequest) => Promise<TelegramCaptureIdResult>;
  onConfigured?: () => void;
};

function parseAllowFromInput(value: string): string[] {
  return value
    .split(/[\n,;]+/g)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function normalizeTelegramAllowEntry(value: string): string {
  return value.replace(/^(telegram|tg):/i, "").trim();
}

function isNumericTelegramUserId(value: string): boolean {
  return /^\d+$/.test(value);
}

function normalizeTelegramUsername(value: string): string | null {
  const normalized = normalizeTelegramAllowEntry(value);
  if (!normalized || normalized === "*" || isNumericTelegramUserId(normalized)) {
    return null;
  }
  const username = normalized.startsWith("@") ? normalized : `@${normalized}`;
  const body = username.slice(1);
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(body)) {
    return null;
  }
  return username;
}

function dedupeAllowFrom(entries: string[]): string[] {
  return [...new Map(entries.map((entry) => [entry.toLowerCase(), entry])).values()];
}

export function TelegramSetupWizard(props: TelegramSetupWizardProps) {
  const [botToken, setBotToken] = useState(props.initialToken ?? "");
  const [allowFrom, setAllowFrom] = useState(props.initialAllowFrom ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [captureCountdown, setCaptureCountdown] = useState(0);
  const [captureStatus, setCaptureStatus] = useState<string | null>(null);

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

  const allowFromEntries = useMemo(() => parseAllowFromInput(allowFrom), [allowFrom]);

  const pendingUsernames = useMemo(
    () =>
      [
        ...new Map(
          allowFromEntries
            .map((entry) => normalizeTelegramUsername(entry))
            .filter((entry): entry is string => Boolean(entry))
            .map((username) => [username.toLowerCase(), username]),
        ).values(),
      ],
    [allowFromEntries],
  );

  const invalidEntries = useMemo(
    () =>
      allowFromEntries.filter((entry) => {
        const normalized = normalizeTelegramAllowEntry(entry);
        if (!normalized || normalized === "*" || isNumericTelegramUserId(normalized)) {
          return false;
        }
        return !normalizeTelegramUsername(normalized);
      }),
    [allowFromEntries],
  );

  const canSubmit = useMemo(
    () =>
      botToken.trim().length > 0 &&
      allowFromEntries.length > 0 &&
      pendingUsernames.length === 0 &&
      invalidEntries.length === 0,
    [botToken, allowFromEntries, pendingUsernames, invalidEntries],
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
    setCaptureStatus(null);
    setBusy(true);
    const result = await props.onBind({
      botToken,
      allowFrom: allowFromEntries,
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

  const handleCaptureUserId = async () => {
    setStatus(null);
    setError(null);
    setCaptureStatus(null);

    const token = botToken.trim();
    if (!token) {
      setError("Please enter bot token first.");
      return;
    }
    if (pendingUsernames.length === 0) {
      setCaptureStatus("No @username entries to convert.");
      return;
    }

    setCaptureBusy(true);
    setCaptureCountdown(CAPTURE_ID_WAIT_SECONDS);
    setCaptureStatus(
      `Waiting for fresh messages from: ${pendingUsernames.join(", ")}.`,
    );

    const countdownTimer = window.setInterval(() => {
      setCaptureCountdown((current) => (current > 0 ? current - 1 : 0));
    }, 1000);

    try {
      const result = await props.onCaptureUserId({
        botToken: token,
        allowFrom: allowFromEntries,
        waitSeconds: CAPTURE_ID_WAIT_SECONDS,
      });

      if (result.allowFrom?.length) {
        setAllowFrom(dedupeAllowFrom(result.allowFrom).join(", "));
      }

      if (!result.ok) {
        setError(result.error ?? "Failed to convert Telegram usernames to numeric IDs.");
        if (result.unresolved?.length) {
          setCaptureStatus(`Still pending: ${result.unresolved.join(", ")}`);
        }
        return;
      }

      setCaptureStatus(result.status ?? "All usernames converted to numeric IDs.");
    } catch (captureError) {
      setError(String(captureError));
    } finally {
      window.clearInterval(countdownTimer);
      setCaptureCountdown(0);
      setCaptureBusy(false);
    }
  };

  return (
    <div className="telegram-setup-wizard telegram-setup-simple">
      <h2 className="wizard-title">Bind Telegram</h2>
      <p className="wizard-subtitle">
        Authorization uses numeric Telegram User IDs. If you enter <code>@username</code>, we can convert it automatically.
      </p>

      <div className="telegram-quick-actions">
        <button className="wizard-button secondary" onClick={handleOpenBotFather}>
          Open BotFather ↗
        </button>
        <p className="wizard-hint">Need a token? Use <code>/newbot</code> or <code>/token</code> in BotFather.</p>
      </div>

      <div className="telegram-step-panel telegram-simple-panel">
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
          <label htmlFor="telegram-allow-from">Allowed users (Telegram User ID)</label>
          <textarea
            id="telegram-allow-from"
            value={allowFrom}
            onChange={(event) => setAllowFrom(event.target.value)}
            placeholder="@username, 123456789"
            className="wizard-input telegram-allow-input"
            rows={3}
          />
          <p className="wizard-hint">
            Supports <code>@username</code> or numeric ID input; final saved values are numeric IDs.
          </p>
        </div>

        {invalidEntries.length > 0 && (
          <p className="error-text">
            Invalid entries: {invalidEntries.join(", ")}. Use @username or numeric ID.
          </p>
        )}

        {pendingUsernames.length > 0 ? (
          <div className="telegram-convert-panel">
            <p className="telegram-convert-title">Convert usernames to Telegram User IDs</p>
            <p className="wizard-hint">
              Pending: <code>{pendingUsernames.join(", ")}</code>
            </p>
            <p className="wizard-hint">
              Click start, then ask those users to send a fresh private message to your bot within {CAPTURE_ID_WAIT_SECONDS} seconds.
            </p>
            <button
              className="wizard-button secondary"
              onClick={handleCaptureUserId}
              disabled={busy || captureBusy || !botToken.trim()}
            >
              {captureBusy ? `Waiting... ${captureCountdown}s` : `Start ${CAPTURE_ID_WAIT_SECONDS}s Auto Convert`}
            </button>
            {captureStatus && <p className="wizard-hint">{captureStatus}</p>}
          </div>
        ) : (
          <p className="wizard-hint telegram-ready-hint">
            {allowFromEntries.length > 0
              ? "All entries are numeric Telegram User IDs and ready to save."
              : "Add at least one allowed Telegram user."}
          </p>
        )}

        <button
          className="wizard-button primary"
          onClick={handleBind}
          disabled={busy || captureBusy || !canSubmit}
        >
          {busy
            ? "Verifying Telegram..."
            : pendingUsernames.length > 0
              ? "Convert usernames to IDs first"
              : invalidEntries.length > 0
                ? "Fix invalid users first"
                : "Save Telegram Binding"}
        </button>

        {botUsername && <p className="wizard-hint">Verified bot: {botUsername}</p>}
      </div>

      {status && <p className="success-text">{status}</p>}
      {error && <p className="error-text">Error: {error}</p>}
    </div>
  );
}
