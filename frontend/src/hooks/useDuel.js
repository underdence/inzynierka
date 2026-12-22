import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createDuelSocket } from "../api/realtime";
import { DuelClient, EMPTY_DUEL, isInMatch } from "../duel/DuelClient";

const subscribeEmpty = () => () => {};
const getEmpty = () => EMPTY_DUEL;

export function duelStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function useDuel(playerSession, enabled) {
  const playerId =
    playerSession.status === "ready" ? playerSession.player.id : null;
  const client = useMemo(
    () =>
      playerId
        ? new DuelClient(createDuelSocket(), {
            playerId,
            storage: duelStorage(),
          })
        : null,
    [playerId],
  );
  const state = useSyncExternalStore(
    client?.subscribe ?? subscribeEmpty,
    client?.getSnapshot ?? getEmpty,
  );

  useEffect(() => {
    if (enabled || client?.state.resume) client?.start();
  }, [client, enabled]);

  useEffect(() => () => client?.stop(), [client]);

  useEffect(() => {
    if (!isInMatch(state)) return;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state.game?.phase, state.resume]);

  return { ...state, client, inMatch: isInMatch(state) };
}
