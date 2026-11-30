-- CreateTable
CREATE TABLE "TrainingResult" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "difficulty" TEXT NOT NULL,
    "operations" TEXT[],
    "durationSeconds" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrainingResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TrainingResult_userId_finishedAt_idx" ON "TrainingResult"("userId", "finishedAt");

-- AddForeignKey
ALTER TABLE "TrainingResult" ADD CONSTRAINT "TrainingResult_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
