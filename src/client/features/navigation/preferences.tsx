import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/client/components/button";
import { Dialog } from "@/client/components/dialog";
import { Select } from "@/client/components/select";
import { Switch } from "@/client/components/switch";
import { Text } from "@/client/components/text";
import { fetchApi } from "@/client/lib/profile";
import { useThemePreference } from "@/client/lib/theme";
import { automationsKey, homeViewKey, sendCommentKey } from "@/client/state/browser-preferences";
import { refetchProperties } from "@/client/state/server-data";
import { useStoredState } from "@/client/state/stored-state";
import {
  AUTO_ASSIGN_DEFAULTS,
  AUTO_ASSIGN_LABELS,
  parseAutoAssign,
  type AutoAssignPreferences,
} from "@/shared/auto-assign";
import {
  DEFAULT_HOME_VIEW,
  HOME_VIEW_LABEL,
  HOME_VIEW_OPTIONS,
  parseHomeView,
  type DefaultHomeView,
} from "@/shared/home-view";
import { THEME_LABEL, THEME_OPTIONS, type ThemePreference } from "@/shared/theme";
import {
  parseSendCommentOn,
  SEND_COMMENT_ON_DEFAULT,
  SEND_COMMENT_ON_LABEL,
  SEND_COMMENT_ON_OPTIONS,
  type SendCommentOn,
} from "@/shared/send-comment";
import { ui } from "./app-navigation";

/** One boolean preference: its name and description beside a Switch; the whole row toggles it. */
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
    <Switch aria-label={name} isSelected={checked} onChange={onChange} className="flex cursor-default items-center justify-between gap-4 py-2">
      <span className="flex min-w-0 flex-col gap-0.5">
        <Text variant="smallPlus">{name}</Text>
        <Text variant="mini" color="muted">
          {description}
        </Text>
      </span>
      <Switch.Indicator />
    </Switch>
  );
}

/** One choice preference: its name and description beside a Select. */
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
    <div className="flex items-center justify-between gap-4 py-2">
      <span className="flex min-w-0 flex-col gap-0.5">
        <Text variant="smallPlus">{name}</Text>
        <Text variant="mini" color="muted">
          {description}
        </Text>
      </span>
      <Select
        label={name}
        value={value}
        align="end"
        onValueChange={(next) => onChange(next as T)}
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
};

function formatTokenAge(iso?: string): string | null {
  if (!iso) return null;
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const days = Math.floor(ms / 86_400_000);
  if (days === 0) return "Updated today";
  if (days === 1) return "Updated 1 day ago";
  return `Updated ${days} days ago`;
}

function JiraTokenSection() {
  const [info, setInfo] = useState<AuthTokenInfo | null>(null);
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");

  useEffect(() => {
    let active = true;
    void fetchApi("/api/auth/token")
      .then((res) => (res.ok ? (res.json() as Promise<AuthTokenInfo>) : null))
      .then((data) => {
        if (active && data?.site && data?.email) setInfo(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!info) return null;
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
      setInfo((prev) => (prev ? { ...prev, tokenUpdatedAt: data.tokenUpdatedAt ?? prev.tokenUpdatedAt } : prev));
      setSavedMessage("API token updated. Sync resumed.");
      void refetchProperties();
    } catch {
      setError("Could not reach the local server.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-2 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-2">
        <Text as="h3" variant="smallPlus" color="muted">
          Jira connection
        </Text>
        <a
          href={info.tokenPage}
          target="_blank"
          rel="noreferrer"
          className="text-[12px] text-accent hover:underline"
        >
          Create new token ↗
        </a>
      </div>
      <Text variant="mini" color="muted">
        {host} · {info.email}
        {age ? ` · ${age}` : ""}
      </Text>
      <form onSubmit={(e) => void onSubmit(e)} className="mt-1 flex items-center gap-2">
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
          className="h-8 min-w-0 flex-1 rounded-md border border-line bg-bg px-2.5 text-[13px] text-fg placeholder:text-fg-3 focus:border-accent focus:outline-none"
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
    </section>
  );
}

/**
 * Linear's Preferences (⌘K "Preferences", G then S: `showPreferencesModal` in startup-root.CnUSfl4j.js), covering
 * General (`X3.general`), Interface and theme (`X3.interfaceAndTheme`), and Automations and workflows
 * (`X3.automationsAndWorkflows`).
 */
export function Preferences() {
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
  return (
    <Dialog label="Preferences" close={close} width={560}>
      <Dialog.Header className="p-6">
        <Dialog.Title>Preferences</Dialog.Title>
        <Dialog.Close />
      </Dialog.Header>
      <Dialog.Body className="flex flex-col gap-5 px-6 pt-0 pb-6">
        <section className="flex flex-col">
          <Text as="h3" variant="smallPlus" color="muted" className="mb-1">
            General
          </Text>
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
        </section>
        <section className="flex flex-col">
          <Text as="h3" variant="smallPlus" color="muted" className="mb-1">
            Interface and theme
          </Text>
          <PreferenceSelect<ThemePreference>
            {...THEME_LABEL}
            value={theme}
            options={THEME_OPTIONS}
            onChange={setTheme}
          />
        </section>
        <section className="flex flex-col">
          <Text as="h3" variant="smallPlus" color="muted" className="mb-1">
            Automations and workflows
          </Text>
          {PREFERENCE_IDS.map((id) => (
            <PreferenceSwitch
              key={id}
              {...AUTO_ASSIGN_LABELS[id]}
              checked={prefs[id]}
              onChange={() => setPrefs({ ...prefs, [id]: !prefs[id] })}
            />
          ))}
        </section>
        <JiraTokenSection />
      </Dialog.Body>
    </Dialog>
  );
}
