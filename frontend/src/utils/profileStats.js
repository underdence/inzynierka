export const chartDifficulties = [
  { key: "easy", label: "Łatwy", short: "Ł", color: "barEasy" },
  { key: "medium", label: "Średni", short: "Ś", color: "barMedium" },
  { key: "hard", label: "Trudny", short: "T", color: "barHard" },
];

export function getProfileStats(history) {
  const profileAttempts = history.reduce((sum, item) => sum + item.attempts, 0);
  const profileScore = history.reduce((sum, item) => sum + item.score, 0);
  const profileAccuracy = profileAttempts
    ? Math.round((profileScore / profileAttempts) * 100)
    : 0;
  const bestResult = history.reduce(
    (best, item) => (!best || item.score > best.score ? item : best),
    null,
  );
  const chartGroups = [30, 60, 120].map((durationSeconds) => ({
    durationSeconds,
    bars: chartDifficulties.map((difficulty) => {
      const results = history.filter(
        (item) =>
          item.durationSeconds === durationSeconds &&
          item.difficulty === difficulty.key,
      );
      return {
        ...difficulty,
        count: results.length,
        average: results.length
          ? Number(
              (
                results.reduce((sum, item) => sum + item.score, 0) /
                results.length
              ).toFixed(1),
            )
          : null,
      };
    }),
  }));
  const chartMax = Math.max(
    1,
    ...chartGroups.flatMap((group) =>
      group.bars.map((bar) => bar.average ?? 0),
    ),
  );

  return {
    profileAttempts,
    profileScore,
    profileAccuracy,
    bestResult,
    chartGroups,
    chartMax,
  };
}
