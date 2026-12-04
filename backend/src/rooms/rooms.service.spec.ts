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

    it('should not remove the host during rollback', () => {
      const room = service.createRoom(player);

      service.rollbackJoin(room.code, player.id);

      expect(room.players).toHaveLength(1);
      expect(room.players[0]?.role).toBe(RoomRole.HOST);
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
});
