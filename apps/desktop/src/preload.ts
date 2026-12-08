// Adapted from pingdotgg/t3code@2306a1f2 apps/desktop/src/preload.ts
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
  DESKTOP_FLUSH,
  DESKTOP_FLUSHED,
  DESKTOP_FOCUS_WINDOW,
  DESKTOP_OPEN_EXTERNAL,
  DESKTOP_OPEN_ROUTE,
  DESKTOP_ROUTES_READY,
  DESKTOP_SERVER_INFO,
  DESKTOP_SET_BADGE,
  type DesktopBridge,
} from "@localboard/contracts/desktop-bridge";

const desktopBridge: DesktopBridge = {
  serverInfo: () => ipcRenderer.invoke(DESKTOP_SERVER_INFO),
  setBadgeCount: (count) => ipcRenderer.invoke(DESKTOP_SET_BADGE, count),
  openExternal: (url) => ipcRenderer.invoke(DESKTOP_OPEN_EXTERNAL, url),
  focusWindow: () => ipcRenderer.invoke(DESKTOP_FOCUS_WINDOW),
  onOpenRoute(listener) {
    const handle = (_event: IpcRendererEvent, path: unknown) => {
      if (typeof path === "string") listener(path);
    };
    ipcRenderer.on(DESKTOP_OPEN_ROUTE, handle);
    void ipcRenderer.invoke(DESKTOP_ROUTES_READY);
    return () => void ipcRenderer.off(DESKTOP_OPEN_ROUTE, handle);
  },
  onFlush(listener) {
    const handle = (_event: IpcRendererEvent, id: unknown) => {
      void listener().catch(() => {}).finally(() => void ipcRenderer.invoke(DESKTOP_FLUSHED, id));
    };
    ipcRenderer.on(DESKTOP_FLUSH, handle);
    return () => void ipcRenderer.off(DESKTOP_FLUSH, handle);
  },
};
contextBridge.exposeInMainWorld("desktopBridge", desktopBridge);
