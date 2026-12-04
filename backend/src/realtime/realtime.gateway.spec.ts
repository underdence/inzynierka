import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Socket } from 'socket.io';
import { RealtimeGateway } from './realtime.gateway';
import { PlayerIdentityService } from '../auth/player-identity.service';
import { RoomsService } from '../rooms/rooms.service';
import { RoomStoreService } from '../rooms/room-store.service';
import { RoomStatus } from '../rooms/room-status';
import { RoomRole } from '../rooms/room-role';

describe('RealtimeGateway - room:create', () => {
  let gateway: RealtimeGateway;
  let roomsService: RoomsService;
  let store: RoomStoreService;

  const player = {
    type: 'guest' as const,
    id: 'player-1',
    nickname: 'Tester',
  };

  const resolve = jest.fn();
  const join = jest.fn();
  const emit = jest.fn();
  const to = jest.fn();

  const client = {
    id: 'socket-1',
    handshake: {
      headers: {
        cookie: 'math_duel_guest=test-token',
      },
    },
    join,
    nsp: {
      to,
    },
  } as unknown as Socket;

  beforeEach(() => {
    jest.resetAllMocks();

    resolve.mockResolvedValue(player);
    join.mockResolvedValue(undefined);
    to.mockReturnValue({ emit });

    store = new RoomStoreService();
    roomsService = new RoomsService(store);

    gateway = new RealtimeGateway(
      new ConfigService(),
      { resolve } as unknown as PlayerIdentityService,
      roomsService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should create a room for an authenticated player', async () => {
    const result = await gateway.handleRoomCreate(client);

    expect(resolve).toHaveBeenCalledWith(undefined, 'test-token');

    expect(result).toMatchObject({
      ok: true,
      room: {
        status: RoomStatus.WAITING,
        players: [
          {
            id: player.id,
            nickname: player.nickname,
            role: RoomRole.HOST,
          },
        ],
      },
    });

    const [code] = store.getOccupiedCodes();
    const room = store.get(code!);

    expect(room).toBeDefined();
    expect(join).toHaveBeenCalledWith(`room:${room!.id}`);

    expect(to).toHaveBeenCalledWith(`room:${room!.id}`);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      'room:state',
      expect.objectContaining({
        id: room!.id,
        hostId: player.id,
        status: RoomStatus.WAITING,
        canStart: false,
        players: room!.players,
      }),
    );
  });

  it('should reject an unauthorized player', async () => {
    resolve.mockRejectedValue(new UnauthorizedException());

    const result = await gateway.handleRoomCreate(client);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
      },
    });

    expect(join).not.toHaveBeenCalled();
    expect(store.getOccupiedCodes().size).toBe(0);
    expect(emit).not.toHaveBeenCalled();
  });

  it('should handle room creation errors', async () => {
    jest.spyOn(roomsService, 'createRoom').mockImplementation(() => {
      throw new Error('Room creation failed');
    });

    const result = await gateway.handleRoomCreate(client);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
      },
    });

    expect(join).not.toHaveBeenCalled();
    expect(store.getOccupiedCodes().size).toBe(0);
    expect(emit).not.toHaveBeenCalled();
  });

  it('should remove the room when joining fails', async () => {
    join.mockRejectedValue(new Error('Join failed'));

    const result = await gateway.handleRoomCreate(client);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
      },
    });

    expect(join).toHaveBeenCalledTimes(1);
    expect(store.getOccupiedCodes().size).toBe(0);
    expect(emit).not.toHaveBeenCalled();
  });

  describe('RealtimeGateway - room:join', () => {
    let gateway: RealtimeGateway;
    let roomsService: RoomsService;
    let store: RoomStoreService;

    const host = {
      id: 'player-1',
      nickname: 'Host',
    };

    const guest = {
      type: 'guest' as const,
      id: 'player-2',
      nickname: 'Guest',
    };

    const resolve = jest.fn();
    const join = jest.fn();
    const emit = jest.fn();
    const to = jest.fn();

    const client = {
      id: 'socket-2',
      handshake: {
        headers: {
          cookie: 'math_duel_guest=guest-token',
        },
      },
      join,
      nsp: {
        to,
      },
    } as unknown as Socket;

    beforeEach(() => {
      jest.resetAllMocks();

      resolve.mockResolvedValue(guest);
      join.mockResolvedValue(undefined);
      to.mockReturnValue({ emit });

      store = new RoomStoreService();
      roomsService = new RoomsService(store);

      gateway = new RealtimeGateway(
        new ConfigService(),
        { resolve } as unknown as PlayerIdentityService,
        roomsService,
      );
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('should join a room for an authenticated player', async () => {
      const room = roomsService.createRoom(host);

      const result = await gateway.handleRoomJoin(client, {
        code: room.code,
      });

      expect(resolve).toHaveBeenCalledWith(undefined, 'guest-token');

      expect(result).toMatchObject({
        ok: true,
        room: {
          id: room.id,
          status: RoomStatus.WAITING,
          players: [
            { id: host.id, role: RoomRole.HOST },
            { id: guest.id, role: RoomRole.GUEST },
          ],
        },
      });

      expect(join).toHaveBeenCalledWith(`room:${room.id}`);

      expect(to).toHaveBeenCalledWith(`room:${room.id}`);
      expect(emit).toHaveBeenCalledTimes(1);
      expect(emit).toHaveBeenCalledWith(
        'room:state',
        expect.objectContaining({
          id: room.id,
          hostId: host.id,
          status: RoomStatus.WAITING,
          canStart: false,
          players: room.players,
        }),
      );
    });

    it('should reject an unauthorized player', async () => {
      const room = roomsService.createRoom(host);

      resolve.mockRejectedValue(new UnauthorizedException());

      const result = await gateway.handleRoomJoin(client, {
        code: room.code,
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'UNAUTHORIZED' },
      });

      expect(join).not.toHaveBeenCalled();
      expect(room.players).toHaveLength(1);
      expect(emit).not.toHaveBeenCalled();
    });

    it.each([null, undefined, {}, { code: 123 }, 'ABC234', { code: 'ABC' }])(
      'should reject invalid payload: %p',
      async (payload) => {
        const result = await gateway.handleRoomJoin(client, payload);

        expect(result).toMatchObject({
          ok: false,
          error: { code: 'INVALID_ROOM_CODE' },
        });

        expect(join).not.toHaveBeenCalled();
        expect(emit).not.toHaveBeenCalled();
      },
    );

    it('should reject a nonexistent room', async () => {
      const result = await gateway.handleRoomJoin(client, {
        code: 'ABC234',
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ROOM_NOT_FOUND' },
      });

      expect(join).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('should reject joining a full room', async () => {
      const room = roomsService.createRoom(host);

      roomsService.joinRoom(room.code, {
        id: 'player-3',
        nickname: 'Third',
      });

      const result = await gateway.handleRoomJoin(client, {
        code: room.code,
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ROOM_FULL' },
      });

      expect(room.players).toHaveLength(2);
      expect(join).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('should reject joining the same room twice', async () => {
      const room = roomsService.createRoom(host);

      roomsService.joinRoom(room.code, guest);

      const result = await gateway.handleRoomJoin(client, {
        code: room.code,
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ALREADY_IN_ROOM' },
      });

      expect(room.players).toHaveLength(2);
      expect(join).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('should rollback the guest when joining fails', async () => {
      const room = roomsService.createRoom(host);

      join.mockRejectedValue(new Error('Join failed'));

      const result = await gateway.handleRoomJoin(client, {
        code: room.code,
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'INTERNAL_ERROR' },
      });

      expect(join).toHaveBeenCalledTimes(1);
      expect(store.get(room.code)?.players).toHaveLength(1);
      expect(room.players[0]?.id).toBe(host.id);
      expect(emit).not.toHaveBeenCalled();
    });
  });
});
