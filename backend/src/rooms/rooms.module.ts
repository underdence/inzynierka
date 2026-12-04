import { Module } from '@nestjs/common';
import { RoomStoreService } from './room-store.service';
import { RoomsService } from './rooms.service';

@Module({
  providers: [RoomStoreService, RoomsService],
  exports: [RoomStoreService, RoomsService],
})
export class RoomsModule {}
