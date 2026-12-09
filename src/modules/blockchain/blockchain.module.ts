import { Module } from '@nestjs/common';
import { QueueModule } from '../../queue/queue.module';
import { BlockchainController } from './blockchain.controller';
import { BlockchainGateway } from './blockchain.gateway';
import { BlockchainProcessor } from './blockchain.processor';
import { BlockchainService } from './blockchain.service';
import { FabricService } from './fabric.service';

@Module({
  imports: [QueueModule],
  controllers: [BlockchainController],
  providers: [
    BlockchainService,
    BlockchainProcessor,
    BlockchainGateway,
    FabricService,
  ],
})
export class BlockchainModule {}
