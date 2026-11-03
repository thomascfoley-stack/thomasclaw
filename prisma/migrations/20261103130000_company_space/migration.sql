-- The company brain: one space every employee is in.
ALTER TABLE "office_space" ADD COLUMN "company" BOOLEAN NOT NULL DEFAULT false;

-- At most one company space.
CREATE UNIQUE INDEX "office_space_company_key" ON "office_space" ("company") WHERE "company";
