import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { login, logout, register, createGuestSession } from "./api/auth";
import { getTrainingHistory } from "./api/training";
import { usePlayerSession } from "./hooks/usePlayerSession";
import styles from "./App.module.scss";
import AppHeader from "./components/AppHeader";
import DuelView from "./components/DuelView";
import ProfileView from "./components/ProfileView";
import AccountView from "./components/AccountView";
import HomeView from "./components/HomeView";
import TrainingView from "./components/TrainingView";
import { useTraining } from "./hooks/useTraining";
import { duelStorage, useDuel } from "./hooks/useDuel";
import { readResume } from "./duel/DuelClient";

const getErrorMessage = (error, fallback) =>
  error instanceof Error ? error.message : fallback;

export default function App() {
  const playerSession = usePlayerSession();
  const [theme, setTheme] = useState(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );

  const toggleTheme = () => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nextTheme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", nextTheme === "dark" ? "#101211" : "#e9e1d3");
    try {
      localStorage.setItem("math-duel-theme", nextTheme);
    } catch {}
    setTheme(nextTheme);
  };

  const [view, setView] = useState(() =>
    readResume(duelStorage()) ? "duel" : "start",
  );
  const [lastNavView, setLastNavView] = useState(view);
  const [isCompact, setIsCompact] = useState(
    () => window.matchMedia("(max-width: 760px)").matches,
  );
  const [accountMode, setAccountMode] = useState("login");
  const [accountForm, setAccountForm] = useState({
    email: "",
    nickname: "",
    password: "",
  });
  const [accountError, setAccountError] = useState("");
  const [accountLoading, setAccountLoading] = useState(false);
  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);

  const session = useTraining(playerSession.status);
  const duel = useDuel(playerSession, view === "duel");
  const { stage, active, reset } = session;
  const mainRef = useRef(null);

  useLayoutEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [view, stage, duel.game?.phase]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => setIsCompact(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const exitDuel = async () => {
    if (duel.inMatch || duel.pending) {
      setView("duel");
      setLastNavView("duel");
      duel.client?.patch({
        notice: duel.inMatch
          ? "Dokończ pojedynek przed zmianą widoku lub wylogowaniem."
          : "Poczekaj na zakończenie operacji w pokoju.",
      });
      return false;
    }
    if (duel.room) {
      if (
        duel.game?.phase !== "FINISHED" &&
        !window.confirm(
          "Opuścić pokój? Wyjście gospodarza zamknie pokój dla obu graczy.",
        )
      )
        return false;
      return duel.client.leave();
    }
    return true;
  };

  const go = async (nextView) => {
    if (view === nextView) return;
    if (
      view === "training" &&
      (active || stage === "finishing") &&
      !window.confirm("Trening jeszcze trwa. Przerwać go i przejść dalej?")
    )
      return;
    if (nextView !== "duel" && !(await exitDuel())) return;
    if (nextView === "profile") {
      setHistoryLoading(true);
      setHistoryError("");
    }
    reset();
    if (["start", "training", "duel"].includes(nextView))
      setLastNavView(nextView);
    setView(nextView);
  };

  useEffect(() => {
    if (view !== "profile" || playerSession.player?.type !== "user") return;
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError("");
    getTrainingHistory()
      .then((items) => {
        if (!cancelled) setHistory(items);
      })
      .catch((caught) => {
        if (!cancelled)
          setHistoryError(
            getErrorMessage(caught, "Nie udało się pobrać historii."),
          );
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, playerSession.player?.id]);

  const submitAccount = async (event) => {
    event.preventDefault();
    if (accountLoading) return;
    setAccountLoading(true);
    setAccountError("");
    try {
      const { email, nickname, password } = accountForm;
      if (accountMode === "register") await register(email, nickname, password);
      const response = await login(email, password);
      playerSession.setPlayer(response.player);
      setHistory([]);
      setAccountForm({ email: "", nickname: "", password: "" });
      go("start");
    } catch (caught) {
      setAccountError(getErrorMessage(caught, "Nie udało się zalogować."));
    } finally {
      setAccountLoading(false);
    }
  };

  const signOut = async () => {
    if (accountLoading) return;
    if (!(await exitDuel())) return;
    setAccountLoading(true);
    setAccountError("");
    try {
      await logout();
      const response = await createGuestSession();
      playerSession.setPlayer(response.player);
      setHistory([]);
      go("start");
    } catch (caught) {
      go("account");
      setAccountError(getErrorMessage(caught, "Nie udało się wylogować."));
    } finally {
      setAccountLoading(false);
    }
  };

  return (
    <div className={styles.shell}>
      <div className={styles.frame}>
        <AppHeader
          {...{
            view,
            lastNavView,
            playerSession,
            theme,
            toggleTheme,
            go,
            setAccountMode,
            accountLoading,
            signOut,
          }}
        />

        <main
          ref={mainRef}
          className={`${styles.main} ${view === "profile" ? styles.profileScroll : ""}`}
        >
          {view === "duel" && (
            <DuelView {...{ duel, playerSession, isCompact, go }} />
          )}

          {view === "profile" && playerSession.player?.type === "user" && (
            <ProfileView
              {...{ playerSession, history, historyError, historyLoading, go }}
            />
          )}

          {view === "account" && (
            <AccountView
              {...{
                accountMode,
                setAccountMode,
                accountForm,
                setAccountForm,
                accountError,
                setAccountError,
                accountLoading,
                submitAccount,
              }}
            />
          )}

          {view === "start" && <HomeView go={go} />}

          {view === "training" && (
            <TrainingView
              {...{ playerSession, isCompact, go }}
              session={session}
            />
          )}
        </main>
      </div>
    </div>
  );
}
