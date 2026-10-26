import { radarProcedure } from "~/server/api/trpc";
import { listCategories } from "~/server/radar/categories";

// Every competitor category with how many competitors carry it: the
// category filter, the pickers and the Manage categories sheet.
export const getCategories = radarProcedure.query(async () => ({
  categories: await listCategories(),
}));
