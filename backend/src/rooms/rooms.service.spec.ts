import { RoomsService } from './rooms.service';
import { RoomStoreService } from './room-store.service';
import { RoomStatus } from './room-status';
import { RoomRole } from './room-role';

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
});
