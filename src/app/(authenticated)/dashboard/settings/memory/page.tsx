import { redirect } from "next/navigation";

// The graph used to live under Settings; old links land on its own page.
export default async function MemoryRedirect({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const { view } = await searchParams;
  redirect(
    view === "memories" ? "/dashboard/graph?view=memories" : "/dashboard/graph",
  );
}
