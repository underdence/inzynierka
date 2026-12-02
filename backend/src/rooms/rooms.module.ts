import { Module } from '@nestjs/common';
import { RoomStoreService } from './room-store.service';

@Module({
  providers: [RoomStoreService],
  exports: [RoomStoreService],
})
export class RoomsModule {}
