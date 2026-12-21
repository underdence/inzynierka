export interface GameAnswer {
  gameId: string;
  questionId: string;
  attemptId: string;
  answer: number;
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function parseAnswer(payload: unknown): GameAnswer | undefined {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).length !== 4
  )
    return;
  const { gameId, questionId, attemptId, answer } = payload as Record<
    string,
    unknown
  >;
  if (!isId(gameId) || !isId(questionId) || !isId(attemptId)) return;
  const value =
    typeof answer === 'string' && /^[+-]?[0-9]+$/.test(answer.trim())
      ? Number(answer)
      : answer;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return;
  return { gameId, questionId, attemptId, answer: value };
}

export function rejectAnswer(code: string, message: string) {
  return { ok: false as const, error: { code, message } };
}
