import { starterContracts, type ComponentContract } from "@unfol/core";

const text = { type: "string" } as const;
const label = starterContracts.Button.props.label;
const disabled = { type: "boolean" } as const;
const fieldOptions = { placeholder: text, disabled };
const gap = {
  ...text, values: ["none", "sm", "md", "lg", "xl"],
  description: "Space between children. Omit for the default 1rem gap.",
} as const;

/** Pick the definitions that the host exposes to the Generator. */
export const zunoComponentDefinitions = {
  Stack: {
    ...starterContracts.Stack,
    description: "Lay out children vertically by default. Use direction horizontal for related controls in a row that wraps as needed.",
    props: {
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
      columns: {
        ...text, values: ["auto", "1", "2", "3", "4", "5", "6"],
        description: "Maximum column count as a string. Uses fewer columns when space is limited. Defaults to auto.",
      },
      gap,
    },
  },
  Section: {
    ...starterContracts.Section,
    props: { ...starterContracts.Section.props, description: text },
  },
  Text: {
    description: "Show an instruction, explanation or supporting text.",
    props: {
      text: { ...text, required: true },
      variant: { ...text, values: ["body", "muted"] },
    },
  },
  Badge: {
    description: "Show a short status label. Include the status in the label.",
    props: {
      label,
      variant: { ...text, values: ["default", "secondary", "outline", "destructive"] },
    },
  },
  Alert: {
    description: "Show an important notice with a title and an explanation when needed.",
    props: {
      title: label,
      description: text,
      variant: { ...text, values: ["default", "success", "warning", "info", "destructive"] },
    },
  },
  Button: {
    ...starterContracts.Button,
    props: {
      ...starterContracts.Button.props,
      variant: { ...text, values: ["default", "secondary", "outline", "destructive"] },
    },
  },
  TextField: {
    ...starterContracts.TextField,
    props: { ...starterContracts.TextField.props, ...fieldOptions },
  },
  Textarea: {
    description: "Edit a multi-line draft. Bind value to state.",
    props: { ...starterContracts.TextField.props, ...fieldOptions },
  },
  Filter: starterContracts.Filter,
  Select: {
    description: "Choose a value from labeled options. Bind value to state and use change to trigger a registered action.",
    props: {
      label, ...fieldOptions, value: starterContracts.Filter.props.value,
      options: { type: "array", required: true, items: { type: "object", properties: { label, value: text } } },
    },
    events: ["change"],
  },
  Checkbox: {
    description: "Toggle a binary choice. Bind checked to state.",
    props: { label, checked: { ...disabled, required: true, editable: true }, disabled },
    events: ["change"],
  },
  Table: {
    ...starterContracts.Table,
    props: { ...starterContracts.Table.props, emptyMessage: text },
  },
  Metric: starterContracts.Metric,
} as const satisfies Record<string, ComponentContract>;
