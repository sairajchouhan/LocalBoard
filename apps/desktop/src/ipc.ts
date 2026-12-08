// Adapted from pingdotgg/t3code@2306a1f2 apps/desktop/src/ipc/DesktopIpc.ts
import { isSameOrigin } from "./protocol";

type Frame = { url: string };
type Contents = { mainFrame: Frame };

/**
 * ipcMain is shared by every webContents and frame, so each operation answers only the app window's main frame while it
 * shows the app origin. A main frame moved to another page keeps the preload, so the origin check is what refuses it.
 */
export function isTrustedSender(
  event: { sender: unknown; senderFrame?: Frame | null },
  window: { webContents: Contents; isDestroyed(): boolean } | undefined,
  rendererOrigin: string | undefined,
): boolean {
  if (!window || window.isDestroyed() || !rendererOrigin) return false;
  const frame = event.senderFrame;
  return (
    event.sender === window.webContents &&
    !!frame &&
    frame === window.webContents.mainFrame &&
    isSameOrigin(frame.url, rendererOrigin)
  );
}
