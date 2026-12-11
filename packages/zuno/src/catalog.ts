import { starterContracts, type ComponentContract } from "@unfol/core";
import { extraDefinitions } from "./extra-catalog";
import { validationProps } from "./form-contracts";
import { registryDefinitions } from "./registry-catalog";
import { blockDefinitions } from "./block-catalog";

const text = { type: "string" } as const;
const number = { type: "number" } as const;
const boolean = { type: "boolean" } as const;
const label = starterContracts.Button.props.label;
const className = { ...text, description: "Class names available in the host stylesheet." } as const;
const value = { ...text, editable: true, description: "Bind to state for a controlled field." } as const;
const strings = { type: "array", items: text } as const;
const fieldOptions = { className, disabled: boolean, name: text, controlId: text, required: boolean, invalid: boolean, ...validationProps };
const textFieldOptions = {
  ...fieldOptions, value, defaultValue: text, placeholder: text, readOnly: boolean,
  autoComplete: text, minLength: number, maxLength: number,
  inputMode: { ...text, values: ["none", "text", "decimal", "numeric", "tel", "search", "email", "url"] },
} as const;
const selectOptions = {
  ...fieldOptions, value, defaultValue: text, placeholder: text, multiple: boolean, size: number,
  autoComplete: text, disabledOptions: strings,
  values: { ...strings, editable: true, description: "Bind to an array in state for multiple selection." },
  defaultValues: strings,
} as const;
const labeledOptions = {
  type: "array", items: { type: "object", properties: { label, value: text }, optionalProperties: { disabled: boolean } },
} as const;
const headingLevel = { ...text, values: ["h1", "h2", "h3", "h4", "h5", "h6"] } as const;
const gap = {
  ...text, values: ["none", "sm", "md", "lg", "xl"],
  description: "Space between children. Omit for the default 1rem gap.",
} as const;

/** Pick the definitions that the host exposes to the Generator. */
const baseDefinitions = {
  Stack: {
    ...starterContracts.Stack,
    description: "Lay out children vertically by default. Use direction horizontal for related controls in a row that wraps as needed.",
    props: {
      className,
      direction: { ...text, values: ["vertical", "horizontal"] },
      gap,
      align: { ...text, values: ["start", "center", "end", "stretch"], description: "Alignment across the stack's direction." },
      justify: {
        ...text, values: ["start", "center", "end", "between", "around"],
        description: "Distribution along the stack's direction.",
      },
    },
  },
  Grid: {
    ...starterContracts.Grid,
    description: "Arrange compact peers in responsive columns. Use columns \"2\" to limit metrics to two columns when they fit.",
    props: {
      className,
      columns: {
        ...text, values: ["auto", "1", "2", "3", "4", "5", "6"],
        description: "Maximum column count as a string. Uses fewer columns when space is limited. Defaults to auto.",
      },
      gap,
    },
  },
  Section: {
    ...starterContracts.Section,
    props: { ...starterContracts.Section.props, className, description: text, headingLevel, anchor: text },
  },
  Text: {
    description: "Show an instruction, explanation or supporting text.",
    props: {
      text: { ...text, required: true },
      hidden: boolean, role: { ...text, values: ["status", "alert"] },
      className,
      variant: { ...text, values: ["body", "muted", "lead", "small", "caption", "blockquote", "code", "h1", "h2", "h3", "h4"] },
    },
  },
  Badge: {
    description: "Show a short status label. Include the status in the label.",
    props: {
      label, className,
      variant: { ...text, values: ["default", "secondary", "outline", "destructive"] },
    },
  },
  Alert: {
    description: "Show an important notice with a title and an explanation when needed.",
    props: {
      title: label,
      className, description: text,
      variant: { ...text, values: ["default", "success", "warning", "info", "destructive"] },
    },
  },
  Button: {
    ...starterContracts.Button,
    props: {
      ...starterContracts.Button.props,
      className, loading: boolean, type: { ...text, values: ["button", "submit"] },
      size: { ...text, values: ["default", "sm", "lg", "icon"] },
      variant: { ...text, values: ["default", "secondary", "outline", "destructive", "ghost", "link"] },
    },
  },
  TextField: {
    ...starterContracts.TextField,
    props: {
      label, ...textFieldOptions,
      type: { ...text, values: ["text", "search", "email", "tel", "url", "password", "number", "date", "datetime-local", "month", "time", "week"] },
      min: text, max: text, step: text, pattern: text,
    },
    events: ["change", "focus", "blur", "submit"],
  },
  Textarea: {
    description: "Edit a multi-line draft. Bind value to state.",
    props: { label, ...textFieldOptions, rows: number, cols: number, wrap: { ...text, values: ["soft", "hard", "off"] } },
    events: ["change", "focus", "blur"],
  },
  Filter: {
    ...starterContracts.Filter,
    props: { ...starterContracts.Filter.props, ...selectOptions },
    events: ["change", "focus", "blur"],
  },
  Select: {
    description: "Choose a value from labeled options. Bind value to state and use change to trigger a registered action.",
    props: {
      label, ...selectOptions, options: labeledOptions,
      groups: { type: "array", items: { type: "object", properties: { label, options: labeledOptions } } },
    },
    events: ["change", "focus", "blur"],
  },
  Checkbox: {
    description: "Toggle a binary choice. Bind checked to state.",
    props: {
      label, ...fieldOptions, checked: { ...boolean, editable: true },
      defaultChecked: boolean, indeterminate: boolean, readOnly: boolean, value: text, uncheckedValue: text,
    },
    events: ["change", "focus", "blur"],
  },
  Table: {
    ...starterContracts.Table,
    description: "Show records. For custom cells, repeat TableRow with TableCell children and omit rows. Enable sortable or set it per column. Use pageSize to paginate and selectable with rowKey for plain rows or the repeat key.",
    acceptsChildren: true,
    childTypes: ["TableRow"],
    requiredSources: [["prop.columns", "prop.columnDefinitions"], ["prop.rows", "children", "repeat"]],
    constraints: [
      { fields: "columns", records: "rows" },
      { fields: "columnDefinitions", records: "rows", fieldKey: "field" },
    ],
    props: {
      ...starterContracts.Table.props, className, emptyMessage: text, caption: text, containerClassName: className,
      columns: { ...strings, minItems: 1 }, rows: { ...starterContracts.Table.props.rows, required: false },
      columnDefinitions: {
        type: "array", minItems: 1, items: { type: "object",
          properties: { field: { ...text, nonBlank: true }, label },
          optionalProperties: { align: { ...text, values: ["start", "center", "end"] }, sortable: boolean },
        },
      },
      density: { ...text, values: ["comfortable", "compact"] },
      sortable: boolean, selectable: boolean, rowKey: text,
      sortBy: value, sortDirection: { ...text, values: ["asc", "desc"], editable: true },
      selectedRows: { ...strings, editable: true },
      pageSize: number, page: { ...number, editable: true },
      previousLabel: text, nextLabel: text, selectRowLabel: text, paginationLabel: text,
    },
    events: ["sort", "selectionChange", "pageChange"],
  },
  Metric: {
    ...starterContracts.Metric,
    props: {
      ...starterContracts.Metric.props, className, comparison: text,
      trend: { ...text, description: "Visible text for a change, such as +12%." },
      trendDirection: { ...text, values: ["up", "down", "flat"] },
      trendSentiment: { ...text, values: ["positive", "negative", "neutral"] },
    },
  },
} as const satisfies Record<string, ComponentContract>;

export const zunoComponentDefinitions = {
  ...baseDefinitions,
  ...extraDefinitions,
  ...registryDefinitions,
  ...blockDefinitions,
  StatCard: baseDefinitions.Metric,
  RadioGroup: extraDefinitions.Radio,
  NativeSelect: baseDefinitions.Select,
  Typography: baseDefinitions.Text,
  Input: baseDefinitions.TextField,
};
