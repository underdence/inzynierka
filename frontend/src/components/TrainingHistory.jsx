import styles from "../App.module.scss";

export default function TrainingHistory({
  history,
  profileScore,
  profileAttempts,
}) {
  return (
    <>
      <div className={styles.historyHeading}>
        <div>
          <h2>Historia treningów</h2>
          <p>
            {profileScore} poprawnych odpowiedzi na {profileAttempts} prób
          </p>
        </div>
      </div>
      <div className={styles.historyList}>
        {history.map((item) => (
          <article key={item.id} className={styles.historyItem}>
            <div className={styles.historyScore}>
              <strong>{item.score}</strong>
              <span>pkt</span>
            </div>
            <div className={styles.historyDetails}>
              <strong>
                {item.score} z {item.attempts} poprawnych ·{" "}
                {item.attempts
                  ? Math.round((item.score / item.attempts) * 100)
                  : 0}
                %
              </strong>
              <span>
                {item.difficulty === "easy"
                  ? "Łatwy"
                  : item.difficulty === "hard"
                    ? "Trudny"
                    : "Średni"}{" "}
                · {item.durationSeconds} s ·{" "}
                {item.operations
                  .map(
                    (operation) =>
                      ({
                        addition: "+",
                        subtraction: "−",
                        multiplication: "×",
                        division: "÷",
                      })[operation] ?? operation,
                  )
                  .join(" ")}
              </span>
            </div>
            <time dateTime={item.finishedAt}>
              {new Date(item.finishedAt).toLocaleString("pl-PL")}
            </time>
          </article>
        ))}
      </div>
    </>
  );
}
