/** @param {{ prompt: string, schema: object }} contract */
export function modelInput({ prompt, schema }) {
  return [
    "Return only the requested JSON object. Do not use tools or write files.",
    prompt,
    JSON.stringify(schema),
  ].join("\n");
}
