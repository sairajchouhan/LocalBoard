import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ActionMenu, type ActionEntry } from "@/client/components/action-menu";
import { Button } from "@/client/components/button";
import { Dialog, DIALOG } from "@/client/components/dialog";
import { TextInput } from "@/client/components/field";
import { ExpandChevrons } from "@/client/components/icons";
import { defaultProfileId, isProfileId, profileId, profilePath } from "@/client/lib/profile";

type Profile = { id: string; label: string };
type ProfileDirectory = { profiles: Profile[]; addProfileUrl?: string };
const directoryUrl = "/api/profiles";
const currentId = profileId ?? defaultProfileId;

function isProfile(value: unknown): value is Profile {
  return typeof value === "object" && value !== null &&
    "id" in value && isProfileId(value.id) && "label" in value && typeof value.label === "string";
}

async function loadProfiles(signal: AbortSignal): Promise<ProfileDirectory | undefined> {
  const response = await fetch(directoryUrl, { signal });
  if (!response.ok) return;
  const data: unknown = await response.json();
  if (typeof data !== "object" || data === null || !("profiles" in data) ||
      !Array.isArray(data.profiles)) return;
  const profiles = data.profiles.filter(isProfile);
  const addProfileUrl = "addProfileUrl" in data && typeof data.addProfileUrl === "string" &&
    URL.canParse(data.addProfileUrl, location.origin)
    ? new URL(data.addProfileUrl, location.origin)
    : undefined;
  return {
    profiles,
    addProfileUrl: addProfileUrl?.origin === location.origin &&
      addProfileUrl.protocol === location.protocol ? addProfileUrl.href : undefined,
  };
}

function reloadRestoredPage(event: PageTransitionEvent) {
  if (event.persisted) location.reload();
}

function switchTo(url: string) {
  window.addEventListener("pageshow", reloadRestoredPage, { once: true });
  location.assign(url);
}

export function ProfileSwitcher({ mark, className }: { mark?: ReactNode; className?: string }) {
  const [directory, setDirectory] = useState<ProfileDirectory>();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    void loadProfiles(request.signal).then(
      (profiles) => { if (!request.signal.aborted) setDirectory(profiles); },
      () => {},
    );
    return () => request.abort();
  }, []);

  if (!profileId && !directory)
    return mark ? <div className={className}>{mark} Localboard</div> : null;

  const label = directory?.profiles.find((profile) => profile.id === currentId)?.label ?? profileId;
  const entries: ActionEntry[] = directory ? [
    ...directory.profiles.map((profile) => ({
      name: profile.label,
      selected: profile.id === currentId,
      run: profile.id === currentId ? undefined : () => switchTo(profilePath(profile.id)),
    })),
    {
      name: "Add profile…",
      icon: "plus",
      divider: directory.profiles.length > 0,
      run: () => directory.addProfileUrl ? switchTo(directory.addProfileUrl) : setAdding(true),
    },
  ] : [{ name: "Could not load profiles", disabledReason: "The profile list is unavailable." }];

  return (
    <div className="contents" onClick={(event) => event.stopPropagation()}>
      <Button
        type="button"
        variant="borderless"
        aria-label="Switch profile"
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        className={className}
        onClick={(event) => {
          if (!anchor && !directory) void loadProfiles(new AbortController().signal).then(setDirectory, () => {});
          setAnchor(anchor ? null : event.currentTarget);
        }}
      >
        {mark}
        <span className="min-w-0 truncate">{label ?? "Profiles"}</span>
        <ExpandChevrons expanded={!!anchor} size={14} />
      </Button>
      {anchor && <ActionMenu label="Profiles" anchor={anchor} entries={entries} close={() => setAnchor(null)} />}
      {adding && <AddProfile close={() => setAdding(false)} />}
    </div>
  );
}

function AddProfile({ close }: { close: () => void }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    setFailure("");
    try {
      const response = await fetch(directoryUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });
      const data: unknown = await response.json();
      if (typeof data !== "object" || data === null) throw new Error("Could not add profile.");
      if (!response.ok || !("id" in data) || !isProfileId(data.id))
        throw new Error("error" in data && typeof data.error === "string" ? data.error : "Could not add profile.");
      switchTo(profilePath(data.id));
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not add profile.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog label="Add profile" width={DIALOG.CONFIRM_WIDTH} close={saving ? () => {} : close}>
      <form onSubmit={(event) => void submit(event)}>
        <Dialog.Header><Dialog.Title>Add profile</Dialog.Title><Dialog.Close /></Dialog.Header>
        <Dialog.Body className="flex flex-col gap-2">
          <label htmlFor="profile-name">Profile name</label>
          <TextInput id="profile-name" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          {failure && <span role="alert" className="text-red-500">{failure}</span>}
        </Dialog.Body>
        <Dialog.Footer>
          <Button type="button" variant="secondary" disabled={saving} onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={saving || !name.trim()}>{saving ? "Adding…" : "Continue"}</Button>
        </Dialog.Footer>
      </form>
    </Dialog>
  );
}
