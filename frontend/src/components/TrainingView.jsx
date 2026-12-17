import styles from "../App.module.scss";
import { formatQuestion } from "../api/training";
import { formatTime } from "../utils/formatTime";
import TrainingSettings from "./TrainingSettings";
import MobileKeypad from "./MobileKeypad";
import TrainingStats from "./TrainingStats";

export default function TrainingView({
  playerSession,
  isCompact,
  go,
  session,
}) {
  const {
    stage,
    selected,
    training,
    question,
    answer,
    setAnswer,
    streak,
    elapsed,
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
  } = session;
  return (
    <section
      className={`${styles.workspace} ${stage !== "setup" ? styles.workspaceFocused : ""} ${active ? styles.workspaceActive : ""}`}
    >
      {stage === "setup" && (
        <TrainingSettings {...{ session, playerSession }} />
      )}

      {stage === "setup" && !isCompact && (
        <div className={styles.arenaCenter}>
          <span className={styles.bigGlyph}>∑</span>

          <h2>Gotowy na trening?</h2>

          <p>Wybierz działania, poziom trudności i czas treningu.</p>

          <button
            className={styles.primary}
            disabled={
              !selected.length || loading || playerSession.status !== "ready"
            }
            onClick={start}
          >
            {loading ? "Ładowanie..." : "Start"}
            <span>→</span>
          </button>

          {error && <small role="alert">{error}</small>}
        </div>
      )}

      {active && (
        <div className={styles.arenaCenter}>
          <span className={styles.eyebrow}>
            POZOSTAŁY CZAS: {formatTime(remaining)}
          </span>

          <div className={styles.equation}>
            {formatQuestion(question)}{" "}
            <span className={styles.accent}>= ?</span>
          </div>

          <form className={styles.answerForm} onSubmit={submit}>
            <input
              ref={input}
              aria-label="Wynik działania"
              inputMode={isCompact ? "none" : "numeric"}
              readOnly={isCompact}
              autoComplete="off"
              placeholder="Twój wynik"
              value={answer}
              disabled={loading}
              onChange={(event) => setAnswer(event.target.value)}
            />

            <button type="submit" disabled={!answer.trim() || loading}>
              {loading ? "Sprawdzanie..." : "Sprawdź ↗"}
            </button>
          </form>

          {isCompact && <MobileKeypad {...{ loading, pressKey }} />}

          <small role="status">
            {error ||
              (isCompact
                ? "NACIŚNIJ SPRAWDŹ, ABY ZATWIERDZIĆ"
                : "ENTER ↵ ABY ZATWIERDZIĆ")}
          </small>
          <button type="button" className={styles.stopTraining} onClick={reset}>
            Przerwij trening
          </button>
        </div>
      )}

      {stage === "finishing" && (
        <div className={styles.arenaCenter}>
          <span className={styles.eyebrow}>CZAS MINĄŁ</span>
          <h2>Czekamy na potwierdzenie serwera.</h2>
          <p>Wynik pojawi się, gdy trening zakończy się na serwerze.</p>
          {loading && (
            <small role="status">Sprawdzanie statusu treningu...</small>
          )}
          {error && <small role="alert">{error}</small>}
          {error && (
            <button
              className={styles.secondary}
              disabled={loading}
              onClick={() => void finish(training, runId.current)}
            >
              Sprawdź ponownie
            </button>
          )}
          <button type="button" className={styles.stopTraining} onClick={reset}>
            Wróć do ustawień
          </button>
        </div>
      )}

      {stage === "result" && (
        <div className={styles.arenaCenter}>
          <span className={styles.eyebrow}>TRENING UKOŃCZONY</span>

          <h2>Sesja zakończona.</h2>

          <div className={styles.finalScore}>
            {correct}
            <span> pkt</span>
          </div>

          <p>
            {correct} poprawnych odpowiedzi na {totalAttempts} prób
          </p>
          <p>
            {playerSession.player?.type === "user"
              ? "Wynik zapisano w historii."
              : "Wynik gościa nie jest zapisywany."}
          </p>

          {loading && <small role="status">Pobieranie wyniku...</small>}

          {error && <small role="alert">{error}</small>}

          <button className={styles.primary} disabled={loading} onClick={start}>
            Jeszcze raz ↗
          </button>
          <button type="button" className={styles.secondary} onClick={reset}>
            Zmień ustawienia
          </button>
          {playerSession.player?.type === "user" && (
            <button
              type="button"
              className={styles.secondary}
              onClick={() => go("profile")}
            >
              Zobacz profil i historię
            </button>
          )}
        </div>
      )}

      <div className={styles.progress}>
        <div>
          <span>POSTĘP CZASU</span>
          <span>{progress}%</span>
        </div>

        <div className={styles.track}>
          <div style={{ width: `${progress}%` }} />
        </div>
      </div>

      <TrainingStats {...{ elapsed, correct, incorrect, streak, accuracy }} />
    </section>
  );
}
