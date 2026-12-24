import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(fileURLToPath(new URL("../source/connector/index.js", import.meta.url)), "utf8");
const module = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const createProvider = module.default;

async function makeHost(handler, credentials = { apiKey: "fixture-secret" }) {
  const emitted = [];
  const requests = [];
  const logs = [];
  const host = {
    credentials: Object.freeze({ get: async key => credentials[key] ?? null }),
    emit: event => emitted.push(event),
    log: (level, message) => logs.push({ level, message }),
    base64: Object.freeze({ encode: value => Buffer.from(value).toString("base64") }),
    http: Object.freeze({
      request: async request => {
        requests.push(request);
        return handler(request, requests.length);
      },
    }),
  };
  const provider = await createProvider(host);
  await provider.initialize();
  return { provider, emitted, requests, logs };
}

function parseRequest(request) {
  assert.equal(request.method, "POST");
  assert.equal(request.url, "http://127.0.0.1:7863/v1/audio/transcriptions");
  assert.equal(request.headers.Authorization, "Bearer fixture-secret");
  const match = /^multipart\/form-data; boundary=(.+)$/.exec(request.headers["Content-Type"]);
  assert.ok(match, "multipart boundary present");
  const boundary = match[1];
  const body = Buffer.from(request.bodyBase64, "base64");
  const prefix = Buffer.from(
    "--" + boundary + "\r\n" +
    'Content-Disposition: form-data; name="file"; filename="audio.wav"\r\n' +
    "Content-Type: audio/wav\r\n\r\n",
    "ascii"
  );
  const suffix = Buffer.from("\r\n--" + boundary + "--\r\n", "ascii");
  assert.ok(body.subarray(0, prefix.length).equals(prefix), "multipart prefix");
  assert.ok(body.subarray(body.length - suffix.length).equals(suffix), "multipart suffix");
  const wav = body.subarray(prefix.length, body.length - suffix.length);
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.subarray(8, 16).toString("ascii"), "WAVEfmt ");
  assert.equal(wav.readUInt32LE(16), 16);
  assert.equal(wav.readUInt16LE(20), 1, "PCM format");
  assert.equal(wav.readUInt16LE(22), 1, "mono");
  assert.equal(wav.subarray(36, 40).toString("ascii"), "data");
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  assert.equal(wav.readUInt32LE(28), wav.readUInt32LE(24) * 2, "16-bit mono byte rate");
  assert.equal(wav.readUInt16LE(32), 2, "block align");
  assert.equal(wav.readUInt16LE(34), 16, "bits per sample");
  return { wav, sampleRate: wav.readUInt32LE(24), pcm: wav.subarray(44) };
}

// One short utterance: exact PCM -> WAV -> multipart -> OpenAI-shaped response.
{
  const pcm = new Uint8Array(2000);
  for (let i = 0; i < pcm.length; i++) pcm[i] = i & 0xff;
  const { provider, emitted, requests } = await makeHost(async () => ({
    status: 200,
    bodyText: JSON.stringify({ text: "你好，世界。" }),
  }));
  provider.realtimeStart({ model: "workbuddy-live", sampleRate: 16000 });
  provider.realtimeAudio(pcm);
  await provider.realtimeFinish();
  assert.equal(requests.length, 1);
  const parsed = parseRequest(requests[0]);
  assert.equal(parsed.sampleRate, 16000);
  assert.ok(Buffer.from(parsed.pcm).equals(Buffer.from(pcm)));
  assert.deepEqual(emitted, [
    { type: "ready" },
    { type: "final", text: "你好，世界。" },
    { type: "finished" },
  ]);
}

// Long utterance: 20 s is flushed during recording; the 5 s tail is flushed at finish.
{
  const totalBytes = 16000 * 2 * 25;
  const pcm = new Uint8Array(totalBytes);
  for (let i = 0; i < pcm.length; i++) pcm[i] = (i * 17) & 0xff;
  const { provider, emitted, requests } = await makeHost(async (request, number) => {
    await new Promise(resolve => setTimeout(resolve, 3));
    return { status: 200, bodyText: JSON.stringify({ text: `第${number}段` }) };
  });
  provider.realtimeStart({ model: "workbuddy-live", sampleRate: 16000 });
  const step = 3200;
  for (let offset = 0; offset < pcm.length; offset += step) {
    provider.realtimeAudio(pcm.subarray(offset, Math.min(offset + step, pcm.length)));
    await new Promise(resolve => setImmediate(resolve));
  }
  await provider.realtimeFinish();
  assert.equal(requests.length, 2);
  const first = parseRequest(requests[0]);
  const second = parseRequest(requests[1]);
  assert.equal(first.sampleRate, 16000);
  assert.equal(second.sampleRate, 16000);
  assert.equal(first.pcm.length, 640000);
  assert.equal(second.pcm.length, 160000);
  assert.ok(Buffer.from(first.pcm).equals(Buffer.from(pcm.subarray(0, 640000))));
  assert.ok(Buffer.from(second.pcm).equals(Buffer.from(pcm.subarray(640000))));
  assert.ok(first.wav.length <= 3 * 1024 * 1024);
  assert.deepEqual(emitted, [
    { type: "ready" },
    { type: "final", text: "第1段" },
    { type: "final", text: "第2段" },
    { type: "finished" },
  ]);
}

// Backend switch is off / wrong key: surface the actionable server error, never a fake success.
{
  const message = "语音识别未开启：请在面板配置里打开 features.asr_enabled（默认关闭）";
  const { provider, emitted } = await makeHost(async () => ({
    status: 403,
    bodyText: JSON.stringify({ error: { message, code: "asr_disabled" } }),
  }));
  provider.realtimeStart({ sampleRate: 16000 });
  provider.realtimeAudio(new Uint8Array(2000));
  await provider.realtimeFinish();
  assert.deepEqual(emitted[0], { type: "ready" });
  assert.equal(emitted.length, 2);
  assert.equal(emitted[1].type, "error");
  assert.match(emitted[1].message, /asr_enabled/);
  assert.match(emitted[1].message, /HTTP 403/);
}

// Missing credential fails before recording; secret is never placed in logs.
{
  const { provider, emitted, logs } = await makeHost(async () => ({ status: 500, bodyText: "" }), {});
  assert.throws(() => provider.realtimeStart({ sampleRate: 16000 }), /API Key/);
  assert.equal(emitted.length, 0);
  assert.ok(logs.every(entry => !JSON.stringify(entry).includes("fixture-secret")));
}

// Stop while request is in flight: late response must not emit results.
{
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { provider, emitted } = await makeHost(async () => {
    await gate;
    return { status: 200, bodyText: JSON.stringify({ text: "不应出现" }) };
  });
  provider.realtimeStart({ sampleRate: 1 });
  provider.realtimeAudio(new Uint8Array([1, 2]));
  provider.realtimeStop();
  release();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(emitted, [{ type: "ready" }]);
}

console.log("PLUGIN TESTS OK: WAV/multipart contract, 20s chunking, errors, credentials, cancellation");
