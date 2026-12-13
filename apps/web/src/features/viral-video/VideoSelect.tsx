import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/shadcn/select";

export function VideoSelect({ label, value, options, onChange, disabled, name }: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange(value: string): void;
  disabled?: boolean;
  name?: string;
}) {
  return <div className="grid min-w-0 gap-1 text-xs text-secondary-foreground">
    {label}
    <Select name={name} value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label} className="min-w-0 text-foreground [&>span]:truncate">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([id, text]) => <SelectItem key={id} value={id}>{text}</SelectItem>)}
      </SelectContent>
    </Select>
  </div>;
}
