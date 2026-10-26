"use client";

import { useState } from "react";
import { Check, Trash2 } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import { CATEGORY_COLORS, type CategoryColor } from "~/server/radar/categories";
import { categoryColorClass } from "./category-chip";
import { plural } from "./radar-format";

type Category = RouterOutputs["radar"]["getCategories"]["categories"][number];

const NO_COLOR = "none";

// One row of the Manage categories dialog: label and colour edited in place,
// saved with the check, deleted after a confirm.
export function CategoryRow({ category }: { category: Category }) {
  const [label, setLabel] = useState(category.label);
  const [color, setColor] = useState<CategoryColor | null>(category.color);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const utils = trpc.useUtils();
  const invalidate = () => {
    void utils.radar.getCategories.invalidate();
    void utils.radar.getCompetitors.invalidate();
    void utils.radar.getQueue.invalidate();
  };
  const save = trpc.radar.upsertCategory.useMutation({ onSuccess: invalidate });
  const remove = trpc.radar.deleteCategory.useMutation({ onSuccess: invalidate });
  const dirty = label.trim() !== category.label || color !== category.color;

  const handleSave = async () => {
    try {
      await save.mutateAsync({
        categoryId: category.id,
        label: label.trim(),
        color,
      });
      showSuccessToast(`Saved ${label.trim()}.`);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleDelete = async () => {
    try {
      await remove.mutateAsync({ categoryId: category.id });
      showSuccessToast(`Deleted ${category.label}.`);
      setConfirmOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
      <Input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        aria-label={`Name of ${category.label}`}
        className="sm:flex-1"
      />
      <Select
        value={color ?? NO_COLOR}
        onValueChange={(v) =>
          setColor(CATEGORY_COLORS.find((c) => c === v) ?? null)
        }
      >
        <SelectTrigger className="w-full sm:w-32" aria-label="Colour">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_COLOR}>No colour</SelectItem>
          {CATEGORY_COLORS.map((c, i) => (
            <SelectItem key={c} value={c}>
              <span className="flex items-center gap-2">
                <span
                  className={cn("size-3 rounded-full border", categoryColorClass(c))}
                  aria-hidden="true"
                />
                {`Colour ${i + 1}`}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex items-center justify-between gap-2 sm:justify-end">
        <span className="text-muted-foreground text-xs whitespace-nowrap">
          {plural(category.competitorCount, "competitor", "competitors")}
        </span>
        <Button
          size="icon-sm"
          variant={dirty ? "default" : "ghost"}
          disabled={!dirty || !label.trim() || save.isPending}
          onClick={() => void handleSave()}
          aria-label={`Save ${category.label}`}
        >
          {save.isPending ? <Spinner size="sm" /> : <Check />}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          className="text-destructive hover:text-destructive"
          onClick={() => setConfirmOpen(true)}
          aria-label={`Delete ${category.label}`}
        >
          <Trash2 />
        </Button>
      </div>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Delete ${category.label}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {`It is removed from ${plural(category.competitorCount, "competitor", "competitors")}. Their reps and signals are untouched.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleDelete();
              }}
              disabled={remove.isPending}
            >
              {remove.isPending ? <Spinner size="sm" /> : null}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}
