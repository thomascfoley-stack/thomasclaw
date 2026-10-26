"use client";

import { useState } from "react";
import { Tags } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { ErrorDisplay } from "~/components/core/error-display";
import { CategoryRow } from "./category-row";

// Rename, recolour or delete categories. Creating one happens in the
// competitor dialogs' picker (type a name, Create).
export function ManageCategoriesDialog() {
  const [open, setOpen] = useState(false);
  const { data, isLoading, error, refetch } =
    trpc.radar.getCategories.useQuery(undefined, { enabled: open });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Tags />
          Categories
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Competitor categories</DialogTitle>
          <DialogDescription>
            Classifications like &ldquo;Memory Company&rdquo; or &ldquo;Graph
            Database&rdquo;. They filter the queue, the feed and the reps, and
            name the competitor kind on an account. Deleting one only removes
            it from its competitors.
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : error || !data ? (
          <ErrorDisplay
            message={error?.message ?? "Couldn't load categories."}
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        ) : data.categories.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No categories yet. Create one from a competitor&rsquo;s Edit dialog.
          </p>
        ) : (
          <ul className="divide-border max-h-[60vh] divide-y overflow-y-auto">
            {data.categories.map((c) => (
              <CategoryRow key={c.id} category={c} />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
