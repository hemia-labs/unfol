import { missingRequiredProp, validateSpec, type UINode, type UISpec } from "@unfol/core";

export type Shape =
  | { type: "string" | "number" | "boolean" }
  | { type: "array"; items?: Shape }
  | { type: "object"; properties?: Record<string, Shape> };

export type Catalog = {
  components: Record<string, {
    props?: Record<string, Shape & { editable?: boolean; required?: boolean }>;
    events?: readonly string[];
    acceptsChildren?: boolean;
  }>;
  actions: Record<string, {
    description: string;
    args: Record<string, Shape>;
    updates?: readonly string[];
  }>;
  /** Nodes or links the host requires in the generated view. */
  required?: readonly UINode[];
};

export type GenerateRequest = {
  prompt: string;
  schemaVersion: "1.0" | "1.1";
  catalog: Catalog;
  dataShape: Record<string, Shape>;
};

export type GenerateResult =
  | { ok: true; spec: UISpec }
  | { ok: false; code: "MISSING_CAPABILITY" | "INVALID_SPEC" | "MODEL_ERROR"; message: string };

function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function matchesValue(value: unknown, shape: Shape): boolean {
  switch (shape.type) {
    case "array": {
      const { items } = shape;
      return Array.isArray(value) && (!items || value.every((item) => matchesValue(item, items)));
    }
    case "object": return isRecord(value) && Object.entries(shape.properties ?? {}).every(
      ([name, child]) => Object.hasOwn(value, name) && matchesValue(value[name], child),
    );
    case "number": return typeof value === "number" && Number.isFinite(value);
    default: return typeof value === shape.type;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compatible(actual: Shape, expected: Shape): boolean {
  if (actual.type !== expected.type) return false;
  if (expected.type === "array" && expected.items) {
    return actual.type === "array" && !!actual.items && compatible(actual.items, expected.items);
  }
  if (expected.type === "object" && actual.type === "object") {
    return Object.entries(expected.properties ?? {}).every(([name, shape]) => {
      const property = own(actual.properties, name);
      return property !== undefined && compatible(property, shape);
    });
  }
  return true;
}

function sourceMatches(route: string, shape: Shape, state: UISpec["state"], data: GenerateRequest["dataShape"]): boolean {
  const [scope, name, ...rest] = route.split(".");
  if (!name || rest.length) return false;
  if (scope === "state") return matchesValue(own(state, name), shape);
  const source = scope === "data" ? own(data, name) : undefined;
  return source !== undefined && compatible(source, shape);
}

function hasFields(actual: unknown, required: unknown): boolean {
  if (Array.isArray(required)) {
    return Array.isArray(actual) && actual.length === required.length
      && required.every((item, index) => hasFields(actual[index], item));
  }
  if (!isRecord(required)) return Object.is(actual, required);
  return isRecord(actual) && Object.entries(required).every(
    ([name, value]) => Object.hasOwn(actual, name) && hasFields(actual[name], value),
  );
}

function localProp(node: UINode, prop: string, state: UISpec["state"]): unknown {
  const binding = node.bind?.[prop];
  if (!binding) return own(node.props, prop);
  return binding.startsWith("state.") ? own(state, binding.slice("state.".length)) : undefined;
}

function checkTableColumns(node: UINode, state: UISpec["state"], dataShape: GenerateRequest["dataShape"]): boolean {
  if (node.type !== "Table") return true;
  const columns = localProp(node, "columns", state);
  const rows = localProp(node, "rows", state);
  if ((!node.bind?.columns && columns === undefined) || (!node.bind?.rows && rows === undefined)) return true;
  if (!Array.isArray(columns) || !columns.every((column) => typeof column === "string")) return false;

  const rowBinding = node.bind?.rows;
  if (rowBinding?.startsWith("data.")) {
    const shape = own(dataShape, rowBinding.slice("data.".length));
    if (shape?.type !== "array" || shape.items?.type !== "object") return false;
    const { properties } = shape.items;
    return columns.every((column) => own(properties, column) !== undefined);
  }

  const fields = new Set(columns);
  return Array.isArray(rows) && rows.every((row) => isRecord(row)
    && Object.keys(row).filter((field) => fields.has(field)).length === fields.size);
}

function checkSpec(spec: UISpec, { catalog, dataShape }: GenerateRequest): string | undefined {
  const nodes: UINode[] = [];

  function checkNode(node: UINode, path: string, state: UISpec["state"], data: GenerateRequest["dataShape"]): string | undefined {
    const component = own(catalog.components, node.type);
    if (!component) return `${path}.type: unknown component ${node.type}.`;
    nodes.push(node);
    if ((node.children?.length || node.repeat) && !component.acceptsChildren) return `${path}.children: ${node.type} rejects children.`;
    const missing = missingRequiredProp(node, component.props);
    if (missing !== undefined) return `${path}.props.${missing}: required property.`;

    for (const [prop, value] of Object.entries(node.props ?? {})) {
      const shape = own(component.props, prop);
      if (!shape || !matchesValue(value, shape)) return `${path}.props.${prop}: invalid property.`;
    }
    for (const [prop, route] of Object.entries(node.bind ?? {})) {
      const shape = own(component.props, prop);
      if (!shape || (shape.editable && !route.startsWith("state.")) || !sourceMatches(route, shape, state, data)) {
        return `${path}.bind.${prop}: incompatible source ${route}.`;
      }
    }
    if (!checkTableColumns(node, state, data)) {
      const source = node.bind?.columns ? "bind" : "props";
      return `${path}.${source}.columns: columns must exist in the bound rows.`;
    }
    for (const [event, handler] of Object.entries(node.on ?? {})) {
      const action = own(catalog.actions, handler.action);
      if (!component.events?.includes(event) || !action) return `${path}.on.${event}: unknown event or action ${handler.action}.`;
      const args = handler.args ?? {};
      if (Object.keys(args).length !== Object.keys(action.args).length) return `${path}.on.${event}: invalid arguments.`;
      for (const [name, shape] of Object.entries(action.args)) {
        const arg = own(args, name);
        if (!arg || !sourceMatches(arg.from, shape, state, data)) return `${path}.on.${event}.args.${name}: incompatible source.`;
      }
    }
    for (const [index, child] of (node.children ?? []).entries()) {
      const problem = checkNode(child, `${path}.children[${index}]`, state, data);
      if (problem) return problem;
    }
    if (node.repeat) {
      const { from, key, state: localState, template } = node.repeat;
      const collection = own(data, from.slice("data.".length));
      if (collection?.type !== "array" || collection.items?.type !== "object") {
        return `${path}.repeat.from: expected an array of records at ${from}.`;
      }
      const fields = collection.items.properties ?? {};
      const keyType = own(fields, key)?.type;
      if (keyType !== "number" && keyType !== "string") return `${path}.repeat.key: invalid key field ${key}.`;
      return checkNode(template, `${path}.repeat.template`, localState, fields);
    }
  }

  const problem = checkNode(spec.root, "root", spec.state, dataShape);
  if (problem) return problem;
  for (const required of catalog.required ?? []) {
    if (!nodes.some((node) => hasFields(node, required))) return `Missing required component or links: ${required.type}.`;
  }
}

/** A provider adapter supplies the model output; all model output is validated here. */
export function createGenerator(complete: (request: GenerateRequest) => Promise<unknown>) {
  return async function generate(request: GenerateRequest): Promise<GenerateResult> {
    if (!request.prompt.trim()) return { ok: false, code: "INVALID_SPEC", message: "A prompt is required." };
    for (const required of request.catalog.required ?? []) {
      const component = own(request.catalog.components, required.type);
      if (!component) {
        return { ok: false, code: "MISSING_CAPABILITY", message: `Missing component ${required.type}.` };
      }
      for (const prop of [...Object.keys(required.props ?? {}), ...Object.keys(required.bind ?? {})]) {
        if (!own(component.props, prop)) return { ok: false, code: "MISSING_CAPABILITY", message: `Missing property ${required.type}.${prop}.` };
      }
      for (const [event, { action }] of Object.entries(required.on ?? {})) {
        if (!component.events?.includes(event)) return { ok: false, code: "MISSING_CAPABILITY", message: `Missing event ${required.type}.${event}.` };
        if (!own(request.catalog.actions, action)) return { ok: false, code: "MISSING_CAPABILITY", message: `Missing action ${action}.` };
      }
    }

    let output: unknown;
    try {
      output = await complete(request);
    } catch (error) {
      return { ok: false, code: "MODEL_ERROR", message: error instanceof Error ? error.message : "Model request failed." };
    }
    if (typeof output === "string") {
      try {
        output = JSON.parse(output);
      } catch {
        return { ok: false, code: "INVALID_SPEC", message: "The model returned invalid JSON." };
      }
    }
    if (isRecord(output) && output.ok === false && output.code === "MISSING_CAPABILITY" && typeof output.message === "string") {
      return { ok: false, code: "MISSING_CAPABILITY", message: output.message };
    }

    const result = validateSpec(isRecord(output) && output.ok === true ? output.spec : output);
    if (!result.ok) return { ok: false, code: "INVALID_SPEC", message: result.diagnostic.message };
    if (result.spec.schemaVersion !== request.schemaVersion) {
      return { ok: false, code: "INVALID_SPEC", message: "The spec uses a different schema version." };
    }
    const problem = checkSpec(result.spec, request);
    if (problem) return { ok: false, code: "INVALID_SPEC", message: problem };
    return result;
  };
}
