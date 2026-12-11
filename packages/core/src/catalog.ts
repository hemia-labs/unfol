import type { ViewQueryCatalog } from "./queries";
import type { CollectionCatalog } from "./collection-query";
import type { UINode } from "./index";

export type CatalogVersion = { version?: string; compatibleVersions?: readonly string[] };
export type FieldConstraint = { fields: string; records: string; fieldKey?: string };

export type Shape = (
  | { type: "string"; nonBlank?: true; values?: readonly string[] }
  | { type: "number" | "boolean" }
  | { type: "array"; items?: Shape; minItems?: number }
  | { type: "object"; properties?: Record<string, Shape>; optionalProperties?: Record<string, Shape> }
) & { description?: string };

export type PropContract = Shape & { editable?: boolean; required?: boolean };
export type RequiredSource = `prop.${string}` | "children" | "repeat";

export type ComponentContract = {
  description?: string;
  /** Guidance for composing a view with this component. */
  layout?: {
    preferredWidth?: "compact" | "full";
    variants?: Readonly<Record<string, string>>;
  };
  props?: Record<string, PropContract>;
  constraints?: readonly FieldConstraint[];
  events?: readonly string[];
  /** Restrict the actions that may be wired to a declared event. */
  eventActions?: Readonly<Record<string, readonly string[]>>;
  acceptsChildren?: boolean;
  /** Accepted types for direct children and the direct repeat template. */
  childTypes?: readonly string[];
  /** Each group requires at least one declared source. */
  requiredSources?: readonly (readonly RequiredSource[])[];
};

export type ActionContract = {
  description: string;
  args: Record<string, Shape>;
  updates?: readonly string[];
  result?: Shape;
};

/** The serializable metadata can be shared with every renderer and the Generator. */
export type Catalog = CatalogVersion & {
  queries?: ViewQueryCatalog;
  collections?: CollectionCatalog;
  components: Record<string, ComponentContract>;
  actions: Record<string, ActionContract>;
  /** Prepare the model request and require addressable blocks when generating schema 1.2 views. */
  editableViews?: boolean;
  /** Host guidance for arranging components. Provider adapters receive it with the catalog. */
  composition?: readonly string[];
  /** Nodes or links the host requires when generating or revalidating a saved view. */
  required?: readonly UINode[];
};

export function catalogEntry<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function everyItem(values: readonly unknown[], predicate: (value: unknown) => boolean): boolean {
  for (let index = 0; index < values.length; index++) {
    if (!Object.hasOwn(values, index) || !predicate(values[index])) return false;
  }
  return true;
}

export function matchesShape(value: unknown, shape: Shape): boolean {
  switch (shape.type) {
    case "array": {
      const { items } = shape;
      return Array.isArray(value) && (shape.minItems === undefined || value.length >= shape.minItems) &&
        (!items || everyItem(value, item => matchesShape(item, items)));
    }
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value) &&
        Object.entries(shape.properties ?? {}).every(([name, child]) =>
          Object.hasOwn(value, name) && matchesShape((value as Record<string, unknown>)[name], child)) &&
        (!shape.optionalProperties || Object.entries(shape.optionalProperties).every(([name, child]) =>
          !Object.hasOwn(value, name) || matchesShape((value as Record<string, unknown>)[name], child)));
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "string":
      return typeof value === "string" && (!shape.nonBlank || value.trim().length > 0) &&
        (!shape.values || shape.values.includes(value));
    default:
      return typeof value === shape.type;
  }
}

export function recordFieldNames(value: unknown, fieldKey?: string): string[] | undefined {
  if (!Array.isArray(value)) return;
  const names = fieldKey === undefined ? value : Array.from(value, entry =>
    entry && typeof entry === "object" ? catalogEntry(entry as Record<string, unknown>, fieldKey) : undefined);
  return everyItem(names, name => typeof name === "string") ? names : undefined;
}

export function recordsHaveFields(fields: readonly string[], records: unknown): boolean {
  const required = [...new Set(fields)];
  return Array.isArray(records) && everyItem(records, record =>
    record !== null && typeof record === "object" && !Array.isArray(record) &&
    required.every(field => Object.hasOwn(record, field)));
}

export function allowsEventAction(component: ComponentContract, event: string, action: string): boolean {
  const allowed = catalogEntry(component.eventActions, event);
  return !allowed || allowed.includes(action);
}

export function rejectsChild(component: ComponentContract, node: UINode): string | undefined {
  const types = component.childTypes;
  if (!types) return;
  return node.children?.find(child => !types.includes(child.type))?.type ??
    (node.repeat && !types.includes(node.repeat.template.type) ? node.repeat.template.type : undefined);
}

export function missingRequiredSource(component: ComponentContract, node: UINode): readonly RequiredSource[] | undefined {
  return component.requiredSources?.find(group => !group.some(source => {
    if (source === "children") return Boolean(node.children?.length);
    if (source === "repeat") return Boolean(node.repeat);
    const name = source.slice(5);
    return [node.props, node.bind, node.conditions].some(values => values && Object.hasOwn(values, name));
  }));
}
