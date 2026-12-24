// WorkBuddy2API 语音识别桥接插件（SayIt Provider Plugin API v5）。
// WorkBuddy2API 的 /v1/audio/transcriptions 是一次性 multipart 接口，
// 并不是流式协议。这里按约 20 秒 PCM 分段上传，每段返回后作为一个 final。
// 未声明 partial-results / timestamps / vocabulary / context，因为上游都不返回。

const ENDPOINT = "http://127.0.0.1:7863/v1/audio/transcriptions";
// WorkBuddy2API 对音频文件的硬限制为 3 MiB，包含 WAV 的 44 字节文件头。
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const WAV_HEADER_BYTES = 44;
const MAX_PCM_BYTES = MAX_AUDIO_BYTES - WAV_HEADER_BYTES;
const CHUNK_SECONDS = 20;
const BOUNDARY = "----SayItWorkBuddyASR7MA4YWxkTrZu0gW";

function ascii(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function putAscii(out, offset, text) {
  for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i) & 0xff;
  return offset + text.length;
}

function putU16(out, offset, value) {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  return offset + 2;
}

function putU32(out, offset, value) {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
  return offset + 4;
}

// 单声道、16-bit little-endian PCM，套上标准 RIFF/WAVE 容器头。
function wavFromPcm(pcm, sampleRate) {
  const out = new Uint8Array(WAV_HEADER_BYTES + pcm.length);
  let p = 0;
  p = putAscii(out, p, "RIFF");
  p = putU32(out, p, 36 + pcm.length);
  p = putAscii(out, p, "WAVE");
  p = putAscii(out, p, "fmt ");
  p = putU32(out, p, 16);
  p = putU16(out, p, 1); // PCM
  p = putU16(out, p, 1); // mono
  p = putU32(out, p, sampleRate);
  p = putU32(out, p, sampleRate * 2); // byte rate
  p = putU16(out, p, 2); // block align
  p = putU16(out, p, 16); // bits per sample
  p = putAscii(out, p, "data");
  p = putU32(out, p, pcm.length);
  out.set(pcm, p);
  return out;
}

function multipartBody(wav) {
  const before = ascii(
    "--" + BOUNDARY + "\r\n" +
    'Content-Disposition: form-data; name="file"; filename="audio.wav"\r\n' +
    "Content-Type: audio/wav\r\n\r\n",
  );
  const after = ascii("\r\n--" + BOUNDARY + "--\r\n");
  const out = new Uint8Array(before.length + wav.length + after.length);
  out.set(before, 0);
  out.set(wav, before.length);
  out.set(after, before.length + wav.length);
  return out;
}

function responseError(bodyText) {
  if (!bodyText) return "";
  try {
    const data = JSON.parse(bodyText);
    if (typeof data.error === "string") return data.error;
    if (data.error && typeof data.error.message === "string") return data.error.message;
    if (typeof data.message === "string") return data.message;
  } catch (_) {
    // Fall through to bounded plain-text response.
  }
  return String(bodyText).slice(0, 500);
}

export default function createProvider(host) {
  let apiKey = null;
  let active = null;

  async function transcribePcm(pcm, sampleRate) {
    const wav = wavFromPcm(pcm, sampleRate);
    if (wav.length > MAX_AUDIO_BYTES) {
      throw new Error("这段录音超过 WorkBuddy2API 的 3 MB 音频上限");
    }
    const body = multipartBody(wav);
    const res = await host.http.request({
      method: "POST",
      url: ENDPOINT,
      headers: {
        "Authorization": "Bearer " + apiKey,
        "Accept": "application/json",
        "Content-Type": "multipart/form-data; boundary=" + BOUNDARY,
      },
      bodyBase64: host.base64.encode(body),
    });
    if (res.status < 200 || res.status >= 300) {
      const detail = responseError(res.bodyText);
      if (res.status === 403 && /asr_disabled|语音识别未开启/.test(detail)) {
        throw new Error("WorkBuddy2API 返回 HTTP " + res.status + "：语音识别尚未开启（features.asr_enabled 当前为 false）：" + detail);
      }
      throw new Error("WorkBuddy2API 转写失败（HTTP " + res.status + "）" + (detail ? "：" + detail : ""));
    }
    let data;
    try {
      data = JSON.parse(res.bodyText);
    } catch (_) {
      throw new Error("WorkBuddy2API 的转写响应不是合法 JSON");
    }
    if (!data || typeof data.text !== "string") {
      throw new Error("WorkBuddy2API 的转写响应缺少 text 字段");
    }
    return data.text;
  }

  async function drain(session) {
    try {
      while (session.queue.length && !session.failed && active === session) {
        const pcm = session.queue.shift();
        const text = await transcribePcm(pcm, session.sampleRate);
        if (active !== session) return;
        const piece = text.trim();
        if (piece) host.emit({ type: "final", text: piece });
      }
    } catch (error) {
      if (active === session) {
        session.failed = true;
        session.queue.length = 0;
        host.emit({
          type: "error",
          code: "upstream_error",
          message: error && error.message ? error.message : String(error),
        });
      }
    } finally {
      session.draining = null;
    }
    if (active === session && !session.failed && session.queue.length) ensureDrain(session);
  }

  function ensureDrain(session) {
    if (!session.draining && !session.failed) {
      session.draining = drain(session);
    }
    return session.draining;
  }

  function enqueue(session, pcm) {
    if (pcm.length && !session.failed) {
      session.queue.push(pcm);
      ensureDrain(session);
    }
  }

  function appendAudio(session, bytes) {
    if (session.failed || active !== session) return;
    let pos = 0;
    while (pos < bytes.length) {
      const room = session.buffer.length - session.offset;
      if (room <= 0) {
        session.failed = true;
        host.emit({
          type: "error",
          code: "audio_too_large",
          message: "录音超过了插件允许的单段缓冲上限",
        });
        return;
      }
      const count = Math.min(room, bytes.length - pos);
      session.buffer.set(bytes.subarray(pos, pos + count), session.offset);
      session.offset += count;
      pos += count;
      if (session.offset >= session.chunkBytes) {
        const complete = session.buffer.slice(0, session.offset);
        session.offset = 0;
        enqueue(session, complete);
      }
    }
  }

  return {
    async initialize() {
      try {
        apiKey = await host.credentials.get("apiKey");
      } catch (_) {
        apiKey = null;
      }
      if (!apiKey) host.log("warn", "尚未配置 WorkBuddy2API API Key");
    },

    realtimeStart(request) {
      if (!apiKey) throw new Error("请先在 WorkBuddy2API 语音识别插件的配置中填写 API Key");
      const sampleRate = Number.isInteger(request.sampleRate) && request.sampleRate > 0
        ? request.sampleRate
        : 16000;
      const desired = sampleRate * 2 * CHUNK_SECONDS;
      const chunkBytes = Math.max(2, Math.min(MAX_PCM_BYTES, desired));
      const session = {
        sampleRate,
        chunkBytes,
        buffer: new Uint8Array(MAX_PCM_BYTES),
        offset: 0,
        queue: [],
        draining: null,
        failed: false,
      };
      active = session;
      host.emit({ type: "ready" });
    },

    realtimeAudio(bytes) {
      const session = active;
      if (!session) throw new Error("听写会话尚未开始");
      if (!(bytes instanceof Uint8Array)) throw new Error("收到的 PCM 音频不是 Uint8Array");
      appendAudio(session, bytes);
    },

    async realtimeFinish() {
      const session = active;
      if (!session) return;
      if (session.failed) return;
      if (session.offset > 0) {
        const tail = session.buffer.slice(0, session.offset);
        session.offset = 0;
        enqueue(session, tail);
      }
      while (active === session && !session.failed && (session.draining || session.queue.length)) {
        const pending = session.draining || ensureDrain(session);
        if (pending) await pending;
      }
      if (active === session && !session.failed) host.emit({ type: "finished" });
    },

    realtimeStop() {
      if (active) {
        active.queue.length = 0;
        active.failed = true;
      }
      active = null;
    },
  };
}
