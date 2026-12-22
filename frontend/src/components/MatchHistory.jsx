import { useEffect, useState } from "react";
import { getMatchHistory } from "../api/matches";
import styles from "../App.module.scss";

const outcomes = { WIN: "Wygrana", LOSS: "Przegrana", DRAW: "Remis" };
const difficulties = { easy: "Łatwy", medium: "Średni", hard: "Trudny" };
const accuracy = ({ score, attempts }) =>
  attempts > 0 ? Math.round((score / attempts) * 100) : 0;

export default function MatchHistory({ go, playerId }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    getMatchHistory()
      .then((result) => {
        if (active) setItems(result);
      })
      .catch((caught) => {
        if (active)
          setError(
            caught.message || "Nie udało się pobrać historii pojedynków.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [playerId, revision]);

  const wins = items.filter((item) => item.outcome === "WIN").length;
  const losses = items.filter((item) => item.outcome === "LOSS").length;
  const draws = items.filter((item) => item.outcome === "DRAW").length;

  return (
    <section aria-label="Historia pojedynków">
      <div className={styles.matchHistoryHeading}>
        <h2>
          Pojedynki <small>ostatnie 20 meczów</small>
        </h2>
        <button
          type="button"
          className={styles.secondary}
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          Odśwież
        </button>
      </div>
      {loading && <p role="status">Pobieranie historii pojedynków…</p>}
      {error && (
        <p className={styles.notice} role="alert">
          {error}
        </p>
      )}
      {!loading && !error && (
        <>
          <div className={styles.profileStats}>
            {[
              ["Mecze", items.length],
              ["Wygrane", wins],
              ["Przegrane", losses],
              ["Remisy", draws],
            ].map(([label, value]) => (
              <div className={styles.profileStat} key={label}>
                <strong>{value}</strong>
                <span>{label}</span>
                <small>w ostatnich 20 pojedynkach</small>
              </div>
            ))}
          </div>
          {items.length === 0 ? (
            <div className={styles.emptyHistory}>
              <strong>Pierwszy pojedynek przed Tobą</strong>
              <p>Zagraj na swoim koncie, aby zobaczyć tutaj wynik.</p>
              <button className={styles.primary} onClick={() => go("duel")}>
                Rozpocznij pojedynek ↗
              </button>
            </div>
          ) : (
            <div className={styles.historyList}>
              {items.map((item) => (
                <article
                  key={item.gameId}
                  className={`${styles.historyItem} ${styles.matchItem}`}
                >
                  <div
                    className={styles.matchScore}
                    data-outcome={item.outcome}
                  >
                    <strong>
                      {item.score} : {item.opponent.score}
                    </strong>
                    <span>{outcomes[item.outcome]}</span>
                  </div>
                  <div
                    className={`${styles.historyDetails} ${styles.matchDetails}`}
                  >
                    <table
                      className={styles.matchComparison}
                      aria-label="Próby i celność graczy"
                    >
                      <thead>
                        <tr>
                          <th scope="col">Gracz</th>
                          <th scope="col">Próby</th>
                          <th scope="col">Celność</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <th scope="row">Ty</th>
                          <td>{item.attempts}</td>
                          <td>{accuracy(item)}%</td>
                        </tr>
                        <tr>
                          <th scope="row">Przeciwnik</th>
                          <td>{item.opponent.attempts}</td>
                          <td>{accuracy(item.opponent)}%</td>
                        </tr>
                      </tbody>
                    </table>
                    <span>
                      {difficulties[item.difficulty] ?? item.difficulty} ·{" "}
                      {item.totalSeconds} s
                      {item.overtimeCount > 0
                        ? ` · dogrywki: ${item.overtimeCount}`
                        : ""}
                    </span>
                    {item.reason !== "SCORE" && (
                      <span>
                        {item.reason === "BOTH_OFFLINE"
                          ? "Obaj gracze utracili połączenie"
                          : "Brak aktywności"}
                      </span>
                    )}
                  </div>
                  <time dateTime={item.finishedAt}>
                    {new Date(item.finishedAt).toLocaleString("pl-PL")}
                  </time>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
