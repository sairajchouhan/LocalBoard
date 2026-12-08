/** The Electron shell's named operations (apps/desktop/src/preload.ts); undefined in a browser tab. */
import type { DesktopBridge } from "@localboard/contracts/desktop-bridge";

export const desktopBridge: DesktopBridge | undefined =
  typeof window === "undefined" ? undefined : (window as Window & { desktopBridge?: DesktopBridge }).desktopBridge;
