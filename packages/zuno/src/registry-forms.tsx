"use client";

import type { ReactComponentContext } from "@unfol/react";
import { useId, useState, type ComponentProps } from "react";
import type { DateRange } from "react-day-picker";
import { enGB, enUS, es } from "react-day-picker/locale";
import { editField, fieldProps, integer, textProp, type Props } from "./fields";
import { FieldFeedback, useFieldValidation } from "./form";
import { Calendar } from "./ui/calendar";
import { DatePicker, DateRangePicker } from "./ui/date-picker";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "./ui/input-group";
import { InputOTP } from "./ui/input-otp";
import { Label } from "./ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

function dateFrom(value: unknown): Date | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return;
  const date = new Date(`${value}T00:00:00`);
  if (value === dateValue(date)) return date;
}

function dateValue(date: Date | undefined) {
  return date && Number.isFinite(date.getTime()) ? [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0"),
  ].join("-") : "";
}

function rangeFrom(input: unknown): DateRange | undefined {
  if (!input || typeof input !== "object") return;
  const { from, to } = input as Record<string, unknown>;
  const first = dateFrom(from);
  return first && { from: first, to: dateFrom(to) };
}

function calendarProps(props: Props) {
  const min = dateFrom(props.min);
  const max = dateFrom(props.max);
  return {
    defaultMonth: dateFrom(props.month),
    startMonth: min, endMonth: max,
    disabled: props.disabled === true ? true : [
      ...(min ? [{ before: min }] : []), ...(max ? [{ after: max }] : []),
      ...((props.disabledDates ?? []) as string[]).map(dateFrom).filter((day): day is Date => day !== undefined),
    ],
    showOutsideDays: typeof props.showOutsideDays === "boolean" ? props.showOutsideDays : undefined,
    numberOfMonths: Math.min(2, integer(props.numberOfMonths, 1) ?? 1),
  };
}

export function DateControl({ context, mode }: { context: ReactComponentContext; mode: "calendar" | "single" | "range" }) {
  const { props } = context;
  const generated = useId();
  const id = textProp(props.controlId) ?? generated;
  const field = editField(context, "value");
  const input = field.bound ? props.value : props.value ?? props.defaultValue;
  const [inlineDate, setInlineDate] = useState(() => dateFrom(input));
  const initial = mode === "range" ? rangeFrom(input) : undefined;
  const date = mode === "calendar" && !field.bound ? inlineDate : dateFrom(input);
  const valid = mode === "range" ? (initial?.to ? dateValue(initial.from) : "") : dateValue(date);
  const validation = useFieldValidation(props, valid, "change", field.bound ? valid : undefined);
  const locale = props.locale === "en-GB" ? enGB : props.locale === "es" || props.locale === "es-MX" ? es : enUS;
  const disabled = props.disabled === true;
  const change = (next: Date | undefined) => {
    const nextValue = dateValue(next);
    if (mode === "calendar" && !field.bound) setInlineDate(next);
    validation.change(nextValue);
    field.change(nextValue);
  };
  const onBlur = () => { validation.blur(); field.onBlur(); };
  const picker = {
    id, locale, disabled, className: textProp(props.className), calendarProps: calendarProps(props),
    placeholder: textProp(props.placeholder), calendarLabel: textProp(props.calendarLabel),
    "aria-label": String(props.label), ...validation.controlProps, onFocus: field.onFocus, onBlur,
  };
  return <FieldFeedback field={validation}>
    {mode === "calendar" ? <div data-unfol-control="" id={id} role="group" tabIndex={disabled ? undefined : 0}
      aria-label={String(props.label)} {...validation.controlProps} onFocus={field.onFocus} onBlur={onBlur}
      className="w-fit max-w-full overflow-auto focus-visible:outline-2 focus-visible:outline-ring">
      <Calendar {...calendarProps(props)} className={textProp(props.className)} mode="single" locale={locale}
        selected={date} onSelect={change} />
    </div> : mode === "single" ? <DatePicker {...picker} name={textProp(props.name)}
      value={field.bound ? date ?? null : undefined} defaultValue={field.bound ? undefined : date} onValueChange={change} />
    : <DateRangePicker {...picker} value={field.bound ? initial ?? null : undefined}
      defaultValue={field.bound ? undefined : initial} onValueChange={next => {
        const from = dateValue(next?.from);
        const to = dateValue(next?.to);
        validation.change(to ? from : "");
        field.change({ from, to });
      }} />}
  </FieldFeedback>;
}

export function InputGroupView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const generated = useId();
  const id = textProp(props.controlId) ?? generated;
  const field = editField(context, "value");
  const current = textProp(props.value);
  const initial = current ?? textProp(props.defaultValue);
  const validation = useFieldValidation(props, initial, "blur", field.bound ? current : undefined);
  const prefix = textProp(props.prefix);
  const suffix = textProp(props.suffix);
  return <FieldFeedback field={validation}>
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{String(props.label)}</Label>
      <InputGroup className={textProp(props.className)}>
        {prefix && <InputGroupAddon><InputGroupText>{prefix}</InputGroupText></InputGroupAddon>}
        <InputGroupInput {...fieldProps(props)} {...validation.controlProps} id={id} className={undefined}
          type={textProp(props.type)} placeholder={textProp(props.placeholder)} readOnly={props.readOnly === true}
          value={field.bound ? current : undefined} defaultValue={field.bound ? undefined : initial}
          onChange={event => { validation.change(event.currentTarget.value); field.change(event.currentTarget.value); }}
          onFocus={field.onFocus} onBlur={() => { validation.blur(); field.onBlur(); }} />
        {suffix && <InputGroupAddon align="inline-end"><InputGroupText>{suffix}</InputGroupText></InputGroupAddon>}
      </InputGroup>
    </div>
  </FieldFeedback>;
}

export function InputOTPView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const generated = useId();
  const id = textProp(props.controlId) ?? generated;
  const field = editField(context, "value");
  const current = textProp(props.value);
  const initial = current ?? textProp(props.defaultValue);
  const validation = useFieldValidation(props, initial, "change", field.bound ? current : undefined);
  const length = Math.min(integer(props.length, 1) ?? 6, 12);
  const groups = props.groups as number[] | undefined;
  const format = props.type === "alphanumeric" ? "alphanumeric" : props.type === "text" ? "none" : "numeric";
  return <FieldFeedback field={validation}>
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{String(props.label)}</Label>
      <InputOTP id={id} className={textProp(props.className)} name={textProp(props.name)}
        groups={groups?.every(group => integer(group, 1) !== undefined) && groups.reduce((sum, group) => sum + group, 0) === length ? groups : undefined}
        length={length} validationType={format as ComponentProps<typeof InputOTP>["validationType"]}
        autoComplete={textProp(props.autoComplete) ?? "one-time-code"}
        disabled={props.disabled === true} required={props.required === true}
        invalid={validation.controlProps["aria-invalid"]} describedBy={validation.controlProps["aria-describedby"]}
        value={field.bound ? current : undefined} defaultValue={field.bound ? undefined : initial}
        onFocus={field.onFocus} onBlur={() => { validation.blur(); field.onBlur(); }}
        onValueChange={value => { validation.change(value); field.change(value); }}
        onValueComplete={() => context.emit("complete")} />
    </div>
  </FieldFeedback>;
}

export function SelectMenuView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const generated = useId();
  const id = textProp(props.controlId) ?? generated;
  const field = editField(context, "value");
  const options = props.options as { label: string; value: string; disabled?: boolean }[];
  const input = field.bound ? props.value : props.value ?? props.defaultValue;
  const selected = options.find(option => option.value === input && !option.disabled)?.value ?? null;
  const validation = useFieldValidation(props, selected, "change", field.bound ? selected ?? "" : undefined);
  return <FieldFeedback field={validation}>
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{String(props.label)}</Label>
      <Select<string> items={options} name={textProp(props.name)} disabled={props.disabled === true}
        required={props.required === true} value={field.bound ? selected : undefined} defaultValue={field.bound ? undefined : selected}
        onValueChange={next => { validation.change(next); field.change(next ?? ""); }}>
        <SelectTrigger id={id} data-unfol-control="" className={textProp(props.className)} {...validation.controlProps}
          onFocus={field.onFocus} onBlur={() => { validation.blur(); field.onBlur(); }}>
          <SelectValue placeholder={textProp(props.placeholder) ?? "Choose an option"} />
        </SelectTrigger>
        <SelectContent>{options.map(option => <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </SelectItem>)}</SelectContent>
      </Select>
    </div>
  </FieldFeedback>;
}
