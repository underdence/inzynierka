export const RESUME_KEY = "math-duel-active-game";

export const EMPTY_DUEL = Object.freeze({
  connection: "idle",
  room: null,
  roster: [],
  game: null,
  question: null,
  resume: null,
  clock: null,
  pending: null,
  answering: false,
  rematch: null,
  error: "",
  notice: "",
  feedback: "",
});

export function readResume(storage, playerId) {
  try {
    const value = JSON.parse(storage?.getItem(RESUME_KEY) ?? "null");
    return value &&
      [value.playerId, value.roomId, value.gameId].every(
        (id) => typeof id === "string" && id.length > 0,
      ) &&
      (!playerId || value.playerId === playerId)
      ? value
      : null;
  } catch {
    return null;
  }
}

export function serverTime(clock, now) {
  return clock ? clock.serverNow + Math.max(0, now - clock.receivedAt) : 0;
}

export function isInMatch(state) {
  return !!state.resume || !!(state.game && state.game.phase !== "FINISHED");
}

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

export class DuelClient {
  constructor(
    socket,
    { playerId, storage, now = () => performance.now(), timeout = 8000 },
  ) {
    this.socket = socket;
    this.playerId = playerId;
    this.storage = storage;
    this.now = now;
    this.timeout = timeout;
    this.state = { ...EMPTY_DUEL, resume: readResume(storage, playerId) };
    this.listeners = new Set();
    this.requests = new Set();
    this.epoch = 0;
    this.attempt = 0;
    this.started = false;
    this.events = {
      connect: () => this.onConnect(),
      disconnect: () => this.onDisconnect(),
      connect_error: (error) => {
        if (error.message === "Brak ważnej sesji gracza.") {
          this.handleError(failure("UNAUTHORIZED", error.message));
          return;
        }
        this.patch({
          connection: "error",
          error: error.message || "Nie udało się połączyć z serwerem.",
        });
      },
      "room:state": (room) => this.receiveRoom(room),
      "game:start": (game) => this.receiveGame(game, true),
      "game:state": (game) => this.receiveGame(game),
      "game:finish": (game) => this.receiveGame(game),
      "game:question": (question) => this.receiveQuestion(question),
      "game:cancelled": ({ gameId }) => {
        if (gameId !== this.state.game?.gameId) return;
        this.remember(null);
        this.patch({
          game: null,
          question: null,
          clock: null,
          feedback: "",
          notice:
            "Odliczanie anulowano. Sprawdź połączenie graczy przed kolejną próbą.",
        });
      },
    };
  }

  subscribe = (listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.state;

  patch(update) {
    this.state = { ...this.state, ...update };
    this.listeners.forEach((listener) => listener());
  }

  remember(resume) {
    const current = this.state.resume;
    if (
      resume &&
      current &&
      resume.playerId === current.playerId &&
      resume.roomId === current.roomId &&
      resume.gameId === current.gameId
    )
      return;
    try {
      if (resume) this.storage?.setItem(RESUME_KEY, JSON.stringify(resume));
      else this.storage?.removeItem(RESUME_KEY);
    } catch {
    }
    this.patch({ resume });
  }

  start() {
    if (this.started) return;
    this.started = true;
    Object.entries(this.events).forEach(([name, handler]) =>
      this.socket.on(name, handler),
    );
    this.patch({ connection: "connecting", pending: null, answering: false });
    this.socket.connect();
  }

  stop() {
    this.started = false;
    this.epoch++;
    Object.entries(this.events).forEach(([name, handler]) =>
      this.socket.off(name, handler),
    );
    this.abortRequests();
    this.socket.disconnect();
  }

  abortRequests() {
    for (const cancel of [...this.requests]) cancel();
  }

  onConnect() {
    this.patch({ connection: "connected", error: "" });
    if (this.state.resume) void this.restore();
  }

  onDisconnect() {
    this.epoch++;
    this.abortRequests();
    const { resume, room, game } = this.state;
    this.patch({
      connection: "reconnecting",
      pending: null,
      answering: false,
      rematch: null,
      question: null,
      feedback: "",
      ...(resume
        ? {
          notice:
            "Połączenie przerwane. Przywrócono pojedynek.",
        }
        : {
          room: null,
          game: game?.phase === "FINISHED" ? game : null,
          notice: room
            ? "Utracono połączenie z pokojem. Utwórz nowy pokój lub dołącz do innego."
            : this.state.notice,
        }),
    });
  }

  request(event, payload) {
    if (!this.socket.connected)
      return Promise.reject(
        failure("DISCONNECTED", "Brak połączenia z serwerem."),
      );
    return new Promise((resolve, reject) => {
      const finish = (error, result) => {
        if (!this.requests.delete(cancel)) return;
        clearTimeout(timer);
        if (error) reject(error);
        else if (!result?.ok)
          reject(
            failure(
              result?.error?.code ?? "INTERNAL_ERROR",
              result?.error?.message ?? "Nie udało się wykonać operacji.",
            ),
          );
        else resolve(result);
      };
      const cancel = () =>
        finish(failure("DISCONNECTED", "Połączenie zostało przerwane."));
      const timer = setTimeout(
        () =>
          finish(
            failure(
              "TIMEOUT",
              "Serwer nie potwierdził operacji. Sprawdzamy stan połączenia.",
            ),
          ),
        this.timeout,
      );
      this.requests.add(cancel);
      if (payload === undefined)
        this.socket.emit(event, (reply) => finish(null, reply));
      else this.socket.emit(event, payload, (reply) => finish(null, reply));
    });
  }

  receiveRoom(room) {
    const expected =
      this.state.room?.id ??
      this.state.resume?.roomId ??
      this.state.rematch?.roomId;
    if (
      expected
        ? expected !== room.id
        : !["room:create", "room:join"].includes(this.state.pending)
    )
      return;
    if (room.status === "CLOSED") {
      this.remember(null);
      this.patch({
        room: null,
        rematch: null,
        question: null,
        notice:
          this.state.pending === "room:leave"
            ? ""
            : "Pokój został zamknięty lub wygasł.",
      });
      return;
    }
    this.patch({
      room,
      roster:
        this.state.game?.phase === "FINISHED" && room.players.length < 2
          ? this.state.roster
          : room.players,
    });
    void this.readyForRematch();
  }

  receiveGame(game, initial = false) {
    const current = this.state.game;
    const expected = current?.gameId ?? this.state.resume?.gameId;
    const nextMatch =
      initial &&
      game.phase === "COUNTDOWN" &&
      current?.phase === "FINISHED" &&
      this.state.room?.status === "READY";
    if (expected && expected !== game.gameId && !nextMatch) return;
    if (!expected && (!initial || !this.state.room)) return;
    if (
      current?.gameId === game.gameId &&
      (current.phase === "FINISHED" || game.version <= current.version)
    )
      return;
    this.patch({
      game,
      clock: { serverNow: game.serverNow, receivedAt: this.now() },
      notice: "",
      ...(nextMatch
        ? { rematch: null, question: null, feedback: "", answering: false }
        : {}),
      ...(game.phase === "FINISHED"
        ? {
          question: null,
          answering: false,
          feedback: "",
          rematch: null,
          room: this.state.room
            ? { ...this.state.room, status: "FINISHED", canStart: false }
            : null,
        }
        : {}),
    });
    if (game.phase === "FINISHED") this.remember(null);
    else if (game.phase === "ACTIVE" || game.phase === "OVERTIME") {
      const roomId = this.state.room?.id ?? this.state.resume?.roomId;
      if (roomId)
        this.remember({ playerId: this.playerId, roomId, gameId: game.gameId });
    }
  }

  receiveQuestion(question) {
    const expected = this.state.game?.gameId ?? this.state.resume?.gameId;
    if (expected !== question.gameId || this.state.game?.phase === "FINISHED")
      return;
    if (this.state.question && question.index <= this.state.question.index)
      return;
    this.patch({ question });
  }

  handleError(error) {
    if (error.code === "DISCONNECTED") return;
    if (error.code === "UNAUTHORIZED") {
      this.socket.disconnect();
      this.remember(null);
      this.patch({
        connection: "expired",
        room: null,
        rematch: null,
        game: null,
        question: null,
        notice: "",
        error:
          "Sesja wygasła. Zaloguj się ponownie lub odśwież stronę, aby grać jako gość.",
      });
      return;
    }
    this.patch({ error: error.message });
    if (error.code === "TIMEOUT") this.reconnect();
  }

  reconnect = () => {
    if (!this.started) return;
    this.socket.disconnect();
    this.patch({ connection: "connecting" });
    this.socket.connect();
  };

  async restore() {
    const target = this.state.resume;
    if (!target || this.state.pending === "game:resume") return;
    const epoch = this.epoch;
    this.patch({ pending: "game:resume", error: "" });
    try {
      const result = await this.request("game:resume", {
        roomId: target.roomId,
        gameId: target.gameId,
      });
      if (epoch !== this.epoch) return;
      this.receiveRoom(result.room);
      this.receiveGame(result.state);
      this.receiveQuestion(result.question);
      this.patch({ notice: "Połączenie przywrócone.", feedback: "" });
    } catch (error) {
      if (epoch !== this.epoch) return;
      if (["GAME_NOT_FOUND", "GAME_FINISHED"].includes(error.code)) {
        this.remember(null);
        this.patch({
          room: null,
          game: null,
          question: null,
          clock: null,
          error: "",
          notice:
            "Mecz nie jest już aktywny. Jeśli został zapisany na Twoim koncie, wynik znajdziesz w historii pojedynków.",
        });
      } else if (error.code === "TIMEOUT") {
        this.socket.disconnect();
        this.patch({
          connection: "error",
          error: "Nie udało się przywrócić meczu. Spróbuj ponownie.",
        });
      } else this.handleError(error);
    } finally {
      if (epoch === this.epoch) this.patch({ pending: null });
    }
  }

  async command(event, payload) {
    if (this.state.pending || this.state.connection !== "connected")
      return false;
    const epoch = this.epoch;
    this.patch({ pending: event, error: "", notice: "", feedback: "" });
    try {
      const result = await this.request(event, payload);
      if (epoch !== this.epoch) return false;
      if (result.room) this.receiveRoom(result.room);
      if (event === "room:leave") this.clearRoom();
      return true;
    } catch (error) {
      if (epoch === this.epoch) this.handleError(error);
      return false;
    } finally {
      if (epoch === this.epoch) this.patch({ pending: null });
    }
  }

  clearRoom() {
    this.remember(null);
    this.patch({
      room: null,
      roster: [],
      rematch: null,
      game: null,
      question: null,
      clock: null,
      feedback: "",
      notice: "",
    });
  }

  create = async () => {
    if (this.state.room || isInMatch(this.state) || this.state.pending)
      return false;
    this.clearRoom();
    return this.command("room:create");
  };

  join = async (code) => {
    if (this.state.room || isInMatch(this.state) || this.state.pending)
      return false;
    this.clearRoom();
    return this.command("room:join", { code: code.trim().toUpperCase() });
  };

  leave = async () => {
    if (isInMatch(this.state) || this.state.pending) return false;
    this.patch({ rematch: null });
    if (!this.state.room) {
      this.clearRoom();
      return true;
    }
    return this.command("room:leave", { code: this.state.room.code });
  };

  ready = (isReady) => this.command("room:ready", { isReady });
  settings = (settings) => this.command("room:settings", settings);

  rematch = async () => {
    const { room, game, connection, pending, rematch: previous } = this.state;
    if (
      connection !== "connected" ||
      pending ||
      game?.phase !== "FINISHED" ||
      (previous && previous.phase !== "failed")
    )
      return false;
    const target =
      previous ??
      (room && {
        roomId: room.id,
        code: room.code,
        gameId: game.gameId,
        opponentId: game.players.find((player) => player.id !== this.playerId)
          ?.id,
        host: room.hostId === this.playerId,
      });
    if (!target || room?.players.some((player) => !player.isConnected))
      return false;
    const epoch = this.epoch;
    this.patch({
      rematch: {
        ...target,
        phase: target.host ? "waiting" : "rejoining",
        readySent: false,
      },
      error: "",
      notice: "",
    });
    if (target.host) return this.readyForRematch();
    if (room && ["WAITING", "READY"].includes(room.status)) {
      this.patch({ rematch: { ...this.state.rematch, phase: "waiting" } });
      return this.readyForRematch();
    }

    this.patch({ pending: "rematch" });
    try {
      if (room) {
        await this.request("room:leave", { code: target.code });
        if (epoch !== this.epoch || !this.state.rematch) return false;
        this.patch({ room: null });
      }
      const joined = await this.request("room:join", { code: target.code });
      if (epoch !== this.epoch || !this.state.rematch) return false;
      if (joined.room.id !== target.roomId) {
        await this.request("room:leave", { code: target.code });
        throw failure("ROOM_CHANGED", "Poprzedni pokój nie jest już dostępny.");
      }
      this.receiveRoom(joined.room);
      this.patch({ rematch: { ...this.state.rematch, phase: "waiting" } });
    } catch (error) {
      if (epoch === this.epoch && this.state.rematch) {
        this.patch({ rematch: { ...this.state.rematch, phase: "failed" } });
        this.handleError(error);
      }
      return false;
    } finally {
      if (epoch === this.epoch) this.patch({ pending: null });
    }
    return this.readyForRematch();
  };

  async readyForRematch() {
    const { rematch, room, game, pending, connection } = this.state;
    if (
      !rematch ||
      rematch.phase !== "waiting" ||
      rematch.readySent ||
      pending ||
      connection !== "connected" ||
      game?.phase !== "FINISHED"
    )
      return true;
    if (
      !room ||
      !["WAITING", "READY"].includes(room.status) ||
      room.players.length !== 2 ||
      room.players.some((player) => !player.isConnected)
    )
      return true;
    if (!room.players.some((player) => player.id === rematch.opponentId)) {
      this.patch({
        rematch: null,
        notice:
          "Do pokoju dołączył inny gracz. Utwórz nowy pokój, aby zaprosić poprzedniego przeciwnika.",
      });
      return false;
    }
    const epoch = this.epoch;
    this.patch({ rematch: { ...rematch, readySent: true } });
    const accepted = await this.ready(true);
    if (!accepted && epoch === this.epoch && this.state.rematch)
      this.patch({ rematch: { ...this.state.rematch, phase: "failed" } });
    return accepted;
  }

  cancelRematch = async () => {
    if (this.state.pending || isInMatch(this.state)) return false;
    this.patch({ rematch: null });
    const { room } = this.state;
    if (
      room &&
      ["WAITING", "READY"].includes(room.status) &&
      room.players.find((player) => player.id === this.playerId)?.isReady
    )
      return this.ready(false);
    return true;
  };

  newRoom = async () => {
    if (await this.leave()) return this.create();
    return false;
  };

  forget = () => {
    this.socket.disconnect();
    this.clearRoom();
    this.patch({ pending: null, error: "" });
    this.reconnect();
  };

  async answer(value) {
    const { game, question, connection, answering, pending, clock } =
      this.state;
    if (
      answering ||
      pending ||
      connection !== "connected" ||
      !question ||
      !["ACTIVE", "OVERTIME"].includes(game?.phase)
    )
      return false;
    if (serverTime(clock, this.now()) > game.periodEndsAt) return false;
    const answer = value.trim();
    if (!/^[+-]?\d+$/.test(answer) || !Number.isSafeInteger(Number(answer))) {
      this.patch({ error: "Wpisz poprawną liczbę całkowitą." });
      return false;
    }
    const epoch = this.epoch;
    this.patch({ answering: true, error: "", feedback: "" });
    try {
      const result = await this.request("game:answer", {
        gameId: game.gameId,
        questionId: question.questionId,
        attemptId:
          globalThis.crypto?.randomUUID?.() ??
          `${this.socket.id}-${Date.now()}-${++this.attempt}`,
        answer: Number(answer),
      });
      if (epoch !== this.epoch || this.state.game?.gameId !== game.gameId)
        return false;
      if (this.state.game?.phase !== "FINISHED")
        this.patch({
          feedback: result.correct
            ? "Dobra odpowiedź! +1 pkt"
            : "Niepoprawny wynik. Spróbuj ponownie.",
        });
      return true;
    } catch (error) {
      if (epoch === this.epoch) {
        if (
          [
            "STALE_QUESTION",
            "DUPLICATE_ATTEMPT",
            "NOT_IN_ROOM",
            "GAME_FINISHED",
          ].includes(error.code)
        )
          this.reconnect();
        else this.handleError(error);
      }
      return false;
    } finally {
      if (epoch === this.epoch && this.state.game?.gameId === game.gameId)
        this.patch({ answering: false });
    }
  }
}
