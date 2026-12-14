import { completeWithCodex } from "./codex.mjs";
import { modelInput } from "./model-input.mjs";

// Only messages constructed here may be shown by the playground server.
export class ProviderError extends Error {}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new ProviderError(`Set ${name} in the Node environment before generating a view.`);
  return value;
}

async function post(url, headers, body, signal) {
  const timeout = AbortSignal.timeout(180_000);
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProviderError(`Model request failed (HTTP ${response.status}). Check the API key, model and quota.`);
    }
    return await response.json();
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error instanceof ProviderError) throw error;
    if (timeout.aborted) throw new ProviderError("The model request timed out.");
    throw new ProviderError("Could not read a response from the model provider.");
  }
}

function textFrom(blocks, type) {
  let text = "";
  for (const block of blocks) {
    if (typeof block?.type !== "string") throw new ProviderError("The model returned an invalid content block.");
    if (block.type !== type) continue;
    if (typeof block.text !== "string") throw new ProviderError("The model returned an invalid text block.");
    text += block.text;
  }
  if (!text.trim()) throw new ProviderError("The model returned no text.");
  return text;
}

async function openai(model, input, signal) {
  const result = await post("https://api.openai.com/v1/responses", {
    Authorization: `Bearer ${required("OPENAI_API_KEY")}`,
  }, {
    model, input, store: false, text: { format: { type: "json_object" } },
  }, signal);
  if (result?.status !== "completed" || !Array.isArray(result.output)) {
    throw new ProviderError("OpenAI did not complete the response.");
  }
  const blocks = [];
  for (const item of result.output) {
    if (item?.type !== "message" || item.phase === "commentary") continue;
    if ((item.status !== undefined && item.status !== "completed") || !Array.isArray(item.content)) {
      throw new ProviderError("OpenAI did not complete the message.");
    }
    if (item.content.some(block => block?.type === "refusal")) throw new ProviderError("OpenAI declined the request.");
    blocks.push(...item.content);
  }
  return textFrom(blocks, "output_text");
}

async function anthropic(model, input, signal) {
  const result = await post("https://api.anthropic.com/v1/messages", {
    "x-api-key": required("ANTHROPIC_API_KEY"),
    "anthropic-version": "2023-06-01",
  }, {
    model, max_tokens: 8192, messages: [{ role: "user", content: input }],
  }, signal);
  if (result?.stop_reason !== "end_turn" || !Array.isArray(result.content)) {
    throw new ProviderError("Anthropic did not complete the response.");
  }
  return textFrom(result.content, "text");
}

/**
 * @param {{ prompt: string, schema: object }} contract
 * @param {AbortSignal} [signal]
 */
export async function completeWithProvider(contract, signal) {
  const provider = process.env.UNFOL_PROVIDER ?? "codex";
  if (provider === "codex") return completeWithCodex(contract, signal);
  if (provider !== "openai" && provider !== "anthropic") {
    throw new ProviderError("UNFOL_PROVIDER must be codex, openai or anthropic.");
  }
  const complete = provider === "openai" ? openai : anthropic;
  return complete(required("UNFOL_MODEL"), modelInput(contract), signal);
}
