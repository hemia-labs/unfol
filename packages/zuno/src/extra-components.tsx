"use client";

import type { ReactComponentContext, ReactComponentDefinition } from "@unfol/react";
import { Children, useId, useRef, useState, type ComponentProps } from "react";
import { extraDefinitions } from "./extra-catalog";
import { editField, integer, textProp, type Props } from "./fields";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "./ui/accordion";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Button } from "./ui/button";
import { ButtonGroup } from "./ui/button-group";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "./ui/drawer";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "./ui/dropdown-menu";
import { Pagination, PaginationContent, PaginationItem, paginationLinkClass, paginationRange } from "./ui/pagination";
import { Popover, PopoverTrigger, PopoverContent, PopoverTitle, PopoverDescription } from "./ui/popover";
import { Progress, ProgressLabel } from "./ui/progress";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { Separator } from "./ui/separator";
import { Skeleton } from "./ui/skeleton";
import { Slider, SliderLabel } from "./ui/slider";
import { Spinner } from "./ui/spinner";
import { Switch } from "./ui/switch";
import { Tabs, TabsList, TabsTab, TabsPanel } from "./ui/tabs";
import { Toggle } from "./ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from "./ui/tooltip";
import { typography } from "./ui/typography";
import { cn } from "./ui/utils";

type Choice = { label: string; value: string };

const cardWidths = { sm: "max-w-sm", md: "max-w-md", lg: "max-w-lg", full: "max-w-full" };
const sizes = { sm: "size-4", default: "size-5", lg: "size-7" };

function options(value: unknown) {
  return (value ?? []) as Choice[];
}

function booleanProp(value: unknown) {
  return typeof value === "boolean" ? value : undefined;
}

function orientation(props: Props) {
  return props.orientation === "vertical" ? "vertical" : "horizontal";
}

function selection(context: ReactComponentContext, fallback?: string) {
  const field = editField(context, "value");
  const { props } = context;
  return {
    value: field.bound ? textProp(props.value) : undefined,
    defaultValue: field.bound ? undefined : textProp(props.value) ?? textProp(props.defaultValue) ?? fallback,
    onValueChange: field.change,
  };
}

function disclosure(context: ReactComponentContext) {
  const field = editField(context, "open");
  return {
    open: field.bound ? booleanProp(context.props.open) : undefined,
    defaultOpen: field.bound ? undefined : booleanProp(context.props.open) ?? booleanProp(context.props.defaultOpen),
    onOpenChange: field.change,
  };
}

function toggled(context: ReactComponentContext, key: "checked" | "pressed") {
  const field = editField(context, key);
  const { props } = context;
  return {
    field,
    value: field.bound ? booleanProp(props[key]) : undefined,
    initial: field.bound ? undefined : booleanProp(props[key]) ?? booleanProp(key === "checked" ? props.defaultChecked : props.defaultPressed),
  };
}

function safeUrl(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return;
  try {
    const url = new URL(value, "https://unfol.invalid");
    if (["https:", "http:"].includes(url.protocol)) return value;
  } catch {
    return;
  }
}

function TooltipView({ props }: { props: Props }) {
  const id = useId();
  return <TooltipProvider><Tooltip>
    <TooltipTrigger aria-describedby={id} render={<Button type="button" variant="ghost" className={textProp(props.className)} />}>
      {String(props.label)}
    </TooltipTrigger>
    <TooltipContent id={id} role="tooltip">{String(props.content)}</TooltipContent>
  </Tooltip></TooltipProvider>;
}

function CarouselView({ context }: { context: ReactComponentContext }) {
  const { props, children } = context;
  const items = (props.items ?? []) as { title: string; description: string }[];
  const slides = [...Children.toArray(children), ...items.map((item, index) =>
    <Card key={index}><CardHeader><CardTitle>{item.title}</CardTitle><CardDescription>{item.description}</CardDescription></CardHeader></Card>)];
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  function go(index: number) {
    list.current?.children[index]?.scrollIntoView({ block: "nearest", inline: "start" });
  }
  return <section aria-label={String(props.label)} aria-roledescription="carousel" className={cn("grid min-w-0 gap-3", textProp(props.className))}>
    <div ref={list} className="flex snap-x snap-mandatory gap-4 overflow-x-auto" onScroll={event => {
      const viewport = event.currentTarget;
      const edge = viewport.getBoundingClientRect();
      const index = Array.from(viewport.children).findIndex(slide => {
        const box = slide.getBoundingClientRect();
        return Math.min(box.right, edge.right) - Math.max(box.left, edge.left) > box.width / 2;
      });
      if (index >= 0) setActive(index);
    }}>
      {slides.map((slide, index) => <div key={index} role="group" aria-label={`${index + 1} / ${slides.length}`}
        className="w-full min-w-0 shrink-0 snap-start">{slide}</div>)}
    </div>
    {slides.length > 1 && <div className="flex justify-between gap-2">
      <Button type="button" variant="outline" disabled={active === 0} onClick={() => go(active - 1)}>{textProp(props.previousLabel) ?? "Previous"}</Button>
      <Button type="button" variant="outline" disabled={active >= slides.length - 1} onClick={() => go(active + 1)}>{textProp(props.nextLabel) ?? "Next"}</Button>
    </div>}
  </section>;
}

function PaginationView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const field = editField(context, "page");
  const [local, setLocal] = useState(integer(props.page, 1) ?? integer(props.defaultPage, 1) ?? 1);
  const total = integer(props.totalPages, 1) ?? 1;
  const current = Math.min(total, field.bound ? integer(props.page, 1) ?? 1 : local);
  function go(next: number) {
    setLocal(next);
    field.change(next);
  }
  return <Pagination className={textProp(props.className)} aria-label={textProp(props.label)}>
    <PaginationContent>
      <PaginationItem><Button type="button" variant="ghost" disabled={current === 1} onClick={() => go(current - 1)}>
        {textProp(props.previousLabel) ?? "Previous"}
      </Button></PaginationItem>
      {paginationRange(current, total).map((page, index) => <PaginationItem key={index}>
        {page === "ellipsis" ? <span aria-hidden="true">…</span> :
          <button type="button" className={paginationLinkClass} aria-current={current === page ? "page" : undefined} onClick={() => go(page)}>{page}</button>}
      </PaginationItem>)}
      <PaginationItem><Button type="button" variant="ghost" disabled={current === total} onClick={() => go(current + 1)}>
        {textProp(props.nextLabel) ?? "Next"}
      </Button></PaginationItem>
    </PaginationContent>
  </Pagination>;
}

function MenuView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const field = editField(context, "value", "select");
  const [local, setLocal] = useState(textProp(props.value) ?? textProp(props.defaultValue));
  const current = field.bound ? textProp(props.value) : local;
  return <DropdownMenu>
    <DropdownMenuTrigger disabled={props.disabled === true} render={<Button type="button" variant="outline" />}>{String(props.label)}</DropdownMenuTrigger>
    <DropdownMenuContent className={textProp(props.className)}>
      {options(props.items).map(item => <DropdownMenuItem key={item.value} aria-current={current === item.value || undefined} onClick={() => {
        setLocal(item.value);
        field.change(item.value);
      }}>{item.label}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

export const extraComponents = {
  Card: {
    ...extraDefinitions.Card,
    render: ({ props, children }) => <Card className={cn(cardWidths[props.maxWidth as keyof typeof cardWidths],
      props.centered === true && "mx-auto", textProp(props.className))}>
      {Boolean(props.title || props.description) && <CardHeader>
        {typeof props.title === "string" && <CardTitle>{props.title}</CardTitle>}
        {typeof props.description === "string" && <CardDescription>{props.description}</CardDescription>}
      </CardHeader>}
      <CardContent className={cn("grid min-w-0 gap-4", !props.title && !props.description && "pt-6")}>{children}</CardContent>
    </Card>,
  },
  Separator: {
    ...extraDefinitions.Separator,
    render: ({ props }) => <Separator className={textProp(props.className)} orientation={orientation(props)} decorative={props.decorative !== false} />,
  },
  Tabs: {
    ...extraDefinitions.Tabs,
    render(context) {
      const { props, children } = context;
      const tabs = options(props.tabs);
      const panels = Children.toArray(children);
      return <Tabs {...selection(context, tabs[0]?.value)} className={textProp(props.className)} orientation={orientation(props)}>
        <TabsList aria-label={String(props.label)}>{tabs.map(tab => <TabsTab key={tab.value} value={tab.value} disabled={props.disabled === true}>{tab.label}</TabsTab>)}</TabsList>
        {tabs.map((tab, index) => <TabsPanel key={tab.value} value={tab.value} keepMounted>{panels[index]}</TabsPanel>)}
      </Tabs>;
    },
  },
  Accordion: {
    ...extraDefinitions.Accordion,
    render(context) {
      const { props } = context;
      const field = editField(context, "values");
      const items = props.items as { title: string; content: string }[];
      return <Accordion className={textProp(props.className)} multiple={props.multiple === true}
        value={field.bound ? props.values as string[] : undefined}
        defaultValue={field.bound ? undefined : (props.values ?? props.defaultValues) as string[] | undefined}
        onValueChange={field.change}>
        {items.map(({ title, content }, index) => <AccordionItem key={index} value={title}>
          <AccordionTrigger>{title}</AccordionTrigger>
          <AccordionContent>{content}</AccordionContent>
        </AccordionItem>)}
      </Accordion>;
    },
  },
  Collapsible: {
    ...extraDefinitions.Collapsible,
    render: context => <Collapsible {...disclosure(context)} className={textProp(context.props.className)} disabled={context.props.disabled === true}>
      <CollapsibleTrigger render={<Button type="button" variant="ghost" />}>{String(context.props.title)}</CollapsibleTrigger>
      <CollapsibleContent>{context.children}</CollapsibleContent>
    </Collapsible>,
  },
  Dialog: {
    ...extraDefinitions.Dialog,
    render: context => <Dialog {...disclosure(context)} dismissible={context.props.dismissible !== false}>
      <DialogContent className={cn("max-h-[85dvh] overflow-auto", textProp(context.props.className))}
        size={context.props.size as ComponentProps<typeof DialogContent>["size"]}
        closeLabel={textProp(context.props.closeLabel)} showClose={context.props.showClose !== false}>
        <DialogTitle>{String(context.props.title)}</DialogTitle>
        {typeof context.props.description === "string" && <DialogDescription>{context.props.description}</DialogDescription>}
        <div className="mt-4 grid min-w-0 gap-3">{context.children}</div>
      </DialogContent>
    </Dialog>,
  },
  Drawer: {
    ...extraDefinitions.Drawer,
    render: context => <Drawer {...disclosure(context)}>
      <DrawerContent className={textProp(context.props.className)} closeLabel={textProp(context.props.closeLabel)}
        showClose={context.props.showClose !== false}>
        <DrawerTitle>{String(context.props.title)}</DrawerTitle>
        {typeof context.props.description === "string" && <DrawerDescription>{context.props.description}</DrawerDescription>}
        <div className="grid min-w-0 gap-3">{context.children}</div>
      </DrawerContent>
    </Drawer>,
  },
  Carousel: { ...extraDefinitions.Carousel, render: context => <CarouselView context={context} /> },
  Heading: {
    ...extraDefinitions.Heading,
    render({ props }) {
      const Level = (props.level ?? "h2") as "h1" | "h2" | "h3" | "h4";
      return <Level className={cn(typography[Level], textProp(props.className))}>{String(props.text)}</Level>;
    },
  },
  Image: {
    ...extraDefinitions.Image,
    render: ({ props }) => <img src={safeUrl(props.src)} alt={String(props.alt)} loading="lazy"
      width={integer(props.width, 1)} height={integer(props.height, 1)} className={cn("h-auto max-w-full", textProp(props.className))} />,
  },
  Avatar: {
    ...extraDefinitions.Avatar,
    render({ props }) {
      const name = String(props.name);
      const initials = name.trim().split(/\s+/u).slice(0, 2).map(part => part[0]).join("");
      return <Avatar size={props.size as ComponentProps<typeof Avatar>["size"]} className={textProp(props.className)} role="img" aria-label={name}>
        {safeUrl(props.src) && <AvatarImage src={safeUrl(props.src)} alt="" />}
        <AvatarFallback aria-hidden="true">{initials}</AvatarFallback>
      </Avatar>;
    },
  },
  Progress: {
    ...extraDefinitions.Progress,
    render({ props }) {
      const max = typeof props.max === "number" && props.max > 0 ? props.max : 100;
      return <Progress value={Math.min(max, Math.max(0, Number(props.value)))} max={max} className={textProp(props.className)}>
        <ProgressLabel>{String(props.label)}</ProgressLabel>
      </Progress>;
    },
  },
  Skeleton: {
    ...extraDefinitions.Skeleton,
    render: ({ props }) => <Skeleton aria-hidden="true" className={cn("h-5 w-full", textProp(props.className))}
      style={{ width: integer(props.width, 1), height: integer(props.height, 1) }} />,
  },
  Spinner: {
    ...extraDefinitions.Spinner,
    render: ({ props }) => <Spinner label={textProp(props.label)} className={cn(sizes[props.size as keyof typeof sizes], textProp(props.className))} />,
  },
  Tooltip: {
    ...extraDefinitions.Tooltip,
    render: ({ props }) => <TooltipView props={props} />,
  },
  Popover: {
    ...extraDefinitions.Popover,
    render: context => <Popover {...disclosure(context)}>
      <PopoverTrigger render={<Button type="button" variant="outline" />}>{String(context.props.label)}</PopoverTrigger>
      <PopoverContent className={textProp(context.props.className)}>
        <PopoverTitle>{textProp(context.props.title) ?? String(context.props.label)}</PopoverTitle>
        {typeof context.props.description === "string" && <PopoverDescription>{context.props.description}</PopoverDescription>}
        {textProp(context.props.content)}
        {context.children}
      </PopoverContent>
    </Popover>,
  },
  Radio: {
    ...extraDefinitions.Radio,
    render(context) {
      const { props } = context;
      return <RadioGroup {...selection(context)} name={textProp(props.name)} disabled={props.disabled === true}
        aria-label={String(props.label)} className={textProp(props.className)}>
        {options(props.options).map(option => <label key={option.value} className="flex items-center gap-2 text-sm">
          <RadioGroupItem value={option.value} />{option.label}
        </label>)}
      </RadioGroup>;
    },
  },
  Switch: {
    ...extraDefinitions.Switch,
    render(context) {
      const { props } = context;
      const field = toggled(context, "checked");
      return <label className="flex items-center gap-2 text-sm">
        <Switch name={textProp(props.name)} className={textProp(props.className)}
          checked={field.value} defaultChecked={field.initial} disabled={props.disabled === true} onCheckedChange={field.field.change} />
        {String(props.label)}
      </label>;
    },
  },
  Slider: {
    ...extraDefinitions.Slider,
    render(context) {
      const { props } = context;
      const field = editField(context, "value");
      const min = typeof props.min === "number" ? props.min : 0;
      const max = typeof props.max === "number" && props.max > min ? props.max : Math.max(100, min + 1);
      const current = props.value as number | undefined;
      return <Slider className={textProp(props.className)} thumbLabels={[String(props.label)]}
        min={min} max={max} step={typeof props.step === "number" && props.step > 0 ? props.step : 1}
        value={field.bound ? current : undefined} defaultValue={field.bound ? undefined : current ?? (props.defaultValue as number | undefined) ?? min}
        disabled={props.disabled === true} onValueChange={field.change}>
        <SliderLabel>{String(props.label)}</SliderLabel>
      </Slider>;
    },
  },
  Link: {
    ...extraDefinitions.Link,
    render: ({ props, emit }) => <a href={safeUrl(props.href)} onClick={() => emit("press")} className={cn("text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring",
      textProp(props.className))}>{String(props.label)}</a>,
  },
  DropdownMenu: {
    ...extraDefinitions.DropdownMenu,
    render: context => <MenuView context={context} />,
  },
  Toggle: {
    ...extraDefinitions.Toggle,
    render(context) {
      const { props } = context;
      const field = toggled(context, "pressed");
      return <Toggle pressed={field.value} defaultPressed={field.initial} disabled={props.disabled === true} onPressedChange={field.field.change}
        variant={props.variant as ComponentProps<typeof Toggle>["variant"]} size={props.size as ComponentProps<typeof Toggle>["size"]}
        className={textProp(props.className)}>{String(props.label)}</Toggle>;
    },
  },
  ToggleGroup: {
    ...extraDefinitions.ToggleGroup,
    render(context) {
      const { props } = context;
      const field = editField(context, "values");
      return <ToggleGroup aria-label={String(props.label)} className={textProp(props.className)} orientation={orientation(props)}
        multiple={props.multiple === true} disabled={props.disabled === true} variant={props.variant as ComponentProps<typeof ToggleGroup>["variant"]}
        size={props.size as ComponentProps<typeof ToggleGroup>["size"]} onValueChange={field.change}
        value={field.bound ? props.values as string[] : undefined} defaultValue={field.bound ? undefined : (props.values ?? props.defaultValues) as string[] | undefined}>
        {options(props.items).map(item => <ToggleGroupItem key={item.value} value={item.value}>{item.label}</ToggleGroupItem>)}
      </ToggleGroup>;
    },
  },
  ButtonGroup: {
    ...extraDefinitions.ButtonGroup,
    render(context) {
      const { props, children } = context;
      const field = selection(context);
      if (props.items) return <ToggleGroup aria-label={String(props.label)} className={textProp(props.className)} orientation={orientation(props)}
        disabled={props.disabled === true} value={field.value === undefined ? undefined : [field.value]}
        defaultValue={field.defaultValue === undefined ? undefined : [field.defaultValue]}
        onValueChange={values => field.onValueChange(values[0] ?? "")}>
        {options(props.items).map(item => <ToggleGroupItem key={item.value} value={item.value}>{item.label}</ToggleGroupItem>)}
      </ToggleGroup>;
      return <ButtonGroup aria-label={String(props.label)} className={textProp(props.className)} orientation={orientation(props)}>{children}</ButtonGroup>;
    },
  },
  Pagination: { ...extraDefinitions.Pagination, render: context => <PaginationView context={context} /> },
} satisfies Record<keyof typeof extraDefinitions, ReactComponentDefinition>;
