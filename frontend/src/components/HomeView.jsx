import styles from "../App.module.scss";

export default function HomeView({ go }) {
  return (
    <section className={styles.home}>
      <div className={styles.hero}>
        <span className={styles.homeEyebrow}>Sprawdź swój umysł</span>

        <h1>SZYBKIE LICZENIE</h1>
        <p>Ćwicz liczenie na czas i śledź swoje postępy.</p>

        <div className={styles.choices}>
          <button
            type="button"
            className={styles.choice}
            onClick={() => go("training")}
          >
            <span className={styles.choiceSymbol} aria-hidden="true">
              ∑
            </span>

            <span className={styles.choiceText}>
              <strong>Trening</strong>
              <small>30, 60 lub 120 sekund</small>
            </span>

            <span className={styles.choiceArrow}>↗</span>
          </button>

          <button
            type="button"
            className={styles.choice}
            onClick={() => go("duel")}
          >
            <span className={styles.choiceSymbol} aria-hidden="true">
              ⚡
            </span>

            <span className={styles.choiceText}>
              <strong>Pojedynek 1v1</strong>
              <small>Zaproś znajomego i zagraj na żywo</small>
            </span>

            <span className={styles.choiceArrow}>↗</span>
          </button>
        </div>
      </div>

      <div className={styles.homeArt} aria-hidden="true">
        <div className={styles.numberHalo}>
          <span className={styles.haloNumber}>07</span>
          <span className={styles.haloMath}>9 × 8 = 72</span>
        </div>

        <span className={styles.mathFloat}>+ − × ÷</span>
      </div>
    </section>
  );
}
