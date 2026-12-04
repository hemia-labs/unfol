import { acceptsCatalog, type CatalogVersion, type FieldConstraint, bindingPath, fieldValue, type BindingPath, missingRequiredProp, validateSpec, type UINode, type UISpec } from "@unfol/core";

export type Shape =
  | { type: "string" | "number" | "boolean" }
  | { type: "array"; items?: Shape }
  | { type: "object"; properties?: Record<string, Shape> };

export type Catalog = CatalogVersion & {
  components: Record<string, {
    props?: Record<string, Shape & { editable?: boolean; required?: boolean }>;
    constraints?: readonly FieldConstraint[];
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
  schemaVersion: "1.0" | "1.1" | "1.2";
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

function shapeAt(data: Record<string, Shape>, source: BindingPath | undefined): Shape | undefined {
  if (source?.kind !== "data") return;
  let shape = own(data, source.key);
  for (const name of source.fields) shape = shape?.type === "object" ? own(shape.properties, name) : undefined;
  return shape;
}

function sourceMatches(route: string, shape: Shape, state: UISpec["state"], data: GenerateRequest["dataShape"], inRecord: boolean): boolean {
  const source = bindingPath(route, inRecord);
  if (source?.kind === "state") return matchesValue(fieldValue(own(state, source.key), source.fields), shape);
  const actual = shapeAt(data, source);
  return !!actual && compatible(actual, shape);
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
  const source = bindingPath(binding);
  return source?.kind === "state" ? fieldValue(own(state, source.key), source.fields) : undefined;
}

function validFields(rule: FieldConstraint, node: UINode, state: UISpec["state"], dataShape: GenerateRequest["dataShape"]): boolean {
  const columns = localProp(node, rule.fields, state);
  const rows = localProp(node, rule.records, state);
  if ((!node.bind?.[rule.fields] && columns === undefined) || (!node.bind?.[rule.records] && rows === undefined)) return true;
  if (!Array.isArray(columns) || !columns.every((column) => typeof column === "string")) return false;

  const rowBinding = node.bind?.[rule.records];
  const source = rowBinding && bindingPath(rowBinding, true);
  if (source && source.kind === "data") {
    const shape = shapeAt(dataShape, source);
    if (shape?.type !== "array" || shape.items?.type !== "object") return false;
    const { properties } = shape.items;
    return columns.every((column) => own(properties, column) !== undefined);
  }

  const fields = new Set(columns);
  return Array.isArray(rows) && rows.every((row) => isRecord(row)
    && Object.keys(row).filter((field) => fields.has(field)).length === fields.size);
}

function checkSpec(spec: UISpec, { catalog, dataShape }: Pick<GenerateRequest, "catalog" | "dataShape">): string | undefined {
  const nodes: UINode[] = [];

  function checkNode(node: UINode, path: string, state: UISpec["state"], data: GenerateRequest["dataShape"], inRecord = false): string | undefined {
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
      if (!shape || (shape.editable && !route.startsWith("state.")) || !sourceMatches(route, shape, state, data, inRecord)) {
        return `${path}.bind.${prop}: incompatible source ${route}.`;
      }
    }
    for (const [prop, condition] of Object.entries(node.conditions ?? {})) {
      const target = own(component.props, prop);
      const type = typeof condition.equals as "string" | "number" | "boolean";
      if (target?.type !== "boolean" || target.editable || Object.hasOwn(node.bind ?? {}, prop)
        || !sourceMatches(condition.from, { type }, state, data, inRecord)) {
        return `${path}.conditions.${prop}: incompatible condition for ${condition.from}.`;
      }
    }
    const rules = component.constraints ?? (spec.schemaVersion !== "1.2" && node.type === "Table" ? [{ fields: "columns", records: "rows" }] : []);
    for (const rule of rules) {
      if (validFields(rule, node, state, data)) continue;
      const source = node.bind?.[rule.fields] ? "bind" : "props";
      return `${path}.${source}.${rule.fields}: ${rule.fields} must exist in the bound ${rule.records}.`;
    }
    for (const [event, handler] of Object.entries(node.on ?? {})) {
      if (handler.status && typeof own(state, handler.status) !== "string") return `${path}.on.${event}.status: expected a declared string state field.`;
      const action = own(catalog.actions, handler.action);
      if (!component.events?.includes(event) || !action) return `${path}.on.${event}: unknown event or action ${handler.action}.`;
      const args = handler.args ?? {};
      if (Object.keys(args).length !== Object.keys(action.args).length) return `${path}.on.${event}: invalid arguments.`;
      for (const [name, shape] of Object.entries(action.args)) {
        const arg = own(args, name);
        if (!arg || !sourceMatches(arg.from, shape, state, data, inRecord)) return `${path}.on.${event}.args.${name}: incompatible source.`;
      }
    }
    for (const [index, child] of (node.children ?? []).entries()) {
      const problem = checkNode(child, `${path}.children[${index}]`, state, data, inRecord);
      if (problem) return problem;
    }
    if (node.repeat) {
      const { from, key, state: localState, template } = node.repeat;
      const collection = shapeAt(data, bindingPath(from, inRecord));
      if (collection?.type !== "array" || collection.items?.type !== "object") {
        return `${path}.repeat.from: expected an array of records at ${from}.`;
      }
      const fields = collection.items.properties ?? {};
      const keyType = own(fields, key)?.type;
      if (keyType !== "number" && keyType !== "string") return `${path}.repeat.key: invalid key field ${key}.`;
      return checkNode(template, `${path}.repeat.template`, localState, fields, true);
    }
  }

  const problem = checkNode(spec.root, "root", spec.state, dataShape);
  if (problem) return problem;
  for (const required of catalog.required ?? []) {
    if (!nodes.some((node) => hasFields(node, required))) return `Missing required component or links: ${required.type}.`;
  }
}

/** Revalidate a stored view against the host's current catalog without a provider. */
export function validateSavedView(input: unknown, request: Pick<GenerateRequest, "catalog" | "dataShape">): GenerateResult {
  const result = validateSpec(input);
  if (!result.ok) {
    const { path, message } = result.diagnostic;
    return { ok: false, code: "INVALID_SPEC", message: path ? `${path}: ${message}` : message };
  }
  if (!acceptsCatalog(result.spec.catalogVersion, request.catalog)) {
    return { ok: false, code: "MISSING_CAPABILITY", message: `Unsupported catalog version ${result.spec.catalogVersion}.` };
  }
  const problem = checkSpec(result.spec, request);
  return problem ? { ok: false, code: "INVALID_SPEC", message: problem } : result;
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
      for (const prop of [...Object.keys(required.props ?? {}), ...Object.keys(required.bind ?? {}), ...Object.keys(required.conditions ?? {})]) {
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
    let proposed = output;
    try {
      const ok = fieldValue(output, ["ok"]);
      if (ok === false && fieldValue(output, ["code"]) === "MISSING_CAPABILITY") {
        const message = fieldValue(output, ["message"]);
        if (typeof message === "string") return { ok: false, code: "MISSING_CAPABILITY", message };
      }
      if (ok === true) proposed = fieldValue(output, ["spec"]);
    } catch {
      return { ok: false, code: "INVALID_SPEC", message: "The model response could not be read." };
    }

    const result = validateSavedView(proposed, request);
    if (!result.ok) return result;
    if (result.spec.schemaVersion !== request.schemaVersion) {
      return { ok: false, code: "INVALID_SPEC", message: "The spec uses a different schema version." };
    }
    if (request.schemaVersion === "1.2" && request.catalog.version) {
      result.spec.catalogVersion = request.catalog.version;
    }
    return result;
  };
}
