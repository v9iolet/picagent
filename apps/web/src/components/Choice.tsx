import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./shadcn/select";

export function Choice<T extends string>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange(value: T): void; disabled?: boolean;
}) {
  return <Select value={value} disabled={disabled} onValueChange={next => {
    const match = options.find(([key]) => key === next);
    if (match) onChange(match[0]);
  }}>
    <SelectTrigger aria-label={label} className="min-w-0 [&>span]:truncate"><SelectValue /></SelectTrigger>
    <SelectContent className="max-w-[90vw] wrap-anywhere">
      {options.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}
    </SelectContent>
  </Select>;
}
