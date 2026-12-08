// Adapted from pingdotgg/t3code@2306a1f2 apps/desktop/src/preload.ts
import { contextBridge, ipcRenderer } from "electron";
import { DESKTOP_SERVER_INFO, type DesktopBridge } from "@localboard/contracts/desktop-bridge";

const desktopBridge: DesktopBridge = {
  serverInfo: () => ipcRenderer.invoke(DESKTOP_SERVER_INFO),
};
contextBridge.exposeInMainWorld("desktopBridge", desktopBridge);
