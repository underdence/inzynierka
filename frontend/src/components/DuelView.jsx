import styles from "../App.module.scss";
import NavIcon from "./NavIcon";

export default function DuelView({ go }) {
  return (
    <section className={styles.duelPage}>
      <span className={styles.duelSymbol} aria-hidden="true">
        <NavIcon kind="duel" />
      </span>
      <span className={styles.eyebrow}>POJEDYNEK 1V1</span>
      <h1>Zmierz się z drugim graczem</h1>
      <p>Pojedynki są w przygotowaniu.</p>
      <button
        type="button"
        className={styles.primary}
        onClick={() => go("training")}
      >
        W międzyczasie potrenuj <span>↗</span>
      </button>
    </section>
  );
}
