import { useEffect, useState } from "react";
import { Toast } from "../components/toast";
import { toasts } from "../components/toast-queue";

const id = "server-update";
type Offer = { availableVersion: string; status: string; message?: string };

function UpdateOffer({ offer }: { offer: Offer }) {
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState(offer.message);
  return (
    <Toast data-toast data-update-phase={error ? "failed" : installing ? "installing" : "offer"}>
      <Toast.Title>{error ? "Update failed" : installing ? "Updating LocalBoard" : "Update available"}</Toast.Title>
      <Toast.Description>{error ?? (installing ? "Your work is saved. LocalBoard will reconnect automatically." : `LocalBoard ${offer.availableVersion} is available.`)}</Toast.Description>
      <Toast.Actions>
        <button type="button" className="ui-toast-action" disabled={installing} onClick={() => {
          setInstalling(true);
          setError(undefined);
          void fetch("/api/updates", { method: "POST" }).then(async (response) => {
            if (!response.ok) {
              const body: unknown = await response.json();
              throw new Error(body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "Could not install the update.");
            }
          }).catch((cause: unknown) => {
            setInstalling(false);
            setError(cause instanceof Error ? cause.message : "Could not install the update.");
          });
        }}>{error ? "Try again" : installing ? "Updating…" : "Update"}</button>
      </Toast.Actions>
    </Toast>
  );
}

export function useServerUpdates() {
  useEffect(() => {
    let stopped = false;
    let shown: string | undefined;
    const check = async () => {
      try {
        const response = await fetch("/api/updates", { cache: "no-store" });
        const value: unknown = response.ok ? await response.json() : undefined;
        if (stopped || !value || typeof value !== "object" || !("status" in value)) return;
        if (value.status === "idle") { toasts.dismiss(id); shown = undefined; return; }
        if (value.status !== "available" || !("availableVersion" in value) || typeof value.availableVersion !== "string") return;
        if (shown === value.availableVersion) return;
        shown = value.availableVersion;
        toasts.show(<UpdateOffer offer={{ status: "available", availableVersion: value.availableVersion }} />, { id, duration: Infinity });
      } catch {}
    };
    void check();
    const timer = setInterval(() => void check(), 10_000);
    return () => { stopped = true; clearInterval(timer); toasts.dismiss(id); };
  }, []);
}
