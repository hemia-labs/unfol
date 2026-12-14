"use client";

import { fieldValue } from "@unfol/core";
import type { ReactComponentContext } from "@unfol/react";
import { Children, createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { integer, textProp, type Props } from "./fields";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Pagination } from "./ui/pagination";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { cn } from "./ui/utils";

type Column = { field: string; label: string; align?: string; sortable?: boolean };
type RecordRow = Record<string, unknown>;
const cellAlign = { start: "text-start", center: "text-center", end: "text-end" };
const numericCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function tableAlign(value: unknown) {
  return cellAlign[value as keyof typeof cellAlign];
}

function displayCell(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  try { return JSON.stringify(value) ?? "—"; }
  catch { return "—"; }
}

function compare(left: unknown, right: unknown) {
  if (typeof left === "number" && typeof right === "number") return left - right;
  return numericCollator.compare(displayCell(left), displayCell(right));
}

const Selection = createContext<ReactNode>(null);

export function TableRowView({ props, children }: { props: Props; children: ReactNode }) {
  const selection = useContext(Selection);
  return <TableRow className={textProp(props.className)}>{selection}{children}</TableRow>;
}

export function TableView({ context }: { context: ReactComponentContext }) {
  const { props, children } = context;
  const label = String(props.label);
  const columns: Column[] = (props.columnDefinitions as Column[] | undefined) ??
    ((props.columns ?? []) as string[]).map(field => ({ field, label: field }));
  const managed = props.selectable === true || props.sortable === true || !!props.sortBy ||
    !!props.pageSize || columns.some(column => column.sortable === true);
  const repeated = managed ? context.readRepeatedChildren?.() ?? [] : [];
  const plain = (props.rows ?? []) as RecordRow[];
  const fixed = Children.toArray(children).slice(0, Children.count(children) - repeated.length);
  const [sort, setSort] = useState({ field: textProp(props.sortBy) ?? "", direction: props.sortDirection === "desc" ? "desc" : "asc" });
  const [selection, setSelection] = useState((props.selectedRows ?? []) as string[]);
  const [page, setPage] = useState(integer(props.page, 1) ?? 1);
  const bound = (name: string) => context.hasEditableBinding?.(name) === true;
  const write = (name: string, value: unknown) => { if (bound(name)) context.writeBinding(name, value); };
  const sortField = bound("sortBy") ? textProp(props.sortBy) : sort.field;
  const ascending = (bound("sortDirection") ? props.sortDirection : sort.direction) !== "desc";
  const selected = bound("selectedRows") ? (props.selectedRows as string[]) : selection;
  const idField = textProp(props.rowKey) ?? columns[0]?.field;
  const rows = [
    ...plain.map((data, index) => {
      const value = idField === undefined ? undefined : fieldValue(data, [idField]);
      const id = typeof value === "number" || typeof value === "string" ? String(value) : undefined;
      return { key: `plain-${index}`, id, data, child: undefined as ReactNode };
    }),
    ...repeated.map(({ key, recordKey, data, child }) => ({
      key: `repeat-${key}`, id: String(recordKey), data, child,
    })),
  ];
  if (sortField && columns.some(column => column.field === sortField)) {
    rows.sort((left, right) => (ascending ? 1 : -1) * compare(fieldValue(left.data, [sortField]), fieldValue(right.data, [sortField])));
  }
  const pageSize = integer(props.pageSize, 1);
  const lastPage = pageSize ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1;
  const currentPage = Math.min(lastPage, bound("page") ? integer(props.page, 1) ?? 1 : page);
  const visible = pageSize ? rows.slice((currentPage - 1) * pageSize, currentPage * pageSize) : rows;
  const selectable = props.selectable === true;
  const ids = new Set<string>();
  const duplicates = new Set<string>();
  if (selectable) for (const { id } of rows) {
    if (id === undefined) continue;
    if (ids.has(id)) duplicates.add(id);
    ids.add(id);
  }
  function sortColumn(field: string) {
    const direction = sortField === field && ascending ? "desc" : "asc";
    setSort({ field, direction });
    write("sortBy", field);
    write("sortDirection", direction);
    context.emit("sort");
  }
  function turnPage(next: number) {
    setPage(next);
    write("page", next);
    context.emit("pageChange");
  }
  function toggle(id: string, checked: boolean) {
    const next = checked ? [...new Set([...selected, id])] : selected.filter(key => key !== id);
    setSelection(next);
    write("selectedRows", next);
    context.emit("selectionChange");
  }
  return <>
    <Table aria-label={label} className={textProp(props.className)} density={props.density as ComponentProps<typeof Table>["density"]}
      containerProps={{ role: "region", "aria-label": `${label} table`, tabIndex: 0, className: textProp(props.containerClassName) }}>
      {typeof props.caption === "string" && <TableCaption>{props.caption}</TableCaption>}
      <TableHeader>
        <TableRow>
          {selectable && <TableHead scope="col"><span className="sr-only">{textProp(props.selectRowLabel) ?? "Select row"}</span></TableHead>}
          {columns.map((column, index) => {
            const sorts = column.sortable ?? props.sortable === true;
            const active = sorts && sortField === column.field;
            return <TableHead key={index} scope="col" className={tableAlign(column.align)}
              aria-sort={active ? (ascending ? "ascending" : "descending") : undefined}>
              {sorts ? <Button type="button" variant="ghost" size="sm" onClick={() => sortColumn(column.field)}>
                {column.label}<span aria-hidden="true">{active ? (ascending ? "↑" : "↓") : "↕"}</span>
              </Button> : column.label}
            </TableHead>;
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {visible.map(({ key, id, data, child }) => {
          const checkbox = selectable ? <TableCell>{id === undefined || duplicates.has(id) ? null :
            <Checkbox aria-label={`${textProp(props.selectRowLabel) ?? "Select row"} ${displayCell(fieldValue(data, [columns[0]?.field ?? ""]) ?? id)}`}
              checked={selected.includes(id)} onCheckedChange={checked => toggle(id, checked)} />}</TableCell> : null;
          return <Selection.Provider key={key} value={checkbox}>{child ?? <TableRowView props={{}}>
            {columns.map((column, index) => {
              const value = fieldValue(data, [column.field]);
              return <TableCell key={index} className={cn(tableAlign(column.align), typeof value === "number" && "tabular-nums")}>
                {displayCell(value)}
              </TableCell>;
            })}
          </TableRowView>}</Selection.Provider>;
        })}
        {selectable ? <Selection.Provider value={<TableCell />}>{fixed}</Selection.Provider> : fixed}
      </TableBody>
    </Table>
    {!rows.length && !fixed.length && <p className="text-sm text-muted-foreground">{textProp(props.emptyMessage) ?? "No records"}</p>}
    {lastPage > 1 && <Pagination aria-label={textProp(props.paginationLabel)} className="flex flex-wrap items-center justify-end gap-2 py-2">
      <Button type="button" variant="outline" size="sm" disabled={currentPage < 2} onClick={() => turnPage(currentPage - 1)}>
        {textProp(props.previousLabel) ?? "Previous"}
      </Button>
      <span aria-live="polite" className="text-sm tabular-nums">{currentPage} / {lastPage}</span>
      <Button type="button" variant="outline" size="sm" disabled={currentPage >= lastPage} onClick={() => turnPage(currentPage + 1)}>
        {textProp(props.nextLabel) ?? "Next"}
      </Button>
    </Pagination>}
  </>;
}
