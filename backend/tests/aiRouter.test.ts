import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// env.ts validates required vars and snapshots provider config at
// import time, so set dummy (non-secret, test-only) values BEFORE
// importing the router. Dynamic import guarantees the order. Empty
// model values force the documented defaults even if a local .env
// exists; GEMINI_API_KEY is empty so Gemini is skipped in-order.
process.env.FRONTEND_URL = "http://localhost:3000";
process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
process.env.JWT_SECRET = "test-only-jwt-secret";
process.env.NODE_ENV = "test";
process.env.AI_PROVIDER = "auto";
process.env.AI_PROVIDER_ORDER =
  "groq,gemini,openrouter,cloudflare,keyword";
process.env.AI_TIMEOUT_MS = "50";
process.env.AI_CACHE_TTL_MS = "600000";
process.env.GROQ_API_KEY = "test-groq-key-SECRETVALUE";
process.env.GROQ_MODEL = "";
process.env.GEMINI_API_KEY = "";
process.env.GEMINI_MODEL = "";
process.env.OPENROUTER_API_KEY = "test-openrouter-key-SECRETVALUE";
process.env.OPENROUTER_MODEL = "";
process.env.CLOUDFLARE_ACCOUNT_ID = "test-account-id";
process.env.CLOUDFLARE_API_TOKEN = "test-cloudflare-token-SECRETVALUE";
process.env.CLOUDFLARE_AI_MODEL = "";
delete process.env.OLLAMA_BASE_URL;

type AiProvider = typeof import("../src/services/aiProvider.service");
type EnvModule = typeof import("../src/config/env");
let ai: AiProvider;
let envModule: EnvModule;

interface FetchCall {
  url: string;
  init: RequestInit;
}
let fetchCalls: FetchCall[] = [];
let fetchHandler: (url: string, init: RequestInit) => Promise<Response>;
const realFetch = globalThis.fetch;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function chatResponse(text: string): Response {
  return jsonResponse({ choices: [{ message: { content: text } }] });
}

before(async () => {
  ai = await import("../src/services/aiProvider.service");
  envModule = await import("../src/config/env");
  globalThis.fetch = (async (
    input: string | URL | Request,
    init: RequestInit = {}
  ) => {
    const url = String(input);
    fetchCalls.push({ url, init });
    return fetchHandler(url, init);
  }) as typeof fetch;
});

beforeEach(() => {
  fetchCalls = [];
  ai.clearAiResponseCache();
  fetchHandler = async () => chatResponse("default answer");
});

after(() => {
  globalThis.fetch = realFetch;
});

test("parseAiProviderOrder: default, aliases, dedupe, legacy modes", () => {
  const parse = envModule.parseAiProviderOrder;
  assert.deepEqual(parse(undefined, "auto", false), [
    "groq",
    "gemini",
    "openrouter",
    "cloudflare",
    "keyword",
  ]);
  // Explicit OLLAMA_BASE_URL keeps the local-dev Ollama fallback.
  assert.deepEqual(parse(undefined, "auto", true), [
    "groq",
    "gemini",
    "openrouter",
    "cloudflare",
    "ollama",
    "keyword",
  ]);
  assert.deepEqual(parse(" Gemini, groq ,gemini,extractive,bogus ", "auto", false), [
    "gemini",
    "groq",
    "keyword",
  ]);
  assert.deepEqual(parse(undefined, "gemini", false), ["gemini"]);
  assert.deepEqual(parse(undefined, "ollama", false), ["ollama"]);
  // AI_PROVIDER_ORDER wins over the legacy single-provider mode.
  assert.deepEqual(parse("groq,keyword", "gemini", false), ["groq", "keyword"]);
  // No valid token -> documented default, never an empty router.
  assert.deepEqual(parse("bogus,,", "auto", false), [
    "groq",
    "gemini",
    "openrouter",
    "cloudflare",
    "keyword",
  ]);
});

test("429 from Groq falls through (Gemini unconfigured) to OpenRouter", async () => {
  fetchHandler = async (url) => {
    if (url.includes("api.groq.com")) {
      return jsonResponse(
        { error: { message: `rate limited for ${process.env.GROQ_API_KEY}` } },
        429
      );
    }
    return chatResponse("openrouter answer");
  };

  const text = await ai.generateAiText("Explain photosynthesis");
  assert.equal(text, "openrouter answer");
  assert.deepEqual(
    fetchCalls.map((call) => call.url),
    [
      "https://api.groq.com/openai/v1/chat/completions",
      "https://openrouter.ai/api/v1/chat/completions",
    ]
  );

  const groqBody = JSON.parse(String(fetchCalls[0].init.body));
  assert.equal(groqBody.model, "openai/gpt-oss-120b");
  assert.equal(groqBody.messages[0].content, "Explain photosynthesis");
  const groqHeaders = fetchCalls[0].init.headers as Record<string, string>;
  assert.equal(
    groqHeaders.Authorization,
    `Bearer ${process.env.GROQ_API_KEY}`
  );

  const orBody = JSON.parse(String(fetchCalls[1].init.body));
  assert.equal(orBody.model, "openrouter/free");
  const orHeaders = fetchCalls[1].init.headers as Record<string, string>;
  assert.equal(orHeaders["HTTP-Referer"], "http://localhost:3000");
  assert.equal(orHeaders["X-Title"], "EduGen AI");
});

test("first configured provider wins when it succeeds (no extra calls)", async () => {
  fetchHandler = async () => chatResponse("groq answer");
  assert.equal(await ai.generateAiText("q1"), "groq answer");
  assert.equal(fetchCalls.length, 1);
  assert.ok(fetchCalls[0].url.includes("api.groq.com"));
});

test("cache hit: identical prompt fetches once within the TTL", async () => {
  fetchHandler = async () => chatResponse("cached answer");
  assert.equal(await ai.generateAiText("same prompt"), "cached answer");
  assert.equal(await ai.generateAiText("same prompt"), "cached answer");
  assert.equal(fetchCalls.length, 1);
  // A different prompt is a different cache entry.
  assert.equal(await ai.generateAiText("other prompt"), "cached answer");
  assert.equal(fetchCalls.length, 2);
  // cache:false bypasses the cache.
  assert.equal(
    await ai.generateAiText("same prompt", { cache: false }),
    "cached answer"
  );
  assert.equal(fetchCalls.length, 3);
});

test("5xx + 429 fall through to Cloudflare Workers AI shape", async () => {
  fetchHandler = async (url) => {
    if (url.includes("api.groq.com")) return jsonResponse({}, 503);
    if (url.includes("openrouter.ai")) return jsonResponse({}, 429);
    return jsonResponse({
      success: true,
      result: { response: "cloudflare answer" },
    });
  };

  assert.equal(await ai.generateAiText("q2"), "cloudflare answer");
  assert.equal(fetchCalls.length, 3);
  assert.equal(
    fetchCalls[2].url,
    "https://api.cloudflare.com/client/v4/accounts/test-account-id/ai/run/" +
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
  );
  const cfBody = JSON.parse(String(fetchCalls[2].init.body));
  assert.equal(cfBody.messages[0].content, "q2");
});

test("provider timeout (AbortController) moves to the next provider", async () => {
  fetchHandler = async (url, init) => {
    if (url.includes("api.groq.com")) {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    }
    return chatResponse("after timeout");
  };
  assert.equal(await ai.generateAiText("q3"), "after timeout");
  assert.equal(fetchCalls.length, 2);
});

test("all providers failing: clear error, keys never in error or logs", async () => {
  const warnings: string[] = [];
  const realWarn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args.join(" "));
  try {
    fetchHandler = async (url) =>
      jsonResponse(
        {
          error: {
            message:
              `bad key ${process.env.GROQ_API_KEY} ` +
              `${process.env.OPENROUTER_API_KEY} ` +
              `${process.env.CLOUDFLARE_API_TOKEN} Bearer abcdefghijklmnop`,
          },
        },
        url.includes("groq") ? 401 : 500
      );
    await assert.rejects(ai.generateAiText("q4"), (error: Error) => {
      assert.match(error.message, /temporarily unavailable/);
      assert.match(error.message, /groq: 401/);
      assert.ok(!error.message.includes("SECRETVALUE"));
      return true;
    });
  } finally {
    console.warn = realWarn;
  }
  assert.ok(warnings.length >= 3);
  assert.ok(!warnings.join("\n").includes("SECRETVALUE"));
  assert.ok(!warnings.join("\n").includes("abcdefghijklmnop"));
});

test("trimAiPrompt caps length and keeps head + tail", () => {
  const prompt = `HEAD ${"x".repeat(5000)} TAIL-QUESTION`;
  const trimmed = ai.trimAiPrompt(prompt, 1000);
  assert.ok(trimmed.length <= 1000);
  assert.ok(trimmed.startsWith("HEAD"));
  assert.ok(trimmed.endsWith("TAIL-QUESTION"));
  assert.match(trimmed, /context trimmed/);
  assert.equal(ai.trimAiPrompt("short", 1000), "short");
});

test("health lists providers + models, configured flags, no secrets", async () => {
  const health = await ai.getAiProviderHealth(false);
  assert.deepEqual(health.providerOrder, [
    "groq",
    "gemini",
    "openrouter",
    "cloudflare",
    "keyword",
  ]);
  const byProvider = Object.fromEntries(
    health.providers.map((status) => [status.provider, status])
  );
  assert.deepEqual(byProvider.groq, {
    provider: "groq",
    configured: true,
    model: "openai/gpt-oss-120b",
  });
  assert.deepEqual(byProvider.gemini, {
    provider: "gemini",
    configured: false,
    model: "gemini-2.5-flash-lite",
  });
  assert.equal(byProvider.openrouter.model, "openrouter/free");
  assert.equal(
    byProvider.cloudflare.model,
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
  );
  assert.equal(health.aiConfigured, true);
  assert.equal(health.geminiAvailable, null); // not probed on shallow check
  assert.ok(!JSON.stringify(health).includes("SECRETVALUE"));
  assert.ok(!JSON.stringify(health).includes("test-account-id"));
});

test("no keys at all: keyword terminal -> clear unavailable (subprocess)", () => {
  // Fresh process with no provider keys and production mode (so the
  // local-dev Ollama default does not apply): the router must reach
  // the keyword step and report unavailable, which RAG converts to
  // extractive source excerpts. Also verifies the default order.
  const script = `
    const ai = require("./src/services/aiProvider.service.ts");
    (async () => {
      const statuses = ai.getAiProviderStatuses();
      let message = "";
      try { await ai.generateAiText("hello"); }
      catch (error) { message = error.message; }
      console.log(JSON.stringify({ statuses, message }));
    })();
  `;
  const cleanEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    FRONTEND_URL: "http://localhost:3000",
    DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    JWT_SECRET: "test-only-jwt-secret",
    GROQ_API_KEY: "",
    GEMINI_API_KEY: "",
    OPENROUTER_API_KEY: "",
    CLOUDFLARE_ACCOUNT_ID: "",
    CLOUDFLARE_API_TOKEN: "",
  };
  delete cleanEnv.AI_PROVIDER;
  delete cleanEnv.AI_PROVIDER_ORDER;
  delete cleanEnv.OLLAMA_BASE_URL;
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "-e", script],
    { cwd: process.cwd(), env: cleanEnv, encoding: "utf8", timeout: 60000 }
  );
  const { statuses, message } = JSON.parse(output.trim().split("\n").pop()!);
  assert.deepEqual(
    statuses.map((status: { provider: string }) => status.provider),
    ["groq", "gemini", "openrouter", "cloudflare", "keyword"]
  );
  assert.ok(
    statuses
      .filter((status: { provider: string }) => status.provider !== "keyword")
      .every((status: { configured: boolean }) => status.configured === false)
  );
  assert.match(message, /AI is not configured/);
  assert.match(message, /GROQ_API_KEY/);
});
