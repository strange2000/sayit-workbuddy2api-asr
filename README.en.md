# SayIt × WorkBuddy2API ASR

<p align="center">
  <img src="assets/banner.svg" alt="SayIt × WorkBuddy2API ASR — local speech-to-text bridge for SayIt" width="100%">
</p>

<p align="center">
  <a href="README.md"><img alt="用中文阅读" src="https://img.shields.io/badge/%E4%B8%AD%E6%96%87-2f81f7?style=for-the-badge&amp;logo=googletranslate&amp;logoColor=white"></a>
  <a href="README.en.md"><img alt="Read in English" src="https://img.shields.io/badge/ENGLISH-30363d?style=for-the-badge&amp;logo=googletranslate&amp;logoColor=white"></a>
</p>

<sub>中文版：[README.md](README.md) — or click the button above.</sub>

<p align="center">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-3fb950?style=flat-square">
  <img alt="SayIt Provider Plugin API v5" src="https://img.shields.io/badge/SayIt-API%20v5-2f81f7?style=flat-square">
  <img alt="Zero runtime dependencies" src="https://img.shields.io/badge/dependencies-0-2f81f7?style=flat-square">
  <img alt="Platform Windows" src="https://img.shields.io/badge/platform-Windows-8b949e?style=flat-square">
  <img alt="Version 0.1.0" src="https://img.shields.io/badge/version-0.1.0-d29922?style=flat-square">
</p>

A Provider Plugin (API v5) for **SayIt / 说吧!**, bridging the local **WorkBuddy2API** OpenAI-compatible transcription endpoint `/v1/audio/transcriptions` into SayIt as a realtime dictation model.

## 📖 What it does

- SayIt sends microphone PCM audio in ~**20-second** chunks; the plugin prepends a standard 44-byte RIFF/WAVE header and POSTs each chunk as multipart `file=audio.wav` to the local gateway.
- Each `{"text": "..."}` response is emitted back to SayIt as a `final` event; the trailing partial chunk is flushed in `realtimeFinish()`.
- No partial results, timestamps, or vocabulary are declared, because the upstream provides none.

## ❓ Which model is used — read this first

**`workbuddy-live` is not a model name. It is only a placeholder model ID / display name registered by this plugin in SayIt.**

- WorkBuddy2API's ASR calls a fixed official endpoint `POST /agenttool/v1/asr` (multipart field `audio`) with **no `model` parameter**; the response contains only `code` / `msg` / `text`. The official ASR model name is not published, and cannot be inferred from the fixed TTS model `hunyuan-tts-2.5`.
- The client's `model` field is used only to choose the `cn` / `global` account realm in the gateway; **it does not select a recognition model**.
- What you can choose in SayIt is the *service* level (e.g. `deepseek-asr` vs this plugin), not a specific ASR model inside WorkBuddy2API. This plugin does not pretend to offer multiple selectable models.

## ✅ Prerequisites

1. WorkBuddy2API running locally at `http://127.0.0.1:7863`, with **Speech Recognition `/v1/audio/transcriptions` (ASR)** enabled in its panel: `features.asr_enabled = true` (default `false`; when off the endpoint returns 403 `asr_disabled`).
2. An `api_key` from the panel's configuration; the gateway enforces a **3 MB hard audio limit** and requires a container header (WAV/WebM, etc.) — raw PCM gets 502 / code `15053`.
3. SayIt 2.2.12 (Provider Plugin API v5).

## 🚀 Installation

1. Install `dist/workbuddy-asr-0.1.0.sayit` directly, or package/install the `source/` directory following SayIt's plugin convention.
2. Enter the WorkBuddy2API API Key in SayIt's plugin configuration (stored encrypted in SayIt's vault; this repo contains no secrets).
3. In **Settings → Purpose → Speech input recognition model**, choose **WorkBuddy2API 听写**.

## 🗂️ Repository layout

- `source/manifest.json`: declares provider `workbuddy-asr`, model `workbuddy-live`, permission `localNetwork`.
- `source/connector/index.js`: bridge implementation (WAV wrapping, 20-second chunking, sequential upload, error passthrough).
- `tests/plugin.test.mjs`: unit contract tests (WAV/multipart format, chunking, errors, credentials, cancellation).
- `tests/live-gateway-check.mjs`: optional read-only live probe that reads the API key from the locally installed gateway config to make one minimal request; never prints the key or audio content.
- `dist/workbuddy-asr-0.1.0.sayit`: packaged SayIt plugin archive.

## 🧪 Development / tests

```bash
node tests/plugin.test.mjs
```

`dist/*.sayit` is signed with a local development key; for public distribution, use your own signing key and regenerate `integrity` and `signature` in `manifest.json`.

## 🧭 Known limitations & troubleshooting

| 🩺 Symptom | 🔍 Check | 🛠️ Minimal fix | 📄 Case |
|---|---|---|---|
| Dictation reports `HTTP 403` / `asr_disabled` | Gateway `features.asr_enabled` is `false` | Enable ASR in WorkBuddy2API's panel | Off by default; the plugin surfaces the actionable server error |
| Only the first half of a long dictation appears | A pause > 5 seconds mid-utterance, or the system default input is a virtual sound card | Avoid long pauses; switch Windows' default input back to the physical microphone | SayIt's `dictationSilenceDisconnectEnabled` can end recording early; virtual cables such as VB-CABLE are silent when nothing plays |
| `3 MB` limit exceeded / `15053` | Audio exceeds the gateway's 3 MiB cap, or lacks a container header | Use this plugin's WAV wrapping and 20-second chunking; never send raw PCM | 20 seconds of 16 kHz mono PCM is ~0.64 MB, well under the cap |

- The gateway `/v1/audio/transcriptions` is a one-shot multipart endpoint, not a true streaming protocol; this plugin emulates realtime dictation with "chunked upload + multiple final events", so it is not low-latency word-by-word output.

## 📄 License

MIT — see [LICENSE](LICENSE).
