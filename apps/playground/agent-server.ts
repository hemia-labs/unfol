import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { completeWithProvider, ProviderError } from "../../starters/web/providers.mjs";

const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

async function compose(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  function fail(status: number, message: string) {
    res.statusCode = status;
    res.end(JSON.stringify({ message }));
  }
  if (req.method !== "POST") return fail(405, "Send a POST request.");
  const host = req.headers.host ?? "";
  if (!loopback.has(req.socket.remoteAddress ?? "") ||
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
      ![`http://${host}`, `https://${host}`].includes(req.headers.origin ?? "")) {
    return fail(403, "Open the agent from the local playground.");
  }
  if (req.headers["content-type"] !== "application/json") return fail(415, "Expected JSON.");

  const controller = new AbortController();
  res.on("close", () => controller.abort());
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 512 * 1024) return fail(413, "The request is too large.");
      chunks.push(chunk);
    }
    let contract;
    try { contract = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { return fail(400, "Invalid JSON request."); }
    if (typeof contract?.prompt !== "string" || !contract.prompt.trim() ||
        !contract.schema || typeof contract.schema !== "object" || Array.isArray(contract.schema)) {
      return fail(400, "Expected a prompt and a JSON Schema.");
    }
    const answer = await completeWithProvider(contract, controller.signal);
    try { JSON.parse(answer); }
    catch { return fail(502, "The model returned invalid JSON. Try again."); }
    res.end(answer);
  } catch (error) {
    if (!controller.signal.aborted) fail(502, error instanceof ProviderError
      ? error.message
      : "Generation failed. Check the provider settings and sign-in on the playground server.");
  }
}

export function salesAgent(): Plugin {
  return {
    name: "sales-agent",
    configureServer(server) { server.middlewares.use("/api/agent/compose", compose); },
    configurePreviewServer(server) { server.middlewares.use("/api/agent/compose", compose); },
  };
}
