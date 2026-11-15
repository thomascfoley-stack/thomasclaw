-- CreateTable
CREATE TABLE "lab_comparison" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "surface" TEXT NOT NULL,
    "corpus" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "graphPassages" INTEGER NOT NULL,
    "vectorPassages" INTEGER NOT NULL,
    "shared" INTEGER NOT NULL,
    "onlyGraph" INTEGER NOT NULL,
    "onlyVector" INTEGER NOT NULL,
    "topSame" BOOLEAN NOT NULL,
    "paths" INTEGER NOT NULL,
    "maxHops" INTEGER NOT NULL,
    "relations" INTEGER NOT NULL,
    "entities" INTEGER NOT NULL,
    "extraPassages" INTEGER NOT NULL,
    "graphMs" INTEGER NOT NULL,
    "vectorMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lab_comparison_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lab_comparison_userId_createdAt_idx" ON "lab_comparison"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "lab_comparison_scope_createdAt_idx" ON "lab_comparison"("scope", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "lab_comparison_createdAt_idx" ON "lab_comparison"("createdAt" DESC);

-- AddForeignKey
ALTER TABLE "lab_comparison" ADD CONSTRAINT "lab_comparison_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
