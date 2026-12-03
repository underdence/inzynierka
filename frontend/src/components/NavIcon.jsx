import styles from "../App.module.scss";

export default function NavIcon({ kind }) {
  const paths = {
    home: (
      <>
        <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
        <path d="M9 21v-7h6v7" />
      </>
    ),
    training: (
      <>
        <rect x="5" y="2" width="14" height="20" rx="2" />
        <path d="M8 6h8M8 11h2m4 0h2m-8 4h2m4 0h2m-8 4h2m4 0h2" />
      </>
    ),
    duel: (
      <>
        <path d="M5 4 19 18M19 4 5 18M3 2l4 4m10 12 4 4M21 2l-4 4M7 18l-4 4" />
        <path d="m3 6 3-3m12 18 3-3M18 3l3 3M3 18l3 3" />
      </>
    ),
  };
  return (
    <svg
      className={styles.navIcon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[kind]}
    </svg>
  );
}
