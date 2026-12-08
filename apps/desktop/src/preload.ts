import { contextBridge, ipcRenderer } from "electron";

/**
 * The only bridge the page gets: the setup screen uses `connect`. The deployment's web app never
 * calls it, and it reaches nothing else in the main process.
 */
contextBridge.exposeInMainWorld("desktop", {
  platform: process.platform,
  connect: (server: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("desktop:connect", server),
});
