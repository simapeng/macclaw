import { contextBridge, ipcRenderer } from "electron";
import type { GatewayStatus, SimpleClawApi } from "../shared/ipc";

const api: SimpleClawApi = {
  gateway: {
    start: () => ipcRenderer.invoke("gateway:start"),
    stop: () => ipcRenderer.invoke("gateway:stop"),
    status: () => ipcRenderer.invoke("gateway:status"),
    logs: () => ipcRenderer.invoke("gateway:logs"),
    clearLogs: () => ipcRenderer.invoke("gateway:clearLogs")
  },
  auth: {
    claudeStart: () => ipcRenderer.invoke("auth:claude:start"),
    claudeSubmitToken: (token) => ipcRenderer.invoke("auth:claude:submit", token),
    codexStart: () => ipcRenderer.invoke("auth:codex:start"),
    geminiStart: () => ipcRenderer.invoke("auth:gemini:start"),
    codexSubmit: (input) => ipcRenderer.invoke("auth:codex:submit", input)
  },
  whatsapp: {
    loginStart: (options) => ipcRenderer.invoke("whatsapp:login:start", options),
    loginWait: () => ipcRenderer.invoke("whatsapp:login:wait"),
    logout: () => ipcRenderer.invoke("whatsapp:logout"),
    setAllowlist: (numbers) => ipcRenderer.invoke("whatsapp:allowlist", numbers),
    debugLogs: () => ipcRenderer.invoke("whatsapp:debug:logs"),
    clearDebugLogs: () => ipcRenderer.invoke("whatsapp:debug:clear")
  },
  telegram: {
    bindLogin: (request) => ipcRenderer.invoke("telegram:bind:login", request)
  },
  sessions: {
    listRecent: () => ipcRenderer.invoke("sessions:recent")
  },
  config: {
    get: () => ipcRenderer.invoke("config:get")
  },
  openExternal: (url: string) => ipcRenderer.invoke("shell:openExternal", url),
  onGatewayLog: (handler) => {
    const listener = (_event: Electron.IpcRendererEvent, line: string) => handler(line);
    ipcRenderer.on("gateway:log", listener);
    return () => ipcRenderer.removeListener("gateway:log", listener);
  },
  onGatewayStatus: (handler) => {
    const listener = (_event: Electron.IpcRendererEvent, status: GatewayStatus) => handler(status);
    ipcRenderer.on("gateway:status", listener);
    return () => ipcRenderer.removeListener("gateway:status", listener);
  },
  onWhatsAppDebugLog: (handler) => {
    const listener = (_event: Electron.IpcRendererEvent, line: string) => handler(line);
    ipcRenderer.on("whatsapp:debug", listener);
    return () => ipcRenderer.removeListener("whatsapp:debug", listener);
  }
};

contextBridge.exposeInMainWorld("simpleclaw", api);
