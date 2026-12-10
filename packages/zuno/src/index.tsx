"use client";

import { fieldValue } from "@unfol/core";
import type { ReactComponentContext, ReactComponentDefinition } from "@unfol/react";
import { Children, useId, type ComponentProps, type CSSProperties } from "react";
import { zunoComponentDefinitions } from "./catalog";
import { editField, fieldProps, integer, textProp } from "./fields";
import { extraComponents } from "./extra-components";
import { FieldFeedback, useFieldValidation } from "./form";
import { Button } from "./ui/button";
import { Alert, AlertContent, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Card, CardContent, CardDescription, CardHeader } from "./ui/card";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { NativeSelect } from "./ui/native-select";
import { StatCard, StatCardFooter, StatCardHeader, StatCardLabel, StatCardTrend, StatCardValue } from "./ui/stat-card";
import { Textarea } from "./ui/textarea";
import { typography } from "./ui/typography";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { cn } from "./ui/utils";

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

function TextControl({ context, multiline = false }: { context: ReactComponentContext; multiline?: boolean }) {
  const { props } = context;
  const field = editField(context, "value");
  const current = textProp(props.value);
  const initial = current ?? textProp(props.defaultValue);
  const validation = useFieldValidation(props, initial, "blur", field.bound ? current : undefined);
  const control = {
    ...fieldProps(props),
    ...validation.controlProps,
    value: field.bound ? current : undefined,
    defaultValue: field.bound ? undefined : initial,
    placeholder: textProp(props.placeholder), readOnly: props.readOnly === true,
    autoComplete: textProp(props.autoComplete),
    inputMode: props.inputMode as ComponentProps<"input">["inputMode"],
    minLength: integer(props.minLength), maxLength: integer(props.maxLength),
    onFocus: field.onFocus,
    onBlur: () => { validation.blur(); field.onBlur(); },
    onChange: (event: { currentTarget: { value: string } }) => {
      validation.change(event.currentTarget.value);
      field.change(event.currentTarget.value);
    },
  };
  return <FieldFeedback field={validation}>
    <label className="grid gap-1.5 text-sm font-medium">
      <span>{String(props.label)}</span>
      {multiline
        ? <Textarea {...control} rows={integer(props.rows, 1)} cols={integer(props.cols, 1)} wrap={textProp(props.wrap)} />
        : <Input {...control} type={textProp(props.type)} min={textProp(props.min)} max={textProp(props.max)}
          step={textProp(props.step)} pattern={textProp(props.pattern)}
          onKeyDown={event => validation.submit(event, () => context.emit("submit"))} />}
    </label>
  </FieldFeedback>;
}

type Option = { label: string; value: string; disabled?: boolean };
type OptionGroup = { label: string; options: Option[] };

function SelectControl({ context, options, groups = [], fallbackPlaceholder = false }: {
  context: ReactComponentContext; options: Option[]; groups?: OptionGroup[]; fallbackPlaceholder?: boolean;
}) {
  const { props } = context;
  const multiple = (props.multiple as boolean | undefined) ?? (Array.isArray(props.values) || Array.isArray(props.defaultValues));
  const key = multiple ? "values" : "value";
  const field = editField(context, key);
  const selected = props[key] as string | string[] | undefined;
  const initial = selected ?? (multiple ? props.defaultValues as string[] | undefined : textProp(props.defaultValue));
  const validation = useFieldValidation(props, initial, "change", field.bound ? selected : undefined);
  const disabled = new Set(props.disabledOptions as string[] | undefined);
  const matchesInitial = (option: Option) => option.value === initial;
  const showPlaceholder = !multiple && (props.placeholder !== undefined || (fallbackPlaceholder && initial !== undefined))
    && !options.some(matchesInitial) && !groups.some(group => group.options.some(matchesInitial));
  function option({ value, label, disabled: unavailable }: Option, index: number) {
    return <option key={index} value={value} disabled={unavailable || disabled.has(value)}>{label}</option>;
  }
  return (
    <FieldFeedback field={validation}>
    <label className="grid gap-1.5 text-sm font-medium">
      <span>{String(props.label)}</span>
      <NativeSelect {...fieldProps(props)} {...validation.controlProps} multiple={multiple} size={integer(props.size, 1)}
        autoComplete={textProp(props.autoComplete)} value={field.bound ? selected : undefined}
        defaultValue={field.bound ? undefined : initial ?? (showPlaceholder ? "" : undefined)}
        onFocus={field.onFocus} onBlur={() => { validation.blur(); field.onBlur(); }}
        onChange={event => {
          const select = event.currentTarget;
          const value = multiple ? Array.from(select.selectedOptions, item => item.value) : select.value;
          validation.change(value);
          field.change(value);
        }}>
        {showPlaceholder && <option value={typeof initial === "string" ? initial : ""} disabled hidden>
          {String(props.placeholder ?? "Choose an option")}
        </option>}
        {options.map(option)}
        {groups.map((group, index) => <optgroup key={index} label={group.label}>{group.options.map(option)}</optgroup>)}
      </NativeSelect>
    </label>
    </FieldFeedback>
  );
}

function CheckboxControl({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const field = editField(context, "checked");
  const checked = props.checked as boolean | undefined;
  const initial = checked ?? (props.defaultChecked === true);
  const validation = useFieldValidation(props, initial, "change", field.bound ? checked : undefined);
  return <FieldFeedback field={validation}>
    <CheckboxField {...fieldProps(props)} {...validation.controlProps} label={String(props.label)}
      checked={field.bound ? checked : undefined} defaultChecked={field.bound ? undefined : initial}
      readOnly={props.readOnly === true} indeterminate={props.indeterminate === true}
      value={textProp(props.value)} uncheckedValue={textProp(props.uncheckedValue)}
      onCheckedChange={value => { validation.change(value); field.change(value); }}
      onFocus={field.onFocus} onBlur={() => { validation.blur(); field.onBlur(); }} />
  </FieldFeedback>;
}

const cellAlign = { start: "text-start", center: "text-center", end: "text-end" };

function tableAlign(value: unknown) {
  return cellAlign[value as keyof typeof cellAlign];
}

const textVariants = {
  body: ["p", typography.p], muted: ["p", typography.muted], lead: ["p", typography.lead],
  small: ["small", typography.small], caption: ["small", typography.caption], code: ["code", typography.code],
  blockquote: ["blockquote", typography.blockquote], h1: ["h1", typography.h1], h2: ["h2", typography.h2],
  h3: ["h3", typography.h3], h4: ["h4", typography.h4],
} as const;

const baseComponents = {
  Stack: {
    ...zunoComponentDefinitions.Stack,
    render({ props, children }) {
      const gap = layoutGap(props.gap);
      const align = props.align as CSSProperties["alignItems"];
      const justify = (props.justify === "between" || props.justify === "around"
        ? `space-${props.justify}` : props.justify) as CSSProperties["justifyContent"];
      if (props.direction === "horizontal") {
        return <div className={cn("[&>*]:min-w-0 [&>*]:max-w-full", textProp(props.className))} style={{
          display: "flex", flexWrap: "wrap", minInlineSize: 0, gap, alignItems: align, justifyContent: justify,
        }}>{children}</div>;
      }
      return <div className={textProp(props.className)} style={{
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
      return <div className={textProp(props.className)} style={{
        display: "grid", minInlineSize: 0, gap,
        gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${minWidth}), 1fr))`,
      }}>{children}</div>;
    },
  },
  Section: {
    ...zunoComponentDefinitions.Section,
    render({ props, children }) {
      const title = String(props.title);
      const Heading = (props.headingLevel ?? "h2") as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return (
        <Card className={textProp(props.className)} role="region" aria-label={title}>
          <CardHeader>
            <Heading className="text-base font-semibold leading-6">{title}</Heading>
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
      const [Element, style] = textVariants[props.variant as keyof typeof textVariants] ?? textVariants.body;
      return <Element className={cn(style, textProp(props.className))}>{String(props.text)}</Element>;
    },
  },
  Badge: {
    ...zunoComponentDefinitions.Badge,
    render: ({ props }) => (
      <Badge className={cn("justify-self-start", textProp(props.className))}
        variant={props.variant as ComponentProps<typeof Badge>["variant"]}>
        {String(props.label)}
      </Badge>
    ),
  },
  Alert: {
    ...zunoComponentDefinitions.Alert,
    render: ({ props }) => <Alert className={textProp(props.className)} variant={props.variant as ComponentProps<typeof Alert>["variant"]}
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
      <Button type={props.type === "submit" ? "submit" : "button"} className={textProp(props.className)} variant={props.variant as ComponentProps<typeof Button>["variant"]}
        size={props.size as ComponentProps<typeof Button>["size"]} loading={props.loading === true}
        aria-label={props.loading === true ? String(props.label) : undefined}
        disabled={props.disabled === true} onClick={props.type === "submit" ? undefined : () => emit("press")}>
        {String(props.label)}
      </Button>
    ),
  },
  TextField: {
    ...zunoComponentDefinitions.TextField,
    render: context => <TextControl context={context} />,
  },
  Textarea: {
    ...zunoComponentDefinitions.Textarea,
    render: context => <TextControl context={context} multiline />,
  },
  Filter: {
    ...zunoComponentDefinitions.Filter,
    render: context => <SelectControl context={context} options={(context.props.options as string[]).map(value => ({ value, label: value }))} />,
  },
  Select: {
    ...zunoComponentDefinitions.Select,
    render(context) {
      const { options, groups } = context.props;
      return <SelectControl context={context} options={(options ?? []) as Option[]} groups={groups as OptionGroup[] | undefined} fallbackPlaceholder />;
    },
  },
  Checkbox: {
    ...zunoComponentDefinitions.Checkbox,
    render: context => <CheckboxControl context={context} />,
  },
  Table: {
    ...zunoComponentDefinitions.Table,
    render({ props, children }) {
      const columns = props.columnDefinitions as { field: string; label: string; align?: string }[] | undefined ??
        ((props.columns ?? []) as string[]).map(field => ({ field, label: field, align: undefined }));
      const rows = (props.rows ?? []) as Record<string, unknown>[];
      const label = String(props.label);
      return <>
        <Table aria-label={label} className={textProp(props.className)} density={props.density as ComponentProps<typeof Table>["density"]}
          containerProps={{ role: "region", "aria-label": `${label} table`, tabIndex: 0, className: textProp(props.containerClassName) }}>
          {typeof props.caption === "string" && <TableCaption>{props.caption}</TableCaption>}
          <TableHeader>
            <TableRow>
              {columns.map((column, index) => <TableHead key={index} scope="col" className={tableAlign(column.align)}>{column.label}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, index) => <TableRow key={index}>
              {columns.map((column, columnIndex) => {
                const value = fieldValue(row, [column.field]);
                return <TableCell key={columnIndex} className={cn(tableAlign(column.align), typeof value === "number" && "tabular-nums")}>
                  {displayCell(value)}
                </TableCell>;
              })}
            </TableRow>)}
            {children}
          </TableBody>
        </Table>
        {!rows.length && Children.count(children) === 0 && <p className="text-sm text-muted-foreground">{String(props.emptyMessage ?? "No records")}</p>}
      </>;
    },
  },
  TableRow: {
    ...zunoComponentDefinitions.TableRow,
    render: ({ props, children }) => <TableRow className={textProp(props.className)}>{children}</TableRow>,
  },
  TableCell: {
    ...zunoComponentDefinitions.TableCell,
    render({ props, children }) {
      const value = textProp(props.text) ?? (typeof props.number === "number" ? props.number : undefined);
      const className = cn(tableAlign(props.align), (props.numeric === true || typeof value === "number") && "tabular-nums",
        textProp(props.className));
      const content = <>{value}{children}</>;
      return props.rowHeader === true
        ? <TableHead scope="row" className={className}>{content}</TableHead>
        : <TableCell className={className}>{content}</TableCell>;
    },
  },
  Metric: {
    ...zunoComponentDefinitions.Metric,
    render: ({ props }) => (
      <StatCard className={textProp(props.className)}>
        <StatCardHeader><StatCardLabel>{String(props.label)}</StatCardLabel></StatCardHeader>
        <StatCardValue>
          {String(props.value)}{props.unit ? <span className="text-sm font-medium text-muted-foreground"> {String(props.unit)}</span> : null}
        </StatCardValue>
        {(typeof props.comparison === "string" || typeof props.trend === "string") && <StatCardFooter>
          {typeof props.comparison === "string" && <span>{props.comparison}</span>}
          {typeof props.trend === "string" && <StatCardTrend
            direction={(props.trendDirection ?? "flat") as ComponentProps<typeof StatCardTrend>["direction"]}
            sentiment={props.trendSentiment as ComponentProps<typeof StatCardTrend>["sentiment"]}>
            {props.trend}
          </StatCardTrend>}
        </StatCardFooter>}
      </StatCard>
    ),
  },
} satisfies Record<string, ReactComponentDefinition>;

export const zunoComponents = { ...baseComponents, ...extraComponents, Input: baseComponents.TextField } satisfies Record<keyof typeof zunoComponentDefinitions, ReactComponentDefinition>;
