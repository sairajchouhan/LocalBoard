import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../../components/button";
import { Icon } from "../../components/icons";
import { Select } from "../../components/select";
import { Switch } from "../../components/switch";
import { Text } from "../../components/text";
import { fetchApi } from "../../lib/profile";
import { useThemePreference } from "../../lib/theme";
import { automationsKey, homeViewKey, sendCommentKey } from "../../state/browser-preferences";
import { refetchProperties } from "../../state/server-data";
import { useStoredState } from "../../state/stored-state";
import {
  AUTO_ASSIGN_DEFAULTS,
  AUTO_ASSIGN_LABELS,
  parseAutoAssign,
  type AutoAssignPreferences,
} from "@localboard/shared/auto-assign";
import {
  DEFAULT_HOME_VIEW,
  HOME_VIEW_LABEL,
  HOME_VIEW_OPTIONS,
  parseHomeView,
  type DefaultHomeView,
} from "@localboard/shared/home-view";
import { THEME_LABEL, THEME_OPTIONS, type ThemePreference } from "@localboard/shared/theme";
import {
  parseSendCommentOn,
  SEND_COMMENT_ON_DEFAULT,
  SEND_COMMENT_ON_LABEL,
  SEND_COMMENT_ON_OPTIONS,
  type SendCommentOn,
} from "@localboard/shared/send-comment";
import { ui } from "./app-navigation";
import "./preferences.css";

export type SettingsSection = "preferences" | "connection";

let pendingSection: SettingsSection = "preferences";

/** Opens the full-page Settings view directly to a specific section (e.g. from the 401 footer banner). */
export function openSettings(section: SettingsSection = "preferences") {
  pendingSection = section;
  ui.send({ type: "overlay.open", overlay: "preferences" });
}

function SettingsCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <Text as="h3" variant="regularPlus" className="settings-section-title">
        {title}
      </Text>
      <div className="settings-card">{children}</div>
    </section>
  );
}

/** One boolean preference row inside a Linear Settings card. */
function PreferenceSwitch({
  name,
  description,
  checked,
  onChange,
}: {
  name: string;
  description: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <Switch
      aria-label={name}
      isSelected={checked}
      onChange={onChange}
      className="settings-row cursor-default"
    >
      <span className="flex min-w-0 flex-col gap-[3px]">
        <Text variant="smallPlus">{name}</Text>
        <Text variant="mini" color="muted">
          {description}
        </Text>
      </span>
      <Switch.Indicator />
    </Switch>
  );
}

/** One choice preference row inside a Linear Settings card. */
function PreferenceSelect<T extends string>({
  name,
  description,
  value,
  options,
  onChange,
}: {
  name: string;
  description: string;
  value: T;
  options: readonly { value: T; name: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="settings-row">
      <span className="flex min-w-0 flex-col gap-[3px]">
        <Text variant="smallPlus">{name}</Text>
        <Text variant="mini" color="muted">
          {description}
        </Text>
      </span>
      <Select
        label={name}
        value={value}
        align="end"
        onValueChange={(next) => {
          const option = options.find((option) => option.value === next);
          if (option) onChange(option.value);
        }}
        className="shrink-0"
      >
        {options.map((option) => (
          <Select.Option key={option.value} value={option.value}>
            {option.name}
          </Select.Option>
        ))}
      </Select>
    </div>
  );
}

const PREFERENCE_IDS = Object.keys(AUTO_ASSIGN_LABELS) as (keyof AutoAssignPreferences)[];

type AuthTokenInfo = {
  site: string;
  email: string;
  tokenUpdatedAt?: string;
  tokenPage: string;
  /** Set when this profile's credential was imported from an older build's Keychain item or credentials.env. */
  migration?: { source: "keychain" | "file"; importedAt: string; cleanup?: { status: "removed" | "kept"; at: string } } | null;
};

/** The old copy an import left in place for rollback, and the explicit action that removes it. */
function PreviousCredentialCard({ migration }: { migration: NonNullable<AuthTokenInfo["migration"]> }) {
  const [removing, setRemoving] = useState(false);
  const [result, setResult] = useState<{ status: string; detail: string } | null>(
    migration.cleanup?.status === "removed" ? { status: "removed", detail: "" } : null,
  );
  const keychain = migration.source === "keychain";
  const removed = result?.status === "removed";
  const remove = async () => {
    setRemoving(true);
    try {
      const res = await fetchApi("/api/auth/token/legacy", { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { status?: string; detail?: string; error?: string };
      setResult(res.ok && data.status
        ? { status: data.status, detail: data.detail ?? "" }
        : { status: "kept", detail: data.error ?? "Could not remove the old copy." });
    } catch {
      setResult({ status: "kept", detail: "Could not reach the local server." });
    } finally {
      setRemoving(false);
    }
  };
  return (
    <SettingsCard title="Previous credential">
      <div className="settings-row">
        <span className="flex min-w-0 flex-col gap-[3px]">
          <Text variant="smallPlus">{keychain ? "Old Keychain item" : "Old credentials.env"}</Text>
          <Text variant="mini" color="muted">
            {removed
              ? "Removed. LocalBoard uses only its private file."
              : "Kept after import so you can roll back. LocalBoard no longer reads it."}
          </Text>
          {result && !removed && result.detail && (
            <Text as="p" role="status" variant="mini" color="muted">
              {result.detail}
            </Text>
          )}
        </span>
        {!removed && (
          <Button size="small" variant="secondary" disabled={removing} onClick={() => void remove()}>
            {removing ? "Removing…" : "Remove"}
          </Button>
        )}
      </div>
    </SettingsCard>
  );
}

function formatTokenAge(iso?: string): string | null {
  if (!iso) return null;
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const days = Math.floor(ms / 86_400_000);
  if (days === 0) return "Updated today";
  if (days === 1) return "Updated 1 day ago";
  return `Updated ${days} days ago`;
}

function JiraConnectionPage({ info, onUpdated }: { info: AuthTokenInfo | null; onUpdated: (at?: string) => void }) {
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");

  if (!info) {
    return (
      <div className="settings-sections">
        <div>
          <h1 className="settings-title">Jira connection</h1>
          <Text as="p" variant="small" color="muted" className="mt-1">
            Jira API token management is not available in this environment.
          </Text>
        </div>
      </div>
    );
  }

  const host = (() => {
    try {
      return new URL(info.site).host;
    } catch {
      return info.site;
    }
  })();
  const age = formatTokenAge(info.tokenUpdatedAt);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) {
      setError("Paste your new Jira API token.");
      return;
    }
    setSaving(true);
    setError("");
    setSavedMessage("");
    try {
      const res = await fetchApi("/api/auth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        tokenUpdatedAt?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Could not verify the Jira API token.");
        return;
      }
      setToken("");
      onUpdated(data.tokenUpdatedAt);
      setSavedMessage("API token updated. Sync resumed.");
      void refetchProperties();
    } catch {
      setError("Could not reach the local server.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-sections">
      <div>
        <h1 className="settings-title">Jira connection</h1>
        <Text as="p" variant="small" color="muted" className="mt-1">
          Manage your connected Jira Cloud workspace and rotate expired API tokens without restarting.
        </Text>
      </div>

      <SettingsCard title="Connected account">
        <div className="settings-row">
          <span className="flex min-w-0 flex-col gap-[3px]">
            <Text variant="smallPlus">Jira site</Text>
            <Text variant="mini" color="muted">
              {host}
            </Text>
          </span>
          <a
            href={info.site}
            target="_blank"
            rel="noreferrer"
            className="settings-link shrink-0"
          >
            Open Jira ↗
          </a>
        </div>
        <div className="settings-row">
          <span className="flex min-w-0 flex-col gap-[3px]">
            <Text variant="smallPlus">Account email</Text>
            <Text variant="mini" color="muted">
              {info.email}
            </Text>
          </span>
          {age && (
            <Text variant="mini" color="muted">
              {age}
            </Text>
          )}
        </div>
      </SettingsCard>

      <SettingsCard title="API token">
        <div className="flex flex-col gap-3 px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <Text variant="mini" color="muted">
              Paste a new Atlassian API token to reconnect your Jira account.
            </Text>
            <a
              href={info.tokenPage}
              target="_blank"
              rel="noreferrer"
              className="settings-link shrink-0"
            >
              Create new token ↗
            </a>
          </div>
          <form onSubmit={(e) => void onSubmit(e)} className="flex items-center gap-2">
            <input
              type="password"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                if (error) setError("");
                if (savedMessage) setSavedMessage("");
              }}
              placeholder="Paste new Jira API token"
              aria-label="New Jira API token"
              autoComplete="off"
              className="h-8 min-w-0 flex-1 rounded-md border border-line-2 bg-panel px-2.5 text-[13px] text-fg placeholder:text-fg-3 focus:border-accent focus:outline-none"
            />
            <Button type="submit" size="small" disabled={saving || !token.trim()}>
              {saving ? "Verifying…" : "Update token"}
            </Button>
          </form>
          {error && (
            <Text as="p" role="alert" variant="mini" className="text-red-500">
              {error}
            </Text>
          )}
          {savedMessage && (
            <Text as="p" role="status" variant="mini" className="text-emerald-500">
              {savedMessage}
            </Text>
          )}
        </div>
      </SettingsCard>

      {info.migration && <PreviousCredentialCard migration={info.migration} />}
    </div>
  );
}

/**
 * Full-page Linear-style Settings shell (⌘K "Preferences", G then S), with left navigation rail,
 * "Back to app" escape hatch, and grouped Settings cards for Preferences and Jira connection.
 */
export function Preferences() {
  const [section, setSection] = useState<SettingsSection>(() => pendingSection);
  useEffect(() => {
    pendingSection = "preferences";
  }, []);
  const [authInfo, setAuthInfo] = useState<AuthTokenInfo | null>(null);
  const [homeView, setHomeView] = useStoredState<DefaultHomeView>(
    homeViewKey(),
    parseHomeView,
    DEFAULT_HOME_VIEW,
    "Could not save preferences in this browser",
  );
  const [sendCommentOn, setSendCommentOn] = useStoredState<SendCommentOn>(
    sendCommentKey(),
    parseSendCommentOn,
    SEND_COMMENT_ON_DEFAULT,
    "Could not save preferences in this browser",
  );
  const [theme, setTheme] = useThemePreference();
  const [prefs, setPrefs] = useStoredState(
    automationsKey(),
    parseAutoAssign,
    AUTO_ASSIGN_DEFAULTS,
    "Could not save preferences in this browser",
  );

  const close = () => ui.send({ type: "overlay.close" });

  useEffect(() => {
    let active = true;
    void fetchApi("/api/auth/token")
      .then((res) => (res.ok ? (res.json() as Promise<AuthTokenInfo>) : null))
      .then((data) => {
        if (active && data?.site && data?.email) setAuthInfo(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Let open popovers/selects consume Escape first.
      if (document.querySelector('[role="listbox"], [role="menu"]')) return;
      event.preventDefault();
      ui.send({ type: "overlay.close" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const navItem = (id: SettingsSection, label: string, icon: "display" | "link") => {
    const active = section === id;
    return (
      <button
        type="button"
        onClick={() => setSection(id)}
        aria-current={active ? "page" : undefined}
        className="settings-nav-item"
      >
        <span className="settings-nav-icon">
          <Icon name={icon} size={16} />
        </span>
        <span className="truncate">{label}</span>
      </button>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Preferences"
      className="settings-shell fixed inset-0 z-40 flex bg-app text-fg"
    >
      <aside className="settings-sidebar flex w-[244px] shrink-0 flex-col">
        <div className="settings-back-row">
          <button
            type="button"
            onClick={close}
            className="settings-back"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M10 3.5L5.5 8L10 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Back to app</span>
          </button>
        </div>

        <nav aria-label="Settings navigation" className="settings-nav">
          <div className="settings-nav-heading">Personal</div>
          {navItem("preferences", "Preferences", "display")}
          {navItem("connection", "Jira connection", "link")}
        </nav>
      </aside>

      <main className="settings-main min-w-0 flex-1 overflow-y-auto bg-panel">
        <div className="settings-content">
          {section === "preferences" ? (
            <div className="settings-sections">
              <div>
                <h1 className="settings-title">Preferences</h1>
              </div>

              <SettingsCard title="General">
                <PreferenceSelect
                  {...HOME_VIEW_LABEL}
                  value={homeView}
                  options={HOME_VIEW_OPTIONS}
                  onChange={setHomeView}
                />
                <PreferenceSelect
                  {...SEND_COMMENT_ON_LABEL}
                  value={sendCommentOn}
                  options={SEND_COMMENT_ON_OPTIONS}
                  onChange={setSendCommentOn}
                />
              </SettingsCard>

              <SettingsCard title="Interface and theme">
                <PreferenceSelect<ThemePreference>
                  {...THEME_LABEL}
                  value={theme}
                  options={THEME_OPTIONS}
                  onChange={setTheme}
                />
              </SettingsCard>

              <SettingsCard title="Automations and workflows">
                {PREFERENCE_IDS.map((id) => (
                  <PreferenceSwitch
                    key={id}
                    {...AUTO_ASSIGN_LABELS[id]}
                    checked={prefs[id]}
                    onChange={() => setPrefs({ ...prefs, [id]: !prefs[id] })}
                  />
                ))}
              </SettingsCard>

            </div>
          ) : (
            <JiraConnectionPage
              info={authInfo}
              onUpdated={(at) =>
                setAuthInfo((prev) => (prev ? { ...prev, tokenUpdatedAt: at ?? prev.tokenUpdatedAt } : prev))
              }
            />
          )}
        </div>
      </main>
    </div>
  );
}
