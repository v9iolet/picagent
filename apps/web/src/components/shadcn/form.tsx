import { createContext, useContext, useId, type ComponentProps } from "react";
import { Slot } from "radix-ui";
import {
  Controller, FormProvider, useFormContext, useFormState,
  type ControllerProps, type FieldPath, type FieldValues,
} from "react-hook-form";
import { cn } from "../../lib/utils";
import { Label } from "./label";

export const Form = FormProvider;

const FieldName = createContext<string | null>(null);
const ItemId = createContext<string | null>(null);

export function FormField<T extends FieldValues, Name extends FieldPath<T>, Output = T>(props: ControllerProps<T, Name, Output>) {
  return <FieldName.Provider value={props.name}><Controller {...props} /></FieldName.Provider>;
}

export function FormItem({ className, ...props }: ComponentProps<"div">) {
  const id = useId();
  return <ItemId.Provider value={id}>
    <div className={cn("grid gap-1.5", className)} {...props} />
  </ItemId.Provider>;
}

export function useFormField() {
  const name = useContext(FieldName);
  const id = useContext(ItemId);
  const { getFieldState } = useFormContext();
  const state = useFormState({ name: name ?? undefined });
  if (!name || !id) throw new Error("Form controls require a FormField and FormItem");
  return {
    ...getFieldState(name, state),
    name, formItemId: id, formDescriptionId: id + "-description", formMessageId: id + "-message",
  };
}

export function FormLabel({ className, ...props }: ComponentProps<typeof Label>) {
  const { error, formItemId } = useFormField();
  return <Label htmlFor={formItemId} className={cn(error && "text-destructive", className)} {...props} />;
}

export function FormControl(props: ComponentProps<typeof Slot.Root>) {
  const { error, formItemId, formDescriptionId, formMessageId } = useFormField();
  return <Slot.Root id={formItemId} aria-invalid={!!error}
    aria-describedby={error ? formDescriptionId + " " + formMessageId : formDescriptionId} {...props} />;
}

export function FormDescription({ className, ...props }: ComponentProps<"p">) {
  const { formDescriptionId } = useFormField();
  return <p id={formDescriptionId} className={cn("text-xs text-muted-foreground", className)} {...props} />;
}

export function FormMessage({ className, children, ...props }: ComponentProps<"p">) {
  const { error, formMessageId } = useFormField();
  const body = error?.message ?? children;
  return body ? <p id={formMessageId} role="alert" className={cn("text-xs text-destructive", className)} {...props}>{body}</p> : null;
}
