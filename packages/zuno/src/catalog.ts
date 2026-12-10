import { starterContracts, type ComponentContract } from "@unfol/core";

const text = { type: "string" } as const;
const label = starterContracts.Button.props.label;
const disabled = { type: "boolean" } as const;
const fieldOptions = { placeholder: text, disabled };

/** Pick the definitions that the host exposes to the Generator. */
export const zunoComponentDefinitions = {
  Stack: starterContracts.Stack,
  Grid: starterContracts.Grid,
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
