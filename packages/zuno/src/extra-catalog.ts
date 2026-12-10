import type { ComponentContract } from "@unfol/core";

const text = { type: "string" } as const;
const number = { type: "number" } as const;
const boolean = { type: "boolean" } as const;
const label = { ...text, required: true, nonBlank: true } as const;
const className = text;
const selected = { ...text, editable: true } as const;
const checked = { ...boolean, editable: true } as const;
const strings = { type: "array", items: text } as const;
const choices = { type: "array", required: true, items: {
  type: "object", properties: { label, value: text },
} } as const;
const orientation = { ...text, values: ["horizontal", "vertical"] } as const;
const dimensions = { width: number, height: number };
const size = { ...text, values: ["sm", "default", "lg"] } as const;
const variant = { ...text, values: ["default", "outline"] } as const;
const change = ["change"] as const;
const selection = { value: selected, defaultValue: text, disabled: boolean, className };
const disclosure = { open: checked, defaultOpen: boolean, className };
const overlay = {
  ...disclosure, title: label, description: text, closeLabel: text, showClose: boolean,
};

export const extraDefinitions = {
  Card: {
    description: "Group related content. The title and description are optional.",
    acceptsChildren: true,
    props: { className, title: text, description: text, centered: boolean,
      maxWidth: { ...text, values: ["sm", "md", "lg", "full"] } },
  },
  Separator: { description: "Separate adjacent groups.", props: { className, orientation, decorative: boolean } },
  Tabs: {
    description: "Switch between views. Provide one child panel per tab, in the same order. Bind value to selected tab state.",
    acceptsChildren: true, events: change,
    props: { ...selection, label, tabs: choices, orientation },
  },
  Accordion: {
    description: "Show ranked or related sections that expand independently.",
    props: { className, multiple: boolean, defaultValues: strings, values: { ...strings, editable: true },
      items: { type: "array", required: true, items: {
        type: "object", properties: { title: label, content: text },
      } } },
    events: change,
  },
  Collapsible: {
    description: "Expand or collapse children using a labeled trigger.",
    acceptsChildren: true, events: change,
    props: { ...disclosure, title: label, disabled: boolean },
  },
  Dialog: {
    description: "Modal detail or confirmation. Bind open to a boolean state field. In a repeat row, use repeat.state to give each item its own open state. A sibling Button can open it with state.set.",
    acceptsChildren: true, events: change,
    props: { ...overlay, dismissible: boolean, size },
  },
  Drawer: {
    description: "Bottom detail panel that works on narrow screens. Bind open to a boolean in the same scope and open it with a state.set action. Set closeLabel to match the interface language.",
    acceptsChildren: true, events: change,
    props: overlay,
  },
  Carousel: {
    description: "Show the children as horizontal slides with previous and next buttons.",
    acceptsChildren: true,
    props: { className, label, previousLabel: text, nextLabel: text,
      items: { type: "array", items: { type: "object", properties: { title: text, description: text } } } },
  },
  Heading: {
    description: "Show a semantic heading at the specified level.",
    props: { className, text: label, level: { ...text, values: ["h1", "h2", "h3", "h4"] } },
  },
  Image: {
    description: "Show an image from a supplied URL. Describe its meaning in alt, or use an empty alt for decoration.",
    props: { className, src: label, alt: { ...text, required: true }, ...dimensions },
  },
  Avatar: {
    description: "Show an avatar with initials when its image is unavailable.",
    props: { className, name: label, src: text, size },
  },
  Progress: {
    description: "Show progress towards a maximum.",
    props: { className, label, value: { ...number, required: true }, max: number },
  },
  Skeleton: { description: "Placeholder shown while content is loading.", props: { className, ...dimensions } },
  Spinner: { description: "Announce an operation in progress.", props: { className, label, size } },
  Tooltip: {
    description: "Show short help on hover or focus of its trigger.",
    props: { className, label, content: label },
  },
  Popover: {
    description: "Show contextual controls or content from a labeled trigger.",
    acceptsChildren: true, events: change,
    props: { ...disclosure, label, title: text, description: text, content: text },
  },
  Radio: {
    description: "Pick one of several visible options.",
    props: { ...selection, options: choices, label, name: text }, events: change,
  },
  Switch: {
    description: "Switch a setting on or off.",
    props: { className, label, checked, defaultChecked: boolean, disabled: boolean, name: text }, events: change,
  },
  Slider: {
    description: "Change a number within the declared range.",
    props: { className, label, min: number, max: number, step: number, disabled: boolean,
      value: { ...number, editable: true }, defaultValue: number }, events: change,
  },
  Link: {
    description: "Navigate to a URL supplied by the host.",
    props: { className, label, href: { ...text, required: true } }, events: ["press"],
  },
  DropdownMenu: {
    description: "Open a labeled list of choices. Bind value to write the selected item before the select event.",
    props: { ...selection, label, items: choices }, events: ["select"],
  },
  Toggle: {
    description: "Toggle a persistent pressed state.",
    props: { label, className, pressed: checked, defaultPressed: boolean, disabled: boolean, size, variant }, events: change,
  },
  ToggleGroup: {
    description: "Select one or several options as pressed buttons. Bind values to a state array.",
    props: { className, label, items: choices, multiple: boolean, disabled: boolean, size, variant, orientation,
      values: { ...strings, editable: true }, defaultValues: strings }, events: change,
  },
  ButtonGroup: {
    description: "Group related buttons or present a single-choice segmented control using items.",
    acceptsChildren: true, events: change,
    props: { ...selection, label, orientation, items: { ...choices, required: false } },
  },
  Pagination: {
    description: "Choose a page number. Bind page and use change to request records for that page.",
    events: change,
    props: { className, label, page: { ...number, editable: true }, defaultPage: number,
      totalPages: { ...number, required: true }, previousLabel: text, nextLabel: text },
  },
} as const satisfies Record<string, ComponentContract>;
