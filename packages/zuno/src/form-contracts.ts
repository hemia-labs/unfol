const text = { type: "string" } as const;
const number = { type: "number" } as const;

export const checkTypes = ["required", "email", "minLength", "maxLength", "min", "max"] as const;

export const validationProps = {
  helpText: { ...text, description: "Instructions below the control." },
  errorMessage: { ...text, description: "An error supplied by the host. A nonempty message also blocks form submission." },
  checks: {
    type: "array", items: {
      type: "object", properties: {
        type: { ...text, values: checkTypes },
        message: { ...text, nonBlank: true },
      },
      optionalProperties: { args: { type: "object", properties: { limit: number } } },
    },
    description: "Validation rules. minLength, maxLength, min and max use args.limit. The first failed rule supplies the error.",
  },
  validateOn: { ...text, values: ["change", "blur", "submit"], description: "When to first show local errors. Form submission always validates." },
} as const;
