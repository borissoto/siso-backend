import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrismaService } from '../database/prisma.service';

@Processor('cron')
export class CronProcessor extends WorkerHost {
  private readonly logger = new Logger(CronProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case 'refresh-materialized-views':
        await this.refreshMaterializedViews();
        return;
      case 'cleanup-expired-sessions':
        await this.cleanupExpiredCredentials();
        return;
      case 'prune-old-audit':
        this.logger.warn(
          'Audit pruning is disabled by the retention policy; no audit records were deleted.',
        );
        return;
      default:
        throw new Error(`Unsupported cron job: ${job.name}`);
    }
  }

  private async refreshMaterializedViews(): Promise<void> {
    const views = await this.prisma.$queryRaw<
      Array<{ matviewname: string }>
    >`
      SELECT matviewname
      FROM pg_matviews
      WHERE schemaname = current_schema()
        AND matviewname IN ('mat_view_org_stats', 'mat_view_state_stats')
    `;
    const availableViews = new Set(views.map(({ matviewname }) => matviewname));
    if (
      !availableViews.has('mat_view_org_stats') ||
      !availableViews.has('mat_view_state_stats')
    ) {
      throw new Error(
        'Required materialized statistics views are not installed',
      );
    }

    await this.prisma.$executeRaw`REFRESH MATERIALIZED VIEW "mat_view_org_stats"`;
    await this.prisma.$executeRaw`REFRESH MATERIALIZED VIEW "mat_view_state_stats"`;
  }

  private async cleanupExpiredCredentials(): Promise<void> {
    const now = new Date();
    const [refreshTokens, passwordResets] = await Promise.all([
      this.prisma.refreshToken.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      this.prisma.passwordReset.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
    ]);
    this.logger.log(
      `Removed ${refreshTokens.count} expired refresh tokens and ${passwordResets.count} expired password resets.`,
    );
  }
}
