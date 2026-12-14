import type { ComponentContract } from "@unfol/core";
import { validationProps } from "./form-contracts";

const text = { type: "string" } as const;
const number = { type: "number" } as const;
const boolean = { type: "boolean" } as const;
const label = { ...text, nonBlank: true, required: true } as const;
const className = text;
const value = { ...text, editable: true } as const;
const enums = <const T extends readonly string[]>(values: T) => ({ ...text, values });
const strings = { type: "array", items: text } as const;
const children = { acceptsChildren: true, props: { className } } as const;
const heading = { className, title: label, description: text, anchor: text } as const;
const textField = { className, label, value, defaultValue: text, disabled: boolean, required: boolean, name: text, controlId: text,
  placeholder: text, ...validationProps } as const;
const fieldEvents = ["change", "focus", "blur"] as const;
const badge = enums(["neutral", "success", "warning", "info", "error"]);
const list = <const T extends Record<string, unknown>, const O extends Record<string, unknown> = Record<never, never>>(
  properties: T, optionalProperties?: O,
) => ({ type: "array", items: { type: "object", properties, ...(optionalProperties && { optionalProperties }) } } as const);
const comparisonRows = list({ label, values: { type: "object" } as const }, { description: text });

export const blockDefinitions = {
  BulkActionsBar: {
    ...children, description: "Show actions for a selection. Bind selectedRows to the table selection to clear it locally.",
    props: { className, label: text, count: number, selectedRows: { ...strings, editable: true }, countLabel: text, clearLabel: text },
    events: ["clear"],
  },
  Cluster: {
    ...children, description: "Wrap related inline controls.",
    props: { className, gap: enums(["2", "3", "4"]), align: enums(["start", "center", "between"]) },
  },
  ComparisonTable: {
    description: "Compare a matrix of features across columns. Row values are keyed by column key.",
    props: { className, caption: label, highlight: text, dimensionLabel: text, includedLabel: text, excludedLabel: text,
      columns: { ...list({ key: label, label }, { description: text }), required: true, minItems: 1 },
      rows: comparisonRows, groups: list({ label, rows: comparisonRows }), density: enums(["comfortable", "compact"]) },
    requiredSources: [["prop.rows", "prop.groups"]],
  },
  ConfirmAction: {
    description: "Ask for confirmation before emitting an action.",
    props: { className, label, title: label, description: label, confirmLabel: text, cancelLabel: text, destructive: boolean, disabled: boolean },
    events: ["confirm"],
  },
  ConnectionStatus: {
    description: "Show the state of a connection.",
    props: { className, status: { ...enums(["connected", "connecting", "degraded", "disconnected"]), required: true }, label: text },
  },
  Container: { ...children, description: "Constrain the width of a view.", props: { className, size: enums(["reading", "form", "content", "dashboard"]) } },
  CopyButton: { description: "Copy a supplied value when clicked.", props: { className, label, value: { ...text, required: true }, disabled: boolean }, events: ["press"] },
  DataToolbar: {
    ...children, description: "Group filters and actions. Optionally expose a bound table density switch.",
    props: { className, countLabel: text, label: text, density: { ...enums(["comfortable", "compact"]), editable: true },
      densityLabel: text, comfortableLabel: text, compactLabel: text }, events: ["change"],
  },
  DescriptionList: {
    description: "Show labeled field values in a definition list.",
    props: { className, layout: enums(["stacked", "inline"]), divided: boolean,
      items: { ...list({ label, text }), required: true } },
  },
  FormSection: { ...children, description: "Group related fields under a legend.", props: { ...heading, disabled: boolean } },
  PageHeader: { ...children, description: "A page title and description with optional action children.", props: heading },
  PageNavigation: {
    description: "Link to named section anchors in the current view.",
    props: { className, label, title: text, offset: number,
      items: { ...list({ id: label, label }, { level: number }), required: true, minItems: 1 } },
  },
  PasswordInput: { description: "An editable password field with an explicit reveal control.",
    props: { ...textField, showLabel: text, hideLabel: text, autoComplete: text }, events: fieldEvents },
  ResponsiveGrid: {
    ...children, description: "Fit as many cards across as the minimum item width allows.",
    props: { className, minWidth: number, gap: enums(["4", "6", "8"]) },
  },
  SaveIndicator: {
    description: "Show the save status.",
    props: { className, status: { ...enums(["idle", "dirty", "saving", "saved", "error"]), required: true }, label: text },
  },
  SearchInput: {
    description: "Edit a search query. Clear restores an empty query.",
    props: { ...textField, loading: boolean, clearable: boolean, clearLabel: text, loadingLabel: text }, events: fieldEvents,
  },
  SectionHeader: {
    ...children, description: "Show a section title, optional metadata and actions.",
    props: { ...heading, level: enums(["h2", "h3", "h4"]), meta: text },
  },
  SplitLayout: {
    ...children, description: "Put the first child in the main area and the other children in a collapsible side panel.",
    props: { className, asideWidth: number, mainMinWidth: number, collapsed: { ...boolean, editable: true },
      defaultCollapsed: boolean, toggleLabel: text }, events: ["change"],
  },
  StatusBadge: { description: "Show a short semantic status.", props: { className, label, status: badge, indicator: boolean } },
  Timeline: {
    description: "Show events in order, with optional times and descriptions.",
    props: { className, label, items: { ...list({ title: label }, { time: text, dateTime: text, description: text, status: badge }), required: true } },
  },
  UserMenu: {
    description: "Show an account menu. Bind value to receive the selected option ID.",
    props: { className, label, name: label, detail: text, src: text, compact: boolean, value,
      items: { ...list({ label, value: text }, { disabled: boolean }), required: true } }, events: ["select"],
  },
  WorkspaceSwitcher: {
    description: "Search workspaces and switch to a selection.",
    props: { className, label, value, defaultValue: text, placeholder: text, emptyMessage: text,
      items: { ...list({ id: label, name: label }, { description: text }), required: true, minItems: 1 } }, events: ["change"],
  },
} as const satisfies Record<string, ComponentContract>;
