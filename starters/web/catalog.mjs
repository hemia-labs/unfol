import { zunoComponentDefinitions } from "@unfol/zuno/catalog";

const names = [
  "Stack", "Grid", "Section", "Card", "Heading", "Text", "Badge", "Button",
  "TextField", "Textarea", "Select", "Checkbox", "Dialog", "Tabs", "Table", "TableRow", "TableCell",
];

export const catalog = {
  editableViews: true,
  components: Object.fromEntries(names.map(name => [name, zunoComponentDefinitions[name]])),
  actions: {},
};
