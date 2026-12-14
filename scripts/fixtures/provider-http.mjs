import assert from "node:assert/strict";

// Preload in the generated application's Node process. No external requests.
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  const openai = process.env.UNFOL_PROVIDER === "openai";
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(body.model, "fixture-model");
  if (openai) {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(options.headers.Authorization, "Bearer fake-openai");
    assert.equal(options.headers["x-api-key"], undefined);
    assert.equal(body.store, false);
    assert.equal(body.text.format.type, "json_object");
  } else {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    assert.equal(options.headers["x-api-key"], "fake-anthropic");
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers["anthropic-version"], "2023-06-01");
    assert.equal(body.messages[0].role, "user");
    assert.ok(body.max_tokens > 0);
  }
  const input = openai ? body.input : body.messages[0].content;
  assert.match(input, /Compose a view/);
  assert.match(input, /Visual catalog:/);
  assert.match(input, /"Textarea"/);
  assert.doesNotMatch(input, /fake-openai|fake-anthropic/);

  const text = process.env.UNFOL_TEST_RESPONSE;
  if (!text) return new Response("private upstream detail", { status: 429 });
  return Response.json(openai ? {
    status: "completed",
    output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text }] }],
  } : {
    stop_reason: "end_turn",
    content: [{ type: "thinking", thinking: "ignored" }, { type: "text", text }],
  });
};
