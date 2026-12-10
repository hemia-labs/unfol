"use client";

import type { ReactComponentContext, ReactComponentDefinition } from "@unfol/react";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type SVGProps } from "react";
import { editField, integer, safeUrl, textProp, type Props } from "./fields";
import { registryDefinitions, type iconNames } from "./registry-catalog";
import { DateControl, InputGroupView, InputOTPView, SelectMenuView } from "./registry-forms";
import { AspectRatio } from "./ui/aspect-ratio";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "./ui/breadcrumb";
import { Button } from "./ui/button";
import { Command, CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList, CommandShortcut } from "./ui/command";
import { DirectionProvider } from "./ui/direction";
import { Icon } from "./ui/icon";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "./ui/item";
import { Kbd, KbdGroup } from "./ui/kbd";
import { Label } from "./ui/label";
import { NavigationMenu, NavigationMenuContent, NavigationMenuItem, NavigationMenuLink, NavigationMenuList, NavigationMenuTrigger } from "./ui/navigation-menu";
import { ScrollArea } from "./ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "./ui/sheet";
import { Sidebar, SidebarContent, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from "./ui/sidebar";
import { Stepper } from "./ui/stepper";
import { ToastProvider, Toaster, useToast } from "./ui/toast";
import { TooltipProvider } from "./ui/tooltip";
import { cn } from "./ui/utils";

type Link = { label: string; href?: string; current?: boolean };
type MenuLink = Link & { items?: Link[] };
type CommandOption = { label: string; value: string; disabled?: boolean; shortcut?: string };

function orientation(value: unknown) {
  return value === "vertical" ? "vertical" : "horizontal";
}

function useOpen(context: ReactComponentContext, defaultOpen = false) {
  const field = editField(context, "open");
  const initial = context.props.open ?? context.props.defaultOpen ?? defaultOpen;
  const [open, setOpen] = useState(initial === true);
  return {
    open: field.bound ? context.props.open === true : open,
    change(next: boolean) { setOpen(next); field.change(next); },
  };
}

function CommandView({ context, modal = false }: { context: ReactComponentContext; modal?: boolean }) {
  const { props } = context;
  const field = editField(context, "value", "select");
  const disclosure = useOpen(context);
  const control = <Command className={textProp(props.className)} items={props.options as CommandOption[]}
    disabled={props.disabled === true} itemToStringValue={item => (item as CommandOption).label}>
    <CommandInput aria-label={String(props.label)} placeholder={textProp(props.placeholder)} />
    <CommandEmpty>{textProp(props.emptyMessage) ?? "No results"}</CommandEmpty>
    <CommandList>{(item: CommandOption) => <CommandItem key={item.value} value={item} disabled={item.disabled}
      onClick={() => { field.change(item.value); if (modal) disclosure.change(false); }}>
      {item.label}{item.shortcut && <CommandShortcut>{item.shortcut}</CommandShortcut>}
    </CommandItem>}</CommandList>
  </Command>;
  return modal ? <CommandDialog title={String(props.label)} closeLabel={textProp(props.closeLabel)}
    open={disclosure.open} onOpenChange={disclosure.change}>{control}</CommandDialog> : control;
}

const iconPaths: Record<typeof iconNames[number], string> = {
  check: "m3 8 3 3 7-7", close: "m4 4 8 8m0-8-8 8", info: "M8 7v4m0-6h.01M14 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z",
  warning: "m8 2 6 11H2L8 2Zm0 4v3m0 2h.01", search: "M10.5 10.5 14 14m-2-7a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z",
  plus: "M8 3v10M3 8h10", minus: "M3 8h10", "arrow-left": "m7 4-4 4 4 4m-4-4h10", "arrow-right": "m9 4 4 4-4 4M3 8h10",
  "chevron-down": "m4 6 4 4 4-4", calendar: "M3 5h10M5 2v2m6-2v2M3 3h10v11H3z", menu: "M3 4h10M3 8h10m-10 4h10",
};

function CatalogIcon({ props }: { props: Props }) {
  const path = iconPaths[props.name as keyof typeof iconPaths];
  function Glyph(svg: SVGProps<SVGSVGElement>) {
    return <svg viewBox="0 0 16 16" fill="none" {...svg}>
      <path d={path} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>;
  }
  return <Icon icon={Glyph} className={textProp(props.className)} size={props.size as ComponentProps<typeof Icon>["size"]}
    label={textProp(props.label)} />;
}

function SheetView({ context }: { context: ReactComponentContext }) {
  const { props, children } = context;
  const disclosure = useOpen(context);
  return <Sheet side={props.side as ComponentProps<typeof Sheet>["side"]} open={disclosure.open} onOpenChange={disclosure.change}
    disablePointerDismissal={props.disableOutsidePress === true}>
    {typeof props.triggerLabel === "string" && <SheetTrigger render={<Button type="button" variant="outline" />}>{props.triggerLabel}</SheetTrigger>}
    <SheetContent className={textProp(props.className)} closeLabel={textProp(props.closeLabel)} showClose={props.showClose !== false}>
      <SheetHeader>
        <SheetTitle>{String(props.title)}</SheetTitle>
        {typeof props.description === "string" && <SheetDescription>{props.description}</SheetDescription>}
      </SheetHeader>
      {children}
    </SheetContent>
  </Sheet>;
}

function SidebarLinks({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const sidebar = useSidebar();
  return <SidebarContent><SidebarMenu>
    {(props.items as Link[]).map((item, index) => <SidebarMenuItem key={index}>
      <SidebarMenuButton isActive={item.current} tooltip={item.label}
        render={<a href={safeUrl(item.href)} aria-current={item.current ? "page" : undefined} />}
        onClick={() => { context.emit("press"); if (sidebar.isMobile) sidebar.setOpenMobile(false); }}>
        <span>{item.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>)}
  </SidebarMenu></SidebarContent>;
}

function SidebarView({ context }: { context: ReactComponentContext }) {
  const { props, children } = context;
  const open = editField(context, "open");
  const value = typeof props.open === "boolean" ? props.open : undefined;
  return <TooltipProvider><SidebarProvider className="min-h-0 min-w-0" shortcut={false}
    open={open.bound ? value : undefined} mobileOpen={open.bound ? value : undefined}
    defaultOpen={open.bound ? undefined : value ?? (props.defaultOpen !== false)}
    onOpenChange={open.change} onMobileOpenChange={open.change}>
    <Sidebar side={props.side as ComponentProps<typeof Sidebar>["side"]}
      collapsible={props.collapsible as ComponentProps<typeof Sidebar>["collapsible"]}
      aria-label={String(props.label)} className={cn("h-auto max-h-[75dvh]", textProp(props.className))}>
      <SidebarLinks context={context} />
    </Sidebar>
    <SidebarInset render={<div />} className="min-w-0">
      <SidebarTrigger type="button" className="mb-2">{textProp(props.triggerLabel) ?? String(props.label)}</SidebarTrigger>
      {children}
    </SidebarInset>
  </SidebarProvider></TooltipProvider>;
}

function ActiveToast({ props, closeToast }: { props: Props; closeToast(): void }) {
  const { add, close } = useToast();
  const current = useRef(closeToast);
  useLayoutEffect(() => { current.current = closeToast; }, [closeToast]);
  const title = String(props.title);
  const description = textProp(props.description);
  const type = textProp(props.variant);
  const timeout = integer(props.timeout);
  useEffect(() => {
    let active = true;
    const id = add({ title, description, type, timeout, onClose() { if (active) current.current(); } });
    return () => { active = false; close(id); };
  }, [add, close, title, description, type, timeout]);
  return <Toaster className={cn("fixed bottom-4 right-4 z-[100] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 outline-none",
    textProp(props.className))} aria-label={textProp(props.label)} closeLabel={textProp(props.closeLabel)} />;
}

function ToastView({ context }: { context: ReactComponentContext }) {
  const { open, change } = useOpen(context, true);
  return <ToastProvider>{open && <ActiveToast props={context.props} closeToast={() => change(false)} />}</ToastProvider>;
}

function StepperView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const field = editField(context, "value");
  const steps = props.steps as (ComponentProps<typeof Stepper>["steps"][number] & { disabled?: boolean })[];
  const [active, setActive] = useState(textProp(props.value) ?? textProp(props.defaultValue));
  const candidate = field.bound ? textProp(props.value) : active;
  const current = steps.some(step => step.id === candidate) ? candidate! : steps[0]?.id ?? "";
  return <Stepper aria-label={String(props.label)} className={textProp(props.className)}
    current={current} steps={steps} orientation={orientation(props.orientation)}
    labels={{ completed: textProp(props.completedLabel) ?? "Completed", error: textProp(props.errorLabel) ?? "Needs attention" }}
    canVisit={step => props.interactive === true && !steps.find(item => item.id === step.id)?.disabled}
    onStepChange={props.disabled === true ? undefined : next => { setActive(next); field.change(next); }} />;
}

export const registryComponents = {
  AspectRatio: {
    ...registryDefinitions.AspectRatio,
    render: ({ props, children }) => <AspectRatio className={textProp(props.className)}
      ratio={typeof props.ratio === "number" && props.ratio > 0 ? props.ratio : 1}>{children}</AspectRatio>,
  },
  Breadcrumb: {
    ...registryDefinitions.Breadcrumb,
    render({ props, emit }) {
      const items = props.items as Link[];
      return <Breadcrumb aria-label={String(props.label)} className={textProp(props.className)}>
        <BreadcrumbList>{items.flatMap((item, index) => {
          const url = safeUrl(item.href);
          const current = item.current ?? index === items.length - 1;
          const element = <BreadcrumbItem key={index}>
            {current ? <BreadcrumbPage>{item.label}</BreadcrumbPage> :
              url ? <BreadcrumbLink href={url} onClick={() => emit("press")}>{item.label}</BreadcrumbLink> : <span>{item.label}</span>}
          </BreadcrumbItem>;
          return index === 0 ? [element] : [<BreadcrumbSeparator key={`sep-${index}`} />, element];
        })}</BreadcrumbList>
      </Breadcrumb>;
    },
  },
  Calendar: { ...registryDefinitions.Calendar, render: context => <DateControl context={context} mode="calendar" /> },
  DatePicker: { ...registryDefinitions.DatePicker, render: context => <DateControl context={context} mode="single" /> },
  DateRangePicker: { ...registryDefinitions.DateRangePicker, render: context => <DateControl context={context} mode="range" /> },
  Command: { ...registryDefinitions.Command, render: context => <CommandView context={context} /> },
  CommandPalette: { ...registryDefinitions.CommandPalette, render: context => <CommandView context={context} modal /> },
  Direction: {
    ...registryDefinitions.Direction,
    render: ({ props, children }) => {
      const direction = props.direction === "rtl" ? "rtl" : "ltr";
      return <DirectionProvider direction={direction}>
        <div dir={direction} className={textProp(props.className)}>{children}</div>
      </DirectionProvider>;
    },
  },
  Icon: { ...registryDefinitions.Icon, render: ({ props }) => <CatalogIcon props={props} /> },
  InputGroup: { ...registryDefinitions.InputGroup, render: context => <InputGroupView context={context} /> },
  InputOTP: { ...registryDefinitions.InputOTP, render: context => <InputOTPView context={context} /> },
  Item: {
    ...registryDefinitions.Item,
    render: ({ props, children }) => <Item className={textProp(props.className)} variant={props.variant as ComponentProps<typeof Item>["variant"]}
      size={props.size as ComponentProps<typeof Item>["size"]}>
      <ItemContent><ItemTitle>{String(props.title)}</ItemTitle>
        {typeof props.description === "string" && <ItemDescription>{props.description}</ItemDescription>}
      </ItemContent>
      {children && <ItemActions>{children}</ItemActions>}
    </Item>,
  },
  Kbd: {
    ...registryDefinitions.Kbd,
    render: ({ props }) => <KbdGroup className={textProp(props.className)} aria-label={textProp(props.label)}>
      {(props.keys as string[]).map((key, index) => <Kbd key={index}>{key}</Kbd>)}
    </KbdGroup>,
  },
  Label: {
    ...registryDefinitions.Label,
    render: ({ props }) => <Label htmlFor={String(props.htmlFor)} className={textProp(props.className)}>{String(props.text)}</Label>,
  },
  NavigationMenu: {
    ...registryDefinitions.NavigationMenu,
    render: ({ props, emit }) => <NavigationMenu aria-label={String(props.label)} className={textProp(props.className)}>
      <NavigationMenuList>{(props.items as MenuLink[]).map((item, index) => <NavigationMenuItem key={index}>
        {item.items?.length ? <>
          <NavigationMenuTrigger>{item.label}</NavigationMenuTrigger>
          <NavigationMenuContent><ul>{item.items.map((link, position) => <li key={position}>
            <NavigationMenuLink href={safeUrl(link.href)} active={link.current} onClick={() => emit("press")}>{link.label}</NavigationMenuLink>
          </li>)}</ul></NavigationMenuContent>
        </> : <NavigationMenuLink href={safeUrl(item.href)} active={item.current} onClick={() => emit("press")}>{item.label}</NavigationMenuLink>}
      </NavigationMenuItem>)}</NavigationMenuList>
    </NavigationMenu>,
  },
  ScrollArea: {
    ...registryDefinitions.ScrollArea,
    render: ({ props, children }) => <ScrollArea aria-label={String(props.label)} className={textProp(props.className)}
      orientation={props.orientation as ComponentProps<typeof ScrollArea>["orientation"]}
      style={{ height: integer(props.height, 1) ?? 240, width: integer(props.width, 1), maxWidth: "100%" }}>{children}</ScrollArea>,
  },
  SelectMenu: { ...registryDefinitions.SelectMenu, render: context => <SelectMenuView context={context} /> },
  Sheet: { ...registryDefinitions.Sheet, render: context => <SheetView context={context} /> },
  Sidebar: { ...registryDefinitions.Sidebar, render: context => <SidebarView context={context} /> },
  Toast: { ...registryDefinitions.Toast, render: context => <ToastView context={context} /> },
  Stepper: { ...registryDefinitions.Stepper, render: context => <StepperView context={context} /> },
} satisfies Record<keyof typeof registryDefinitions, ReactComponentDefinition>;
