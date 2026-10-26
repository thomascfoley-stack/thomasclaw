"use client";

import { useState } from "react";
import { ChevronsUpDown, Plus } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { CATEGORY_LABEL_MAX } from "~/server/radar/categories";
import { CategoryChip } from "./category-chip";

// Multi-select of competitor categories with create-on-type: typing a name
// that does not exist offers "Create", which makes the category and selects
// it. Built on Popover + Checkbox (no combobox dependency).
export function CategoryPicker({
  value,
  onChange,
  id,
}: {
  value: readonly string[];
  onChange: (categoryIds: string[]) => void;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.radar.getCategories.useQuery();
  const create = trpc.radar.upsertCategory.useMutation({
    onSuccess: () => void utils.radar.getCategories.invalidate(),
  });

  const categories = data?.categories ?? [];
  const selected = categories.filter((c) => value.includes(c.id));
  const q = query.trim();
  const matches = q
    ? categories.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()))
    : categories;
  const exact = categories.some(
    (c) => c.label.toLowerCase() === q.toLowerCase(),
  );

  const toggle = (categoryId: string, checked: boolean) => {
    onChange(
      checked
        ? [...value, categoryId]
        : value.filter((v) => v !== categoryId),
    );
  };

  const handleCreate = async () => {
    if (!q) return;
    try {
      const created = await create.mutateAsync({ label: q, color: null });
      onChange([...value, created.id]);
      setQuery("");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-auto min-h-9 w-full justify-between px-3 py-1.5 font-normal"
        >
          {selected.length === 0 ? (
            <span className="text-muted-foreground">Pick categories</span>
          ) : (
            <span className="flex flex-wrap gap-1">
              {selected.map((c) => (
                <CategoryChip key={c.id} label={c.label} color={c.color} />
              ))}
            </span>
          )}
          <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (q && !exact) void handleCreate();
            }
          }}
          maxLength={CATEGORY_LABEL_MAX}
          placeholder="Search or create a category"
          aria-label="Search or create a category"
          className="mb-2"
        />
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {isLoading ? (
            <div className="flex justify-center py-2">
              <Spinner size="sm" />
            </div>
          ) : matches.length === 0 && !q ? (
            <p className="text-muted-foreground px-1 py-2 text-xs">
              No categories yet. Type a name to create one.
            </p>
          ) : (
            matches.map((c) => {
              const checked = value.includes(c.id);
              const checkboxId = `category-pick-${c.id}`;
              return (
                <div
                  key={c.id}
                  className="hover:bg-accent flex min-h-9 items-center gap-2 rounded-md px-2"
                >
                  <Checkbox
                    id={checkboxId}
                    checked={checked}
                    onCheckedChange={(v) => toggle(c.id, v === true)}
                  />
                  <Label
                    htmlFor={checkboxId}
                    className="flex-1 cursor-pointer py-2 text-sm font-normal"
                  >
                    {c.label}
                  </Label>
                </div>
              );
            })
          )}
          {q && !exact && (
            <Button
              type="button"
              variant="ghost"
              className="w-full justify-start"
              disabled={create.isPending}
              onClick={() => void handleCreate()}
            >
              {create.isPending ? <Spinner size="sm" /> : <Plus />}
              {`Create "${q}"`}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
