"use client";

import type { ReactComponentContext, ReactComponentDefinition } from "@unfol/react";
import { Children, useId, useRef, useState, type ComponentProps, type CSSProperties } from "react";
import { extraDefinitions } from "./extra-catalog";
import { editField, integer, safeUrl, textProp, type Props } from "./fields";
import { ComboboxView, FieldView, placementOf, RadioView, SwitchView } from "./form-components";
import { FormView } from "./form";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "./ui/accordion";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { AlertDialog, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { ButtonGroup } from "./ui/button-group";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "./ui/drawer";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "./ui/dropdown-menu";
import { Empty, EmptyActions, EmptyDescription, EmptyTitle } from "./ui/empty";
import { Pagination, PaginationContent, PaginationItem, paginationLinkClass, paginationRange } from "./ui/pagination";
import { Popover, PopoverClose, PopoverTrigger, PopoverContent, PopoverTitle, PopoverDescription } from "./ui/popover";
import { Progress, ProgressLabel } from "./ui/progress";
import { Separator } from "./ui/separator";
import { Skeleton } from "./ui/skeleton";
import { Slider, SliderLabel, SliderValue } from "./ui/slider";
import { Spinner } from "./ui/spinner";
import { Tabs, TabsList, TabsTab, TabsPanel } from "./ui/tabs";
import { Toggle } from "./ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from "./ui/tooltip";
import { typography } from "./ui/typography";
import { cn } from "./ui/utils";

type Choice = { label: string; value: string; disabled?: boolean };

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

function TooltipView({ props }: { props: Props }) {
  const id = useId();
  return <TooltipProvider delay={integer(props.delay)} closeDelay={integer(props.closeDelay)}><Tooltip>
    <TooltipTrigger aria-describedby={id} render={<Button type="button" variant="ghost" className={textProp(props.className)} />}>
      {String(props.label)}
    </TooltipTrigger>
    <TooltipContent {...placementOf(props)} id={id} role="tooltip">{String(props.content)}</TooltipContent>
  </Tooltip></TooltipProvider>;
}

function AlertDialogView({ context }: { context: ReactComponentContext }) {
  const { props, children, emit } = context;
  const cancel = useRef<HTMLButtonElement>(null);
  return <AlertDialog {...disclosure(context)}>
    <AlertDialogContent className={textProp(props.className)} initialFocus={cancel}>
      <AlertDialogHeader>
        <AlertDialogTitle>{String(props.title)}</AlertDialogTitle>
        <AlertDialogDescription>{String(props.description)}</AlertDialogDescription>
      </AlertDialogHeader>
      {children}
      <AlertDialogFooter>
        <AlertDialogClose ref={cancel} render={<Button type="button" variant="outline" />} onClick={() => emit("cancel")}>
          {String(props.cancelLabel)}
        </AlertDialogClose>
        <AlertDialogClose render={<Button type="button" variant={props.destructive === true ? "destructive" : "default"} />}
          onClick={() => emit("confirm")}>{String(props.confirmLabel)}</AlertDialogClose>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}

function ImageView({ props }: { props: Props }) {
  const src = safeUrl(props.src);
  const fallback = safeUrl(props.fallbackSrc);
  const [failed, setFailed] = useState<string[]>([]);
  const image = [src, fallback].find(url => url && !failed.includes(url));
  return <img src={image} alt={String(props.alt)}
    loading={props.loading === "eager" ? "eager" : "lazy"}
    width={integer(props.width, 1)} height={integer(props.height, 1)}
    style={{ objectFit: props.fit as CSSProperties["objectFit"] }}
    onError={() => { if (image) setFailed(previous => previous.includes(image) ? previous : [...previous, image]); }}
    className={cn("h-auto max-w-full", textProp(props.className))} />;
}

function sliderLocale(value: unknown) {
  const locale = textProp(value);
  try { return Intl.getCanonicalLocales(locale)[0]; }
  catch { return undefined; }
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
    <DropdownMenuContent {...placementOf(props)} className={textProp(props.className)}>
      {options(props.items).map(item => <DropdownMenuItem key={item.value} disabled={item.disabled} aria-current={current === item.value || undefined} onClick={() => {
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
      {props.layout === "sections" ? children :
        <CardContent className={cn("grid min-w-0 gap-4", !props.title && !props.description && "pt-6")}>{children}</CardContent>}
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
      return <Tabs {...selection(context, tabs.find(tab => !tab.disabled)?.value)} className={textProp(props.className)} orientation={orientation(props)}
        variant={props.variant as ComponentProps<typeof Tabs>["variant"]} shape={props.shape as ComponentProps<typeof Tabs>["shape"]}
        indicatorPosition={props.indicatorPosition as ComponentProps<typeof Tabs>["indicatorPosition"]}>
        <TabsList aria-label={String(props.label)} activateOnFocus={props.activateOnFocus === true}>
          {tabs.map(tab => <TabsTab key={tab.value} value={tab.value} disabled={props.disabled === true || tab.disabled}>{tab.label}</TabsTab>)}
        </TabsList>
        {tabs.map((tab, index) => <TabsPanel key={tab.value} value={tab.value} keepMounted>{panels[index]}</TabsPanel>)}
      </Tabs>;
    },
  },
  Accordion: {
    ...extraDefinitions.Accordion,
    render(context) {
      const { props, children } = context;
      const field = editField(context, "values");
      const items = (props.items ?? []) as { title: string; content: string; value?: string; disabled?: boolean }[];
      return <Accordion className={textProp(props.className)} multiple={props.multiple === true}
        orientation={orientation(props)} disabled={props.disabled === true} hiddenUntilFound={booleanProp(props.hiddenUntilFound)}
        value={field.bound ? props.values as string[] : undefined}
        defaultValue={field.bound ? undefined : (props.values ?? props.defaultValues) as string[] | undefined}
        onValueChange={field.change}>
        {items.map(({ title, content, value = title, disabled }, index) => <AccordionItem key={index} value={value} disabled={disabled}>
          <AccordionTrigger>{title}</AccordionTrigger>
          <AccordionContent>{content}</AccordionContent>
        </AccordionItem>)}
        {children}
      </Accordion>;
    },
  },
  AccordionItem: {
    ...extraDefinitions.AccordionItem,
    render: ({ props, children }) => <AccordionItem className={textProp(props.className)} value={String(props.value)} disabled={props.disabled === true}>
      <AccordionTrigger>{String(props.title)}</AccordionTrigger>
      <AccordionContent>{children}</AccordionContent>
    </AccordionItem>,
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
        <DialogHeader>
          <DialogTitle>{String(context.props.title)}</DialogTitle>
          {typeof context.props.description === "string" && <DialogDescription>{context.props.description}</DialogDescription>}
        </DialogHeader>
        {context.props.layout === "sections" ? context.children :
          <div className="mt-4 grid min-w-0 gap-3">{context.children}</div>}
      </DialogContent>
    </Dialog>,
  },
  Drawer: {
    ...extraDefinitions.Drawer,
    render: context => <Drawer {...disclosure(context)} disablePointerDismissal={context.props.disableOutsidePress === true}>
      <DrawerContent className={textProp(context.props.className)} closeLabel={textProp(context.props.closeLabel)}
        showClose={context.props.showClose !== false}>
        <DrawerHeader>
          <DrawerTitle>{String(context.props.title)}</DrawerTitle>
          {typeof context.props.description === "string" && <DrawerDescription>{context.props.description}</DrawerDescription>}
        </DrawerHeader>
        {context.props.layout === "sections" ? context.children :
          <div className="grid min-w-0 gap-3">{context.children}</div>}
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
    render: ({ props }) => <ImageView key={textProp(props.src)} props={props} />,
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
    render: ({ props }) => <Skeleton aria-hidden="true" className={cn("h-5 w-full", props.rounded === true && "rounded-full",
      props.rounded === false && "rounded-none", textProp(props.className))}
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
    render: context => <Popover {...disclosure(context)} modal={context.props.modal === true}>
      <PopoverTrigger disabled={context.props.disabled === true} render={<Button type="button" variant="outline" />}>{String(context.props.label)}</PopoverTrigger>
      <PopoverContent {...placementOf(context.props)} className={textProp(context.props.className)}>
        <PopoverTitle>{textProp(context.props.title) ?? String(context.props.label)}</PopoverTitle>
        {typeof context.props.description === "string" && <PopoverDescription>{context.props.description}</PopoverDescription>}
        {textProp(context.props.content)}
        {context.children}
        {typeof context.props.closeLabel === "string" && <PopoverClose render={<Button type="button" variant="ghost" />}>
          {context.props.closeLabel}
        </PopoverClose>}
      </PopoverContent>
    </Popover>,
  },
  Radio: {
    ...extraDefinitions.Radio,
    render: context => <RadioView context={context} />,
  },
  Switch: {
    ...extraDefinitions.Switch,
    render: context => <SwitchView context={context} />,
  },
  Slider: {
    ...extraDefinitions.Slider,
    render(context) {
      const { props } = context;
      const range = Array.isArray(props.values) || Array.isArray(props.defaultValues);
      const field = editField(context, range ? "values" : "value");
      const min = typeof props.min === "number" ? props.min : 0;
      const max = typeof props.max === "number" && props.max > min ? props.max : Math.max(100, min + 1);
      const current = (range ? props.values : props.value) as number | number[] | undefined;
      const initial = current ?? (range ? props.defaultValues : props.defaultValue) as number | number[] | undefined;
      const labels = props.thumbLabels as string[] | undefined;
      const thumbLabels = Array.isArray(initial) ? initial.map((_, index) => labels?.[index] ?? `${String(props.label)} (${index + 1})`)
        : [labels?.[0] ?? String(props.label)];
      return <Slider className={textProp(props.className)}
        thumbLabels={thumbLabels}
        min={min} max={max} step={typeof props.step === "number" && props.step > 0 ? props.step : 1}
        value={field.bound ? current : undefined} defaultValue={field.bound ? undefined : initial ?? min}
        orientation={orientation(props)} name={textProp(props.name)} locale={sliderLocale(props.locale)}
        minStepsBetweenValues={integer(props.minStepsBetweenValues)} disabled={props.disabled === true}
        onValueChange={value => field.change(value)} onValueCommitted={() => context.emit("commit")}>
        <SliderLabel>{String(props.label)}</SliderLabel>
        {props.showValue === true && <SliderValue />}
      </Slider>;
    },
  },
  Link: {
    ...extraDefinitions.Link,
    render: ({ props, emit }) => <a href={safeUrl(props.href)} target={props.newTab === true ? "_blank" : undefined}
      rel={props.newTab === true ? "noopener noreferrer" : undefined} onClick={() => emit("press")} className={cn("text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring",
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
        {options(props.items).map(item => <ToggleGroupItem key={item.value} value={item.value} disabled={item.disabled}>{item.label}</ToggleGroupItem>)}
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
        {options(props.items).map(item => <ToggleGroupItem key={item.value} value={item.value} disabled={item.disabled}>{item.label}</ToggleGroupItem>)}
      </ToggleGroup>;
      return <fieldset disabled={props.disabled === true} aria-label={String(props.label)} className="m-0 min-w-0 border-0 p-0">
        <ButtonGroup className={textProp(props.className)} orientation={orientation(props)}>{children}</ButtonGroup>
      </fieldset>;
    },
  },
  Pagination: { ...extraDefinitions.Pagination, render: context => <PaginationView context={context} /> },
  GridItem: {
    ...extraDefinitions.GridItem,
    render: ({ props, children }) => <div className={cn("min-w-0", textProp(props.className))} style={{
      gridColumnEnd: `span min(${Math.min(6, integer(props.span, 1) ?? 1)}, var(--unfol-grid-columns, 1), max(1, round(down, calc((100cqw + var(--unfol-grid-gap, 0px)) / (12rem + var(--unfol-grid-gap, 0px))), 1)))`,
    }}>{children}</div>,
  },
  Combobox: { ...extraDefinitions.Combobox, render: context => <ComboboxView context={context} /> },
  Field: { ...extraDefinitions.Field, render: context => <FieldView context={context} /> },
  Form: { ...extraDefinitions.Form, render: context => <FormView context={context} /> },
  AlertDialog: { ...extraDefinitions.AlertDialog, render: context => <AlertDialogView context={context} /> },
  Empty: {
    ...extraDefinitions.Empty,
    render: ({ props, children }) => <Empty className={textProp(props.className)}>
      <EmptyTitle>{String(props.title)}</EmptyTitle>
      {typeof props.description === "string" && <EmptyDescription>{props.description}</EmptyDescription>}
      {Children.count(children) > 0 && <EmptyActions>{children}</EmptyActions>}
    </Empty>,
  },
  CardHeader: {
    ...extraDefinitions.CardHeader,
    render: ({ props, children }) => <CardHeader className={textProp(props.className)}>
      {typeof props.title === "string" && <CardTitle>{props.title}</CardTitle>}
      {typeof props.description === "string" && <CardDescription>{props.description}</CardDescription>}
      {children}
    </CardHeader>,
  },
  CardContent: {
    ...extraDefinitions.CardContent,
    render: ({ props, children }) => <CardContent className={cn("grid min-w-0 gap-4", textProp(props.className))}>{children}</CardContent>,
  },
  CardFooter: {
    ...extraDefinitions.CardFooter,
    render: ({ props, children }) => <CardFooter className={textProp(props.className)}>{children}</CardFooter>,
  },
  DialogHeader: {
    ...extraDefinitions.DialogHeader,
    render: ({ props, children }) => <DialogHeader className={textProp(props.className)}>{children}</DialogHeader>,
  },
  DialogContent: {
    ...extraDefinitions.DialogContent,
    render: ({ props, children }) => <div className={cn("mt-4 grid min-w-0 gap-3", textProp(props.className))}>{children}</div>,
  },
  DialogFooter: {
    ...extraDefinitions.DialogFooter,
    render: ({ props, children }) => <DialogFooter className={textProp(props.className)}>{children}</DialogFooter>,
  },
  DrawerHeader: {
    ...extraDefinitions.DrawerHeader,
    render: ({ props, children }) => <DrawerHeader className={textProp(props.className)}>{children}</DrawerHeader>,
  },
  DrawerContent: {
    ...extraDefinitions.DrawerContent,
    render: ({ props, children }) => <div className={cn("grid min-w-0 gap-3", textProp(props.className))}>{children}</div>,
  },
  DrawerFooter: {
    ...extraDefinitions.DrawerFooter,
    render: ({ props, children }) => <DrawerFooter className={textProp(props.className)}>{children}</DrawerFooter>,
  },
} satisfies Record<Exclude<keyof typeof extraDefinitions, "TableRow" | "TableCell">, ReactComponentDefinition>;
