import { RoomStoreService } from './room-store.service';
import { Room } from './room';
import { RoomStatus } from './room-status';
import { ROOM_IDLE_TTL_MS } from './room.constants';

describe('RoomStoreService', () => {
  let store: RoomStoreService;

  beforeEach(() => {
    store = new RoomStoreService();
  });

  function createRoom(code = 'ABC234'): Room {
    const now = Date.now();

    return {
      id: 'room-1',
      code,
      status: RoomStatus.WAITING,
      settings: { difficulty: 'easy', durationSeconds: 30 },
      players: [],
      createdAt: now,
      lastActivityAt: now,
    };
  }

  it('should add and retrieve a room', () => {
    const room = createRoom();

    store.add(room);

    expect(store.get(room.code)).toEqual(room);
  });

  it('should detect an occupied code', () => {
    const room = createRoom();

    store.add(room);

    expect(store.hasCode(room.code)).toBe(true);
  });

  it('should return undefined for an unknown code', () => {
    expect(store.get('XYZ789')).toBeUndefined();
  });

  it('should reject duplicate room codes', () => {
    const room = createRoom();

    store.add(room);

    expect(() => store.add(createRoom())).toThrow('Room code already exists');

    expect(store.get(room.code)).toBe(room);
  });

  it('should delete a room', () => {
    const room = createRoom();

    store.add(room);

    expect(store.delete(room.code)).toBe(true);
    expect(store.hasCode(room.code)).toBe(false);
  });

  it('should return false when deleting an unknown room', () => {
    expect(store.delete('XYZ789')).toBe(false);
  });

  it('should return all occupied codes', () => {
    store.add(createRoom('ABC234'));
    store.add(createRoom('DEF567'));

    expect(store.getOccupiedCodes()).toEqual(new Set(['ABC234', 'DEF567']));
  });

  it('should generate an unoccupied code', () => {
    store.add(createRoom());

    const code = store.generateCode();

    expect(store.hasCode(code)).toBe(false);
  });

  it('should remove expired rooms', () => {
    const room = createRoom();

    store.add(room);

    store.removeExpiredRooms(room.lastActivityAt + ROOM_IDLE_TTL_MS);

    expect(store.get(room.code)).toBeUndefined();
  });

  it('should not return an expired room', () => {
    const room = createRoom();

    room.lastActivityAt -= ROOM_IDLE_TTL_MS;

    store.add(room);

    expect(store.get(room.code)).toBeUndefined();
  });

  it('should exclude expired codes from occupied codes', () => {
    const room = createRoom();

    room.lastActivityAt -= ROOM_IDLE_TTL_MS;

    store.add(room);

    expect(store.getOccupiedCodes().has(room.code)).toBe(false);
  });

  it('should allow reuse of an expired room code', () => {
    const room = createRoom();

    room.lastActivityAt -= ROOM_IDLE_TTL_MS;

    store.add(room);

    const newRoom = createRoom(room.code);

    store.add(newRoom);

    expect(store.get(room.code)).toBe(newRoom);
  });

  it('should not expire a playing room', () => {
    const room = createRoom();

    room.status = RoomStatus.PLAYING;
    room.lastActivityAt -= ROOM_IDLE_TTL_MS;

    store.add(room);
    store.removeExpiredRooms();

    expect(store.hasCode(room.code)).toBe(true);
  });

  it('should remove closed rooms', () => {
    const room = createRoom();

    store.add(room);

    room.status = RoomStatus.CLOSED;

    store.removeExpiredRooms();

    expect(store.hasCode(room.code)).toBe(false);
  });
});
