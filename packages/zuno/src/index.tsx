"use client";

import { fieldValue } from "@unfol/core";
import type { ReactComponentDefinition } from "@unfol/react";
import { zunoComponentDefinitions } from "./catalog";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader } from "./ui/card";
import { Input } from "./ui/input";
import { NativeSelect } from "./ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

function displayCell(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  try { return JSON.stringify(value) ?? "—"; }
  catch { return "—"; }
}

export const zunoComponents = {
  Section: {
    ...zunoComponentDefinitions.Section,
    render({ props, children }) {
      const title = String(props.title);
      return (
        <Card role="region" aria-label={title}>
          <CardHeader><h2 className="text-base font-semibold leading-6">{title}</h2></CardHeader>
          <CardContent className="grid min-w-0 gap-4">{children}</CardContent>
        </Card>
      );
    },
  },
  Button: {
    ...zunoComponentDefinitions.Button,
    render: ({ props, emit }) => (
      <Button type="button" disabled={props.disabled === true} onClick={() => emit("press")}>
        {String(props.label)}
      </Button>
    ),
  },
  TextField: {
    ...zunoComponentDefinitions.TextField,
    render: ({ props, writeBinding }) => (
      <label className="grid gap-1.5 text-sm font-medium">
        <span>{String(props.label)}</span>
        <Input value={String(props.value)} onChange={event => writeBinding("value", event.currentTarget.value)} />
      </label>
    ),
  },
  Filter: {
    ...zunoComponentDefinitions.Filter,
    render: ({ props, writeBinding, emit }) => (
      <label className="grid gap-1.5 text-sm font-medium">
        <span>{String(props.label)}</span>
        <NativeSelect value={String(props.value)} onChange={event => {
          writeBinding("value", event.currentTarget.value);
          emit("change");
        }}>
          {(props.options as string[]).map((option, index) => <option key={index} value={option}>{option}</option>)}
        </NativeSelect>
      </label>
    ),
  },
  Table: {
    ...zunoComponentDefinitions.Table,
    render({ props }) {
      const columns = props.columns as string[];
      const rows = props.rows as Record<string, unknown>[];
      const label = String(props.label);
      return <>
        <Table aria-label={label} containerProps={{ role: "region", "aria-label": `${label} table`, tabIndex: 0 }}>
          <TableHeader>
            <TableRow>
              {columns.map((column, index) => <TableHead key={index} scope="col">{column}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, index) => <TableRow key={index}>
              {columns.map((column, columnIndex) => {
                const value = fieldValue(row, [column]);
                return <TableCell key={columnIndex} className={typeof value === "number" ? "tabular-nums" : undefined}>
                  {displayCell(value)}
                </TableCell>;
              })}
            </TableRow>)}
          </TableBody>
        </Table>
        {!rows.length && <p className="text-sm text-muted-foreground">No records</p>}
      </>;
    },
  },
} satisfies Record<keyof typeof zunoComponentDefinitions, ReactComponentDefinition>;
