import { RoomsService } from './rooms.service';
import { RoomStoreService } from './room-store.service';
import { RoomStatus } from './room-status';
import { RoomRole } from './room-role';
import { RoomJoinError } from './room-join-error';

describe('RoomsService', () => {
  let service: RoomsService;
  let store: RoomStoreService;

  const player = {
    id: 'player-1',
    nickname: 'Tester',
  };

  beforeEach(() => {
    store = new RoomStoreService();
    service = new RoomsService(store);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should create a room with WAITING status', () => {
    const room = service.createRoom(player);

    expect(room.status).toBe(RoomStatus.WAITING);
    expect(room.id).toBeTruthy();
    expect(room.code).toHaveLength(6);
  });

  it('should assign the creator as HOST', () => {
    const room = service.createRoom(player);

    expect(room.players).toEqual([
      {
        id: player.id,
        nickname: player.nickname,
        role: RoomRole.HOST,
        isReady: false,
        isConnected: true,
      },
    ]);
  });

  it('should save the created room in the store', () => {
    const room = service.createRoom(player);

    expect(store.get(room.code)).toEqual(room);
  });

  it('should generate unique room IDs and codes', () => {
    const first = service.createRoom(player);

    const second = service.createRoom({
      id: 'player-2',
      nickname: 'Tester2',
    });

    expect(first.id).not.toBe(second.id);
    expect(first.code).not.toBe(second.code);
  });

  it('should set timestamps at room creation', () => {
    const clock = jest.spyOn(Date, 'now');

    clock.mockReturnValue(1000);
    const first = service.createRoom(player);

    clock.mockReturnValue(2000);
    const second = service.createRoom({
      id: 'player-2',
      nickname: 'Tester2',
    });

    expect(first.createdAt).toBe(1000);
    expect(first.lastActivityAt).toBe(1000);

    expect(second.createdAt).toBe(2000);
    expect(second.lastActivityAt).toBe(2000);
  });

  it('should delete an existing room', () => {
    const room = service.createRoom(player);

    expect(service.deleteRoom(room.code)).toBe(true);
    expect(store.get(room.code)).toBeUndefined();
  });

  it('should return false when deleting a nonexistent room', () => {
    expect(service.deleteRoom('ABC234')).toBe(false);
  });

  it('should not delete a room when roomId does not match', () => {
    const room = service.createRoom(player);

    const result = service.deleteRoom(room.code, 'different-room-id');

    expect(result).toBe(false);
    expect(store.get(room.code)).toBeDefined();
  });

  describe('joinRoom', () => {
    const guest = {
      id: 'player-2',
      nickname: 'Guest',
    };

    const thirdPlayer = {
      id: 'player-3',
      nickname: 'Third',
    };

    it('should join a room as GUEST', () => {
      const room = service.createRoom(player);
      const joined = service.joinRoom(room.code, guest);

      expect(joined.players).toHaveLength(2);
      expect(joined.players[1]).toEqual({
        id: guest.id,
        nickname: guest.nickname,
        role: RoomRole.GUEST,
        isReady: false,
        isConnected: true,
      });
      expect(joined.status).toBe(RoomStatus.WAITING);
      expect(store.get(room.code)).toEqual(joined);
    });

    it('should normalize the room code', () => {
      const room = service.createRoom(player);

      const joined = service.joinRoom(` ${room.code.toLowerCase()} `, guest);

      expect(joined.players).toHaveLength(2);
    });

    it.each(['', 'ABC', 'ABC2345', 'ABC!23', 'ABC012'])(
      'should reject invalid room code: %s',
      (code) => {
        expect(() => service.joinRoom(code, guest)).toThrow(
          new RoomJoinError('INVALID_ROOM_CODE'),
        );
      },
    );

    it('should reject a nonexistent room', () => {
      expect(() => service.joinRoom('ABC234', guest)).toThrow(
        new RoomJoinError('ROOM_NOT_FOUND'),
      );
    });

    it('should reject the host joining again', () => {
      const room = service.createRoom(player);

      expect(() => service.joinRoom(room.code, player)).toThrow(
        new RoomJoinError('ALREADY_IN_ROOM'),
      );

      expect(room.players).toHaveLength(1);
    });

    it('should reject the guest joining again', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      expect(() => service.joinRoom(room.code, guest)).toThrow(
        new RoomJoinError('ALREADY_IN_ROOM'),
      );

      expect(room.players).toHaveLength(2);
    });

    it('should reject a third player', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      expect(() => service.joinRoom(room.code, thirdPlayer)).toThrow(
        new RoomJoinError('ROOM_FULL'),
      );

      expect(room.players).toHaveLength(2);
    });

    it('should reject a closed room', () => {
      const room = service.createRoom(player);
      room.status = RoomStatus.CLOSED;

      expect(() => service.joinRoom(room.code, guest)).toThrow(
        new RoomJoinError('ROOM_NOT_FOUND'),
      );
    });

    it.each([RoomStatus.READY, RoomStatus.PLAYING, RoomStatus.FINISHED])(
      'should reject joining a room in %s status',
      (status) => {
        const room = service.createRoom(player);
        room.status = status;

        expect(() => service.joinRoom(room.code, guest)).toThrow(
          new RoomJoinError('ROOM_NOT_JOINABLE'),
        );
      },
    );

    it('should update the last activity timestamp', () => {
      const clock = jest.spyOn(Date, 'now');

      clock.mockReturnValue(1000);
      const room = service.createRoom(player);

      clock.mockReturnValue(2000);
      service.joinRoom(room.code, guest);

      expect(room.lastActivityAt).toBe(2000);
      expect(room.createdAt).toBe(1000);
    });

    it('should remove the guest when rolling back a join', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      service.rollbackJoin(room.code, guest.id);

      expect(room.players).toHaveLength(1);
      expect(room.players[0]?.id).toBe(player.id);
    });

    it('should not rollback GUEST when roomId does not match', () => {
      const room = service.createRoom(player);

      service.joinRoom(room.code, guest);

      service.rollbackJoin(room.code, guest.id, 'different-room-id');

      expect(room.players).toHaveLength(2);
      expect(room.players.some((player) => player.id === guest.id)).toBe(true);
    });

    it('should not remove the host during rollback', () => {
      const room = service.createRoom(player);

      service.rollbackJoin(room.code, player.id);

      expect(room.players).toHaveLength(1);
      expect(room.players[0]?.role).toBe(RoomRole.HOST);
    });
  });

  describe('updateLobby', () => {
    function lobby() {
      const room = service.createRoom(player);
      const guest = { id: 'guest', nickname: 'Guest' };
      service.joinRoom(room.code, guest);
      const hostConnection = {
        roomCode: room.code,
        roomId: room.id,
        playerId: player.id,
      };
      const guestConnection = { ...hostConnection, playerId: guest.id };
      return { room, hostConnection, guestConnection };
    }

    it.each([true, false])(
      'handles both readiness orders (host first: %s)',
      (hostFirst) => {
        const { room, hostConnection, guestConnection } = lobby();
        const [first, second] = hostFirst
          ? ([hostConnection, guestConnection] as const)
          : ([guestConnection, hostConnection] as const);
        service.updateLobby(first, 'ready', { isReady: true });
        expect(room.status).toBe(RoomStatus.WAITING);
        service.updateLobby(second, 'ready', { isReady: true });
        expect(service.getRoomSnapshot(room)).toMatchObject({
          status: RoomStatus.READY,
          canStart: true,
        });
        room.lastActivityAt -= 1000;
        const before = structuredClone(room);
        expect(
          service.updateLobby(first, 'ready', { isReady: true }),
        ).toMatchObject({ ok: true, changed: false });
        expect(room).toEqual(before);
        service.updateLobby(first, 'ready', { isReady: false });
        expect(service.getRoomSnapshot(room)).toMatchObject({
          status: RoomStatus.WAITING,
          canStart: false,
        });
      },
    );

    it.each([RoomStatus.PLAYING, RoomStatus.FINISHED])(
      'locks both actions in %s',
      (status) => {
        const { room, hostConnection } = lobby();
        room.status = status;
        const before = structuredClone(room);
        for (const action of ['ready', 'settings'] as const) {
          expect(
            service.updateLobby(hostConnection, action, {
              isReady: true,
              difficulty: 'hard',
              durationSeconds: 90,
            }),
          ).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
        }
        expect(room).toEqual(before);
      },
    );

    it('rejects stale room IDs, non-members and disconnected players', () => {
      const { room, hostConnection } = lobby();
      for (const connection of [
        { ...hostConnection, roomId: 'old' },
        { ...hostConnection, playerId: 'other' },
        hostConnection,
      ]) {
        if (connection === hostConnection)
          service.disconnectPlayer(room.code, player.id);
        expect(
          service.updateLobby(connection, 'ready', { isReady: true }),
        ).toMatchObject({ ok: false, error: { code: 'NOT_IN_ROOM' } });
      }
      expect(room.players.every((member) => !member.isReady)).toBe(true);
    });

    it('requires distinct connected players even for a READY snapshot', () => {
      const { room, hostConnection, guestConnection } = lobby();
      service.updateLobby(hostConnection, 'ready', { isReady: true });
      service.updateLobby(guestConnection, 'ready', { isReady: true });
      room.players[1]!.isConnected = false;
      expect(service.getRoomSnapshot(room).canStart).toBe(false);
      room.players[1]!.isConnected = true;
      room.players[1]!.id = player.id;
      expect(service.getRoomSnapshot(room).canStart).toBe(false);
    });

    it.each([
      { difficulty: 'medium', durationSeconds: 30 },
      { difficulty: 'easy', durationSeconds: 60 },
    ])('resets both players on a single setting change %j', (settings) => {
      const { room, hostConnection, guestConnection } = lobby();
      service.updateLobby(hostConnection, 'ready', { isReady: true });
      service.updateLobby(guestConnection, 'ready', { isReady: true });
      const snapshot = service.getRoomSnapshot(room);
      snapshot.settings.durationSeconds = 90;
      expect(room.settings.durationSeconds).toBe(30);
      service.updateLobby(hostConnection, 'settings', settings);
      expect(room.settings).toEqual(settings);
      expect(room.status).toBe(RoomStatus.WAITING);
      expect(room.players.map((member) => member.isReady)).toEqual([
        false,
        false,
      ]);
    });
  });

  describe('getRoomSnapshot', () => {
    const guest = {
      id: 'player-2',
      nickname: 'Guest',
    };

    it('should return the correct room snapshot', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      const snapshot = service.getRoomSnapshot(room);

      expect(snapshot).toEqual({
        id: room.id,
        code: room.code,
        status: RoomStatus.WAITING,
        players: room.players,
        settings: { difficulty: 'easy', durationSeconds: 30 },
        hostId: player.id,
        canStart: false,
      });
    });

    it('should identify the host regardless of player order', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      room.players.reverse();

      const snapshot = service.getRoomSnapshot(room);

      expect(snapshot.hostId).toBe(player.id);
    });

    it.each([
      [RoomStatus.WAITING, false],
      [RoomStatus.READY, true],
      [RoomStatus.PLAYING, false],
      [RoomStatus.FINISHED, false],
      [RoomStatus.CLOSED, false],
    ])('should set canStart for %s status', (status, expected) => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      room.players.forEach((member) => {
        member.isReady = true;
      });

      room.status = status;

      const snapshot = service.getRoomSnapshot(room);

      expect(snapshot.canStart).toBe(expected);
    });

    it('should create an independent copy of players', () => {
      const room = service.createRoom(player);
      const snapshot = service.getRoomSnapshot(room);

      expect(snapshot.players).not.toBe(room.players);
      expect(snapshot.players[0]).not.toBe(room.players[0]);

      room.players[0]!.isReady = true;
      service.joinRoom(room.code, guest);

      expect(snapshot.players[0]?.isReady).toBe(false);
      expect(snapshot.players).toHaveLength(1);
    });

    it('should throw an error when the host is missing', () => {
      const room = service.createRoom(player);
      room.players = [];

      expect(() => service.getRoomSnapshot(room)).toThrow(
        'Host was not found.',
      );
    });
  });

  describe('leaveRoom', () => {
    const guest = {
      id: 'player-2',
      nickname: 'Guest',
    };

    it('should close and delete the room when HOST leaves', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      const result = service.leaveRoom(room.code, player.id);

      expect(result?.status).toBe(RoomStatus.CLOSED);
      expect(store.get(room.code)).toBeUndefined();
    });

    it('should delete the room when the only player leaves', () => {
      const room = service.createRoom(player);

      service.leaveRoom(room.code, player.id);

      expect(store.get(room.code)).toBeUndefined();
    });

    it('should remove GUEST and keep HOST in the room', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      const result = service.leaveRoom(room.code, guest.id);

      expect(result?.players).toHaveLength(1);
      expect(result?.players[0]?.id).toBe(player.id);
      expect(result?.status).toBe(RoomStatus.WAITING);
      expect(store.get(room.code)).toBe(room);
    });

    it('should reset HOST readiness when GUEST leaves', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      room.players.forEach((member) => {
        member.isReady = true;
      });

      room.status = RoomStatus.READY;

      const result = service.leaveRoom(room.code, guest.id);

      expect(result?.players[0]?.isReady).toBe(false);
      expect(result?.status).toBe(RoomStatus.WAITING);
    });

    it('should update lastActivityAt when GUEST leaves', () => {
      const clock = jest.spyOn(Date, 'now');
      clock.mockReturnValue(1000);

      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      clock.mockReturnValue(2000);

      const result = service.leaveRoom(room.code, guest.id);

      expect(result?.lastActivityAt).toBe(2000);
    });

    it('should return undefined for a nonexistent room', () => {
      expect(service.leaveRoom('ABC234', player.id)).toBeUndefined();
    });

    it('should reject a player who is not in the room', () => {
      const room = service.createRoom(player);

      expect(service.leaveRoom(room.code, 'unknown-player')).toBeUndefined();

      expect(room.players).toHaveLength(1);
      expect(store.get(room.code)).toBe(room);
    });

    it('should reject leaving a room in PLAYING status', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      room.status = RoomStatus.PLAYING;

      expect(service.leaveRoom(room.code, player.id)).toBeUndefined();

      expect(service.leaveRoom(room.code, guest.id)).toBeUndefined();

      expect(room.status).toBe(RoomStatus.PLAYING);
      expect(room.players).toHaveLength(2);
      expect(store.get(room.code)).toBe(room);
    });
  });

  describe('disconnectPlayer', () => {
    const guest = {
      id: 'player-2',
      nickname: 'Guest',
    };

    it('should mark the player as disconnected', () => {
      const room = service.createRoom(player);

      const result = service.disconnectPlayer(room.code, player.id);

      expect(result?.players[0]?.isConnected).toBe(false);
      expect(result?.players[0]?.isReady).toBe(false);
    });

    it('should keep both players after disconnecting GUEST', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      const result = service.disconnectPlayer(room.code, guest.id);

      expect(result?.players).toHaveLength(2);
      expect(result?.players[0]?.isConnected).toBe(true);
      expect(result?.players[1]?.isConnected).toBe(false);
      expect(store.get(room.code)).toBe(room);
    });

    it('should keep the room when HOST disconnects', () => {
      const room = service.createRoom(player);

      service.disconnectPlayer(room.code, player.id);

      expect(store.get(room.code)).toBe(room);
      expect(room.players[0]?.role).toBe(RoomRole.HOST);
      expect(room.status).toBe(RoomStatus.WAITING);
    });

    it('should change READY status to WAITING', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      room.players.forEach((member) => {
        member.isReady = true;
      });

      room.status = RoomStatus.READY;

      const result = service.disconnectPlayer(room.code, guest.id);

      expect(result?.status).toBe(RoomStatus.WAITING);
      expect(result?.players[1]?.isReady).toBe(false);
    });

    it('should preserve PLAYING status', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      room.status = RoomStatus.PLAYING;

      const result = service.disconnectPlayer(room.code, guest.id);

      expect(result?.status).toBe(RoomStatus.PLAYING);
      expect(result?.players[1]?.isConnected).toBe(false);
    });

    it('should update the last activity timestamp', () => {
      const clock = jest.spyOn(Date, 'now');
      clock.mockReturnValue(1000);

      const room = service.createRoom(player);

      clock.mockReturnValue(2000);

      const result = service.disconnectPlayer(room.code, player.id);

      expect(result?.lastActivityAt).toBe(2000);
    });

    it('should return undefined for a nonexistent room', () => {
      expect(service.disconnectPlayer('ABC234', player.id)).toBeUndefined();
    });

    it('should reject a player outside the room', () => {
      const room = service.createRoom(player);

      expect(service.disconnectPlayer(room.code, guest.id)).toBeUndefined();

      expect(room.players[0]?.isConnected).toBe(true);
    });

    it('should ignore repeated disconnections', () => {
      const clock = jest.spyOn(Date, 'now');
      clock.mockReturnValue(1000);

      const room = service.createRoom(player);

      service.disconnectPlayer(room.code, player.id);

      clock.mockReturnValue(2000);

      expect(service.disconnectPlayer(room.code, player.id)).toBeUndefined();

      expect(room.lastActivityAt).toBe(1000);
    });

    it('should preserve the room when both players disconnect', () => {
      const room = service.createRoom(player);
      service.joinRoom(room.code, guest);

      service.disconnectPlayer(room.code, player.id);
      service.disconnectPlayer(room.code, guest.id);

      expect(room.players).toHaveLength(2);
      expect(room.players.every((member) => !member.isConnected)).toBe(true);

      expect(store.get(room.code)).toBe(room);
    });
  });
});
