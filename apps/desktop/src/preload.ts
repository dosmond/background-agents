import { contextBridge, ipcRenderer } from "electron";

/**
 * The only bridge pages get. The bundled setup screens use `connect` and `localHost`; the main
 * process refuses both from any other page. The deployment's web app may ask only whether this
 * computer can run its sessions, to offer that choice when starting one.
 */
contextBridge.exposeInMainWorld("desktop", {
  platform: process.platform,
  connect: (server: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("desktop:connect", server),
  localSessions: (): Promise<{ available: boolean }> =>
    ipcRenderer.invoke("desktop:local-sessions"),
  localHost: {
    state: () => ipcRenderer.invoke("local-host:state"),
    update: (patch: { token?: string; enabled?: boolean }) =>
      ipcRenderer.invoke("local-host:update", patch),
    openTokenSettings: () => ipcRenderer.invoke("local-host:open-token-settings"),
  },
});
