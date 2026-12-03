import styles from "../App.module.scss";
import { formatTime } from "../utils/formatTime";

export default function TrainingStats({
  elapsed,
  correct,
  incorrect,
  streak,
  accuracy,
}) {
  return (
    <aside className={styles.stats}>
      <div className={styles.panelTitle}>
        <h2>Na żywo</h2>
      </div>

      {[
        ["CZAS", formatTime(elapsed)],
        ["POPRAWNE", String(correct)],
        ["BŁĘDNE", String(incorrect)],
        ["SERIA", String(streak)],
        ["SKUTECZNOŚĆ", `${accuracy}%`],
      ].map(([name, value]) => (
        <div className={styles.stat} key={name}>
          <span>{name}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </aside>
  );
}
