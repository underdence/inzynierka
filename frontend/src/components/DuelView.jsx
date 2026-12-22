import { useEffect, useRef, useState } from "react";
import { formatQuestion } from "../api/training";
import { serverTime } from "../duel/DuelClient";
import styles from "../App.module.scss";
import duelStyles from "./DuelView.module.scss";
import MobileKeypad from "./MobileKeypad";

const difficulties = { easy: "Łatwy", medium: "Średni", hard: "Trudny" };
const connectionLabels = {
  idle: "Oczekiwanie na sesję",
  connecting: "Łączenie…",
  connected: "Połączono",
  reconnecting: "Ponowne łączenie…",
  error: "Brak połączenia",
  expired: "Sesja wygasła",
};
const finishReasons = {
  SCORE: "Koniec czasu. Wygrywa gracz z większą liczbą punktów.",
  BOTH_OFFLINE: "Mecz zakończony po utracie połączenia obu graczy.",
  INACTIVITY: "Remis. Mecz zakończony z powodu braku aktywności.",
};

function Scoreboard({ game, room, roster, playerId }) {
  const players = [...game.players].sort(
    (a, b) => Number(b.id === playerId) - Number(a.id === playerId),
  );
  return (
    <div className={duelStyles.scoreboard} aria-label="Wynik pojedynku">
      {players.map((player) => {
        const liveMember = room?.players.find(({ id }) => id === player.id);
        const member = liveMember ?? roster.find(({ id }) => id === player.id);
        return (
          <div className={duelStyles.score} key={player.id}>
            <span>{player.id === playerId ? "TY" : "PRZECIWNIK"}</span>
            <strong title={member?.nickname}>
              {member?.nickname ??
                (player.id === playerId ? "Ty" : "Przeciwnik")}
            </strong>
            <b>
              {player.score}
              <small> pkt</small>
            </b>
            <span>
              Próby: {player.attempts} ·{" "}
              {player.attempts
                ? Math.round((player.score / player.attempts) * 100)
                : 0}
              % celności
            </span>
            {liveMember && (
              <span data-offline={!liveMember.isConnected}>
                {liveMember.isConnected
                  ? "● Połączony"
                  : "○ Połączenie przerwane"}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function DuelView({ duel, playerSession, isCompact, go }) {
  const {
    client,
    room,
    game,
    question,
    clock,
    pending,
    answering,
    connection,
    error,
    notice,
    feedback,
    resume,
    rematch,
  } = duel;
  const [code, setCode] = useState("");
  const [answer, setAnswer] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const [now, setNow] = useState(() => performance.now());
  const input = useRef(null);
  const connected = connection === "connected";
  const busy = !!pending || !connected;
  const playerId = playerSession.player?.id;
  const me = room?.players.find(({ id }) => id === playerId);
  const host = room?.hostId === playerId;
  const countdown = game?.phase === "COUNTDOWN";
  const finished = game?.phase === "FINISHED";
  const replayRequested = !!rematch && rematch.phase !== "failed";
  const playing = ["ACTIVE", "OVERTIME"].includes(game?.phase);
  const estimatedNow = serverTime(clock, now);
  const remaining = game
    ? Math.max(
      0,
      (countdown ? game.startsAt : game.periodEndsAt) - estimatedNow,
    )
    : 0;
  const canAnswer =
    playing &&
    connected &&
    !pending &&
    !answering &&
    !!question &&
    remaining > 0;
  const restoring =
    !!resume && (!game || !connected || pending === "game:resume");

  useEffect(() => {
    if (!game || finished) return;
    const timer = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(timer);
  }, [game?.gameId, finished]);
  useEffect(() => {
    setNow(performance.now());
  }, [clock]);
  useEffect(() => {
    setAnswer("");
  }, [question?.questionId, game?.gameId, connection]);
  useEffect(() => {
    setCopyMessage("");
  }, [room?.code]);
  useEffect(() => {
    if (canAnswer && !isCompact) input.current?.focus();
  }, [canAnswer, question?.questionId, isCompact]);

  const submit = async (event) => {
    event.preventDefault();
    if (canAnswer && (await client.answer(answer))) setAnswer("");
  };
  const pressKey = (key) => {
    if (!canAnswer) return;
    setAnswer((value) => {
      if (key === "backspace") return value.slice(0, -1);
      if (key === "minus")
        return value.startsWith("-") ? value.slice(1) : `-${value}`;
      return value.replace("-", "").length < 16 ? `${value}${key}` : value;
    });
  };
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopyMessage("Kod skopiowany.");
    } catch {
      setCopyMessage("Zaznacz i skopiuj kod pokoju ręcznie.");
    }
  };

  return (
    <section
      className={duelStyles.page}
      data-in-game={playing || countdown}
      aria-label="Pojedynek 1 na 1"
    >
      <header className={duelStyles.heading}>
        <div>
          <span className={styles.eyebrow}>POJEDYNEK 1V1</span>
          <h1>
            {finished
              ? "Wynik pojedynku"
              : game
                ? "Liczy się każda sekunda."
                : room
                  ? "Twój pokój"
                  : "Rzuć wyzwanie znajomemu."}
          </h1>
        </div>
        <span
          className={duelStyles.connection}
          data-connected={connected}
          role="status"
        >
          {connectionLabels[connection]}
        </span>
      </header>
      {error && (
        <p className={duelStyles.alert} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={duelStyles.notice} role="status">
          {notice}
        </p>
      )}
      {playerSession.status === "error" && (
        <p className={duelStyles.alert} role="alert">
          {playerSession.error}
        </p>
      )}
      {["error", "reconnecting"].includes(connection) && (
        <div className={duelStyles.actions}>
          <button
            className={styles.secondary}
            onClick={() => client.reconnect()}
          >
            Połącz ponownie
          </button>
          {resume && (
            <button
              className={styles.secondary}
              onClick={() => {
                if (
                  window.confirm(
                    "Zrezygnować z przywracania meczu? Mecz na serwerze będzie trwał do zakończenia czasu gry.",
                  )
                )
                  client.forget();
              }}
            >
              Zrezygnuj z przywracania
            </button>
          )}
        </div>
      )}
      {(connection === "expired" || playerSession.status === "error") && (
        <div className={duelStyles.actions}>
          <button className={styles.secondary} onClick={() => go("account")}>
            Zaloguj się
          </button>
          <button
            className={styles.secondary}
            onClick={() => window.location.reload()}
          >
            Odśwież sesję
          </button>
        </div>
      )}
      {restoring && (
        <div className={duelStyles.recovery} role="status">
          Przywracanie pojedynku. Pobieramy aktualne pytanie, wynik i czas gry.
        </div>
      )}
      {!room && !game && !resume && (
        <>
          <div className={duelStyles.setup}>
            <article className={duelStyles.card}>
              <span className={duelStyles.symbol} aria-hidden="true">
                ＋
              </span>
              <h2>Zaproś do gry</h2>
              <p>Utwórz prywatny pokój i przekaż jego kod drugiemu graczowi.</p>
              <button
                className={styles.primary}
                disabled={busy || playerSession.status !== "ready"}
                onClick={() => void client.create()}
              >
                {pending === "room:create" ? "Tworzenie…" : "Utwórz pokój"}
                <span>↗</span>
              </button>
            </article>
            <form
              className={duelStyles.card}
              onSubmit={(event) => {
                event.preventDefault();
                void client.join(code);
              }}
            >
              <span className={duelStyles.symbol} aria-hidden="true">
                ↗
              </span>
              <h2>Dołącz do znajomego</h2>
              <label htmlFor="duel-code">Kod pokoju (6 znaków)</label>
              <input
                id="duel-code"
                className={duelStyles.codeInput}
                placeholder="ABC234"
                value={code}
                required
                minLength={6}
                maxLength={6}
                pattern="[A-HJ-NP-Z2-9]{6}"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                disabled={busy}
                onChange={(event) =>
                  setCode(event.target.value.toUpperCase().replace(/\s/g, ""))
                }
              />
              <button
                className={styles.secondary}
                disabled={
                  busy || code.length !== 6 || playerSession.status !== "ready"
                }
              >
                {pending === "room:join" ? "Dołączanie…" : "Dołącz do pokoju"}
                <span>→</span>
              </button>
            </form>
          </div>
          <div className={duelStyles.rules}>
            {playerSession.player?.type === "guest" && (
              <p>
                Grasz jako gość. Zaloguj się przed pojedynkiem, aby zachować
                wynik w swojej historii.
              </p>
            )}
          </div>
        </>
      )}
      {room && !game && !restoring && (
        <div className={duelStyles.lobby}>
          <div className={duelStyles.card}>
            <div className={duelStyles.roomCode}>
              <div>
                <span className={styles.eyebrow}>KOD POKOJU</span>
                <strong>{room.code}</strong>
              </div>
              <button className={styles.secondary} onClick={copyCode}>
                Kopiuj kod
              </button>
            </div>
            <small role="status">
              {copyMessage || "Przekaż kod osobie, z którą chcesz zagrać."}
            </small>
            <div className={duelStyles.players}>
              {room.players.map((player) => (
                <article key={player.id} className={duelStyles.player}>
                  <span className={duelStyles.avatar} aria-hidden="true">
                    {player.nickname.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <strong>
                      {player.nickname}
                      {player.id === playerId ? " (Ty)" : ""}
                    </strong>
                    <small>
                      {player.role === "HOST" ? "Gospodarz" : "Gracz"}
                    </small>
                  </div>
                  <span
                    className={duelStyles.readiness}
                    data-ready={player.isReady && player.isConnected}
                  >
                    {!player.isConnected
                      ? "Rozłączony"
                      : player.isReady
                        ? "Gotowy"
                        : "Czeka"}
                  </span>
                </article>
              ))}
              {room.players.length < 2 && (
                <div className={duelStyles.waiting}>
                  Oczekiwanie na drugiego gracza…
                </div>
              )}
            </div>
            {room.players.some((player) => !player.isConnected) && (
              <p role="status">
                Drugi gracz utracił połączenie z lobby. Opuść pokój i utwórz
                nowy, aby zagrać ponownie.
              </p>
            )}
            <div className={duelStyles.actions}>
              <button
                className={styles.primary}
                aria-pressed={!!me?.isReady}
                disabled={
                  busy ||
                  !me?.isConnected ||
                  room.players.some((player) => !player.isConnected)
                }
                onClick={() => void client.ready(!me?.isReady)}
              >
                {pending === "room:ready"
                  ? "Zapisywanie…"
                  : me?.isReady
                    ? "Cofnij gotowość"
                    : "Gotowość"}
              </button>
              <button
                className={styles.secondary}
                disabled={busy}
                onClick={() => void client.leave()}
              >
                {host ? "Zamknij pokój" : "Opuść pokój"}
              </button>
            </div>
          </div>
          <aside className={`${duelStyles.card} ${duelStyles.settings}`}>
            <h2>Ustawienia gry</h2>
            <label htmlFor="duel-difficulty">Poziom trudności</label>
            <select
              id="duel-difficulty"
              value={room.settings.difficulty}
              disabled={!host || busy}
              onChange={(event) =>
                void client.settings({
                  ...room.settings,
                  difficulty: event.target.value,
                })
              }
            >
              {Object.entries(difficulties).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <label htmlFor="duel-duration">Czas pojedynku</label>
            <select
              id="duel-duration"
              value={room.settings.durationSeconds}
              disabled={!host || busy}
              onChange={(event) =>
                void client.settings({
                  ...room.settings,
                  durationSeconds: Number(event.target.value),
                })
              }
            >
              {[30, 60, 90].map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds} sekund
                </option>
              ))}
            </select>
            <small>W grze pojawiają się wszystkie cztery działania.</small>
          </aside>
        </div>
      )}
      {game && (
        <>
          <Scoreboard {...{ game, room, playerId }} roster={duel.roster} />
          <div className={`${duelStyles.arena} ${styles.arenaCenter}`}>
            {countdown && (
              <>
                <span className={styles.eyebrow}>PRZYGOTUJ SIĘ</span>
                <div
                  className={duelStyles.countdown}
                  role="timer"
                  aria-label="Odliczanie do startu"
                >
                  {remaining > 0 ? Math.ceil(remaining / 1000) : "Start…"}
                </div>
                <p>
                  {difficulties[game.difficulty]} · {game.durationSeconds} s · +
                  − × ÷
                </p>
              </>
            )}
            {playing && (
              <>
                <span className={styles.eyebrow}>
                  {game.phase === "OVERTIME"
                    ? `DOGRYWKA ${game.overtimeCount}`
                    : "POZOSTAŁY CZAS"}
                </span>
                <strong
                  className={duelStyles.timer}
                  role="timer"
                  aria-label="Pozostały czas"
                >
                  {(remaining / 1000).toFixed(1)}
                  <small> s</small>
                </strong>
                {question ? (
                  <div className={`${styles.equation} ${duelStyles.equation}`}>
                    {formatQuestion(question)}{" "}
                    <span className={styles.accent}>= ?</span>
                  </div>
                ) : (
                  <p role="status">Pobieranie pytania…</p>
                )}
                <form className={styles.answerForm} onSubmit={submit}>
                  <input
                    ref={input}
                    aria-label="Wynik działania"
                    inputMode={isCompact ? "none" : "numeric"}
                    readOnly={isCompact}
                    autoComplete="off"
                    placeholder="Twój wynik"
                    value={answer}
                    maxLength={17}
                    disabled={!canAnswer}
                    onChange={(event) => setAnswer(event.target.value)}
                  />
                  <button disabled={!canAnswer || !answer.trim()}>
                    {answering ? "Sprawdzanie…" : "Sprawdź ↗"}
                  </button>
                </form>
                {isCompact && (
                  <MobileKeypad
                    loading={!canAnswer}
                    pressKey={pressKey}
                    className={duelStyles.keypad}
                  />
                )}
                <small className={duelStyles.feedback} role="status">
                  {restoring
                    ? "Oczekiwanie na przywrócenie połączenia."
                    : remaining === 0
                      ? "Oczekiwanie na potwierdzenie serwera…"
                      : feedback ||
                      "Błąd? Popraw odpowiedź i spróbuj ponownie."}
                </small>
              </>
            )}
            {finished && (
              <>
                <span className={styles.eyebrow}>POJEDYNEK ZAKOŃCZONY</span>
                <h2>
                  {game.winnerId === null
                    ? "Remis."
                    : game.winnerId === playerId
                      ? "Wygrywasz!"
                      : "Przegrywasz."}
                </h2>
                <p>{finishReasons[game.reason]}</p>
                <p>
                  {game.totalSeconds} s gry
                  {game.overtimeCount > 0
                    ? ` · dogrywki: ${game.overtimeCount} (+${game.overtimeSeconds} s)`
                    : ""}
                </p>
                <p>
                  {playerSession.player?.type === "user"
                    ? "Wynik pojawi się w historii."
                    : "Zaloguj się przed kolejnym pojedynkiem, aby zachować wynik na koncie."}
                </p>
                <div className={duelStyles.actions}>
                  {(room || rematch) && (
                    <button
                      className={styles.primary}
                      disabled={
                        busy ||
                        (!replayRequested &&
                          room?.players.some((player) => !player.isConnected))
                      }
                      onClick={() =>
                        void (replayRequested
                          ? client.cancelRematch()
                          : client.rematch())
                      }
                    >
                      {pending === "rematch"
                        ? "Przygotowywanie…"
                        : replayRequested
                          ? "Anuluj rewanż"
                          : rematch?.phase === "failed"
                            ? "Ponów rewanż"
                            : "Zagraj ponownie"}
                    </button>
                  )}
                  <button
                    className={styles.secondary}
                    disabled={busy}
                    onClick={() => void client.newRoom()}
                  >
                    Nowy pokój ↗
                  </button>
                  {playerSession.player?.type === "user" && (
                    <button
                      className={styles.secondary}
                      disabled={!!pending}
                      onClick={() => go("profile")}
                    >
                      Historia pojedynków
                    </button>
                  )}
                  <button
                    className={styles.secondary}
                    disabled={busy}
                    onClick={() => void client.leave()}
                  >
                    Zakończ
                  </button>
                </div>
                {rematch && (
                  <small role="status">
                    {rematch.phase === "failed"
                      ? "Nie udało się przygotować rewanżu. Spróbuj ponownie lub utwórz nowy pokój."
                      : pending === "rematch"
                        ? "Przygotowywanie kolejnego pojedynku…"
                        : "Oczekiwanie na przeciwnika…"}
                  </small>
                )}
                {!rematch &&
                  room &&
                  ["WAITING", "READY"].includes(room.status) &&
                  room.players.some(
                    (player) => player.id !== playerId && player.isReady,
                  ) && (
                    <small role="status">
                      Przeciwnik jest gotowy do rewanżu. Wybierz „Zagraj
                      ponownie”.
                    </small>
                  )}
              </>
            )}
          </div>
          {!finished && (
            <p className={duelStyles.gameHint}>
              Dokończ pojedynek przed zmianą trybu gry.
            </p>
          )}
        </>
      )}
    </section>
  );
}
