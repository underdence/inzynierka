-- CreateEnum
CREATE TYPE "MatchRole" AS ENUM ('HOST', 'GUEST');

-- CreateEnum
CREATE TYPE "MatchFinishReason" AS ENUM ('SCORE', 'BOTH_OFFLINE', 'INACTIVITY');

-- CreateTable
CREATE TABLE "Match" (
    "gameId" UUID NOT NULL,
    "roomCode" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'FINISHED',
    "difficulty" TEXT NOT NULL,
    "durationSeconds" INTEGER NOT NULL,
    "overtimeCount" INTEGER NOT NULL DEFAULT 0,
    "overtimeSeconds" INTEGER NOT NULL DEFAULT 0,
    "totalSeconds" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL,
    "reason" "MatchFinishReason" NOT NULL,
    "winnerRole" "MatchRole",

    CONSTRAINT "Match_pkey" PRIMARY KEY ("gameId")
);

-- CreateTable
CREATE TABLE "MatchParticipant" (
    "gameId" UUID NOT NULL,
    "role" "MatchRole" NOT NULL,
    "userId" UUID,
    "score" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL,

    CONSTRAINT "MatchParticipant_pkey" PRIMARY KEY ("gameId","role")
);

-- CreateIndex
CREATE INDEX "Match_finishedAt_gameId_idx" ON "Match"("finishedAt", "gameId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchParticipant_userId_gameId_key" ON "MatchParticipant"("userId", "gameId");

-- AddForeignKey
ALTER TABLE "MatchParticipant" ADD CONSTRAINT "MatchParticipant_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Match"("gameId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchParticipant" ADD CONSTRAINT "MatchParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Match" ADD CONSTRAINT "Match_finished_check" CHECK (
    "state" = 'FINISHED' AND "finishedAt" >= "startedAt"
    AND "difficulty" IN ('easy', 'medium', 'hard')
    AND "durationSeconds" IN (30, 60, 90)
    AND "overtimeCount" >= 0 AND "overtimeSeconds" = 5 * "overtimeCount"
    AND "totalSeconds" = "durationSeconds" + "overtimeSeconds"
    AND ("reason" = 'SCORE') = ("winnerRole" IS NOT NULL)
);

ALTER TABLE "MatchParticipant" ADD CONSTRAINT "MatchParticipant_score_check"
    CHECK ("score" >= 0 AND "attempts" >= "score");

-- Prisma inserts participants after the match. Check the complete result at commit.
-- Later account deletions may anonymize both participants without erasing history.
CREATE FUNCTION check_match_result() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    host_score integer;
    guest_score integer;
    accounts integer;
BEGIN
    SELECT max(score) FILTER (WHERE role = 'HOST'),
           max(score) FILTER (WHERE role = 'GUEST'), count("userId")
    INTO host_score, guest_score, accounts
    FROM "MatchParticipant" WHERE "gameId" = NEW."gameId";

    IF host_score IS NULL OR guest_score IS NULL OR accounts = 0 THEN
        RAISE EXCEPTION 'Match requires two players and at least one account' USING ERRCODE = '23514';
    END IF;
    IF NEW."winnerRole"::text IS DISTINCT FROM
        (CASE WHEN host_score > guest_score THEN 'HOST'
              WHEN guest_score > host_score THEN 'GUEST' END) THEN
        RAISE EXCEPTION 'Match winner must agree with scores' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER match_result_check
AFTER INSERT ON "Match" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_match_result();
