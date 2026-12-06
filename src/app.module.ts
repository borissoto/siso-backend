import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AppController } from './app.controller';
import { zodValidate } from './config/environment';
import { PrismaModule } from './database/prisma.module';
import { RedisModule } from './cache/redis.module';
import { MinioModule } from './storage/minio.module';
import { QueueModule } from './queue/queue.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { MembersModule } from './modules/members/members.module';
import { ElectionsModule } from './modules/elections/elections.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { NewsModule } from './modules/news/news.module';
import { SyncModule } from './modules/sync/sync.module';
import { BlockchainModule } from './modules/blockchain/blockchain.module';
import { StatsModule } from './modules/stats/stats.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { HealthModule } from './modules/health/health.module';
import { TenantGuard } from './common/guards/tenant.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: zodValidate }),
    LoggerModule.forRoot({ pinoHttp: { level: process.env.LOG_LEVEL ?? 'info' } }),
    PrismaModule,
    RedisModule,
    MinioModule,
    QueueModule,
    AuthModule,
    UsersModule,
    OrganizationsModule,
    MembersModule,
    ElectionsModule,
    DocumentsModule,
    NewsModule,
    SyncModule,
    BlockchainModule,
    StatsModule,
    NotificationsModule,
    HealthModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
  ],
})
export class AppModule {}
