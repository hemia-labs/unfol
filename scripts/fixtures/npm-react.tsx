import React from "react";
import { createRoot } from "react-dom/client";
import { UnfolView } from "@unfol/react";
import { zunoComponents } from "@unfol/zuno";
import "./styles.css";

const spec = {
  schemaVersion: "1.2",
  root: { type: "Stack", children: [
    { type: "Tooltip", props: { label: "More information", content: "Service details" } },
    { type: "Popover", props: { label: "Context", content: "Switch to the next train", side: "bottom" } },
  ] },
};

createRoot(document.querySelector("main")!).render(<UnfolView spec={spec} components={zunoComponents} />);
