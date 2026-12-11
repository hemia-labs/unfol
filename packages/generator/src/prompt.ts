import { allowsEventAction, type Shape, type UISpec } from "@unfol/core";
import { describeData } from "./data-catalog";
import type { GenerateRequest } from "./index";

type Schema = Record<string, unknown>;
const string = { type: "string" };
const id = { ...string, minLength: 1 };
const fieldKey = { ...string, pattern: "^[^.]+$" };
const node = { $ref: "#/$defs/node" };
const record = { type: "object" };

function object(properties: Record<string, Schema>, required: string[] = []): Schema {
  return { ...record, properties, required, additionalProperties: false };
}

const localStateAction = object({
  action: { const: "state.set" },
  setState: {
    ...object({ path: { ...string, pattern: "^state(\\.[^.]+)+$" },
      value: { anyOf: [string, { type: "boolean" }, { type: "number" }] } }, ["path", "value"]),
    description: "Write a literal to a declared field in the current view or repeat row. To open a controlled overlay, initialize a boolean in that scope, bind open to it, and set it to true on Button press.",
  },
}, ["action", "setState"]);

const scalar = { anyOf: [string, { type: "number" }, { type: "boolean" }] };
const conditionRef = { $ref: "#/$defs/condition" };
const group = { type: "array", minItems: 1, items: conditionRef };
const condition = { oneOf: [
  object({ from: { ...string, pattern: "^(data|state|item)(\\.[^.]+)+$" }, equals: scalar, negate: { type: "boolean" } }, ["from", "equals"]),
  object({ all: group }, ["all"]), object({ any: group }, ["any"]),
] };
const patchAction = object({
  action: { const: "state.patch" },
  patch: object({
    scope: { const: "view", description: "Write to the top-level view state, including from a repeated row. Omit to write to the current scope." },
    set: { type: "object", minProperties: 1, propertyNames: { pattern: "^state(\\.[^.]+)+$" },
      additionalProperties: { anyOf: [scalar, object({ from: { ...string, pattern: "^(item|(state|data|item)(\\.[^.]+)+)$" } }, ["from"])] } },
  }, ["set"]),
}, ["action", "patch"]);
const interactionDefinitions = { localStateAction, patchAction, condition };

function shapeSchema(shape: Shape): Schema {
  const description = shape.description === undefined ? {} : { description: shape.description };
  if (shape.type === "object" && (shape.properties || shape.optionalProperties)) {
    const properties = Object.fromEntries(Object.entries({ ...shape.optionalProperties, ...shape.properties })
      .map(([key, value]) => [key, shapeSchema(value)]));
    return { ...record, ...description, properties, required: Object.keys(shape.properties ?? {}) };
  }
  if (shape.type === "array") return { type: "array", ...description,
    ...(shape.items && { items: shapeSchema(shape.items) }),
    ...(shape.minItems !== undefined && { minItems: shape.minItems }),
  };
  if (shape.type === "string") return {
    ...string, ...description,
    ...(shape.nonBlank && { pattern: "\\S" }),
    ...(shape.values && { enum: shape.values }),
  };
  return { type: shape.type, ...description };
}

function nodesFor({ catalog, schemaVersion }: Pick<GenerateRequest, "catalog" | "schemaVersion">, requireIds: boolean): Schema {
  const version12 = schemaVersion === "1.2";
  const route = { ...string, pattern: version12 ? "^(data|state|item)(\\.[^.]+)+$" : "^(data|state)\\.[^.]+$" };
  const components = Object.entries(catalog.components).map(([type, component]) => {
    const props: Record<string, Schema> = {};
    const bind: Record<string, Schema> = {};
    const conditions: Record<string, Schema> = {};
    const requirements: Schema[] = [];
    for (const [name, contract] of Object.entries(component.props ?? {})) {
      props[name] = shapeSchema(contract);
      bind[name] = contract.editable ? { ...route, pattern: version12 ? "^state(\\.[^.]+)+$" : "^state\\.[^.]+$" } : route;
      if (version12 && contract.type === "boolean" && !contract.editable) conditions[name] = conditionRef;
      if (contract.required) requirements.push({
        anyOf: ["props", "bind", ...(conditions[name] ? ["conditions"] : [])].map(key => ({
          required: [key], properties: { [key]: { ...record, properties: { [name]: {} }, required: [name] } },
        })),
      });
    }
    const on: Record<string, Schema> = {};
    for (const group of component.requiredSources ?? []) {
      requirements.push({ anyOf: group.flatMap<Schema>(source => {
        if (source === "children") return [{ required: [source], properties: { children: { minItems: 1 } } }];
        if (source === "repeat") return [{ required: [source], properties: { repeat: record } }];
        const name = source.slice(5);
        return ["props", "bind", ...(conditions[name] ? ["conditions"] : [])].map(key => ({
          required: [key], properties: { [key]: { ...record, required: [name] } },
        }));
      }) });
    }
    const child = component.childTypes
      ? { allOf: [node, { ...record, properties: { type: { enum: component.childTypes } } }] } : node;
    for (const event of component.events ?? []) {
      const actions = Object.entries(catalog.actions).filter(([action]) => allowsEventAction(component, event, action));
      const variants = actions.map(([action, contract]) => {
        const args = Object.keys(contract.args);
        return object({
          action: { const: action },
          args: object(Object.fromEntries(args.map(name => [name, object({ from: route }, ["from"])])), args),
          ...(version12 && { status: { ...string, pattern: "^[^.]+$" } }),
        }, args.length ? ["action", "args"] : ["action"]);
      });
      if (version12 && allowsEventAction(component, event, "state.set")) {
        variants.push({ $ref: "#/$defs/localStateAction" });
      }
      if (version12 && allowsEventAction(component, event, "state.patch")) variants.push({ $ref: "#/$defs/patchAction" });
      if (variants.length) on[event] = { oneOf: variants };
    }
    return {
      ...object({
        type: { const: type }, props: object(props), bind: object(bind), on: object(on),
        ...(version12 && { id, conditions: object(conditions) }),
        ...(component.acceptsChildren && {
          children: { type: "array", items: child },
          ...(schemaVersion !== "1.0" && {
            repeat: object({
              from: { ...string, pattern: version12 ? "^(data|item)(\\.[^.]+)+$" : "^data\\.[^.]+$" },
              key: id, state: record, template: child,
            }, ["from", "key", "template"]),
          }),
        }),
      }, version12 && requireIds ? ["type", "id"] : ["type"]),
      ...(component.description && { description: component.description }),
      ...(requirements.length && { allOf: requirements }),
    };
  });
  return components.length ? { oneOf: components } : { not: {} };
}

function queriesFor({ catalog, schemaVersion }: GenerateRequest): Schema | undefined {
  if (schemaVersion !== "1.2") return;
  const fromState = object({ from: { ...string, pattern: "^state(\\.[^.]+)+$" } }, ["from"]);
  const variants = Object.entries(catalog.queries ?? {}).map(([name, contract]) => {
    const args = Object.entries(contract.args);
    return object({ query: { const: name }, args: object(Object.fromEntries(args.map(([key, shape]) => [
      key, { anyOf: [fromState, ...(shape.type === "object" || shape.type === "array" ? [] : [shapeSchema(shape)])] },
    ])), Object.keys(contract.args)) }, args.length ? ["query", "args"] : ["query"]);
  });
  const collections = Object.keys(catalog.collections ?? {});
  if (collections.length) variants.push(object({
    name: fieldKey,
    collection: { enum: collections },
    filters: { type: "array", items: object({
      field: id, op: { enum: ["eq", "ne", "gt", "gte", "lt", "lte"] }, value: { anyOf: [scalar, fromState] },
    }, ["field", "op", "value"]) },
    groupBy: { type: "array", items: object({ field: id, as: fieldKey }, ["field"]) },
    measures: { type: "array", items: { oneOf: [
      object({ op: { const: "sum" }, field: id, as: fieldKey }, ["op", "field", "as"]),
      object({ op: { const: "count" }, as: fieldKey }, ["op", "as"]),
    ] } },
    orderBy: { type: "array", items: object({ field: fieldKey, direction: { enum: ["asc", "desc"] } }, ["field", "direction"]) },
    limit: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  }, ["name", "collection"]));
  if (variants.length) return { type: "array", items: { oneOf: variants } };
}

function catalogPrompt(request: GenerateRequest) {
  const { catalog, schemaVersion, dataCatalog } = request;
  const fields = describeData(request.dataShape, dataCatalog);
  return [
    "Use the registered components, actions and data paths. Put editable fields in state and bind them with state.<field>.",
    ...(schemaVersion === "1.2" ? ["Give the view and each block a stable, unique ID so the host can edit them later. Use state.patch to copy values and apply assignments together. In repeat, use patch.scope=view for shared selection and {from: item.field} for a row value. Conditions combine comparisons recursively with all and any."] : []),
    ...(schemaVersion === "1.2" && (catalog.queries || catalog.collections) ? ["Declare reactive reads in the top-level queries array. Each runs on open and whenever an input bound to state changes. Bind data.<output> for the result and data.<output>Status for loading, ready, empty or error. An empty array produces empty. Put status messages in the view scope as siblings of the results list. Inside a repeat template, item and data both refer to the current row and only its declared fields are available."] : []),
    ...(schemaVersion === "1.2" && catalog.collections ? [
      "Use collection queries for requested aggregations when the catalog permits them. Filter before grouping and aggregating. Each matching row contributes once to count. Order by a projected output field and apply limit after ordering.",
      "A collection query publishes an array at data.<name>. Each row contains the group fields (or their as aliases) and the measure aliases. Example query: {\"name\":\"summary\",\"collection\":\"sales\",\"filters\":[{\"field\":\"branch\",\"op\":\"eq\",\"value\":{\"from\":\"state.branch\"}}],\"groupBy\":[{\"field\":\"product\",\"as\":\"label\"}],\"measures\":[{\"op\":\"sum\",\"field\":\"amount\",\"as\":\"value\"}],\"orderBy\":[{\"field\":\"value\",\"direction\":\"desc\"}],\"limit\":5}. Adapt identifiers to the actual catalog.",
      "Bind all displays of the same totals to the same query result. For BarChart project a string label and numeric value. For Table use those output field names in columns. For a selector, bind to the same state field as the filter and use the catalog's allowed values as options. Changing that state already reruns the query.",
    ] : []),
    `Visual catalog: ${JSON.stringify(catalog)}`,
    `Available data fields: ${JSON.stringify(fields)}`,
    `Registered queries: ${JSON.stringify(dataCatalog?.queries ?? {})}`,
    `User request: ${JSON.stringify(request.prompt)}`,
  ];
}

export function prepareGeneration(request: GenerateRequest) {
  const { catalog, schemaVersion } = request;
  const queries = queriesFor(request);
  return {
    prompt: [
      "Build an Unfol view for the user request. Return a JSON spec using the supplied schema.",
      "Run registered read queries as needed. Bind their results through the returned data path. Use source totals and records.",
      "If a required capability is unavailable, return {ok:false, code:\"MISSING_CAPABILITY\", message:\"…\"}.",
      ...catalogPrompt(request),
    ].join("\n"),
    queryTools: Object.entries(request.dataCatalog?.queries ?? {}).map(([name, query]) => ({
      name, description: query.description,
      inputSchema: object(Object.fromEntries(Object.entries(query.args).map(([arg, shape]) => [arg, shapeSchema(shape)])), Object.keys(query.args)),
    })),
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $defs: { node: nodesFor(request, true), ...(schemaVersion === "1.2" && interactionDefinitions) },
      oneOf: [
        object({
          schemaVersion: { const: schemaVersion }, id: schemaVersion === "1.2" ? id : string, root: node, state: record,
          ...(queries && { queries }),
          ...(schemaVersion === "1.2" && { catalogVersion: catalog.version ? { const: catalog.version } : id }),
        }, schemaVersion === "1.2" ? ["schemaVersion", "id", "root"] : ["schemaVersion", "root"]),
        object({ ok: { const: false }, code: { const: "MISSING_CAPABILITY" }, message: string }, ["ok", "code", "message"]),
      ],
    },
  };
}

export function prepareViewEdit(request: GenerateRequest & { spec: UISpec; baseRevision: number }) {
  const placement = { parentId: id, beforeId: id };
  const queries = queriesFor(request);
  return {
    prompt: [
      "Return a JSON batch of localized Unfol operations against the given revision.",
      "Address blocks by ID. Move or add before a sibling ID, or omit beforeId to append. Replacements keep the existing ID.",
      "To edit data and blocks together, include all changes in one batch. If changing queries, provide the full revised queries array. If adding or removing state fields, provide the full revised state object with their defaults. Omit unchanged sections. Keep the state bindings used by filters that the user wants to retain.",
      `Current revision: ${request.baseRevision}`,
      `Current view: ${JSON.stringify(request.spec)}`,
      ...catalogPrompt(request),
    ].join("\n"),
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $defs: { node: nodesFor(request, true), replacement: nodesFor(request, false),
        ...(request.schemaVersion === "1.2" && interactionDefinitions) },
      ...object({
        baseRevision: { const: request.baseRevision },
        ...(queries && { queries }),
        state: record,
        operations: {
          type: "array", items: { oneOf: [
            object({ op: { const: "move" }, id, ...placement }, ["op", "id", "parentId"]),
            object({ op: { const: "add" }, node, ...placement }, ["op", "node", "parentId"]),
            object({ op: { const: "remove" }, id }, ["op", "id"]),
            object({ op: { const: "replace" }, id, node: { $ref: "#/$defs/replacement" } }, ["op", "id", "node"]),
          ] },
        },
      }, ["baseRevision", "operations"]),
    },
  };
}
