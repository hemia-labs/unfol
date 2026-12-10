import type { ComponentContract } from "@unfol/core";
import { validationProps } from "./form-contracts";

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
  optionalProperties: { disabled: boolean },
} } as const;
const orientation = { ...text, values: ["horizontal", "vertical"] } as const;
const dimensions = { width: number, height: number };
const size = { ...text, values: ["sm", "default", "lg"] } as const;
const variant = { ...text, values: ["default", "outline"] } as const;
const change = ["change"] as const;
const selection = { value: selected, defaultValue: text, disabled: boolean, className };
const disclosure = { open: checked, defaultOpen: boolean, className };
const placement = {
  side: { ...text, values: ["top", "right", "bottom", "left", "inline-end", "inline-start"] },
  align: { ...text, values: ["start", "center", "end"] },
  sideOffset: number,
} as const;
const sectionLayout = { ...text, values: ["default", "sections"] } as const;
const fieldOptions = { ...validationProps, name: text, required: boolean, invalid: boolean };
const overlay = {
  ...disclosure, title: label, description: text, closeLabel: text, showClose: boolean, layout: sectionLayout,
};

const part = (description: string) => ({ description, acceptsChildren: true, props: { className } } as const);
const titlePart = (description: string) => ({
  ...part(description), props: { className, title: text, description: text },
} as const);

export const extraDefinitions = {
  Card: {
    description: "Group related content. When using CardHeader, CardContent and CardFooter children set layout to sections.",
    acceptsChildren: true,
    props: { className, title: text, description: text, centered: boolean, layout: sectionLayout,
      maxWidth: { ...text, values: ["sm", "md", "lg", "full"] } },
  },
  Separator: { description: "Separate adjacent groups.", props: { className, orientation, decorative: boolean } },
  Tabs: {
    description: "Switch between views. Provide one child panel per tab, in the same order. Bind value to selected tab state.",
    acceptsChildren: true, events: change,
    props: { ...selection, label, tabs: choices, orientation,
      variant: { ...text, values: ["segmented", "underline", "ghost", "solid"] },
      shape: { ...text, values: ["rounded", "pill"] },
      indicatorPosition: { ...text, values: ["top", "bottom"] },
      activateOnFocus: boolean,
    },
  },
  Accordion: {
    description: "Show related sections. Use items for text or AccordionItem children for interactive content.",
    acceptsChildren: true, childTypes: ["AccordionItem"],
    requiredSources: [["prop.items", "children", "repeat"]],
    props: { className, multiple: boolean, disabled: boolean, orientation, hiddenUntilFound: boolean,
      defaultValues: strings, values: { ...strings, editable: true },
      items: { type: "array", items: {
        type: "object", properties: { title: label, content: text },
        optionalProperties: { value: text, disabled: boolean },
      } } },
    events: change,
  },
  AccordionItem: {
    ...part("An Accordion section with arbitrary child content."),
    props: { className, title: label, value: label, disabled: boolean },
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
    props: { ...overlay, disableOutsidePress: boolean },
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
    props: { className, src: text, alt: { ...text, required: true }, ...dimensions, fallbackSrc: text,
      loading: { ...text, values: ["lazy", "eager"] },
      fit: { ...text, values: ["contain", "cover", "fill", "none", "scale-down"] },
    },
  },
  Avatar: {
    description: "Show an avatar with initials when its image is unavailable.",
    props: { className, name: label, src: text, size },
  },
  Progress: {
    description: "Show progress towards a maximum.",
    props: { className, label, value: { ...number, required: true }, max: number },
  },
  Skeleton: { description: "Placeholder shown while content is loading.", props: { className, ...dimensions, rounded: boolean } },
  Spinner: { description: "Announce an operation in progress.", props: { className, label, size } },
  Tooltip: {
    description: "Show short help on hover or focus of its trigger.",
    props: { className, label, content: label, ...placement, delay: number, closeDelay: number },
  },
  Popover: {
    description: "Show contextual controls or content from a labeled trigger.",
    acceptsChildren: true, events: change,
    props: { ...disclosure, ...placement, label, title: text, description: text, content: text,
      modal: boolean, closeLabel: text, disabled: boolean },
  },
  Radio: {
    description: "Pick one of several visible options.",
    props: { ...selection, ...fieldOptions, options: choices, label }, events: ["change", "focus", "blur"],
  },
  Switch: {
    description: "Switch a setting on or off.",
    props: { className, ...fieldOptions, label, checked, defaultChecked: boolean, disabled: boolean, readOnly: boolean },
    events: ["change", "focus", "blur"],
  },
  Slider: {
    description: "Change a number within the declared range.",
    props: { className, label, min: number, max: number, step: number, disabled: boolean,
      value: { ...number, editable: true }, defaultValue: number,
      values: { type: "array", minItems: 2, items: number, editable: true }, defaultValues: { type: "array", minItems: 2, items: number },
      orientation, name: text, thumbLabels: strings, showValue: boolean, locale: text,
      minStepsBetweenValues: number,
    }, events: ["change", "commit"],
  },
  Link: {
    description: "Navigate to a URL supplied by the host.",
    props: { className, label, href: { ...text, required: true }, newTab: boolean }, events: ["press"],
  },
  DropdownMenu: {
    description: "Open a labeled list of choices. Bind value to write the selected item before the select event.",
    props: { ...selection, ...placement, label, items: choices }, events: ["select"],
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
  Combobox: {
    description: "Search labeled options by typing. Bind value to state and handle change when an option is selected. Bind options to host data.",
    props: { ...selection, ...fieldOptions, ...placement, label, options: choices, placeholder: text, controlId: text,
      emptyMessage: text, showClear: boolean, showTrigger: boolean, clearLabel: text, triggerLabel: text,
      clearValue: { ...text, description: "Value written on clear. For a filter with an All option, set this to that option's value." } },
    events: ["change", "focus", "blur"],
  },
  Field: {
    description: "Group related controls under a label with shared help or error text. Individual fields support their own checks.",
    acceptsChildren: true,
    props: { className, label, helpText: text, errorMessage: text, disabled: boolean },
  },
  Form: {
    description: "Validate all visible fields before emitting submit. Use a Button with type submit inside it and wire Form.on.submit. Do not nest forms.",
    acceptsChildren: true, props: { className, label }, events: ["submit"],
  },
  AlertDialog: {
    description: "Confirm explicitly before a consequential action. Bind open to state. Wire confirm or cancel to actions.",
    acceptsChildren: true,
    props: { ...disclosure, title: label, description: label, confirmLabel: label, cancelLabel: label, destructive: boolean },
    events: ["change", "confirm", "cancel"],
  },
  Empty: {
    description: "Show an empty state with optional children as recovery actions.",
    acceptsChildren: true, props: { className, title: label, description: text },
  },
  CardHeader: titlePart("Card header. Use under Card with layout sections."),
  CardContent: part("Card body. Use under Card with layout sections."),
  CardFooter: part("Card actions. Use under Card with layout sections."),
  DialogHeader: part("Additional header content. Use under Dialog with layout sections."),
  DialogContent: part("Dialog body. Use under Dialog with layout sections."),
  DialogFooter: part("Dialog actions. Use under Dialog with layout sections."),
  DrawerHeader: part("Additional header content. Use under Drawer with layout sections."),
  DrawerContent: part("Drawer body. Use under Drawer with layout sections."),
  DrawerFooter: part("Drawer actions. Use under Drawer with layout sections."),
  TableRow: {
    ...part("Table body row. Use as the Table repeat template, with only TableCell children."),
    childTypes: ["TableCell"],
  },
  GridItem: {
    ...part("A Grid child that occupies up to span columns when they fit."),
    props: { className, span: number },
  },
  TableCell: {
    ...part("Table cell. Add child components or bind text or number to a field."),
    props: { className, text, number, align: placement.align, numeric: boolean, rowHeader: boolean },
  },
} as const satisfies Record<string, ComponentContract>;
