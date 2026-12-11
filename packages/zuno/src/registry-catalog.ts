import type { ComponentContract } from "@unfol/core";
import { validationProps } from "./form-contracts";

const text = { type: "string" } as const;
const number = { type: "number" } as const;
const boolean = { type: "boolean" } as const;
const label = { ...text, nonBlank: true, required: true } as const;
const className = text;
const strings = { type: "array", items: text } as const;
const value = { ...text, editable: true } as const;
const enums = <const T extends readonly string[]>(values: T) => ({ ...text, values });
const choice = { type: "object", properties: { label, value: text }, optionalProperties: { disabled: boolean } } as const;
const choices = { type: "array", minItems: 1, items: choice, required: true } as const;
const link = { type: "object", properties: { label }, optionalProperties: { href: text, current: boolean } } as const;
const linkItems = { type: "array", minItems: 1, items: link } as const;
const links = { ...linkItems, required: true } as const;
const shape = { className } as const;
const content = { acceptsChildren: true, props: shape } as const;
const change = ["change"] as const;
const fieldEvents = ["change", "focus", "blur"] as const;
const selection = { className, label, value, defaultValue: text, disabled: boolean } as const;
const disclosure = { className, open: { ...boolean, editable: true }, defaultOpen: boolean } as const;
const field = { ...selection, controlId: text, name: text, required: boolean, invalid: boolean, ...validationProps } as const;
const date = {
  ...field, min: text, max: text, month: text, disabledDates: strings,
  locale: enums(["en-US", "en-GB", "es", "es-MX"]), showOutsideDays: boolean, numberOfMonths: number,
} as const;
const range = { type: "object", properties: { from: text, to: text } } as const;
const orientation = enums(["horizontal", "vertical"]);
const command = {
  ...selection, options: { ...choices, items: { ...choice, optionalProperties: { ...choice.optionalProperties, shortcut: text } } },
  placeholder: text, emptyMessage: text,
} as const;

export const iconNames = ["check", "close", "info", "warning", "search", "plus", "minus", "arrow-left", "arrow-right", "chevron-down", "calendar", "menu"] as const;

export const registryDefinitions = {
  AspectRatio: {
    ...content, description: "Keep media in a width-to-height ratio.",
    props: { className, ratio: number },
  },
  Breadcrumb: {
    description: "Show the hierarchy from a root link to the current page.",
    props: { className, label, items: links }, events: ["press"],
  },
  Calendar: {
    description: "Select a date inline. Use YYYY-MM-DD strings for values, limits and disabled dates.",
    props: date, events: fieldEvents,
  },
  DatePicker: {
    description: "Select a date in a popover. Bind value to a YYYY-MM-DD string.",
    props: { ...date, placeholder: text, calendarLabel: text }, events: fieldEvents,
  },
  DateRangePicker: {
    description: "Select a date interval. Bind value to {from, to} using YYYY-MM-DD strings or empty strings.",
    props: { ...date, value: { ...range, editable: true }, defaultValue: range, placeholder: text, calendarLabel: text },
    events: fieldEvents,
  },
  Command: { description: "Search and select a command. Bind value to the command ID.", props: command, events: ["select"] },
  CommandPalette: {
    description: "Search registered commands in a dialog. Bind open and value separately.",
    props: { ...disclosure, ...command, closeLabel: text }, events: ["change", "select"],
  },
  Direction: { ...content, description: "Set writing direction for a group.", props: { className, direction: enums(["ltr", "rtl"]) } },
  Icon: {
    description: "Show a catalog icon. Set label only for a meaningful standalone icon.",
    props: { className, name: { ...enums(iconNames), required: true }, label: text, size: enums(["xs", "sm", "md", "lg", "xl"]) },
  },
  InputGroup: {
    description: "Input with a prefix or suffix such as a unit or currency.",
    props: { ...field, prefix: text, suffix: text, placeholder: text, readOnly: boolean, type: enums(["text", "email", "number", "search", "url", "tel"]) },
    events: fieldEvents,
  },
  InputOTP: {
    description: "Enter a short verification code. Group sizes must add up to length.",
    props: { ...field, length: { ...number, required: true }, groups: { type: "array", items: number },
      autoComplete: text, type: enums(["text", "numeric", "alphanumeric"]) },
    events: [...fieldEvents, "complete"],
  },
  Item: {
    ...content, description: "Group a title, description and actions in a list item.",
    props: { className, title: label, description: text, variant: enums(["default", "outline", "muted"]), size: enums(["default", "sm"]) },
  },
  Kbd: { description: "Show keyboard input.", props: { className, label: text, keys: { ...strings, required: true, minItems: 1 } } },
  Label: { description: "Label a control with a matching controlId.", props: { className, text: label, htmlFor: label } },
  NavigationMenu: {
    description: "Show links and optional submenus.",
    props: { className, label, items: { ...links, items: { ...link, optionalProperties: { ...link.optionalProperties,
      items: linkItems,
    } } } },
    events: ["press"],
  },
  ScrollArea: {
    ...content, description: "Scroll content in a bounded region.",
    props: { className, label, height: number, width: number, orientation: enums(["vertical", "horizontal", "both"]) },
  },
  SelectMenu: {
    description: "Select a labeled option from a styled ZUNO popup.",
    props: { ...field, options: choices, placeholder: text }, events: fieldEvents,
  },
  Sheet: {
    ...content, description: "Open a drawer on any physical side. Bind open to local state.",
    props: { ...disclosure, title: label, description: text, side: enums(["top", "right", "bottom", "left"]),
      triggerLabel: text, closeLabel: text, showClose: boolean, disableOutsidePress: boolean },
    events: change,
  },
  Sidebar: {
    ...content, description: "Show collapsible navigation alongside content.",
    props: { ...disclosure, label, items: links, triggerLabel: text, side: enums(["start", "end"]),
      collapsible: enums(["offcanvas", "icon", "none"]) }, events: ["change", "press"],
  },
  Toast: {
    description: "Announce a timed notification. Bind open to control when it appears.",
    props: { ...disclosure, title: label, description: text, variant: enums(["success", "error", "warning", "info"]),
      timeout: number, closeLabel: text, label: text }, events: change,
  },
  Stepper: {
    description: "Show progress through steps. Bind value to the active step ID.",
    props: { ...selection, orientation, interactive: boolean,
      steps: { ...choices, items: { type: "object", properties: { id: label, label },
        optionalProperties: { description: text, error: boolean, disabled: boolean } } },
      completedLabel: text, errorLabel: text }, events: change,
  },
} as const satisfies Record<string, ComponentContract>;
