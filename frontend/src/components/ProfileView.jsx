import styles from "../App.module.scss";
import { getProfileStats, chartDifficulties } from "../utils/profileStats";
import ProfileChart from "./ProfileChart";
import TrainingHistory from "./TrainingHistory";
import MatchHistory from "./MatchHistory";

export default function ProfileView({
  playerSession,
  history,
  historyError,
  historyLoading,
  go,
}) {
  const {
    profileAttempts,
    profileScore,
    profileAccuracy,
    bestResult,
    chartGroups,
    chartMax,
  } = getProfileStats(history);
  return (
    <section className={styles.profilePage}>
      <div className={styles.profileHeader}>
        <div className={styles.avatar} aria-hidden="true">
          {playerSession.player.nickname.slice(0, 1).toUpperCase()}
        </div>
        <div>
          <span className={styles.eyebrow}>TWÓJ PROFIL</span>
          <h1>{playerSession.player.nickname}</h1>
          <p>{playerSession.player.email}</p>
        </div>
      </div>
      <MatchHistory go={go} playerId={playerSession.player.id} />
      {historyLoading && <p role="status">Pobieranie statystyk treningów...</p>}
      {historyError && (
        <p role="alert" className={styles.notice}>
          {historyError}
        </p>
      )}
      {!historyLoading && !historyError && (
        <>
          <h2>
            Twoje wyniki <small>ostatnie 20 treningów</small>
          </h2>
          <div className={styles.profileStats}>
            {[
              ["Treningi", history.length, "ukończonych"],
              ["Punkty", profileScore, "łącznie"],
              ["Skuteczność", `${profileAccuracy}%`, "wszystkie próby"],
              [
                "Najlepszy wynik",
                bestResult?.score ?? 0,
                bestResult
                  ? `${bestResult.durationSeconds} s · ${chartDifficulties.find((difficulty) => difficulty.key === bestResult.difficulty)?.label ?? bestResult.difficulty}`
                  : "brak wyniku",
              ],
            ].map(([label, value, detail]) => (
              <div className={styles.profileStat} key={label}>
                <strong>{value}</strong>
                <span>{label}</span>
                <small>{detail}</small>
              </div>
            ))}
          </div>
          {history.length === 0 ? (
            <div className={styles.emptyHistory}>
              <strong>Tu pojawią się Twoje postępy</strong>
              <p>
                Ukończ pierwszy trening, aby zobaczyć statystyki i historię.
              </p>
              <button
                type="button"
                className={styles.primary}
                onClick={() => go("training")}
              >
                Rozpocznij trening ↗
              </button>
            </div>
          ) : (
            <>
              <ProfileChart {...{ history, chartGroups, chartMax }} />
              <TrainingHistory
                {...{ history, profileScore, profileAttempts }}
              />
            </>
          )}
        </>
      )}
    </section>
  );
}
