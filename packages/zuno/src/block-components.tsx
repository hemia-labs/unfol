"use client";

import type { ReactComponentContext, ReactComponentDefinition } from "@unfol/react";
import { Children, useId, useState, type ComponentProps } from "react";
import { blockDefinitions } from "./block-catalog";
import { editField, fieldProps, integer, safeUrl, textProp } from "./fields";
import { FieldFeedback, useFieldValidation } from "./form";
import { BulkActionsBar } from "./ui/bulk-actions-bar";
import { Button } from "./ui/button";
import { Cluster } from "./ui/cluster";
import { ComparisonTable, type ComparisonRow } from "./ui/comparison-table";
import { ConfirmAction } from "./ui/confirm-action";
import { ConnectionStatus } from "./ui/connection-status";
import { Container } from "./ui/container";
import { CopyButton } from "./ui/copy-button";
import { DataToolbar, DataToolbarActions, DataToolbarCount, DataToolbarDensity, DataToolbarFilters } from "./ui/data-toolbar";
import { DescriptionList, DescriptionListDetails, DescriptionListItem, DescriptionListTerm } from "./ui/description-list";
import { FormSection, FormSectionContent, FormSectionDescription, FormSectionTitle } from "./ui/form-section";
import { Label } from "./ui/label";
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderDescription, PageHeaderHeading } from "./ui/page-header";
import { PageNavigation, type PageNavigationItem } from "./ui/page-navigation";
import { PasswordInput } from "./ui/password-input";
import { ResponsiveGrid } from "./ui/responsive-grid";
import { SaveIndicator } from "./ui/save-indicator";
import { SearchInput } from "./ui/search-input";
import { SectionHeader, SectionHeaderActions, SectionHeaderContent, SectionHeaderDescription, SectionHeaderMeta, SectionHeaderTitle } from "./ui/section-header";
import { SplitLayout, SplitLayoutAside, SplitLayoutMain, SplitLayoutTrigger } from "./ui/split-layout";
import { StatusBadge } from "./ui/status-badge";
import { Timeline, TimelineDescription, TimelineHeader, TimelineItem, TimelineTime, TimelineTitle } from "./ui/timeline";
import { UserMenu, UserMenuContent, UserMenuHeader, UserMenuItem, UserMenuTrigger } from "./ui/user-menu";
import { WorkspaceSwitcher } from "./ui/workspace-switcher";

function TextBlock({ context, password = false }: { context: ReactComponentContext; password?: boolean }) {
  const { props } = context;
  const field = editField(context, "value");
  const generatedId = useId();
  const id = textProp(props.controlId) ?? generatedId;
  const initial = textProp(props.value) ?? textProp(props.defaultValue) ?? "";
  const [draft, setDraft] = useState(initial);
  const value = field.bound ? textProp(props.value) ?? "" : draft;
  const validation = useFieldValidation(props, value, password ? "blur" : "change", value);
  function change(next: string) {
    setDraft(next);
    validation.change(next);
    field.change(next);
  }
  const control = {
    ...fieldProps(props), ...validation.controlProps, id, value, placeholder: textProp(props.placeholder),
    onChange: (event: { currentTarget: { value: string } }) => change(event.currentTarget.value),
    onFocus: field.onFocus, onBlur: () => { validation.blur(); field.onBlur(); },
  };
  return <FieldFeedback field={validation}>
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{String(props.label)}</Label>
      {password ? <PasswordInput {...control} showLabel={textProp(props.showLabel)} hideLabel={textProp(props.hideLabel)}
        autoComplete={textProp(props.autoComplete)} />
        : <SearchInput {...control} loading={props.loading === true} loadingLabel={textProp(props.loadingLabel)}
          clearLabel={textProp(props.clearLabel)} onClear={props.clearable === false ? undefined : () => change("")} />}
    </div>
  </FieldFeedback>;
}

function ToolbarView({ context }: { context: ReactComponentContext }) {
  const { props, children } = context;
  const field = editField(context, "density");
  const density = (value: unknown): "compact" | "comfortable" => value === "compact" ? "compact" : "comfortable";
  const [local, setLocal] = useState(density(props.density));
  return <DataToolbar className={textProp(props.className)} role={props.label ? "group" : undefined} aria-label={textProp(props.label)}>
    <DataToolbarFilters>{children}</DataToolbarFilters>
    <DataToolbarActions>
      {typeof props.countLabel === "string" && <DataToolbarCount>{props.countLabel}</DataToolbarCount>}
      {props.density !== undefined && <DataToolbarDensity value={field.bound ? density(props.density) : local}
        aria-label={textProp(props.densityLabel)} labels={{
          comfortable: textProp(props.comfortableLabel) ?? "Comfortable rows", compact: textProp(props.compactLabel) ?? "Compact rows",
        }} onValueChange={next => { setLocal(next); field.change(next); }} />}
    </DataToolbarActions>
  </DataToolbar>;
}

function WorkspaceView({ context }: { context: ReactComponentContext }) {
  const { props } = context;
  const field = editField(context, "value");
  const items = props.items as ComponentProps<typeof WorkspaceSwitcher>["workspaces"];
  const [current, setCurrent] = useState(textProp(props.value) ?? textProp(props.defaultValue) ?? items[0]?.id ?? "");
  return <WorkspaceSwitcher workspaces={items} value={field.bound ? textProp(props.value) ?? "" : current}
    label={String(props.label)} searchPlaceholder={textProp(props.placeholder)} emptyMessage={textProp(props.emptyMessage)}
    className={textProp(props.className)} onSwitch={workspace => { setCurrent(workspace.id); field.change(workspace.id); }} />;
}

type Row = { label: string; description?: string; values: Record<string, unknown> };
function comparisonRows(rows?: Row[]): ComparisonRow[] | undefined {
  return rows?.map(row => ({
    ...row, values: Object.fromEntries(Object.entries(row.values).map(([key, value]) => [
      key, typeof value === "string" || typeof value === "boolean" || typeof value === "number" ? value : null,
    ])),
  }));
}

function pixels(value: unknown) {
  const width = integer(value, 1);
  return width === undefined ? undefined : `${width}px`;
}

export const blockComponents = {
  BulkActionsBar: {
    ...blockDefinitions.BulkActionsBar,
    render(context) {
      const { props, children } = context;
      const field = editField(context, "selectedRows", "clear");
      return <BulkActionsBar className={textProp(props.className)} aria-label={textProp(props.label)}
        count={Array.isArray(props.selectedRows) ? props.selectedRows.length : integer(props.count) ?? 0}
        label={typeof props.countLabel === "string" ? count => `${count} ${String(props.countLabel)}` : undefined}
        clearLabel={textProp(props.clearLabel)} onClear={() => field.change([])}>{children}</BulkActionsBar>;
    },
  },
  Cluster: {
    ...blockDefinitions.Cluster,
    render: ({ props, children }) => <Cluster className={textProp(props.className)} gap={props.gap as ComponentProps<typeof Cluster>["gap"]}
      align={props.align as ComponentProps<typeof Cluster>["align"]}>{children}</Cluster>,
  },
  ComparisonTable: {
    ...blockDefinitions.ComparisonTable,
    render: ({ props }) => <ComparisonTable className={textProp(props.className)} caption={String(props.caption)}
      columns={props.columns as ComponentProps<typeof ComparisonTable>["columns"]}
      rows={comparisonRows(props.rows as Row[] | undefined)}
      groups={(props.groups as { label: string; rows: Row[] }[] | undefined)?.map(group => ({ label: group.label, rows: comparisonRows(group.rows) ?? [] }))}
      highlight={textProp(props.highlight)} dimensionLabel={textProp(props.dimensionLabel)} includedLabel={textProp(props.includedLabel)}
      excludedLabel={textProp(props.excludedLabel)} density={props.density as ComponentProps<typeof ComparisonTable>["density"]} />,
  },
  ConfirmAction: {
    ...blockDefinitions.ConfirmAction,
    render: ({ props, emit }) => <ConfirmAction title={String(props.title)} description={String(props.description)}
      trigger={<Button type="button" variant={props.destructive ? "destructive" : "outline"} disabled={props.disabled === true}
        className={textProp(props.className)}>{String(props.label)}</Button>} destructive={props.destructive === true}
      confirmLabel={textProp(props.confirmLabel)} cancelLabel={textProp(props.cancelLabel)} onConfirm={() => emit("confirm")} />,
  },
  ConnectionStatus: {
    ...blockDefinitions.ConnectionStatus,
    render: ({ props }) => <ConnectionStatus className={textProp(props.className)}
      status={props.status as ComponentProps<typeof ConnectionStatus>["status"]}>{textProp(props.label)}</ConnectionStatus>,
  },
  Container: {
    ...blockDefinitions.Container,
    render: ({ props, children }) => <Container className={textProp(props.className)}
      size={props.size as ComponentProps<typeof Container>["size"]}>{children}</Container>,
  },
  CopyButton: {
    ...blockDefinitions.CopyButton,
    render: ({ props, emit }) => <CopyButton className={textProp(props.className)} disabled={props.disabled === true}
      value={String(props.value)} label={String(props.label)} onClick={() => emit("press")}>{String(props.label)}</CopyButton>,
  },
  DataToolbar: { ...blockDefinitions.DataToolbar, render: context => <ToolbarView context={context} /> },
  DescriptionList: {
    ...blockDefinitions.DescriptionList,
    render: ({ props }) => <DescriptionList className={textProp(props.className)} divided={props.divided === true}
      layout={props.layout === "inline" ? "inline" : "stacked"}>
      {(props.items as { label: string; text: string }[]).map((item, index) => <DescriptionListItem key={index}>
        <DescriptionListTerm>{item.label}</DescriptionListTerm><DescriptionListDetails>{item.text}</DescriptionListDetails>
      </DescriptionListItem>)}
    </DescriptionList>,
  },
  FormSection: {
    ...blockDefinitions.FormSection,
    render: ({ props, children }) => <FormSection id={textProp(props.anchor)} className={textProp(props.className)} disabled={props.disabled === true}>
      <FormSectionTitle>{String(props.title)}</FormSectionTitle>
      {typeof props.description === "string" && <FormSectionDescription>{props.description}</FormSectionDescription>}
      <FormSectionContent>{children}</FormSectionContent>
    </FormSection>,
  },
  PageHeader: {
    ...blockDefinitions.PageHeader,
    render: ({ props, children }) => <PageHeader id={textProp(props.anchor)} className={textProp(props.className)}>
      <PageHeaderContent><PageHeaderHeading>{String(props.title)}</PageHeaderHeading>
        {typeof props.description === "string" && <PageHeaderDescription>{props.description}</PageHeaderDescription>}
      </PageHeaderContent>
      {Children.count(children) > 0 && <PageHeaderActions>{children}</PageHeaderActions>}
    </PageHeader>,
  },
  PageNavigation: {
    ...blockDefinitions.PageNavigation,
    render: ({ props }) => <PageNavigation title={textProp(props.title)} aria-label={String(props.label)}
      offset={integer(props.offset)} className={textProp(props.className)}
      items={(props.items as PageNavigationItem[]).map(item => ({ ...item, level: item.level === 3 ? 3 : 2 }))} />,
  },
  PasswordInput: { ...blockDefinitions.PasswordInput, render: context => <TextBlock context={context} password /> },
  ResponsiveGrid: {
    ...blockDefinitions.ResponsiveGrid,
    render: ({ props, children }) => <ResponsiveGrid className={textProp(props.className)} min={pixels(props.minWidth)}
      gap={props.gap as ComponentProps<typeof ResponsiveGrid>["gap"]}>{children}</ResponsiveGrid>,
  },
  SaveIndicator: {
    ...blockDefinitions.SaveIndicator,
    render: ({ props }) => <SaveIndicator className={textProp(props.className)}
      status={props.status as ComponentProps<typeof SaveIndicator>["status"]}>{textProp(props.label)}</SaveIndicator>,
  },
  SearchInput: { ...blockDefinitions.SearchInput, render: context => <TextBlock context={context} /> },
  SectionHeader: {
    ...blockDefinitions.SectionHeader,
    render: ({ props, children }) => <SectionHeader id={textProp(props.anchor)} className={textProp(props.className)}>
      <SectionHeaderContent>
        <SectionHeaderTitle level={props.level === "h4" ? 4 : props.level === "h3" ? 3 : 2}>{String(props.title)}</SectionHeaderTitle>
        {typeof props.description === "string" && <SectionHeaderDescription>{props.description}</SectionHeaderDescription>}
        {typeof props.meta === "string" && <SectionHeaderMeta>{props.meta}</SectionHeaderMeta>}
      </SectionHeaderContent>
      {Children.count(children) > 0 && <SectionHeaderActions>{children}</SectionHeaderActions>}
    </SectionHeader>,
  },
  SplitLayout: {
    ...blockDefinitions.SplitLayout,
    render(context) {
      const { props, children } = context;
      const field = editField(context, "collapsed");
      const items = Children.toArray(children);
      return <SplitLayout className={textProp(props.className)} asideWidth={pixels(props.asideWidth)} mainMinWidth={pixels(props.mainMinWidth)}
        collapsed={field.bound ? props.collapsed === true : undefined} defaultCollapsed={(props.collapsed ?? props.defaultCollapsed) === true}
        onCollapsedChange={field.change}>
        <SplitLayoutMain>
          {items.length > 1 && <SplitLayoutTrigger type="button" aria-label={textProp(props.toggleLabel)} />}
          {items[0]}
        </SplitLayoutMain>
        {items.length > 1 && <SplitLayoutAside>{items.slice(1)}</SplitLayoutAside>}
      </SplitLayout>;
    },
  },
  StatusBadge: {
    ...blockDefinitions.StatusBadge,
    render: ({ props }) => <StatusBadge className={textProp(props.className)} status={props.status as ComponentProps<typeof StatusBadge>["status"]}
      indicator={props.indicator !== false}>{String(props.label)}</StatusBadge>,
  },
  Timeline: {
    ...blockDefinitions.Timeline,
    render: ({ props }) => <Timeline className={textProp(props.className)} aria-label={textProp(props.label)}>
      {(props.items as { title: string; time?: string; dateTime?: string; description?: string; status?: ComponentProps<typeof TimelineItem>["status"] }[])
        .map((item, index) => <TimelineItem key={index} status={item.status}>
          <TimelineHeader><TimelineTitle>{item.title}</TimelineTitle>
            {item.time && <TimelineTime dateTime={item.dateTime}>{item.time}</TimelineTime>}
          </TimelineHeader>
          {item.description && <TimelineDescription>{item.description}</TimelineDescription>}
        </TimelineItem>)}
    </Timeline>,
  },
  UserMenu: {
    ...blockDefinitions.UserMenu,
    render(context) {
      const { props } = context;
      const field = editField(context, "value", "select");
      const user = { name: String(props.name), email: textProp(props.detail), image: safeUrl(props.src) };
      return <UserMenu><UserMenuTrigger user={user} compact={props.compact === true} label={String(props.label)} className={textProp(props.className)} />
        <UserMenuContent><UserMenuHeader user={user} />
          {(props.items as { label: string; value: string; disabled?: boolean }[]).map(item => <UserMenuItem
            key={item.value} disabled={item.disabled} onClick={() => field.change(item.value)}>{item.label}</UserMenuItem>)}
        </UserMenuContent>
      </UserMenu>;
    },
  },
  WorkspaceSwitcher: { ...blockDefinitions.WorkspaceSwitcher, render: context => <WorkspaceView context={context} /> },
} satisfies Record<keyof typeof blockDefinitions, ReactComponentDefinition>;
