import { Label } from "../../components/shadcn/label";
import { cn } from "../../lib/utils";

export function LibraryFilter<T extends string>({ label, name, value, options, onChange }: {
  label: string; name: string; value: T; options: readonly (readonly [T, string])[]; onChange(value: T): void;
}) {
  return <div role="radiogroup" aria-label={label} className="grid gap-1">
    <h3 className="mb-1 px-2 text-xs text-muted-foreground">{label}</h3>
    {options.map(([key, text]) =>
      <Label key={key} className={cn("cursor-pointer rounded-md p-2 text-[13px] hover:bg-muted", value === key && "bg-muted font-semibold")}>
        <input type="radio" className="m-0 accent-primary" name={name} checked={value === key} onChange={() => onChange(key)} />
        {text}
      </Label>)}
  </div>;
}
