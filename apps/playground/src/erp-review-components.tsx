import { defineReactComponent } from "@unfol/react";
import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Proposal, Selection } from "./fevex-erp";

const names = new Map([["ana", "Ana"], ["luis", "Luis"], ["marta", "Marta"]]);
export const assigneeName = (id: string) => names.get(id) ?? id;

export const erpReviewComponents = {
  Stack: defineReactComponent({
    acceptsChildren: true,
    render: ({ children }) => <div className="flex flex-wrap items-start gap-3">{children}</div>,
  }),
  AssignmentPicker: defineReactComponent({
    props: {
      proposals: { type: "array" },
      selections: { type: "array", editable: true },
    },
    events: ["change"],
    render({ props, writeBinding, emit }) {
      const proposals = props.proposals as Proposal[];
      const selections = props.selections as Selection[];
      const current = new Map(selections.map(({ orderId, assigneeId }) => [orderId, assigneeId]));
      return (
        <Table aria-label="Asignaciones propuestas" className="min-w-[23rem]" containerProps={{
          className: "mb-2 w-full rounded-lg border border-border",
          role: "region",
          tabIndex: 0,
          "aria-label": "Tabla desplazable de asignaciones",
        }}>
          <TableHeader className="bg-muted/50">
            <TableRow>
              <TableHead scope="col">Pedido</TableHead>
              <TableHead scope="col">Propuesta</TableHead>
              <TableHead scope="col">Responsable</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {proposals.map(({ orderId, proposedAssigneeId, eligibleAssigneeIds }) => (
              <TableRow key={orderId}>
                <TableCell className="font-medium">{orderId}</TableCell>
                <TableCell>{assigneeName(proposedAssigneeId)}</TableCell>
                <TableCell className="w-[42%]">
                  <NativeSelect
                    aria-label={`Responsable de ${orderId}`}
                    value={current.get(orderId) ?? ""}
                    onChange={(event) => {
                      const assigneeId = event.currentTarget.value;
                      writeBinding("selections", selections.map((item) => item.orderId === orderId
                        ? { ...item, assigneeId }
                        : item));
                      emit("change");
                    }}
                  >
                    {eligibleAssigneeIds.map((id) => <NativeSelectOption key={id} value={id}>
                      {assigneeName(id)}
                    </NativeSelectOption>)}
                  </NativeSelect>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );
    },
  }),
  Button: defineReactComponent({
    props: { text: { type: "string" } },
    events: ["press"],
    render: ({ props, emit }) => <Button type="button" variant="outline" onClick={() => emit("press")}>
      {String(props.text)}
    </Button>,
  }),
};

export class ReviewViewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <p role="alert">La vista de revisión de Fevex no es compatible.</p> : this.props.children;
  }
}
