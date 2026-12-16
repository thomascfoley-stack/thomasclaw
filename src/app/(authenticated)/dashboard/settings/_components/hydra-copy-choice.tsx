import { Checkbox } from "~/components/ui/checkbox";

// Whether the copy of their memory in somebody's own HydraDB is deleted too.
export function HydraCopyChoice({
  label,
  otherwise,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  otherwise: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1 text-sm md:min-h-9">
      <Checkbox
        className="mt-0.5"
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
        disabled={disabled}
      />
      <span className="min-w-0 break-words">
        {label}
        <span className="text-muted-foreground block text-xs">{otherwise}</span>
      </span>
    </label>
  );
}
