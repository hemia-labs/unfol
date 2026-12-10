import { zunoComponentDefinitions } from "@unfol/zuno/catalog";

const names = [
  "Stack", "Grid", "Section", "Card", "Heading", "Text", "Badge", "Button",
  "TextField", "Textarea", "Select", "Checkbox", "Dialog", "Tabs", "Table",
];

export const catalog = {
  editableViews: true,
  components: Object.fromEntries(names.map(name => [name, zunoComponentDefinitions[name]])),
  actions: {},
};
