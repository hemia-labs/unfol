"use client";

import { fieldValue } from "@unfol/core";
import type { ReactComponentDefinition } from "@unfol/react";
import { useId, type ComponentProps, type CSSProperties } from "react";
import { zunoComponentDefinitions } from "./catalog";
import { Button } from "./ui/button";
import { Alert, AlertContent, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Card, CardContent, CardDescription, CardHeader } from "./ui/card";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { NativeSelect } from "./ui/native-select";
import { StatCard, StatCardHeader, StatCardLabel, StatCardValue } from "./ui/stat-card";
import { Textarea } from "./ui/textarea";
import { TypographyMuted, TypographyP } from "./ui/typography";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

function displayCell(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  try { return JSON.stringify(value) ?? "—"; }
  catch { return "—"; }
}

const spacing = { none: 0, sm: 2, md: 4, lg: 6, xl: 8 } as const;

function layoutGap(value: unknown) {
  const steps = spacing[value as keyof typeof spacing];
  return steps === undefined ? "1rem" : `calc(var(--spacing, 0.25rem) * ${steps})`;
}

function CheckboxField({ label, ...props }: ComponentProps<typeof Checkbox> & { label: string }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-2">
      <Checkbox id={id} {...props} />
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
    </div>
  );
}

function fieldProps(props: Record<string, unknown>) {
  return { placeholder: props.placeholder as string | undefined, disabled: props.disabled === true };
}

export const zunoComponents = {
  Stack: {
    ...zunoComponentDefinitions.Stack,
    render({ props, children }) {
      const gap = layoutGap(props.gap);
      const align = props.align as CSSProperties["alignItems"];
      const justify = (props.justify === "between" || props.justify === "around"
        ? `space-${props.justify}` : props.justify) as CSSProperties["justifyContent"];
      if (props.direction === "horizontal") {
        return <div className="[&>*]:min-w-0 [&>*]:max-w-full" style={{
          display: "flex", flexWrap: "wrap", minInlineSize: 0, gap, alignItems: align, justifyContent: justify,
        }}>{children}</div>;
      }
      return <div style={{
        display: "grid", gridTemplateColumns: "minmax(0, 1fr)", minInlineSize: 0, gap,
        justifyItems: align, alignContent: justify,
      }}>{children}</div>;
    },
  },
  Grid: {
    ...zunoComponentDefinitions.Grid,
    render({ props, children }) {
      const gap = layoutGap(props.gap);
      const columns = Number(props.columns);
      // Keep the automatic wrap threshold while capping the number of tracks.
      const minWidth = columns
        ? `max(12rem, calc((100% - ${columns - 1} * ${gap}) / ${columns}))`
        : "12rem";
      return <div style={{
        display: "grid", minInlineSize: 0, gap,
        gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${minWidth}), 1fr))`,
      }}>{children}</div>;
    },
  },
  Section: {
    ...zunoComponentDefinitions.Section,
    render({ props, children }) {
      const title = String(props.title);
      return (
        <Card role="region" aria-label={title}>
          <CardHeader>
            <h2 className="text-base font-semibold leading-6">{title}</h2>
            {typeof props.description === "string" && <CardDescription>{props.description}</CardDescription>}
          </CardHeader>
          <CardContent className="grid min-w-0 gap-4">{children}</CardContent>
        </Card>
      );
    },
  },
  Text: {
    ...zunoComponentDefinitions.Text,
    render({ props }) {
      const Typography = props.variant === "muted" ? TypographyMuted : TypographyP;
      return <Typography>{String(props.text)}</Typography>;
    },
  },
  Badge: {
    ...zunoComponentDefinitions.Badge,
    render: ({ props }) => (
      <Badge className="justify-self-start" variant={props.variant as ComponentProps<typeof Badge>["variant"]}>
        {String(props.label)}
      </Badge>
    ),
  },
  Alert: {
    ...zunoComponentDefinitions.Alert,
    render: ({ props }) => <Alert variant={props.variant as ComponentProps<typeof Alert>["variant"]}
      role={props.variant === "destructive" ? "alert" : "status"}>
      <AlertContent>
        <AlertTitle>{String(props.title)}</AlertTitle>
        {typeof props.description === "string" && <AlertDescription>{props.description}</AlertDescription>}
      </AlertContent>
    </Alert>,
  },
  Button: {
    ...zunoComponentDefinitions.Button,
    render: ({ props, emit }) => (
      <Button type="button" variant={props.variant as ComponentProps<typeof Button>["variant"]}
        disabled={props.disabled === true} onClick={() => emit("press")}>
        {String(props.label)}
      </Button>
    ),
  },
  TextField: {
    ...zunoComponentDefinitions.TextField,
    render: ({ props, writeBinding }) => (
      <label className="grid gap-1.5 text-sm font-medium">
        <span>{String(props.label)}</span>
        <Input {...fieldProps(props)} value={String(props.value)}
          onChange={event => writeBinding("value", event.currentTarget.value)} />
      </label>
    ),
  },
  Textarea: {
    ...zunoComponentDefinitions.Textarea,
    render: ({ props, writeBinding }) => (
      <label className="grid gap-1.5 text-sm font-medium">
        <span>{String(props.label)}</span>
        <Textarea {...fieldProps(props)} value={String(props.value)}
          onChange={event => writeBinding("value", event.currentTarget.value)} />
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
  Select: {
    ...zunoComponentDefinitions.Select,
    render({ props, writeBinding, emit }) {
      const options = props.options as { label: string; value: string }[];
      const value = String(props.value);
      const hasSelection = options.some(option => option.value === value);
      return (
        <label className="grid gap-1.5 text-sm font-medium">
          <span>{String(props.label)}</span>
          <NativeSelect disabled={props.disabled === true} value={value} onChange={event => {
            writeBinding("value", event.currentTarget.value);
            emit("change");
          }}>
            {!hasSelection && <option value={value} disabled hidden>{String(props.placeholder ?? "Choose an option")}</option>}
            {options.map((option, index) => <option key={index} value={option.value}>{option.label}</option>)}
          </NativeSelect>
        </label>
      );
    },
  },
  Checkbox: {
    ...zunoComponentDefinitions.Checkbox,
    render: ({ props, writeBinding, emit }) => (
      <CheckboxField label={String(props.label)} checked={props.checked === true} disabled={props.disabled === true}
        onCheckedChange={checked => {
          writeBinding("checked", checked);
          emit("change");
        }} />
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
        {!rows.length && <p className="text-sm text-muted-foreground">{String(props.emptyMessage ?? "No records")}</p>}
      </>;
    },
  },
  Metric: {
    ...zunoComponentDefinitions.Metric,
    render: ({ props }) => (
      <StatCard>
        <StatCardHeader><StatCardLabel>{String(props.label)}</StatCardLabel></StatCardHeader>
        <StatCardValue>
          {String(props.value)}{props.unit ? <span className="text-sm font-medium text-muted-foreground"> {String(props.unit)}</span> : null}
        </StatCardValue>
      </StatCard>
    ),
  },
} satisfies Record<keyof typeof zunoComponentDefinitions, ReactComponentDefinition>;
