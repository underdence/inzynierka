import styles from "../App.module.scss";

export default function TrainingSettings({ session, playerSession }) {
  const {
    selected,
    setSelected,
    difficulty,
    setDifficulty,
    duration,
    setDuration,
    active,
    stage,
    loading,
    start,
  } = session;
  const ops = ["+", "−", "×", "÷"];
  return (
    <aside className={styles.settings}>
      <div className={styles.panelTitle}>
        <h2>Ustawienia</h2>
      </div>

      <label>RODZAJ DZIAŁAŃ</label>

      <div className={styles.operators}>
        {ops.map((op) => (
          <button
            key={op}
            type="button"
            disabled={active || stage === "finishing" || loading}
            aria-pressed={selected.includes(op)}
            className={selected.includes(op) ? styles.chosen : ""}
            onClick={() =>
              setSelected((previous) =>
                previous.includes(op)
                  ? previous.filter((item) => item !== op)
                  : [...previous, op],
              )
            }
          >
            {op}
          </button>
        ))}
      </div>

      <label htmlFor="difficulty">POZIOM TRUDNOŚCI</label>

      <select
        id="difficulty"
        disabled={active || stage === "finishing" || loading}
        value={difficulty}
        onChange={(event) => setDifficulty(event.target.value)}
      >
        <option value="easy">Łatwy</option>
        <option value="medium">Średni</option>
        <option value="hard">Trudny</option>
      </select>

      <label htmlFor="duration">CZAS TRENINGU</label>

      <select
        id="duration"
        disabled={active || stage === "finishing" || loading}
        value={duration}
        onChange={(event) => setDuration(Number(event.target.value))}
      >
        <option value={30}>30 sekund</option>
        <option value={60}>60 sekund</option>
        <option value={120}>120 sekund</option>
      </select>

      <button
        className={styles.primary}
        disabled={
          !selected.length || loading || playerSession.status !== "ready"
        }
        onClick={start}
      >
        {loading ? "Ładowanie..." : "Rozpocznij"}
        <span>↗</span>
      </button>

      {!selected.length && (
        <p className={styles.notice}>Wybierz co najmniej jedno działanie.</p>
      )}

      {playerSession.status === "error" && (
        <p className={styles.notice} role="alert">
          {playerSession.error}
        </p>
      )}
      {playerSession.player?.type === "guest" && (
        <p className={styles.notice}>
          Trening gościa nie zapisuje się w historii. Zaloguj się przed
          rozpoczęciem, aby zachować wynik.
        </p>
      )}
    </aside>
  );
}
