import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { salesAgent } from "../apps/playground/agent-server.ts";
import { completeWithProvider } from "../starters/web/providers.mjs";

const contract = { prompt: "Describe a view", schema: { type: "object" } };
const config = {
  UNFOL_PROVIDER: "openai", UNFOL_MODEL: "test-model",
  OPENAI_API_KEY: "fake-openai", ANTHROPIC_API_KEY: "fake-anthropic",
};

test("unknown providers and incomplete configuration fail before sending data", async t => {
  const send = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  Object.assign(process.env, config, { UNFOL_PROVIDER: "unknown" });
  await assert.rejects(completeWithProvider(contract), /UNFOL_PROVIDER/);
  Object.assign(process.env, config, { UNFOL_MODEL: " " });
  await assert.rejects(completeWithProvider(contract), /UNFOL_MODEL/);
  for (const provider of ["openai", "anthropic"]) {
    const key = provider.toUpperCase() + "_API_KEY";
    Object.assign(process.env, config, { UNFOL_PROVIDER: provider, [key]: "" });
    await assert.rejects(completeWithProvider(contract), new RegExp(key));
  }
  assert.equal(send.mock.callCount(), 0);
});

test("OpenAI uses the final answer without commentary or reasoning", async t => {
  Object.assign(process.env, config);
  const progress = { type: "message", phase: "commentary", content: [{ type: "output_text", text: "Working..." }] };
  const output = [progress, { type: "reasoning" }, {
    type: "message", phase: "final_answer", status: "completed",
    content: [{ type: "output_text", text: '{"ok":' }, { type: "output_text", text: "true}" }],
  }];
  t.mock.method(globalThis, "fetch", async () => Response.json({ status: "completed", output }));
  assert.equal(await completeWithProvider(contract), '{"ok":true}');
  output.pop();
  await assert.rejects(completeWithProvider(contract), /no text/);
});

test("an incomplete message cannot produce a usable OpenAI answer", async t => {
  Object.assign(process.env, config);
  t.mock.method(globalThis, "fetch", async () => Response.json({
    status: "completed",
    output: [{ type: "message", status: "incomplete", content: [{ type: "output_text", text: "{}" }] }],
  }));
  await assert.rejects(completeWithProvider(contract), /did not complete/);
});

test("malformed text blocks cannot be silently dropped from a proposal", async t => {
  Object.assign(process.env, config, { UNFOL_PROVIDER: "anthropic" });
  t.mock.method(globalThis, "fetch", async () => Response.json({
    stop_reason: "end_turn",
    content: [{ type: "text", text: "{" }, { type: "text", text: null }, { type: "text", text: "}" }],
  }));
  await assert.rejects(completeWithProvider(contract), /invalid text/);
});

test("truncated, refused and empty outputs never become views", async t => {
  let reply;
  t.mock.method(globalThis, "fetch", async () => Response.json(reply));
  Object.assign(process.env, config);
  const message = { type: "message", content: [{ type: "output_text", text: "{}" }] };
  reply = { status: "incomplete", output: [message] };
  await assert.rejects(completeWithProvider(contract), /did not complete/);
  reply = { status: "completed", output: [message, { type: "message", content: [{ type: "refusal" }] }] };
  await assert.rejects(completeWithProvider(contract), /declined/);
  process.env.UNFOL_PROVIDER = "anthropic";
  reply = { stop_reason: "max_tokens", content: [{ type: "text", text: "{}" }] };
  await assert.rejects(completeWithProvider(contract), /did not complete/);
  reply = { stop_reason: "end_turn", content: [] };
  await assert.rejects(completeWithProvider(contract), /no text/);
});

test("cancelling generation aborts the provider request", async t => {
  Object.assign(process.env, config);
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    controller.abort();
    signal.throwIfAborted();
    return Response.json({});
  });
  await assert.rejects(completeWithProvider(contract, controller.signal), { name: "AbortError" });
});

test("the playground uses server configuration and keeps provider failures private", async t => {
  const localFetch = globalThis.fetch;
  const server = createServer();
  t.after(() => server.close());
  salesAgent().configureServer({ middlewares: { use(path, handler) {
    assert.equal(path, "/api/agent/compose");
    server.on("request", handler);
  } } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const compose = () => localFetch(origin + "/api/agent/compose", {
    method: "POST", headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify({ ...contract, provider: "codex", model: "client-model", apiKey: "client-key" }),
  });

  let reply;
  const send = t.mock.method(globalThis, "fetch", async () => reply);
  const edit = { op: "remove", id: "table" };
  const text = JSON.stringify(edit);
  for (const provider of ["openai", "anthropic"]) {
    Object.assign(process.env, config, { UNFOL_PROVIDER: provider });
    reply = Response.json(provider === "openai"
      ? { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text }] });
    assert.deepEqual(await (await compose()).json(), edit);
    const [, { body }] = send.mock.calls.at(-1).arguments;
    assert.equal(JSON.parse(body).model, "test-model");
    assert.doesNotMatch(body, /client-key|client-model|fake-openai|fake-anthropic/);
  }
  reply = new Response("private upstream detail: fake-anthropic", { status: 401 });
  const failed = await compose();
  assert.equal(failed.status, 502);
  const error = await failed.text();
  assert.match(error, /HTTP 401/);
  assert.doesNotMatch(error, /private|fake-anthropic/);
  assert.equal(send.mock.callCount(), 3);
});
