# OpenClaw Electron Desktop App PRD

## 1. 背景与目标

OpenClaw 目前以 CLI + Gateway 形式运行，用户在本机安装与维护门槛较高。目标是在不改变核心能力的前提下，用 Electron 打包为**桌面应用**，面向非技术用户提供极简配置、状态监控与一键使用体验。

### 目标
1. 提供可安装、可自更新的桌面应用（macOS arm64，Electron 40.1.0）。
2. App 内完成 OpenClaw Gateway 生命周期管理（启动、停止、日志）。
3. 通过 UI 完成最小化配置（Claude/Codex 登录、WhatsApp Web 连接、allowlist）。
4. 应用完全自包含，用户无需关心 Node 等技术细节。

### 非目标
1. 不重写 OpenClaw 核心逻辑。
2. 不改变现有消息处理与会话机制。
3. 不提供后台常驻或系统级服务（关闭窗口即退出）。
4. 不支持多渠道或 Gemini（V1 仅 WhatsApp Web + Claude/Codex）。

## 2. 用户画像与使用场景

### 用户画像
- 不愿手动配置 CLI 的普通用户
- 只希望下载后点开即用的非技术用户
- 使用时打开 App，关闭即结束

### 典型场景
1. 新用户：安装 App -> Claude 或 Codex 登录 -> 扫 WhatsApp QR -> 立即可用
2. 日常用户：查看运行状态、查看最近日志、快速切换模型
3. 故障用户：查看日志、重启 Gateway

## 3. 版本范围

### V1 目标
- macOS 桌面应用（单窗口，无 menubar 常驻）
- 集成 Gateway 启动/停止
- Claude setup-token 登录
- OpenAI Codex OAuth 登录
- WhatsApp Web QR 登录
- 状态与日志查看
- App 自更新

### V2 规划（非 V1 必做）
- 后台常驻与自启
- 其他渠道支持（Telegram、Slack 等）
- 插件管理中心

## 4. 功能需求

### 4.1 安装与启动
- 可从 DMG 安装（macOS arm64）
- 启动 App 即启动 Gateway
- 关闭窗口即退出 App 与 Gateway

### 4.2 配置向导（首次使用）
- 选择登录方式（Claude / Codex）
- 扫码登录 WhatsApp Web
- 设置 allowlist 手机号（可多条）
- 配置保存到 App 私有目录

> 私有目录：`OPENCLAW_STATE_DIR = app.getPath("userData")/openclaw`

#### 4.2.1 Claude setup-token 登录
- 使用 `node-pty` 在 App 内运行 `claude setup-token`
- 解析输出 URL，提供按钮打开系统浏览器
- 用户粘贴 token 后保存到 `auth-profiles.json`

#### 4.2.2 OpenAI Codex OAuth 登录
- 在 Electron 内调用内部 helper `loginOpenAICodex`
- 系统浏览器完成 OAuth 登录
- 认证结果写入 `auth-profiles.json`

#### 4.2.3 登录入口简化（2 个按钮）
- UI 首页展示 2 个入口：**Claude / Codex**
- 支持单选或多选

#### 4.2.4 终端交互策略
- V1 固定采用 `node-pty`
- 不使用外部系统终端

#### 4.2.5 WhatsApp 登录与 allowlist
- 通过 Gateway HTTP `tools/invoke` 调用 `whatsapp_login`
- 展示 QR（data URL）并轮询登录状态
- 登录成功后写入:
  - `channels.whatsapp.dmPolicy = "allowlist"`
  - `channels.whatsapp.allowFrom = [numbers]`

#### 4.2.6 模型优先级
- 若 Claude 登录成功，默认模型设置为 `anthropic/claude-opus-4-5`
- 若 Opus 不可用，降级为 `anthropic/claude-sonnet-4-5`
- 若仅 Codex 登录，默认模型设置为 `openai-codex/gpt-5.2`

### 4.3 状态页
- Gateway 状态（运行中 / 已停止 / 异常）
- WhatsApp 连接状态
- 最近一次错误提示

### 4.4 会话与消息（简版）
- 显示最近 N 条会话（只读）
- 显示 session key、更新时间

### 4.5 日志与诊断
- 读取并显示 Gateway 日志
- 提供一键重启 Gateway

### 4.6 更新
- 应用自更新（Electron auto-updater）
- Gateway 随 App 更新（不单独升级）

## 5. 交互与信息架构

### 导航结构
1. **首页（Dashboard）**：运行状态 + 快速操作
2. **登录（Auth）**：Claude / Codex 登录
3. **WhatsApp**：二维码登录 + allowlist
4. **日志（Logs）**：滚动输出

### 关键操作
- `启动` / `停止`
- `重新获取二维码`
- `更新 allowlist`

## 6. 技术方案

### 6.1 Electron 架构
- **Main Process**：启动/监控 Gateway 子进程，处理日志采集与 IPC。
- **Renderer**：UI 显示与配置修改，通过 IPC 调用 Main。

### 6.2 Gateway 管理
- 通过 Node 子进程启动 (`openclaw.mjs gateway --bind loopback --port 18789`)
- 关闭 App 时同步关闭 Gateway
- 不使用 launchd 或后台常驻

### 6.3 配置存储
- 配置与认证存储在 App 私有目录
- 通过环境变量控制路径:
  - `OPENCLAW_STATE_DIR`
  - `OPENCLAW_CONFIG_PATH`

### 6.4 认证信息存储
- OAuth/Token 写入 `<agentDir>/auth-profiles.json`
- 默认使用 agentId 为 `main`
- UI 不直接暴露明文 Token

## 7. 非功能需求

### 性能
- 启动时间 < 5 秒（不含首次安装）
- UI 操作不阻塞 Gateway

### 稳定性
- Gateway 崩溃时自动提示用户
- 支持一键重启

### 安全
- Token/Secret 不写入日志
- 配置文件权限设置为用户私有

## 8. 依赖与约束
- Electron 40.1.0（内置 Node >= 22）
- macOS arm64
- Claude CLI 二进制随 App 打包
- OpenClaw Gateway 随 App 打包

## 9. 风险与缓解

| 风险 | 缓解措施 |
|------|----------|
| node-pty 与 Electron 版本兼容问题 | 固定 Electron 40.1.0 并在 CI 构建原生模块 |
| Claude CLI 打包后可用性 | 构建期验证二进制存在与可执行 |
| OAuth 回调端口冲突 | 使用固定端口 1455，检测占用并提示 |
| WhatsApp QR 连接失败 | 提供重新生成二维码入口 |
| App 体积较大 | V1 接受，后续可优化 |

## 10. 验收标准

1. 安装后能在 UI 一键启动 Gateway
2. 可完成 Claude setup-token 或 Codex OAuth 登录
3. WhatsApp Web 扫码后可正常收发消息
4. 可以在 UI 查看日志与错误提示
5. 关闭窗口后 Gateway 退出

## 11. 里程碑（建议）

1. **Week 1**：Electron App 雏形 + Gateway 启动/停止
2. **Week 2**：Claude/Codex 登录 + WhatsApp QR 登录
3. **Week 3**：日志与配置 UI + 打包发布

## 12. 待确认问题

无
