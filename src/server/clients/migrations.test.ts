// Releases are carried over as text, and what gets lost on the way only shows
// when a deploy runs the migration.
import { expect, it } from "vitest";
import { migrationNames, migrationSql } from "../../../tests/db/postgres";

it("has no character in a migration that copying could lose", () => {
  // Invisible, combining or not assigned: write those as \\uXXXX.
  const fragile = /[^\P{C}\n\t]|\p{M}|(?! )\p{Z}/gu;
  for (const name of migrationNames()) {
    const sql = migrationSql(name);
    expect(sql.match(fragile), name).toBeNull();
    expect(sql === sql.normalize("NFC"), name).toBe(true);
  }
});
