// Optional read-only live probe: exercises the real installed gateway with the API key it
// already owns. It prints only status/events, never the key, request headers or audio.
// Set WORKBUDDY2API_CONFIG to your local gateway config.json before running.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const configPath = process.env.WORKBUDDY2API_CONFIG;
if (!configPath) {
  throw new Error("Set WORKBUDDY2API_CONFIG to your local WorkBuddy2API config.json path");
}
const config = JSON.parse(readFileSync(configPath, "utf8"));
const apiKey = config.api_key;
if (typeof apiKey !== "string" || !apiKey) throw new Error("installed config has no api_key");
const source = readFileSync(fileURLToPath(new URL("../source/connector/index.js", import.meta.url)), "utf8");
const module = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const events = [];
const host = {
  credentials: { get: async field => field === "apiKey" ? apiKey : null },
  emit: event => events.push(event),
  log: () => {},
  base64: { encode: bytes => Buffer.from(bytes).toString("base64") },
  http: {
    request: async request => {
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: Buffer.from(request.bodyBase64, "base64"),
      });
      return { status: response.status, bodyText: await response.text() };
    },
  },
};
const provider = await module.default(host);
await provider.initialize();
provider.realtimeStart({ sampleRate: 16000 });
provider.realtimeAudio(new Uint8Array(3200)); // 0.1 s silence; current gateway rejects before audio inspection.
await provider.realtimeFinish();
for (const event of events) console.log(JSON.stringify(event));
