import type { MatchResultsService } from '../games/match-results.service';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Namespace, Socket } from 'socket.io';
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
    rooms: new Set<string>(),
    connected: true,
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
    client.rooms.clear();

    resolve.mockResolvedValue(player);
    join.mockResolvedValue(undefined);
    to.mockReturnValue({ emit });

    store = new RoomStoreService();
    roomsService = new RoomsService(store);

    gateway = new RealtimeGateway(
      new ConfigService(),
      { resolve } as unknown as PlayerIdentityService,
      roomsService,
      {
        save: jest.fn().mockResolvedValue(undefined),
      } as unknown as MatchResultsService,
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

  it('rechecks the session and socket channel before changing readiness', async () => {
    await gateway.handleRoomCreate(client);
    emit.mockClear();
    const [code] = store.getOccupiedCodes();
    const room = store.get(code!)!;
    const ready = () => gateway.handleRoomReady(client, { isReady: true });
    await expect(ready()).resolves.toMatchObject({
      error: { code: 'NOT_IN_ROOM' },
    });
    client.rooms.add('room:' + room.id);
    resolve.mockResolvedValueOnce({ ...player, id: 'other' });
    await expect(ready()).resolves.toMatchObject({
      error: { code: 'NOT_IN_ROOM' },
    });
    resolve.mockRejectedValueOnce(new UnauthorizedException());
    await expect(ready()).resolves.toMatchObject({
      error: { code: 'UNAUTHORIZED' },
    });
    expect(room.players[0]?.isReady).toBe(false);
    expect(emit).not.toHaveBeenCalled();
  });

  it.each([
    'destroy',
    'destroy during play',
    'disconnect',
    'revoked',
    'missing channel',
    'disconnect during validation',
  ])('clears countdown on %s', async (mode) => {
    jest.useFakeTimers();
    try {
      await gateway.handleRoomCreate(client);
      const room = store.get([...store.getOccupiedCodes()][0])!;
      const channel = 'room:' + room.id;
      client.rooms.add(channel);
      const guest = {
        connected: true,
        handshake: client.handshake,
        nsp: client.nsp,
        join,
        emit,
        id: 'guest',
        rooms: new Set([channel]),
      } as unknown as Socket;
      Object.assign(client.nsp, {
        sockets: new Map([
          [client.id, client],
          [guest.id, guest],
        ]),
        adapter: {
          rooms: new Map([[channel, new Set([client.id, guest.id])]]),
        },
      });
      const second = { ...player, id: 'player-2' };
      resolve.mockResolvedValueOnce(second);
      await gateway.handleRoomJoin(guest, { code: room.code });
      await gateway.handleRoomReady(client, { isReady: true });
      resolve.mockResolvedValueOnce(second);
      if (mode === 'revoked')
        resolve.mockRejectedValueOnce(new UnauthorizedException());
      if (mode === 'missing channel') client.rooms.delete(channel);
      if (mode === 'disconnect during validation')
        resolve.mockImplementationOnce(() => {
          expect(roomsService.games.isCountingDown(room)).toBe(true);
          gateway.handleDisconnect(client);
          return Promise.resolve(player);
        });
      await gateway.handleRoomReady(guest, { isReady: true });
      if (mode === 'destroy during play') {
        Object.assign(client, { emit });
        jest.setSystemTime(Date.now() - 86400000);
        jest.advanceTimersByTime(2999);
        expect(room.status).toBe(RoomStatus.READY);
        jest.advanceTimersByTime(1);
        expect(room.status).toBe(RoomStatus.PLAYING);
        jest.setSystemTime(Date.now() + 172800000);
        jest.advanceTimersByTime(30000);
        expect(room.status).toBe(RoomStatus.PLAYING);
        expect(jest.getTimerCount()).toBe(1);
        gateway.onModuleDestroy();
        expect(jest.getTimerCount()).toBe(0);
        return;
      }
      if (mode !== 'destroy' && mode !== 'disconnect')
        expect(emit).not.toHaveBeenCalledWith('game:start', expect.anything());
      else {
        expect(jest.getTimerCount()).toBe(1);
        if (mode === 'destroy') gateway.onModuleDestroy();
        else gateway.handleDisconnect(guest);
      }
      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(3100);
      expect(room.status).toBe(RoomStatus.WAITING);
      expect(room.players.map((p) => p.isReady)).toEqual([false, false]);
      expect(roomsService.games.isCountingDown(room)).toBe(false);
      expect(emit).not.toHaveBeenCalledWith('game:state', expect.anything());
    } finally {
      jest.useRealTimers();
    }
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
      connected: true,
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
        {
          save: jest.fn().mockResolvedValue(undefined),
        } as unknown as MatchResultsService,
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

      join.mockRejectedValueOnce(new Error('Join failed'));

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
      expect(
        await gateway.handleRoomJoin(client, { code: room.code }),
      ).toMatchObject({ ok: true });
      expect(room.players).toHaveLength(2);
    });
  });

  describe('RealtimeGateway - room:leave', () => {
    let gateway: RealtimeGateway;
    let roomsService: RoomsService;
    let store: RoomStoreService;

    const host = {
      type: 'guest' as const,
      id: 'player-1',
      nickname: 'Host',
    };

    const guest = {
      type: 'guest' as const,
      id: 'player-2',
      nickname: 'Guest',
    };

    const resolve = jest.fn();
    const leave = jest.fn();
    join.mockResolvedValue(undefined);
    const emit = jest.fn();
    const to = jest.fn();
    const socketsLeave = jest.fn();
    const inRoom = jest.fn();
    const disconnect = jest.fn();

    const client = {
      id: 'socket-2',
      connected: true,
      disconnect,
      handshake: {
        headers: {
          cookie: 'math_duel_guest=test-token',
        },
      },
      join,
      leave,
      nsp: {
        to,
        in: inRoom,
      },
    } as unknown as Socket;

    beforeEach(() => {
      resolve.mockResolvedValue(guest);
      join.mockResolvedValue(undefined);
      leave.mockResolvedValue(undefined);
      to.mockReturnValue({ emit });
      inRoom.mockReturnValue({ socketsLeave });

      store = new RoomStoreService();
      roomsService = new RoomsService(store);

      gateway = new RealtimeGateway(
        new ConfigService(),
        { resolve } as unknown as PlayerIdentityService,
        roomsService,
        {
          save: jest.fn().mockResolvedValue(undefined),
        } as unknown as MatchResultsService,
      );
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('should remove GUEST and broadcast the updated room', async () => {
      const room = roomsService.createRoom(host);

      await gateway.handleRoomJoin(client, { code: room.code });

      emit.mockClear();

      const result = await gateway.handleRoomLeave(client, {
        code: room.code,
      });

      expect(result).toEqual({ ok: true });
      expect(leave).toHaveBeenCalledWith(`room:${room.id}`);
      expect(to).toHaveBeenCalledWith(`room:${room.id}`);

      expect(emit).toHaveBeenCalledWith(
        'room:state',
        expect.objectContaining({
          status: RoomStatus.WAITING,
          players: room.players,
          canStart: false,
        }),
      );

      expect(room.players).toHaveLength(1);
      expect(room.players[0]?.id).toBe(host.id);
      expect(socketsLeave).not.toHaveBeenCalled();

      expect(leave.mock.invocationCallOrder[0]).toBeLessThan(
        emit.mock.invocationCallOrder[0]!,
      );
    });

    it('should close the room when HOST leaves', async () => {
      resolve.mockResolvedValue(host);

      await gateway.handleRoomCreate(client);

      const [code] = store.getOccupiedCodes();
      const room = store.get(code!)!;

      roomsService.joinRoom(room.code, guest);

      emit.mockClear();

      const result = await gateway.handleRoomLeave(client, {
        code: room.code,
      });

      expect(result).toEqual({ ok: true });
      expect(store.get(room.code)).toBeUndefined();

      expect(emit).toHaveBeenCalledWith(
        'room:state',
        expect.objectContaining({
          status: RoomStatus.CLOSED,
          canStart: false,
        }),
      );

      expect(inRoom).toHaveBeenCalledWith(`room:${room.id}`);
      expect(socketsLeave).toHaveBeenCalledWith(`room:${room.id}`);

      expect(emit.mock.invocationCallOrder[0]).toBeLessThan(
        socketsLeave.mock.invocationCallOrder[0]!,
      );
    });

    it('should normalize the room code', async () => {
      const room = roomsService.createRoom(host);

      await gateway.handleRoomJoin(client, { code: room.code });

      const result = await gateway.handleRoomLeave(client, {
        code: ` ${room.code.toLowerCase()} `,
      });

      expect(result).toEqual({ ok: true });
    });

    it.each([null, undefined, {}, { code: 123 }, 'ABC234'])(
      'should reject invalid payload: %p',
      async (payload) => {
        const result = await gateway.handleRoomLeave(client, payload);

        expect(result).toMatchObject({
          ok: false,
          error: { code: 'INVALID_ROOM_CODE' },
        });

        expect(leave).not.toHaveBeenCalled();
        expect(emit).not.toHaveBeenCalled();
      },
    );

    it('should reject an unauthorized player', async () => {
      resolve.mockRejectedValue(new UnauthorizedException());

      const result = await gateway.handleRoomLeave(client, {
        code: 'ABC234',
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'UNAUTHORIZED' },
      });

      expect(leave).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('should reject leaving a nonexistent room', async () => {
      const result = await gateway.handleRoomLeave(client, {
        code: 'ABC234',
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ROOM_LEAVE_FAILED' },
      });

      expect(leave).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('should reject leaving by a player outside the room', async () => {
      const room = roomsService.createRoom(host);

      const result = await gateway.handleRoomLeave(client, {
        code: room.code,
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ROOM_LEAVE_FAILED' },
      });

      expect(room.players).toHaveLength(1);
      expect(leave).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('should mark GUEST as disconnected', async () => {
      const room = roomsService.createRoom(host);

      await gateway.handleRoomJoin(client, { code: room.code });

      emit.mockClear();

      gateway.handleDisconnect(client);

      const disconnectedGuest = room.players.find(
        (player) => player.id === guest.id,
      );

      expect(disconnectedGuest?.isConnected).toBe(false);
      expect(disconnectedGuest?.isReady).toBe(false);
      expect(room.players).toHaveLength(2);
      expect(store.get(room.code)).toBeDefined();

      expect(emit).toHaveBeenCalledWith(
        'room:state',
        expect.objectContaining({
          status: RoomStatus.WAITING,
          canStart: false,
          players: room.players,
        }),
      );
    });

    it('should ignore disconnect from a client outside a room', () => {
      gateway.handleDisconnect(client);

      expect(emit).not.toHaveBeenCalled();
    });

    it('should ignore repeated disconnect', async () => {
      const room = roomsService.createRoom(host);

      await gateway.handleRoomJoin(client, { code: room.code });

      gateway.handleDisconnect(client);

      emit.mockClear();

      gateway.handleDisconnect(client);

      expect(emit).not.toHaveBeenCalled();
    });

    it('should close an expired room and clean its socket channel', async () => {
      const room = roomsService.createRoom(host);

      await gateway.handleRoomJoin(client, { code: room.code });

      room.lastActivityAt = Date.now() - 31 * 60 * 1000;

      emit.mockClear();

      const result = await gateway.handleRoomCreate(client);

      expect(result).toMatchObject({ ok: true });
      expect(store.get(room.code)).toBeUndefined();
      expect(room.status).toBe(RoomStatus.CLOSED);

      expect(emit).toHaveBeenCalledWith(
        'room:state',
        expect.objectContaining({
          id: room.id,
          status: RoomStatus.CLOSED,
          canStart: false,
        }),
      );

      expect(socketsLeave).toHaveBeenCalledWith(`room:${room.id}`);
    });

    it('should clean a room previously removed by the store', async () => {
      const room = roomsService.createRoom(host);

      await gateway.handleRoomJoin(client, { code: room.code });

      room.lastActivityAt = Date.now() - 31 * 60 * 1000;

      expect(store.get(room.code)).toBeUndefined();

      emit.mockClear();

      const result = await gateway.handleRoomCreate(client);

      expect(result).toMatchObject({ ok: true });
      expect(room.status).toBe(RoomStatus.CLOSED);
      expect(socketsLeave).toHaveBeenCalledWith(`room:${room.id}`);
    });

    it('should not expire a room with an ongoing game', async () => {
      const room = roomsService.createRoom(host);

      await gateway.handleRoomJoin(client, { code: room.code });

      room.status = RoomStatus.PLAYING;
      room.lastActivityAt = Date.now() - 31 * 60 * 1000;

      emit.mockClear();

      const result = await gateway.handleRoomCreate(client);

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ALREADY_IN_ROOM' },
      });

      expect(store.get(room.code)).toBeDefined();
      expect(room.status).toBe(RoomStatus.PLAYING);
      expect(socketsLeave).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('should automatically clean expired rooms every minute', async () => {
      jest.useFakeTimers();

      try {
        const namespace = {
          use: jest.fn(),
          to,
          in: inRoom,
        } as unknown as Namespace;

        jest
          .spyOn(ConfigService.prototype, 'getOrThrow')
          .mockReturnValue('http://localhost:5173');

        const room = roomsService.createRoom(host);

        await gateway.handleRoomJoin(client, { code: room.code });

        room.lastActivityAt = Date.now() - 31 * 60 * 1000;

        emit.mockClear();

        gateway.afterInit(namespace);

        jest.advanceTimersByTime(60_000);

        expect(store.get(room.code)).toBeUndefined();
        expect(room.status).toBe(RoomStatus.CLOSED);

        expect(emit).toHaveBeenCalledWith(
          'room:state',
          expect.objectContaining({
            id: room.id,
            status: RoomStatus.CLOSED,
          }),
        );

        expect(socketsLeave).toHaveBeenCalledWith(`room:${room.id}`);
      } finally {
        gateway.onModuleDestroy();
        jest.useRealTimers();
      }
    });

    it('should stop cleanup timer when module is destroyed', () => {
      jest.useFakeTimers();

      try {
        const namespace = {
          use: jest.fn(),
          to,
          in: inRoom,
        } as unknown as Namespace;

        jest
          .spyOn(ConfigService.prototype, 'getOrThrow')
          .mockReturnValue('http://localhost:5173');

        const collect = jest.spyOn(roomsService, 'collectExpiredRooms');

        gateway.afterInit(namespace);

        jest.advanceTimersByTime(60_000);

        expect(collect).toHaveBeenCalledTimes(1);

        gateway.onModuleDestroy();

        jest.advanceTimersByTime(120_000);

        expect(collect).toHaveBeenCalledTimes(1);
      } finally {
        gateway.onModuleDestroy();
        jest.useRealTimers();
      }
    });

    it('should reject creating another room while already in a room', async () => {
      const firstResult = await gateway.handleRoomCreate(client);

      expect(firstResult).toMatchObject({ ok: true });

      const result = await gateway.handleRoomCreate(client);

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ALREADY_IN_ROOM' },
      });

      expect(store.getOccupiedCodes().size).toBe(1);
    });

    it('should reject joining another room while already in a room', async () => {
      const room = roomsService.createRoom(host);

      await gateway.handleRoomCreate(client);

      const result = await gateway.handleRoomJoin(client, {
        code: room.code,
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ALREADY_IN_ROOM' },
      });

      expect(room.players).toHaveLength(1);
    });

    it('should reject concurrent room operations', async () => {
      const firstOperation = gateway.handleRoomCreate(client);
      const secondOperation = gateway.handleRoomCreate(client);

      const [firstResult, secondResult] = await Promise.all([
        firstOperation,
        secondOperation,
      ]);

      expect(firstResult).toMatchObject({ ok: true });

      expect(secondResult).toMatchObject({
        ok: false,
        error: { code: 'ROOM_OPERATION_PENDING' },
      });

      expect(store.getOccupiedCodes().size).toBe(1);
    });

    it('should reject room creation for a disconnected client', async () => {
      client.connected = false;

      try {
        const result = await gateway.handleRoomCreate(client);

        expect(result).toMatchObject({
          ok: false,
          error: { code: 'CLIENT_DISCONNECTED' },
        });

        expect(store.getOccupiedCodes().size).toBe(0);
        expect(join).not.toHaveBeenCalled();
      } finally {
        client.connected = true;
      }
    });

    it('should delete the room when client disconnects during creation', async () => {
      join.mockImplementationOnce(() => {
        client.connected = false;
      });

      try {
        const result = await gateway.handleRoomCreate(client);

        expect(result).toMatchObject({
          ok: false,
          error: { code: 'INTERNAL_ERROR' },
        });

        expect(store.getOccupiedCodes().size).toBe(0);
        expect(emit).not.toHaveBeenCalled();
      } finally {
        client.connected = true;
      }
    });

    it('should rollback GUEST when client disconnects during joining', async () => {
      const room = roomsService.createRoom(host);

      join.mockImplementationOnce(() => {
        client.connected = false;
      });

      try {
        const result = await gateway.handleRoomJoin(client, {
          code: room.code,
        });

        expect(result).toMatchObject({
          ok: false,
          error: { code: 'INTERNAL_ERROR' },
        });

        expect(room.players).toHaveLength(1);
        expect(room.players[0]?.id).toBe(host.id);
        expect(store.get(room.code)).toBeDefined();
        expect(emit).not.toHaveBeenCalled();
        expect(leave).toHaveBeenCalledWith(`room:${room.id}`);
      } finally {
        client.connected = true;
      }
    });

    it('should clean connection when leaving socket channel fails', async () => {
      const room = roomsService.createRoom(host);

      const joinResult = await gateway.handleRoomJoin(client, {
        code: room.code,
      });

      expect(joinResult).toMatchObject({ ok: true });

      leave.mockRejectedValueOnce(new Error('Leave failed'));
      emit.mockClear();

      const result = await gateway.handleRoomLeave(client, {
        code: room.code,
      });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'INTERNAL_ERROR' },
      });

      expect(disconnect).toHaveBeenCalledWith(true);
      expect(room.players).toHaveLength(1);
      expect(room.players[0]?.id).toBe(host.id);

      expect(emit).toHaveBeenCalledWith(
        'room:state',
        expect.objectContaining({
          status: RoomStatus.WAITING,
          canStart: false,
        }),
      );

      const createResult = await gateway.handleRoomCreate(client);

      expect(createResult).toMatchObject({ ok: true });
    });
  });
});
