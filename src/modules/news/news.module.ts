import { Module } from '@nestjs/common';
import { QueueModule } from '../../queue/queue.module';
import { NewsController, OrganizationNewsController } from './news.controller';
import { NewsService } from './news.service';

@Module({
	imports: [QueueModule],
	controllers: [OrganizationNewsController, NewsController],
	providers: [NewsService],
})
export class NewsModule {}