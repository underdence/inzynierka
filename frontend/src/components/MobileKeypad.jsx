import styles from "../App.module.scss";

export default function MobileKeypad({ loading, pressKey, className = "" }) {
  return (
    <div
      className={`${styles.mobileKeypad} ${className}`}
      aria-label="Klawiatura odpowiedzi"
    >
      {[
        "1",
        "2",
        "3",
        "4",
        "5",
        "6",
        "7",
        "8",
        "9",
        "minus",
        "0",
        "backspace",
      ].map((key) => (
        <button
          key={key}
          type="button"
          className={
            key === "minus" || key === "backspace" ? styles.keypadAction : ""
          }
          aria-label={
            key === "minus"
              ? "Zmień znak"
              : key === "backspace"
                ? "Usuń ostatnią cyfrę"
                : undefined
          }
          disabled={loading}
          onClick={() => pressKey(key)}
        >
          {key === "minus" ? "±" : key === "backspace" ? "⌫" : key}
        </button>
      ))}
    </div>
  );
}
