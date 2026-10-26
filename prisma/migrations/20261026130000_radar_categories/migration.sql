-- CreateTable
CREATE TABLE "radar_category" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT,
    "createdByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_competitor_category" (
    "competitorId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "radar_competitor_category_pkey" PRIMARY KEY ("competitorId","categoryId")
);

-- CreateIndex
CREATE UNIQUE INDEX "radar_category_slug_key" ON "radar_category"("slug");

-- CreateIndex
CREATE INDEX "radar_competitor_category_categoryId_idx" ON "radar_competitor_category"("categoryId");

-- AddForeignKey
ALTER TABLE "radar_competitor_category" ADD CONSTRAINT "radar_competitor_category_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "radar_competitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_competitor_category" ADD CONSTRAINT "radar_competitor_category_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "radar_category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

