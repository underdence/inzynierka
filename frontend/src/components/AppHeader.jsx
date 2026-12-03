import { useEffect, useRef, useState } from "react";
import styles from "../App.module.scss";
import NavIcon from "./NavIcon";

export default function AppHeader({
  view,
  lastNavView,
  playerSession,
  theme,
  toggleTheme,
  go,
  setAccountMode,
  accountLoading,
  signOut,
}) {
  const [accountOpen, setAccountOpen] = useState(false);
  const accountMenu = useRef(null);
  const navigate = (nextView) => {
    setAccountOpen(false);
    go(nextView);
  };

  useEffect(() => {
    setAccountOpen(false);
  }, [view]);
  useEffect(() => {
    if (!accountOpen) return;
    const closeOutside = (event) => {
      if (!accountMenu.current?.contains(event.target)) setAccountOpen(false);
    };
    const closeEscape = (event) => {
      if (event.key === "Escape") {
        accountMenu.current?.querySelector("button")?.focus();
        setAccountOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [accountOpen]);

  return (
    <header className={styles.header}>
      <button
        className={styles.brand}
        onClick={() => navigate("start")}
        aria-label="Math Duel — ekran startowy"
      >
        <span className={styles.mark} aria-hidden="true">
          <span className={styles.markPlus}>+</span>
          <span className={styles.markCross}>×</span>
        </span>

        <span className={styles.brandName}>
          math<span>duel</span>
          <span className={styles.brandPeriod}>.</span>
        </span>
      </button>

      <nav
        className={styles.navigation}
        aria-label="Menu główne"
        data-active={["start", "training", "duel"].includes(view)}
        style={{
          "--active-index": ["start", "training", "duel"].indexOf(lastNavView),
        }}
      >
        <button
          type="button"
          className={styles.navLink}
          aria-current={view === "start" ? "page" : undefined}
          onClick={() => navigate("start")}
        >
          <NavIcon kind="home" />
          <span>Start</span>
        </button>
        <button
          type="button"
          className={styles.navLink}
          aria-current={view === "training" ? "page" : undefined}
          onClick={() => navigate("training")}
        >
          <NavIcon kind="training" />
          <span>Trening</span>
        </button>
        <button
          type="button"
          className={styles.navLink}
          aria-current={view === "duel" ? "page" : undefined}
          onClick={() => navigate("duel")}
        >
          <NavIcon kind="duel" />
          <span>Pojedynek</span>
        </button>
      </nav>

      <div className={styles.headerActions}>
        <button
          type="button"
          className={styles.themeToggle}
          onClick={toggleTheme}
          aria-label={
            theme === "dark" ? "Włącz tryb jasny" : "Włącz tryb ciemny"
          }
          title={theme === "dark" ? "Tryb jasny" : "Tryb ciemny"}
        >
          <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
          <span>{theme === "dark" ? "Jasny" : "Ciemny"}</span>
        </button>
        {playerSession.status === "ready" && (
          <div
            className={styles.accountMenu}
            ref={accountMenu}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") setAccountOpen(true);
            }}
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse") setAccountOpen(false);
            }}
            onFocus={() => setAccountOpen(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget))
                setAccountOpen(false);
            }}
          >
            <button
              type="button"
              className={styles.accountTrigger}
              aria-expanded={accountOpen}
              aria-controls={accountOpen ? "account-options" : undefined}
              onClick={(event) => {
                if (
                  event.detail === 0 ||
                  event.nativeEvent.pointerType === "touch"
                ) {
                  setAccountOpen(true);
                }
              }}
            >
              <span className={styles.accountAvatar} aria-hidden="true">
                {playerSession.player.nickname.slice(0, 1).toUpperCase()}
              </span>
              <span className={styles.accountIdentity}>
                <strong className={styles.accountName}>
                  {playerSession.player.nickname}
                </strong>
                <small>
                  {playerSession.player.type === "user"
                    ? "Moje konto"
                    : "Konto gościa"}
                </small>
              </span>
              <span
                className={`${styles.accountChevron} ${accountOpen ? styles.accountChevronOpen : ""}`}
                aria-hidden="true"
              >
                ⌄
              </span>
            </button>
            {accountOpen && (
              <div className={styles.accountDropdown} id="account-options">
                {playerSession.player.type === "user" ? (
                  <>
                    <button type="button" onClick={() => navigate("profile")}>
                      Profil i historia
                    </button>
                    <button
                      type="button"
                      disabled={accountLoading}
                      onClick={() => {
                        setAccountOpen(false);
                        signOut();
                      }}
                    >
                      Wyloguj
                    </button>
                  </>
                ) : (
                  <>
                    <span className={styles.dropdownHint}>
                      Grasz jako gość. Wyniki nie zapisują się w historii.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMode("login");
                        navigate("account");
                      }}
                    >
                      Zaloguj się
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMode("register");
                        navigate("account");
                      }}
                    >
                      Utwórz konto
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
