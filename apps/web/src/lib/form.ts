import { zodResolver } from "@hookform/resolvers/zod";
import { validationError } from "@picagent/shared/validation";
import { useForm, type FieldValues, type UseFormProps } from "react-hook-form";
import * as z from "zod";

// Schema-level error codes take precedence over Zod's per-parse error map.
// Translate issues before RHF nests them, retaining array indexes and refinements.
export function formResolver<Input extends FieldValues, Output>(schema: z.ZodType<Output, Input>, messages?: Record<string, string>) {
  const localized = z.custom<Input>().transform(async (value, ctx) => {
    const result = await schema.safeParseAsync(value);
    if (result.success) return result.data;
    const { fieldErrors } = validationError(result.error).details;
    for (const issue of result.error.issues) {
      const path = issue.path.length ? issue.path : ["root"];
      ctx.addIssue({
        code: "custom",
        path,
        message: messages?.[issue.path.join(".")] ?? fieldErrors[issue.path.join(".") || "_root"],
      });
    }
    return z.NEVER;
  });
  return zodResolver(localized);
}

export function useZodForm<Input extends FieldValues, Output>(
  schema: z.ZodType<Output, Input>,
  { messages, ...options }: Omit<UseFormProps<Input, unknown, Output>, "resolver"> & { messages?: Record<string, string> } = {},
) {
  return useForm<Input, unknown, Output>({ ...options, resolver: formResolver(schema, messages) });
}
