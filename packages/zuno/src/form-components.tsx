"use client";

import type { ReactComponentContext } from "@unfol/react";
import { useId, type ComponentProps } from "react";
import { editField, fieldProps, textProp, type Props } from "./fields";
import { FieldFeedback, useFieldValidation } from "./form";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "./ui/combobox";
import { Field, FieldDescription, FieldError } from "./ui/field";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { Switch } from "./ui/switch";
import { cn } from "./ui/utils";

type Option = { label: string; value: string; disabled?: boolean };

export function placementOf(props: Props) {
  type Placement = ComponentProps<typeof ComboboxContent>;
  return {
    side: props.side as Placement["side"],
    align: props.align as Placement["align"],
    sideOffset: typeof props.sideOffset === "number" ? props.sideOffset : undefined,
  };
}

export function ComboboxView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const generatedId = useId();
  const id = textProp(props.controlId) ?? generatedId;
  const field = editField(context, "value");
  const options = props.options as Option[];
  const current = textProp(props.value);
  const initial = current ?? textProp(props.defaultValue);
  const option = options.find(item => item.value === initial) ?? null;
  const clearValue = textProp(props.clearValue) ?? "";
  const validation = useFieldValidation(props, initial, "change", field.bound ? current : undefined);
  return <FieldFeedback field={validation}>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{String(props.label)}</label>
      <Combobox<Option> items={options} name={textProp(props.name)} disabled={props.disabled === true}
        itemToStringLabel={item => item.label} itemToStringValue={item => item.value}
        isItemEqualToValue={(item, selected) => item.value === selected.value}
        value={field.bound ? option : undefined} defaultValue={field.bound ? undefined : option}
        onValueChange={item => {
          const value = item?.value ?? clearValue;
          validation.change(value);
          field.change(value);
        }}>
        <ComboboxInput id={id} className={textProp(props.className)} placeholder={textProp(props.placeholder)}
          showClear={props.showClear === true && current !== clearValue} showTrigger={props.showTrigger !== false}
          clearLabel={textProp(props.clearLabel)} triggerLabel={textProp(props.triggerLabel)}
          aria-required={props.required === true || undefined} {...validation.controlProps}
          onFocus={field.onFocus} onBlur={() => { validation.blur(); field.onBlur(); }} />
        <ComboboxContent {...placementOf(props)}>
          <ComboboxEmpty>{textProp(props.emptyMessage) ?? "No results"}</ComboboxEmpty>
          <ComboboxList>{(item: Option) => <ComboboxItem key={item.value} value={item} disabled={item.disabled}>
            {item.label}
          </ComboboxItem>}</ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  </FieldFeedback>;
}

export function RadioView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const field = editField(context, "value");
  const current = textProp(props.value);
  const initial = current ?? textProp(props.defaultValue);
  const validation = useFieldValidation(props, initial, "change", field.bound ? current : undefined);
  return <FieldFeedback field={validation}>
    <RadioGroup name={textProp(props.name)} disabled={props.disabled === true} required={props.required === true}
      aria-label={String(props.label)} className={textProp(props.className)} {...validation.controlProps}
      value={field.bound ? current : undefined} defaultValue={field.bound ? undefined : initial}
      onFocus={field.onFocus} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) { validation.blur(); field.onBlur(); }
      }}
      onValueChange={value => { validation.change(value); field.change(value); }}>
      {(props.options as Option[]).map(option => <label key={option.value} className="flex items-center gap-2 text-sm">
        <RadioGroupItem value={option.value} disabled={option.disabled} />{option.label}
      </label>)}
    </RadioGroup>
  </FieldFeedback>;
}

export function SwitchView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const field = editField(context, "checked");
  const current = typeof props.checked === "boolean" ? props.checked : undefined;
  const initial = current ?? (props.defaultChecked === true);
  const validation = useFieldValidation(props, initial, "change", field.bound ? current : undefined);
  return <FieldFeedback field={validation}>
    <label className="flex items-center gap-2 text-sm">
      <Switch {...fieldProps(props)} {...validation.controlProps} readOnly={props.readOnly === true}
        checked={field.bound ? current : undefined} defaultChecked={field.bound ? undefined : initial}
        onCheckedChange={value => { validation.change(value); field.change(value); }}
        onFocus={field.onFocus} onBlur={() => { validation.blur(); field.onBlur(); }} />
      {String(props.label)}
    </label>
  </FieldFeedback>;
}

export function FieldView({ context }: { context: ReactComponentContext }) {
  const { props, children } = context;
  const id = useId();
  const help = textProp(props.helpText);
  const error = textProp(props.errorMessage);
  return <Field className={cn("min-w-0", textProp(props.className))} invalid={Boolean(error)} disabled={props.disabled === true}
    render={<fieldset disabled={props.disabled === true} aria-describedby={[help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(" ") || undefined} />}>
    <legend className="mb-2 text-sm font-medium">{String(props.label)}</legend>
    {help && <FieldDescription id={`${id}-help`}>{help}</FieldDescription>}
    {children}
    {error && <FieldError id={`${id}-error`} match role="alert">{error}</FieldError>}
  </Field>;
}
