import type { ReactComponentContext } from "@unfol/react";

export type Props = ReactComponentContext["props"];

export function integer(value: unknown, minimum = 0) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum ? value : undefined;
}

export function textProp(value: unknown) {
  return typeof value === "string" ? value : undefined;
}

export function fieldProps(props: Props) {
  return {
    className: textProp(props.className), name: textProp(props.name),
    disabled: props.disabled === true, required: props.required === true, "aria-invalid": props.invalid === true || undefined,
  };
}

export function editField(context: ReactComponentContext, prop: string, event = "change") {
  const bound = context.hasEditableBinding?.(prop) ?? context.props[prop] !== undefined;
  return {
    bound,
    change(value: unknown) {
      if (bound) context.writeBinding(prop, value);
      context.emit(event);
    },
    onFocus: () => context.emit("focus"),
    onBlur: () => context.emit("blur"),
  };
}
