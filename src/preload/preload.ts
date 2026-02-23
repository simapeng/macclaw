import { contextBridge, ipcRenderer } from "electron";
import type { BrowserControlStatus, ChatMessage, GatewayStatus, MacClawProState, SimpleClawApi } from "../shared/ipc";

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
    antigravityStart: () => ipcRenderer.invoke("auth:antigravity:start"),
    codexSubmit: (input) => ipcRenderer.invoke("auth:codex:submit", input),
    listModelApiKeyProviders: () => ipcRenderer.invoke("auth:modelApiKey:providers"),
    setModelApiKey: (request) => ipcRenderer.invoke("auth:modelApiKey:set", request),
  },
  whatsapp: {
    logout: () => ipcRenderer.invoke("whatsapp:logout"),
    setAllowlist: (numbers) => ipcRenderer.invoke("whatsapp:allowlist", numbers),
    debugLogs: () => ipcRenderer.invoke("whatsapp:debug:logs"),
    clearDebugLogs: () => ipcRenderer.invoke("whatsapp:debug:clear")
  },
  telegram: {
    bindLogin: (request) => ipcRenderer.invoke("telegram:bind:login", request),
    captureUserId: (request) => ipcRenderer.invoke("telegram:capture-id", request),
    addAllowlistUser: (user) => ipcRenderer.invoke("telegram:allowlist:add", user),
    removeAllowlistUser: (user) => ipcRenderer.invoke("telegram:allowlist:remove", user)
  },
  sessions: {
    listRecent: () => ipcRenderer.invoke("sessions:recent")
  },
  config: {
    get: () => ipcRenderer.invoke("config:get")
  },
  chat: {
    send: (request) => ipcRenderer.invoke("chat:send", request),
    clearHistory: () => ipcRenderer.invoke("chat:clear")
  },
  browser: {
    detect: () => ipcRenderer.invoke("browser:detect"),
    pick: () => ipcRenderer.invoke("browser:pick"),
    launch: (browserPath) => ipcRenderer.invoke("browser:launch", browserPath),
    test: () => ipcRenderer.invoke("browser:test"),
    stop: () => ipcRenderer.invoke("browser:stop"),
    status: () => ipcRenderer.invoke("browser:status")
  },
  proFeatures: {
    getConfig: () => ipcRenderer.invoke("proFeatures:getConfig"),
    setKey: (feature, apiKey) => ipcRenderer.invoke("proFeatures:setKey", feature, apiKey),
    removeKey: (feature) => ipcRenderer.invoke("proFeatures:removeKey", feature),
  },
  skills: {
    list: () => ipcRenderer.invoke("skills:list"),
    install: (slug: string) => ipcRenderer.invoke("skills:install", slug),
    installZip: () => ipcRenderer.invoke("skills:installZip"),
    uninstall: (slug: string) => ipcRenderer.invoke("skills:uninstall", slug),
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
  },
  onClaudeAuthUrl: (handler) => {
    const listener = (_event: Electron.IpcRendererEvent, url: string) => handler(url);
    ipcRenderer.on("auth:claude:url", listener);
    return () => ipcRenderer.removeListener("auth:claude:url", listener);
  },
  onClaudeAuthToken: (handler) => {
    const listener = (_event: Electron.IpcRendererEvent, token: string) => handler(token);
    ipcRenderer.on("auth:claude:token", listener);
    return () => ipcRenderer.removeListener("auth:claude:token", listener);
  },
  onChatMessage: (handler) => {
    const listener = (_event: Electron.IpcRendererEvent, message: any) => handler(message);
    ipcRenderer.on("chat:message", listener);
    return () => ipcRenderer.removeListener("chat:message", listener);
  },
  onBrowserStatus: (handler) => {
    const listener = (_event: Electron.IpcRendererEvent, status: BrowserControlStatus) => handler(status);
    ipcRenderer.on("browser:status", listener);
    return () => ipcRenderer.removeListener("browser:status", listener);
  },
  macclawPro: {
    getState: () => ipcRenderer.invoke("macclawPro:getState"),
    disconnect: () => ipcRenderer.invoke("macclawPro:disconnect"),
  },
  onMacClawProStateChanged: (handler) => {
    const listener = (_event: Electron.IpcRendererEvent, state: MacClawProState) => handler(state);
    ipcRenderer.on("macclawPro:stateChanged", listener);
    return () => ipcRenderer.removeListener("macclawPro:stateChanged", listener);
  },
};

contextBridge.exposeInMainWorld("simpleclaw", api);
