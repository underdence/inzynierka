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

  const client = {
    id: 'socket-1',
    handshake: {
      headers: {
        cookie: 'math_duel_guest=test-token',
      },
    },
    join,
  } as unknown as Socket;

  beforeEach(() => {
    jest.resetAllMocks();

    resolve.mockResolvedValue(player);
    join.mockResolvedValue(undefined);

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
  });
});
