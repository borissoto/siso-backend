import { Module } from '@nestjs/common';
import { QueueModule } from '../../queue/queue.module';
import { BajasController, MemberDeceasedController } from './bajas.controller';
import { BajasService } from './bajas.service';
import { MembersController } from './members.controller';
import { MembersService } from './members.service';

@Module({
  imports: [QueueModule],
  controllers: [MembersController, MemberDeceasedController, BajasController],
  providers: [MembersService, BajasService],
})
export class MembersModule {}