import styles from "../App.module.scss";
import { chartDifficulties } from "../utils/profileStats";

export default function ProfileChart({ history, chartGroups, chartMax }) {
  return (
    <figure className={styles.chartCard}>
      <figcaption>
        <strong>Wyniki według czasu i trudności</strong>
        <span>
          Średnia punktów z ostatnich {history.length} zapisanych treningów.
          Kreska oznacza brak treningu.
        </span>
      </figcaption>
      <div className={styles.chartLegend} aria-hidden="true">
        {chartDifficulties.map((difficulty) => (
          <span key={difficulty.key}>
            <i className={styles[difficulty.color]} />
            {difficulty.label}
          </span>
        ))}
      </div>
      <div
        className={styles.chart}
        role="img"
        aria-label={chartGroups
          .flatMap((group) =>
            group.bars.map(
              (bar) =>
                `${group.durationSeconds} sekund, ${bar.label.toLowerCase()}: ${bar.average === null ? "brak treningów" : `${bar.average} punktów średnio z ${bar.count} treningów`}`,
            ),
          )
          .join("; ")}
      >
        {chartGroups.map((group) => (
          <div className={styles.chartGroup} key={group.durationSeconds}>
            <div className={styles.chartBars}>
              {group.bars.map((bar) => (
                <div
                  className={styles.chartBar}
                  key={bar.key}
                  title={`${group.durationSeconds} s · ${bar.label}: ${bar.average === null ? "brak treningów" : `${bar.average} pkt średnio (${bar.count} treningów)`}`}
                >
                  <span>{bar.average === null ? "—" : bar.average}</span>
                  <div className={styles.chartTrack}>
                    {bar.average !== null && (
                      <div
                        className={styles[bar.color]}
                        style={{
                          height: `${Math.max(4, (bar.average / chartMax) * 100)}%`,
                        }}
                      />
                    )}
                  </div>
                  <small>{bar.short}</small>
                </div>
              ))}
            </div>
            <strong>{group.durationSeconds} s</strong>
          </div>
        ))}
      </div>
    </figure>
  );
}
