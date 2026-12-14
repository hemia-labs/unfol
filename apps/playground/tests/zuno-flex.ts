import type { UIAction, UISpec } from "@unfol/runtime";

const set = (path: string, value: string | boolean): UIAction => ({
  action: "state.set", setState: { path: `state.${path}`, value },
});
const required = (message: string) => ({ type: "required", message });
const options = [
  { label: "North Station", value: "North" },
  { label: "Riverfront", value: "South" },
  { label: "Airport", value: "East" },
];

export const flexibleZunoSpec: UISpec = {
  id: "departures", schemaVersion: "1.2",
  state: { line: "North", confirmation: false, message: "", range: [10, 30] },
  root: { id: "surface", type: "Stack", children: [
    { id: "filter", type: "Combobox", props: { label: "Find a station", options, emptyMessage: "No matching stations", side: "bottom" },
      bind: { value: "state.line" }, on: { change: { action: "departures.filter", args: { line: { from: "state.line" } } } } },
    { id: "tabs", type: "Tabs", props: { label: "Departure views", variant: "underline", indicatorPosition: "top", tabs: [
      { label: "Departures", value: "details" }, { label: "Settings", value: "settings" }, { label: "Archive", value: "old", disabled: true },
    ] }, children: [
      { id: "table", type: "Table", props: { label: "Scheduled departures", emptyMessage: "No departures found", columnDefinitions: [
        { field: "Destination", label: "Station" }, { field: "Platform", label: "Track", align: "end" },
        { field: "actions", label: "Actions" },
      ] }, repeat: { from: "data.departures", key: "Destination", state: { open: false, note: "", saved: "", acknowledged: false },
        template: { id: "departure", type: "TableRow", children: [
          { id: "station", type: "TableCell", props: { rowHeader: true }, bind: { text: "item.Destination" } },
          { id: "track", type: "TableCell", props: { align: "end" }, bind: { number: "item.Platform" } },
          { id: "actions", type: "TableCell", children: [
            { id: "trigger", type: "Button", props: { label: "Open draft", size: "sm" }, on: { press: set("open", true) } },
            { id: "drawer", type: "Drawer", props: { closeLabel: "Close draft", layout: "sections" },
              bind: { title: "item.Destination", open: "state.open" }, children: [
                { id: "body", type: "DrawerContent", children: [
                  { id: "form", type: "Form", props: { label: "Dispatch draft" }, on: { submit: set("saved", "Draft validated") }, children: [
                    { id: "field", type: "Field", props: { label: "Dispatch", helpText: "Review the note before confirming." }, children: [
                      { id: "note", type: "Input", props: {
                        label: "Note", validateOn: "submit", checks: [required("Enter a note"),
                          { type: "minLength", args: { limit: 4 }, message: "Use at least 4 characters" }],
                      }, bind: { value: "state.note" } },
                      { id: "ack", type: "Switch", props: { label: "Reviewed", checks: [required("Confirm the review")] },
                        bind: { checked: "state.acknowledged" } },
                    ] },
                    { id: "footer", type: "DrawerFooter", children: [
                      { id: "save", type: "Button", props: { label: "Validate draft", type: "submit" } },
                      { id: "saved", type: "Text", bind: { text: "state.saved" } },
                    ] },
                  ] },
                ] },
              ] },
          ] },
        ] },
      } },
      { id: "card", type: "Card", props: { layout: "sections" }, children: [
        { id: "card-header", type: "CardHeader", props: { title: "Range and confirmation" } },
        { id: "card-body", type: "CardContent", children: [
          { id: "range", type: "Slider", props: { label: "Distance", min: 0, max: 50, showValue: true, thumbLabels: ["Minimum", "Maximum"] },
            bind: { values: "state.range" } },
          { id: "empty", type: "Empty", props: { title: "No drafts yet", description: "Drafts appear here." } },
          { id: "popup", type: "Popover", props: { label: "More details", content: "Additional details", side: "right", closeLabel: "Dismiss details" } },
          { id: "code", type: "Input", props: { label: "Dispatch code", checks: [required("Enter a code")] },
            on: { submit: set("message", "Code accepted") } },
        ] },
        { id: "card-footer", type: "CardFooter", children: [
          { id: "confirm", type: "Button", props: { label: "Review dispatch" }, on: { press: set("confirmation", true) } },
          { id: "alert", type: "AlertDialog", props: {
            title: "Confirm dispatch", description: "This will mark the dispatch as reviewed.", confirmLabel: "Mark reviewed", cancelLabel: "Back",
          }, bind: { open: "state.confirmation" }, on: { confirm: set("message", "Dispatch reviewed") } },
          { id: "receipt", type: "Text", bind: { text: "state.message" } },
        ] },
      ] },
    ] },
  ] },
};
