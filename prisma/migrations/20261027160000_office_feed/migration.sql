-- CreateTable
CREATE TABLE "office_feed" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Grok Bot',
    "tokenHash" TEXT NOT NULL,
    "tokenHint" TEXT NOT NULL,
    "snapshot" JSONB,
    "generatedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "pushCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "office_feed_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "office_feed_userId_key" ON "office_feed"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "office_feed_tokenHash_key" ON "office_feed"("tokenHash");

-- AddForeignKey
ALTER TABLE "office_feed" ADD CONSTRAINT "office_feed_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
