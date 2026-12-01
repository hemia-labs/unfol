// Fevex's demo API returns these labels and errors as text, without translation keys.
const translations = new Map([
  ["Confirmar reasignaciones", "Confirm reassignments"],
  ["Descartar revisión", "Dismiss review"],
  ["La configuración de la revisión es inválida.", "The review settings are invalid."],
  ["OpenAI no está configurado en el Playground.", "OpenAI is not configured in the Fevex playground."],
  ["Revisa el filtro, la regla y el nombre de hasta 80 caracteres.", "Check the filter and rule, and use a tool name of up to 80 characters."],
  ["Confirma la revisión y espera el resultado del ERP antes de guardar la herramienta.", "Confirm the review and wait for the ERP result before saving the tool."],
  ["El filtro o la regla no coincide con la revisión. Recarga y verifica qué se guardará.", "The filter or rule does not match the review. Reload to check what will be saved."],
  ["Ya existe una herramienta con ese nombre.", "A tool with this name already exists."],
  ["La configuración de la ejecución es inválida.", "The run settings are invalid."],
  ["No se encontró la herramienta.", "Tool not found."],
  ["Esta revisión no tiene pedidos en conflicto para volver a revisar.", "This review has no conflicting orders to review again."],
  ["Tu permiso para reasignar pedidos ya no está vigente. El borrador sigue guardado.", "You no longer have permission to reassign orders. Your draft is still saved."],
  ["El borrador contiene datos inválidos.", "The draft contains invalid data."],
  ["La revisión cambió. Recarga para ver el borrador guardado.", "The review changed. Reload to see the saved draft."],
  ["Selecciona un responsable elegible por cada pedido.", "Select an eligible assignee for each order."],
  ["La decisión es inválida.", "The decision is invalid."],
  ["Espera a que la revisión esté lista antes de decidir.", "Wait until the review is ready before submitting a decision."],
  ["El borrador cambió. Recarga antes de confirmar.", "The draft changed. Reload before confirming."],
  ["No se encontró la revisión.", "Review not found."],
]);

export function englishFevexText(text: string): string {
  return translations.get(text) ?? text;
}
