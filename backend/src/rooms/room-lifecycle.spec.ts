import { Room } from './room';
import { RoomPlayer } from './room-player';
import { RoomRole } from './room-role';
import { RoomStatus } from './room-status';
import { MAX_ROOM_PLAYERS, ROOM_IDLE_TTL_MS } from './room.constants';
import { canTransition } from './room-transitions';
import { isRoomExpired } from './room-expiration';
import { isRoomReady } from './room-readiness';
import { canJoinRoom } from './room-capacity';
import { canReconnect } from './room-reconnect';
import { canRematch } from './room-rematch';
import { canLeaveRoom } from './room-leave';

const NOW = 2_000_000;

function createPlayer(overrides: Partial<RoomPlayer> = {}): RoomPlayer {
  return {
    id: 'player-1',
    nickname: 'Player 1',
    role: RoomRole.HOST,
    isReady: true,
    isConnected: true,
    ...overrides,
  };
}

function createRoom(overrides: Partial<Room> = {}): Room {
  return {
    id: 'room-1',
    code: 'ABC123',
    status: RoomStatus.WAITING,
    settings: { difficulty: 'easy', durationSeconds: 30 },
    players: [
      createPlayer(),
      createPlayer({
        id: 'player-2',
        nickname: 'Player 2',
        role: RoomRole.GUEST,
      }),
    ],
    createdAt: NOW,
    lastActivityAt: NOW,
    ...overrides,
  };
}

describe('Room lifecycle', () => {
  describe('canTransition', () => {
    const allowedTransitions: [RoomStatus, RoomStatus][] = [
      [RoomStatus.WAITING, RoomStatus.READY],
      [RoomStatus.WAITING, RoomStatus.CLOSED],
      [RoomStatus.READY, RoomStatus.WAITING],
      [RoomStatus.READY, RoomStatus.PLAYING],
      [RoomStatus.READY, RoomStatus.CLOSED],
      [RoomStatus.PLAYING, RoomStatus.FINISHED],
      [RoomStatus.FINISHED, RoomStatus.WAITING],
      [RoomStatus.FINISHED, RoomStatus.CLOSED],
    ];

    const allTransitions = Object.values(RoomStatus).flatMap((from) =>
      Object.values(RoomStatus).map((to): [RoomStatus, RoomStatus] => [
        from,
        to,
      ]),
    );

    it.each(allTransitions)('should validate %s -> %s', (from, to) => {
      const expected = allowedTransitions.some(
        ([allowedFrom, allowedTo]) => allowedFrom === from && allowedTo === to,
      );

      expect(canTransition(from, to)).toBe(expected);
    });
  });

  describe('isRoomExpired', () => {
    it('should not expire an active room', () => {
      expect(isRoomExpired(createRoom(), NOW)).toBe(false);
    });

    it('should not expire before the TTL', () => {
      expect(isRoomExpired(createRoom(), NOW + ROOM_IDLE_TTL_MS - 1)).toBe(
        false,
      );
    });

    it('should expire exactly at the TTL', () => {
      expect(isRoomExpired(createRoom(), NOW + ROOM_IDLE_TTL_MS)).toBe(true);
    });

    it('should expire after the TTL', () => {
      expect(isRoomExpired(createRoom(), NOW + ROOM_IDLE_TTL_MS + 1)).toBe(
        true,
      );
    });

    it.each([RoomStatus.WAITING, RoomStatus.READY, RoomStatus.FINISHED])(
      'should expire an inactive room in state %s',
      (status) => {
        const room = createRoom({ status });

        expect(isRoomExpired(room, NOW + ROOM_IDLE_TTL_MS)).toBe(true);
      },
    );

    it('should never expire a playing room', () => {
      const room = createRoom({ status: RoomStatus.PLAYING });

      expect(isRoomExpired(room, NOW + ROOM_IDLE_TTL_MS * 10)).toBe(false);
    });

    it('should consider a closed room expired immediately', () => {
      const room = createRoom({ status: RoomStatus.CLOSED });

      expect(isRoomExpired(room, NOW)).toBe(true);
    });
  });

  describe('isRoomReady', () => {
    it('should return true when both players are ready and connected', () => {
      expect(isRoomReady(createRoom())).toBe(true);
    });

    it('should return false for an empty room', () => {
      expect(isRoomReady(createRoom({ players: [] }))).toBe(false);
    });

    it('should return false for one player', () => {
      const room = createRoom({ players: [createPlayer()] });

      expect(isRoomReady(room)).toBe(false);
    });

    it('should return false when the player limit is exceeded', () => {
      const room = createRoom();

      room.players.push(createPlayer({ id: 'player-3' }));

      expect(isRoomReady(room)).toBe(false);
    });

    it('should return false when a player is not ready', () => {
      const room = createRoom();

      room.players[1].isReady = false;

      expect(isRoomReady(room)).toBe(false);
    });

    it('should return false when a player is disconnected', () => {
      const room = createRoom();

      room.players[1].isConnected = false;

      expect(isRoomReady(room)).toBe(false);
    });
  });

  describe('canJoinRoom', () => {
    it('should allow joining a waiting room with a free slot', () => {
      const room = createRoom({ players: [createPlayer()] });

      expect(canJoinRoom(room)).toBe(true);
    });

    it('should reject joining a full room', () => {
      expect(canJoinRoom(createRoom())).toBe(false);
    });

    it('should reject joining when the player limit is exceeded', () => {
      const room = createRoom({
        players: Array.from({ length: MAX_ROOM_PLAYERS + 1 }, (_, index) =>
          createPlayer({ id: `player-${index}` }),
        ),
      });

      expect(canJoinRoom(room)).toBe(false);
    });

    it.each([
      RoomStatus.READY,
      RoomStatus.PLAYING,
      RoomStatus.FINISHED,
      RoomStatus.CLOSED,
    ])('should reject joining a room in state %s', (status) => {
      const room = createRoom({
        status,
        players: [createPlayer()],
      });

      expect(canJoinRoom(room)).toBe(false);
    });

    it('should reserve the slot of a disconnected player', () => {
      const room = createRoom();

      room.players[1].isConnected = false;

      expect(canJoinRoom(room)).toBe(false);
    });
  });

  describe('canReconnect', () => {
    it.each([
      RoomStatus.WAITING,
      RoomStatus.READY,
      RoomStatus.PLAYING,
      RoomStatus.FINISHED,
    ])('should allow reconnection in state %s', (status) => {
      const room = createRoom({ status });

      room.players[0].isConnected = false;

      expect(canReconnect(room, 'player-1')).toBe(true);
    });

    it('should allow the guest to reconnect', () => {
      const room = createRoom();

      room.players[1].isConnected = false;

      expect(canReconnect(room, 'player-2')).toBe(true);
    });

    it('should reject an already connected player', () => {
      expect(canReconnect(createRoom(), 'player-1')).toBe(false);
    });

    it('should reject an unknown player', () => {
      const room = createRoom();

      room.players[0].isConnected = false;

      expect(canReconnect(room, 'unknown')).toBe(false);
    });

    it('should reject an empty player identifier', () => {
      expect(canReconnect(createRoom(), '')).toBe(false);
    });

    it('should reject reconnection to a closed room', () => {
      const room = createRoom({ status: RoomStatus.CLOSED });

      room.players[0].isConnected = false;

      expect(canReconnect(room, 'player-1')).toBe(false);
    });
  });

  describe('canRematch', () => {
    it('should allow a rematch when both players are connected', () => {
      const room = createRoom({ status: RoomStatus.FINISHED });

      expect(canRematch(room)).toBe(true);
    });

    it('should not require players to be ready', () => {
      const room = createRoom({ status: RoomStatus.FINISHED });

      room.players.forEach((player) => {
        player.isReady = false;
      });

      expect(canRematch(room)).toBe(true);
    });

    it('should reject a rematch with one player', () => {
      const room = createRoom({
        status: RoomStatus.FINISHED,
        players: [createPlayer()],
      });

      expect(canRematch(room)).toBe(false);
    });

    it('should reject a rematch when a player is disconnected', () => {
      const room = createRoom({ status: RoomStatus.FINISHED });

      room.players[1].isConnected = false;

      expect(canRematch(room)).toBe(false);
    });

    it.each([
      RoomStatus.WAITING,
      RoomStatus.READY,
      RoomStatus.PLAYING,
      RoomStatus.CLOSED,
    ])('should reject a rematch in state %s', (status) => {
      expect(canRematch(createRoom({ status }))).toBe(false);
    });
  });

  describe('canLeaveRoom', () => {
    it.each([
      RoomStatus.WAITING,
      RoomStatus.READY,
      RoomStatus.PLAYING,
      RoomStatus.FINISHED,
    ])('should allow leaving a room in state %s', (status) => {
      const room = createRoom({ status });

      expect(canLeaveRoom(room, 'player-1')).toBe(true);
      expect(canLeaveRoom(room, 'player-2')).toBe(true);
    });

    it('should reject an unknown player', () => {
      expect(canLeaveRoom(createRoom(), 'unknown')).toBe(false);
    });

    it('should reject leaving a closed room', () => {
      const room = createRoom({ status: RoomStatus.CLOSED });

      expect(canLeaveRoom(room, 'player-1')).toBe(false);
    });
  });
});
