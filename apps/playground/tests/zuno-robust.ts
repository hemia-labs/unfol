import type { UIAction, UINode, UISpec } from "@unfol/runtime";

let serial = 0;
function node(type: string, props: UINode["props"] = {}, options: Omit<UINode, "type" | "props"> = {}): UINode {
  return { id: `${type.toLowerCase()}-${++serial}`, type, props, ...options };
}

const set = (path: string, value: string | number | boolean): UIAction =>
  ({ action: "state.set", setState: { path: `state.${path}`, value } });
const northSouth = [{ label: "North", value: "n" }, { label: "South", value: "s" }];
const commands = [{ label: "Refresh", value: "refresh" }, { label: "Export", value: "export" }];
const links = [{ label: "Home", href: "#home" }, { label: "Reports", href: "#reports" }];
const text = (content: string) => node("Text", { text: content });

export const robustDepartures = [
  { Destination: "Riverfront", Time: "08:15", Platform: 3 },
  { Destination: "North Station", Time: "08:10", Platform: 1 },
  { Destination: "Airport", Time: "09:00", Platform: 2 },
];

export const robustZunoSpec: UISpec = {
  id: "robust", schemaVersion: "1.2",
  state: { branch: "", product: "plato", result: "", sort: "", direction: "asc", page: 1, selected: [] },
  root: node("Stack", {}, { children: [
    node("Form", { label: "Required selections" }, { on: { submit: set("result", "Selection accepted") }, children: [
      node("Select", { label: "Default priority", required: true, options: [{ label: "Normal", value: "normal" }] }),
      node("Select", { label: "Branch", required: true, placeholder: "Choose branch", options: northSouth,
        checks: [{ type: "required", message: "Choose an available branch" }] }, { bind: { value: "state.branch" } }),
      node("Button", { type: "submit", label: "Validate selections" }),
      node("Text", {}, { bind: { text: "state.result" } }),
    ] }),
    node("Combobox", { label: "Product", showClear: true, clearLabel: "Clear product filter", clearValue: "all",
      options: [{ label: "All products", value: "all" }, { label: "Plato", value: "plato" }],
    }, { bind: { value: "state.product" } }),
    node("ButtonGroup", { label: "Unavailable actions", disabled: true }, { children: [node("Button", { label: "Archive" })] }),
    node("Grid", { columns: "3", gap: "md" }, { children: [
      node("GridItem", { span: 2, className: "audit-span" }, { children: [text("Wide panel")] }),
      node("GridItem", { span: 1 }, { children: [text("Side panel")] }),
    ] }),
    node("Accordion", {}, { children: [
      node("AccordionItem", { title: "More about trains", value: "info" }, { children: [node("Button", { label: "Book train" })] }),
    ] }),
    node("BulkActionsBar", { label: "Chosen rows", clearLabel: "Clear chosen" }, { bind: { selectedRows: "state.selected" } }),
    node("Table", { label: "Movements", sortable: true, selectable: true, pageSize: 1, paginationLabel: "Movement pages",
      columnDefinitions: [{ field: "Destination", label: "Destination" }, { field: "Platform", label: "Track", align: "end" },
        { field: "notes", label: "Notes", sortable: false }],
    }, { bind: { sortBy: "state.sort", sortDirection: "state.direction", page: "state.page", selectedRows: "state.selected" },
      repeat: { from: "data.departures", key: "Destination", state: { note: "" },
        template: node("TableRow", {}, { children: [
          node("TableCell", { rowHeader: true }, { bind: { text: "item.Destination" } }),
          node("TableCell", { align: "end" }, { bind: { number: "item.Platform" } }),
          node("TableCell", {}, { children: [node("Input", { label: "Row note" }, { bind: { value: "state.note" } })] }),
        ] }),
      } },
    ),
  ] }),
};

export const registryZunoSpec: UISpec = {
  id: "registry", schemaVersion: "1.2",
  state: { day: "2026-12-11", date: "", range: { from: "", to: "" }, select: "", step: "one", toast: false, command: "", palette: false,
    menu: "", workspace: "n", sheet: false, query: "freight", message: "" },
  root: node("Container", { size: "dashboard" }, { children: [node("Stack", {}, { children: [
    node("PageHeader", { title: "Control registry", anchor: "home" }),
    node("SectionHeader", { title: "Reports", anchor: "reports", meta: "Updated" }),
    node("PageNavigation", { label: "Page sections", items: [{ id: "reports", label: "Reports" }] }),
    node("Breadcrumb", { label: "Location", items: links }),
    node("AspectRatio", { ratio: 4 }, { children: [text("Aspect panel")] }),
    node("Direction", { direction: "rtl", className: "test-direction" }, { children: [text("Right to left")] }),
    node("Icon", { name: "check", label: "Checked icon" }),
    node("Calendar", { label: "Calendar days", month: "2026-12-01" }, { bind: { value: "state.day" } }),
    node("DatePicker", { label: "Choose day", calendarLabel: "Date picker calendar", month: "2026-12-01" }, { bind: { value: "state.date" } }),
    node("DateRangePicker", { label: "Choose interval", calendarLabel: "Range calendar", month: "2026-12-01", numberOfMonths: 1 },
      { bind: { value: "state.range" } }),
    node("FormSection", { title: "Editable controls" }, { children: [
      node("InputGroup", { label: "Freight cost", prefix: "$", suffix: "USD" }),
      node("InputOTP", { label: "Verification code", length: 4, groups: [2, 2] }),
      node("SelectMenu", { label: "Styled select", options: northSouth }, { bind: { value: "state.select" } }),
      node("PasswordInput", { label: "Password", defaultValue: "secret" }),
      node("SearchInput", { label: "Search shipments", clearLabel: "Clear shipments" }, { bind: { value: "state.query" } }),
      node("Label", { text: "Extra label", htmlFor: "extra-control" }),
      node("Input", { label: "Labeled field", controlId: "extra-control" }),
    ] }),
    node("Command", { label: "Search commands", options: commands }, { bind: { value: "state.command" } }),
    node("Button", { label: "Open palette" }, { on: { press: set("palette", true) } }),
    node("CommandPalette", { label: "Command palette", options: commands }, { bind: { open: "state.palette" } }),
    node("Kbd", { keys: ["Ctrl", "K"], label: "Shortcut" }),
    node("Item", { title: "Item title", description: "An item" }),
    node("NavigationMenu", { label: "Main navigation", items: links }),
    node("ScrollArea", { label: "Scrollable content", height: 70 }, { children: [text("Scrollable label")] }),
    node("Sheet", { title: "Sheet detail", triggerLabel: "Open sheet", closeLabel: "Close sheet", side: "left" },
      { bind: { open: "state.sheet" }, children: [text("Sheet panel")] }),
    node("Sidebar", { label: "Sidebar", items: links }, { children: [text("Sidebar content")] }),
    node("Button", { label: "Show notification" }, { on: { press: set("toast", true) } }),
    node("Toast", { title: "Notice delivered", closeLabel: "Dismiss notice", timeout: 0 }, { bind: { open: "state.toast" } }),
    node("Stepper", { label: "Delivery progress", interactive: true, steps: [{ id: "one", label: "Start" }, { id: "two", label: "Complete" }] },
      { bind: { value: "state.step" } }),
    node("Cluster", {}, { children: [text("Clustered content")] }),
    node("ComparisonTable", { caption: "Comparison", columns: [{ key: "plan", label: "Plan" }], rows: [{ label: "Included", values: { plan: true } }] }),
    node("ConfirmAction", { label: "Confirm an action", title: "Confirm shipment", description: "This updates the shipment.",
      confirmLabel: "Ship now", cancelLabel: "Go back" }, { on: { confirm: set("message", "Shipment confirmed") } }),
    node("ConnectionStatus", { status: "connected", label: "Connection available" }),
    node("CopyButton", { label: "Copy tracking code", value: "NORTH-1" }),
    node("DataToolbar", { countLabel: "23 shipments", density: "compact" }, { children: [text("Table controls")] }),
    node("DescriptionList", { items: [{ label: "Carrier", text: "Rail" }] }),
    node("ResponsiveGrid", {}, { children: [text("Responsive card")] }),
    node("SaveIndicator", { status: "saved", label: "Draft saved" }),
    node("SplitLayout", { toggleLabel: "Toggle details" }, { children: [text("Main area"), text("Details area")] }),
    node("StatusBadge", { status: "success", label: "Ready" }),
    node("StatCard", { label: "Total", value: 5 }),
    node("Timeline", { label: "Shipment timeline", items: [{ title: "Arrived", time: "9 am", status: "success" }] }),
    node("UserMenu", { label: "Account options", name: "Ana López", items: commands }, { bind: { value: "state.menu" } }),
    node("WorkspaceSwitcher", { label: "Workspace", items: [{ id: "n", name: "North office" }, { id: "s", name: "South office" }] },
      { bind: { value: "state.workspace" } }),
    node("Text", {}, { bind: { text: "state.message" } }),
  ] })] }),
};
