"use client";

import type { ReactComponentContext } from "@unfol/react";
import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { checkTypes } from "./form-contracts";
import { textProp, type Props } from "./fields";
import { cn } from "./ui/utils";

type Check = { type: typeof checkTypes[number]; message: string; args?: { limit: number } };
type Validator = () => HTMLElement | undefined;
type Register = (check: Validator) => () => void;
const FormContext = createContext<Register | undefined>(undefined);
const controlSelector = '[data-unfol-control],input:not([type=hidden]),textarea,select,[role=combobox],[role=checkbox],[role=switch],[role=radio]';

function empty(value: unknown): boolean {
  return value == null || value === false || (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0);
}

function selectValue(select: HTMLSelectElement) {
  const selected = Array.from(select.selectedOptions)
    .filter(option => !option.disabled && !option.closest("optgroup[disabled]"))
    .map(option => option.value);
  return select.multiple ? selected : selected[0] ?? "";
}

function valid(check: Check, value: unknown): boolean {
  if (check.type === "required") return !empty(value);
  if (empty(value)) return true;
  if (check.type === "email") return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value.trim());
  const limit = check.args?.limit;
  if (typeof limit !== "number") return false;
  if (check.type === "minLength") return typeof value === "string" && value.length >= limit;
  if (check.type === "maxLength") return typeof value === "string" && value.length <= limit;
  const number = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) && (check.type === "min" ? number >= limit : number <= limit);
}

export function FormView({ context }: { context: ReactComponentContext }) {
  const [validators] = useState(() => new Set<Validator>());
  const [register] = useState<Register>(() => (validator: Validator) => {
    validators.add(validator);
    return () => { validators.delete(validator); };
  });
  return <FormContext.Provider value={register}>
    <form className={cn("grid min-w-0 gap-4", textProp(context.props.className))}
      aria-label={String(context.props.label)} noValidate onSubmit={event => {
        event.preventDefault();
        event.stopPropagation();
        const invalid = Array.from(validators, check => check()).filter((element): element is HTMLElement => !!element)
          .sort((left, right) => left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
        if (invalid.length) invalid[0]?.focus();
        else context.emit("submit");
      }}>{context.children}</form>
  </FormContext.Provider>;
}

export function useFieldValidation(props: Props, initial: unknown, defaultTiming: "blur" | "change", current?: unknown) {
  const register = useContext(FormContext);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(initial);
  const [seen, setSeen] = useState(false);
  const [nativeError, setNativeError] = useState<string>();
  const checks = (props.checks ?? []) as Check[];
  const help = textProp(props.helpText);
  const external = textProp(props.errorMessage);
  const timing = props.validateOn ?? defaultTiming;
  const disabled = props.disabled === true || props.readOnly === true;
  const nativeConstraints = props.required === true || props.type === "email" || props.type === "url" ||
    props.pattern !== undefined || props.min !== undefined || props.max !== undefined || props.step !== undefined ||
    props.minLength !== undefined || props.maxLength !== undefined;
  function message(value: unknown) {
    if (!disabled) return external || checks.find(check => !valid(check, value))?.message ||
      (props.required === true && empty(value) ? "Required" : undefined);
  }
  function validate(control = root.current?.querySelector<HTMLElement>(controlSelector) ?? undefined): HTMLElement | undefined {
    if (!control || control.closest("[hidden],[inert],fieldset[disabled]") || disabled) return;
    const native = "validity" in control && "validationMessage" in control
      ? control as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement : undefined;
    const error = native && !native.validity.valid ? native.validationMessage : undefined;
    setNativeError(error);
    setSeen(true);
    const value = native?.tagName === "SELECT" ? selectValue(native as HTMLSelectElement) : current ?? draft;
    if (native?.tagName === "SELECT") setDraft(value);
    if (message(value) || error) return control;
  }
  useLayoutEffect(() => register?.(validate));
  const error = external || (seen ? message(current ?? draft) || nativeError : undefined);
  return {
    root, help, error, id,
    wrap: !!(register || help || external !== undefined || checks.length || nativeConstraints),
    controlProps: {
      "aria-invalid": props.invalid === true || Boolean(error) || undefined,
      "aria-describedby": [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(" ") || undefined,
    },
    change(value: unknown) {
      setDraft(value);
      setNativeError(undefined);
      if (timing === "change") setSeen(true);
    },
    blur() {
      if (timing === "blur") setSeen(true);
    },
    submit(event: { key: string; nativeEvent: KeyboardEvent; currentTarget: HTMLElement; preventDefault(): void }, action: () => void) {
      if (register || event.currentTarget.closest("form") || event.key !== "Enter" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      setSeen(true);
      if (!validate(event.currentTarget)) action();
    },
  };
}

export function FieldFeedback({ field, children }: { field: ReturnType<typeof useFieldValidation>; children: ReactNode }) {
  if (!field.wrap) return children;
  return <div ref={field.root} className="grid gap-1.5">
    {children}
    {field.help && <p id={`${field.id}-help`} className="text-sm text-muted-foreground">{field.help}</p>}
    {field.error && <p id={`${field.id}-error`} role="alert" className="text-sm text-destructive">{field.error}</p>}
  </div>;
}
