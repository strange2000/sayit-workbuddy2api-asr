# SayIt × WorkBuddy2API ASR

<p align="center">
  <img src="assets/banner.svg" alt="SayIt × WorkBuddy2API ASR — local speech-to-text bridge for SayIt" width="100%">
</p>

<p align="center">
  <a href="README.md"><img alt="用中文阅读" src="https://img.shields.io/badge/%E4%B8%AD%E6%96%87-2f81f7?style=for-the-badge&amp;logo=googletranslate&amp;logoColor=white"></a>
  <a href="README.en.md"><img alt="Read in English" src="https://img.shields.io/badge/ENGLISH-30363d?style=for-the-badge&amp;logo=googletranslate&amp;logoColor=white"></a>
</p>

<sub>English version: [README.en.md](README.en.md) — or click the button above.</sub>

<p align="center">
  <img alt="许可证 MIT" src="https://img.shields.io/badge/license-MIT-3fb950?style=flat-square">
  <img alt="SayIt Provider Plugin API v5" src="https://img.shields.io/badge/SayIt-API%20v5-2f81f7?style=flat-square">
  <img alt="仅依赖本机 Node 运行时" src="https://img.shields.io/badge/dependencies-0-2f81f7?style=flat-square">
  <img alt="平台 Windows" src="https://img.shields.io/badge/platform-Windows-8b949e?style=flat-square">
  <img alt="版本 0.1.0" src="https://img.shields.io/badge/version-0.1.0-d29922?style=flat-square">
</p>

给「说吧! / SayIt」用的 Provider Plugin（API v5），把本机 **WorkBuddy2API** 的 OpenAI 兼容语音识别接口 `/v1/audio/transcriptions` 接成 SayIt 的实时听写模型。

## 📖 它做什么

- SayIt 把麦克风 PCM 音频按约 **20 秒**一段送给插件；插件给每段补标准 44 字节 RIFF/WAVE 头，封装成 multipart `file=audio.wav` POST 给本机网关。
- 每段返回 `{"text": "..."}` 后作为一条 `final` 事件发回 SayIt；末尾不足 20 秒的音频在 `realtimeFinish()` 时刷出。
- 不声明中间结果、时间戳、热词表，因为上游都不提供。

## ❓ 关于「用的哪个模型」——先读这段

**`workbuddy-live` 不是模型名，只是本插件在 SayIt 里注册的一个占位模型 ID / 显示名。**

- WorkBuddy2API 的 ASR 实际调用官方固定端点 `POST /agenttool/v1/asr`（multipart 字段 `audio`），请求中**不带 model 参数**，返回体只有 `code` / `msg` / `text`。官方并未公开这个 ASR 的具体模型名，不能从 TTS 固定 `hunyuan-tts-2.5` 反推。
- 客户端传给网关的 `model` 字段只用于判断取号域 `cn` / `global`，**不影响识别模型**。
- 因此在 SayIt 里能选的是「服务」级（例如 `deepseek-asr` vs 本插件），不是 WorkBuddy2API 内部的具体 ASR 型号。这个插件不伪装成可选多模型。

## ✅ 前置条件

1. 本机运行 WorkBuddy2API，地址 `http://127.0.0.1:7863`，且面板中已打开 **语音识别 `/v1/audio/transcriptions`（ASR）**，即 `features.asr_enabled = true`（默认 `false`，关闭时接口返回 403 `asr_disabled`）。
2. 面板「配置」中取得 `api_key`；网关对 ASR 音频有 **3 MB 硬上限**，且要求带容器头（WAV/WebM 等），裸 PCM 会回 502 / code `15053`。
3. SayIt 2.2.12（Provider Plugin API v5）。

## 🚀 安装

1. 直接用 `dist/workbuddy-asr-0.1.0.sayit` 安装，或把 `source/` 目录按 SayIt 插件规范打包 / 安装。
2. 在 SayIt 的插件配置中填入 WorkBuddy2API 的 API Key（以密文存放在 SayIt 的 vault，本仓库不含密钥）。
3. 「设置 → 用途 → 语音输入识别模型」选择 **WorkBuddy2API 听写**。

## 🗂️ 目录结构

- `source/manifest.json`：声明 provider `workbuddy-asr`、模型 `workbuddy-live`、权限 `localNetwork`。
- `source/connector/index.js`：桥接实现（WAV 封装、20 秒分段、顺序上传、错误透传）。
- `tests/plugin.test.mjs`：单元契约测试（WAV/multipart 格式、分段、错误、凭证、取消）。
- `tests/live-gateway-check.mjs`：可选只读联机探针，从本机已安装网关的配置读取 API Key 做一次最小请求；不打印密钥或音频内容。
- `dist/workbuddy-asr-0.1.0.sayit`：打包好的 SayIt 安装包。

## 🧪 开发 / 测试

```bash
node tests/plugin.test.mjs
```

`dist/*.sayit` 是用本地开发签名密钥打的本地包；若公开分发，请换成自己的签名密钥并重新生成 `manifest.json` 的 `integrity` 与 `signature`。

## 🧭 已知限制与排障

| 🩺 症状 | 🔍 判据 | 🛠️ 最小修法 | 📄 案例 |
|---|---|---|---|
| 听写报 `HTTP 403` / `asr_disabled` | 网关面板 `features.asr_enabled` 为 `false` | 打开 WorkBuddy2API 的语音识别开关 | 默认关闭，插件会透传可操作的服务器错误 |
| 录音只有前半段 | 长语音中途停顿 > 5 秒，或系统默认输入是虚拟声卡 | 缩短停顿；在 Windows 声音设置中把输入切回实体麦克风 | SayIt 的 `dictationSilenceDisconnectEnabled` 会提前结束录音；VB-CABLE 等虚拟声卡无播放时等于静音 |
| 返回 `3 MB` 超限 / `15053` | 超过网关 3 MiB 音频上限，或音频缺少容器头 | 使用本插件的 WAV 封装与 20 秒分段；不要直接发送裸 PCM | 本插件 20 秒 16 kHz 单声道约 0.64 MB，远低于上限 |

- 网关 `/v1/audio/transcriptions` 是一次性 multipart 接口，并非真正流式协议；本插件用「分段上传 + 多段 final」模拟实时听写，因此不是低延迟逐字出字。

## 📄 许可

MIT，见 [LICENSE](LICENSE)。
