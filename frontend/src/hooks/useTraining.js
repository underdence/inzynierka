import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import {
  getTrainingQuestion,
  getTrainingSummary,
  startTraining,
  submitTrainingAnswer,
} from "../api/training";

const getErrorMessage = (error, fallback) =>
  error instanceof Error ? error.message : fallback;

export function useTraining(playerStatus) {
  const [stage, setStage] = useState("setup");

  const [selected, setSelected] = useState(["+", "−", "×"]);
  const [difficulty, setDifficulty] = useState("medium");
  const [duration, setDuration] = useState(60);

  const [training, setTraining] = useState(null);
  const [question, setQuestion] = useState(null);
  const [answer, setAnswer] = useState("");

  const [score, setScore] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [streak, setStreak] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const input = useRef(null);
  const requestLocked = useRef(false);
  const finishLocked = useRef(false);
  const finishTimer = useRef(null);
  const runId = useRef(0);

  const active = stage === "active";

  const pressKey = (key) => {
    if (!active || loading) return;
    setAnswer((previous) => {
      if (key === "backspace") return previous.slice(0, -1);
      if (key === "minus")
        return previous.startsWith("-") ? previous.slice(1) : `-${previous}`;
      if (previous.replace("-", "").length >= 15) return previous;
      return `${previous}${key}`;
    });
  };

  const correct = summary?.score ?? score;
  const totalAttempts = summary?.attempts ?? attempts;
  const incorrect = Math.max(0, totalAttempts - correct);

  const accuracy = totalAttempts
    ? Math.round((correct / totalAttempts) * 100)
    : 0;

  const sessionDuration = training
    ? training.endsAt - training.startedAt
    : duration * 1000;

  const remaining = Math.max(0, sessionDuration - elapsed);

  const progress =
    stage === "result"
      ? 100
      : training
        ? Math.min(100, Math.round((elapsed / sessionDuration) * 100))
        : 0;

  const reset = () => {
    runId.current += 1;
    window.clearTimeout(finishTimer.current);
    requestLocked.current = false;
    finishLocked.current = false;

    setStage("setup");
    setTraining(null);
    setQuestion(null);
    setAnswer("");
    setScore(0);
    setAttempts(0);
    setStreak(0);
    setElapsed(0);
    setSummary(null);
    setError("");
    setLoading(false);
  };

  const finish = useCallback(async (currentTraining, currentRun) => {
    if (
      !currentTraining ||
      finishLocked.current ||
      runId.current !== currentRun
    ) {
      return;
    }

    finishLocked.current = true;
    window.clearTimeout(finishTimer.current);
    setStage("finishing");
    setLoading(true);
    setError("");

    try {
      const result = await getTrainingSummary(currentTraining.sessionId);

      if (runId.current !== currentRun) {
        return;
      }

      if (!result.finished) {
        finishTimer.current = window.setTimeout(() => {
          void finish(currentTraining, currentRun);
        }, 1000);
        return;
      }

      setSummary(result);
      setScore(result.score);
      setAttempts(result.attempts);
      setElapsed(result.endsAt - result.startedAt);
      setStage("result");
    } catch (caught) {
      if (runId.current === currentRun) {
        setError(
          getErrorMessage(caught, "Nie udało się pobrać wyniku treningu."),
        );
      }
    } finally {
      if (runId.current === currentRun) {
        setLoading(false);
        finishLocked.current = false;
      }
    }
  }, []);

  useEffect(() => {
    if (!active || !training) {
      return;
    }

    const currentRun = runId.current;

    const tick = () => {
      if (runId.current !== currentRun) {
        return;
      }

      const now = Date.now();
      const elapsedMs = Math.min(
        sessionDuration,
        Math.max(0, now - training.startedAt),
      );

      setElapsed(elapsedMs);

      if (now >= training.endsAt) {
        void finish(training, currentRun);
      }
    };

    tick();

    const interval = window.setInterval(tick, 100);

    return () => window.clearInterval(interval);
  }, [active, training, sessionDuration, finish]);

  useEffect(() => {
    if (active && !loading && question) {
      input.current?.focus();
    }
  }, [active, loading, question]);

  const start = async () => {
    if (!selected.length || playerStatus !== "ready" || loading) {
      return;
    }

    reset();

    const currentRun = runId.current;
    setLoading(true);

    try {
      const result = await startTraining(selected, difficulty, duration);

      if (runId.current !== currentRun) {
        return;
      }

      setTraining({
        sessionId: result.sessionId,
        startedAt: result.startedAt,
        endsAt: result.endsAt,
      });

      setQuestion(result.question);
      setScore(result.score);
      setStage("active");
    } catch (caught) {
      if (runId.current === currentRun) {
        setError(getErrorMessage(caught, "Nie udało się rozpocząć treningu."));
      }
    } finally {
      if (runId.current === currentRun) {
        setLoading(false);
      }
    }
  };

  const submit = async (event) => {
    event.preventDefault();

    if (
      !active ||
      !training ||
      !question ||
      requestLocked.current ||
      Date.now() >= training.endsAt
    ) {
      return;
    }

    const value = answer.trim();
    const numericAnswer = Number(value);

    if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(numericAnswer)) {
      setError("Wpisz poprawną liczbę całkowitą.");
      return;
    }

    const currentRun = runId.current;

    requestLocked.current = true;
    setLoading(true);
    setError("");

    try {
      const result = await submitTrainingAnswer(
        training.sessionId,
        question.id,
        numericAnswer,
      );

      if (runId.current !== currentRun) {
        return;
      }

      setScore(result.score);
      setAttempts(result.attempts);
      setQuestion(result.question);
      setAnswer("");

      if (result.correct) {
        setStreak((previous) => previous + 1);
      } else {
        setStreak(0);
        setError("Niepoprawny wynik. Spróbuj ponownie.");
      }

      if (Date.now() >= training.endsAt) {
        await finish(training, currentRun);
      }
    } catch (caught) {
      if (runId.current !== currentRun) {
        return;
      }

      if (caught instanceof ApiError && caught.status === 410) {
        await finish(training, currentRun);
        return;
      }

      if (caught instanceof ApiError && caught.status === 409) {
        try {
          const updatedQuestion = await getTrainingQuestion(training.sessionId);

          if (runId.current === currentRun) {
            setQuestion(updatedQuestion);
            setAnswer("");
            setError("Zadanie zostało odświeżone.");
          }
        } catch (refreshError) {
          if (runId.current !== currentRun) {
            return;
          }

          if (refreshError instanceof ApiError && refreshError.status === 410) {
            await finish(training, currentRun);
          } else {
            setError(
              getErrorMessage(refreshError, "Nie udało się odświeżyć zadania."),
            );
          }
        }

        return;
      }

      setError(getErrorMessage(caught, "Nie udało się sprawdzić odpowiedzi."));
    } finally {
      if (runId.current === currentRun) {
        requestLocked.current = false;
        setLoading(false);
      }
    }
  };

  useEffect(
    () => () => {
      runId.current += 1;
      window.clearTimeout(finishTimer.current);
    },
    [],
  );

  return {
    stage,
    selected,
    setSelected,
    difficulty,
    setDifficulty,
    duration,
    setDuration,
    training,
    question,
    answer,
    setAnswer,
    score,
    attempts,
    streak,
    elapsed,
    summary,
    error,
    loading,
    active,
    correct,
    totalAttempts,
    incorrect,
    accuracy,
    remaining,
    progress,
    input,
    runId,
    start,
    submit,
    reset,
    finish,
    pressKey,
  };
}
