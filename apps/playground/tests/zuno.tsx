import { createGenerator, type Catalog, type GenerateRequest } from "@unfol/generator";
import { UnfolView, type ReactComponentDefinition } from "@unfol/react";
import type { UINode, UISpec } from "@unfol/runtime";
import { zunoComponents } from "@unfol/zuno";
import { zunoComponentDefinitions } from "@unfol/zuno/catalog";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "./zuno.css";

const params = new URLSearchParams(location.search);
const includeNote = params.has("note");
const essentials = params.has("essentials");
const extendedProps = params.has("props");
const extra = essentials ? ["Stack", "Grid", "Text", "Badge", "Alert", "Textarea", "Select", "Checkbox", "Metric"] as const : [];
const catalog: Catalog = {
  editableViews: true,
  components: {
    Section: zunoComponentDefinitions.Section,
    Filter: zunoComponentDefinitions.Filter,
    Table: zunoComponentDefinitions.Table,
    Button: zunoComponentDefinitions.Button,
    ...(includeNote && { TextField: zunoComponentDefinitions.TextField }),
    ...Object.fromEntries(extra.map(name => [name, zunoComponentDefinitions[name]])),
    ...(extendedProps && zunoComponentDefinitions),
    DepartureStatus: { props: { text: { type: "string", required: true } } },
  },
  actions: {
    "departures.filter": { description: "Display departures for the selected line.", args: { line: { type: "string" } } },
    "departures.route": {
      description: "Echo the selected route and dispatch details.",
      args: { route: { type: "string" }, accessible: { type: "boolean" }, note: { type: "string" } },
    },
    "departures.confirm": { description: "Confirm the selected line.", args: { line: { type: "string" }, note: { type: "string" } } },
    "departures.select": { description: "Show the selected lines.", args: { lines: { type: "array", items: { type: "string" } } } },
  },
};
const components = {
  Section: zunoComponents.Section,
  Filter: zunoComponents.Filter,
  Table: zunoComponents.Table,
  Button: zunoComponents.Button,
  ...(includeNote && { TextField: zunoComponents.TextField }),
  ...Object.fromEntries(extra.map(name => [name, zunoComponents[name]])),
  ...(extendedProps && zunoComponents),
  DepartureStatus: { render: ({ props }) => <p role="status">{String(props.text)}</p> },
} satisfies Record<string, ReactComponentDefinition>;

const note: UINode = {
  id: "note", type: "TextField", props: { label: "Dispatch note" }, bind: { value: "state.note" },
};
const proposal: UISpec = {
  id: "departures", schemaVersion: "1.2", state: { line: "North", note: "" },
  root: { id: "panel", type: "Section", props: { title: "Upcoming departures" }, children: [
    { id: "line", type: "Filter", props: { label: "Train line", options: ["North", "South", "East"] },
      bind: { value: "state.line" }, on: { change: { action: "departures.filter", args: { line: { from: "state.line" } } } } },
    { id: "table", type: "Table", props: { label: "Departure times", columns: ["Destination", "Time", "Platform"] }, bind: { rows: "data.departures" } },
    ...(includeNote ? [note] : []),
    {
      id: "confirm", type: "Button", props: { label: "Confirm line" },
      on: { press: { action: "departures.confirm", args: { line: { from: "state.line" }, note: { from: "state.note" } } } },
    },
    { id: "receipt", type: "DepartureStatus", bind: { text: "data.receipt" } },
  ] },
};
if (essentials) {
  proposal.state = { route: "", accessible: false, note: "" };
  proposal.root = {
    id: "stack", type: "Stack", children: [
      { id: "summary", type: "Grid", props: { columns: "2", gap: "sm" }, children: [
        { id: "open", type: "Metric", props: { label: "Routes open", value: 2, unit: "routes" } },
        { id: "season", type: "Metric", props: { label: "Trips scheduled", value: 4, unit: "trips" } },
        { id: "remaining", type: "Metric", props: { label: "Trips remaining", value: 2, unit: "trips" } },
      ] },
      { id: "panel", type: "Section", props: { title: "Route setup", description: "Choose the route for this dispatch." }, children: [
        { id: "badge", type: "Badge", props: { label: "Draft", variant: "outline" } },
        { id: "context", type: "Text", props: { text: "The route code is stored with your dispatch.", variant: "muted" } },
        { id: "notice", type: "Alert", props: { title: "Weekend timetable", description: "Check the departure board.", variant: "warning" } },
        { id: "filters", type: "Stack", props: { direction: "horizontal", gap: "lg", align: "end", justify: "between" }, children: [
          {
            id: "route", type: "Select", props: { label: "Route", placeholder: "Choose a route",
              options: [{ label: "Airport Express", value: "AX" }, { label: "City Loop", value: "CL" }] },
            bind: { value: "state.route" },
          },
          {
            id: "accessible", type: "Checkbox", props: { label: "Step-free access" },
            bind: { checked: "state.accessible" },
          },
        ] },
        { id: "draft", type: "Textarea", props: { label: "Dispatch notes" }, bind: { value: "state.note" } },
        {
          id: "update", type: "Button", props: { label: "Save dispatch", variant: "secondary" },
          on: { press: { action: "departures.route", args: {
            route: { from: "state.route" }, accessible: { from: "state.accessible" }, note: { from: "state.note" },
          } } },
        },
        { id: "receipt", type: "DepartureStatus", bind: { text: "data.receipt" } },
      ] },
    ],
  };
}
if (extendedProps) {
  proposal.state = { lines: ["North"] };
  proposal.root = { id: "props", type: "Stack", props: { className: "extended-props" }, children: [
    { id: "panel", type: "Section", props: { title: "Dispatch settings", headingLevel: "h3", className: "dispatch-settings" }, children: [
      { id: "code", type: "Text", props: { text: "AX", variant: "code", className: "route-code" } },
      { id: "badge", type: "Badge", props: { label: "Active", className: "active-route" } },
      { id: "alert", type: "Alert", props: { title: "Timetable update", className: "timetable-notice" } },
      { id: "email", type: "TextField", props: { label: "Email", type: "email", defaultValue: "dispatch@example.com",
        className: "dispatch-email", required: true, invalid: true, maxLength: 60, autoComplete: "email" } },
      { id: "notes", type: "Textarea", props: { label: "Notes", rows: 7, cols: 40, wrap: "hard", readOnly: true, defaultValue: "Rail works" } },
      { id: "filter", type: "Filter", props: { label: "Default line", options: ["North", "South"], defaultValue: "South" } },
      { id: "select", type: "Select", props: { label: "Lines", multiple: true, size: 4, disabledOptions: ["West"],
        groups: [{ label: "Available", options: [
          { label: "North", value: "North" }, { label: "South", value: "South" }, { label: "West", value: "West" },
        ] }] }, bind: { values: "state.lines" },
        on: { change: { action: "departures.select", args: { lines: { from: "state.lines" } } } } },
      { id: "checkbox", type: "Checkbox", props: { label: "Include stops", indeterminate: true, readOnly: true, className: "mixed-stops" } },
      { id: "confirmations", type: "Grid", props: { className: "dispatch-actions" }, children: [
        { id: "preview", type: "Button", props: { label: "Preview", size: "sm", variant: "ghost", className: "preview-dispatch" } },
        { id: "sending", type: "Button", props: { label: "Sending", size: "lg", loading: true, className: "sending-dispatch" } },
      ] },
      { id: "departures", type: "Table", props: { label: "Departures", columns: ["Destination"],
        density: "compact", caption: "Today’s departures", className: "compact-departures", containerClassName: "departures-scroll" },
        bind: { rows: "data.departures" } },
      { id: "metric", type: "Metric", props: { label: "Trips", value: 3, comparison: "Since yesterday",
        trend: "+1", trendDirection: "up", trendSentiment: "positive", className: "trip-metric" } },
      { id: "receipt", type: "DepartureStatus", bind: { text: "data.receipt" } },
    ] },
  ] };
}
const request: GenerateRequest = {
  catalog, prompt: "Show upcoming departures and confirm the selected line.", schemaVersion: "1.2",
  dataShape: {
    departures: { type: "array", items: { type: "object", properties: {
      Destination: { type: "string" }, Time: { type: "string" }, Platform: { type: "number" },
    } } },
    receipt: { type: "string" },
  },
};
const generate = createGenerator(() => proposal);
const result = await generate(request);
if (!result.ok) throw new Error(result.message);
const { spec } = result;
if (!includeNote && !essentials && !extendedProps) {
  const unavailable = await createGenerator(() => ({ ...proposal, root: note }))(request);
  document.querySelector("output")!.textContent = unavailable.ok ? "Accepted" : unavailable.message;
}

const departures: Record<string, { Destination: string; Time: string; Platform: number }[]> = {
  North: [{ Destination: "North Station and Botanical Gardens", Time: "08:10", Platform: 1 }],
  South: [{ Destination: "Riverfront", Time: "08:15", Platform: 3 }],
};

function Departures() {
  const [line, setLine] = useState("North");
  const [receipt, setReceipt] = useState("");
  return <UnfolView catalog={catalog} components={components} spec={spec}
    data={{ departures: departures[line] ?? [], receipt }}
    actions={{
      "departures.filter": ({ line }) => { setLine(String(line)); setReceipt(""); },
      "departures.route": ({ route, accessible, note }) => setReceipt(`${route} · ${accessible ? "step-free" : "standard"} · ${note}`),
      "departures.confirm": ({ line, note }) => setReceipt(note ? `${line} confirmed · ${note}` : `${line} confirmed`),
      "departures.select": ({ lines }) => { setReceipt((lines as string[]).join(", ")); },
    }}
    onInvalidSpec={error => { document.querySelector('[role="alert"]')!.textContent = String(error); }}
  />;
}

createRoot(document.querySelector("#view")!).render(<Departures />);
