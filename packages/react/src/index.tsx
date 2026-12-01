"use client";

import { Fragment, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  createSources, editableBindingKey, parseViewSpec, planTree, resolveAction, resolveProps,
  type ComponentContract, type NodePlan,
} from "@unfol/runtime/view-model";

type Values = Record<string, unknown>;

export type ReactComponentContext = {
  props: Values;
  children: ReactNode;
  writeBinding(prop: string, value: unknown): void;
  emit(event: string): void;
};

export type ReactComponentDefinition = ComponentContract & {
  render(context: ReactComponentContext): ReactNode;
};

export type ReactActionHandler = (args: Values) => void | Promise<void>;

export type UnfolViewProps = {
  spec: unknown;
  components: Readonly<Record<string, ReactComponentDefinition>>;
  actions?: Readonly<Record<string, ReactActionHandler>>;
  initialState?: Values;
  data?: Values;
  onError?(error: unknown, context: { action: string }): void;
};

export function defineReactComponent(definition: ReactComponentDefinition): ReactComponentDefinition {
  return definition;
}

function createView(input: unknown, initialState: Values | undefined, generation: number) {
  const spec = parseViewSpec(input);
  const { state: initial } = createSources(spec, { state: initialState });
  let state = initial;
  const listeners = new Set<() => void>();

  return {
    input, spec, initial, generation,
    getState: () => state,
    getInitialState: () => initial,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    write(key: string, value: unknown) {
      if (Object.is(state[key], value)) return;
      state = { ...state, [key]: value };
      for (const listener of listeners) listener();
    },
  };
}

const emptyData: Values = {};

export function UnfolView(props: UnfolViewProps) {
  const [view, setView] = useState(() => createView(props.spec, props.initialState, 0));
  if (view.input !== props.spec) {
    setView(createView(props.spec, props.initialState, view.generation + 1));
    return null;
  }
  return <RenderView key={view.generation} view={view} {...props} />;
}

export type UnfolCollectionProps = Omit<UnfolViewProps, "data"> & {
  items: readonly Values[];
  keyField: string;
};

/** One view per record. Its data follows the record and its state follows the key. */
export function UnfolCollection({ items, keyField, ...view }: UnfolCollectionProps) {
  const seen = new Set<string>();
  return <>{items.map((item) => {
    const key = item && Object.hasOwn(item, keyField) ? item[keyField] : undefined;
    if (!(typeof key === "string" && key.length > 0) && !(typeof key === "number" && Number.isFinite(key))) {
      throw new Error(`UnfolCollection requires a string or finite number in "${keyField}" on every item.`);
    }
    const identity = `${typeof key}:${key}`;
    if (seen.has(identity)) throw new Error(`UnfolCollection has a duplicate "${keyField}" key: ${key}.`);
    seen.add(identity);
    return <UnfolView key={identity} {...view} data={item} />;
  })}</>;
}

function RenderView({
  view, components, actions, data = emptyData, onError,
}: UnfolViewProps & { view: ReturnType<typeof createView> }) {
  const state = useSyncExternalStore(view.subscribe, view.getState, view.getInitialState);
  const plan = useMemo(
    () => planTree(view.spec.root, { state: view.initial, data }, { components, actions }),
    [view, data, components, actions],
  );
  const committed = useRef<{ data: Values; actions: UnfolViewProps["actions"]; onError: UnfolViewProps["onError"] } | null>(null);
  useLayoutEffect(() => {
    committed.current = { data, actions, onError };
    return () => { committed.current = null; };
  }, [data, actions, onError]);

  function reportError(error: unknown, action: string) {
    const current = committed.current;
    if (!current) return;
    if (current.onError) {
      try {
        current.onError(error, { action });
      } catch (hostError) {
        console.error("Unfol: onError handler threw.", hostError);
      }
      return;
    }
    console.error(`Unfol: action "${action}" failed.`, error);
  }

  function renderNode(node: NodePlan<ReactComponentDefinition>, key?: number) {
    return <Fragment key={key}>{node.component.render({
      props: resolveProps(node, { state, data }),
      children: node.children.map((child, index) => renderNode(child, index)),
      writeBinding(prop, value) {
        if (!committed.current) return;
        view.write(editableBindingKey(node, prop, value), value);
      },
      emit(event) {
        const current = committed.current;
        if (!current) return;
        const invocation = resolveAction(node, event, { state: view.getState(), data: current.data }, current.actions);
        if (!invocation) return;
        const { name, action, args } = invocation;
        try {
          const result = action(args);
          if (result) void Promise.resolve(result).catch((error) => reportError(error, name));
        } catch (error) {
          reportError(error, name);
        }
      },
    })}</Fragment>;
  }

  return renderNode(plan);
}
