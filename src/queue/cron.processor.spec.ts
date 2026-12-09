import { Job } from 'bullmq';
import { PrismaService } from '../database/prisma.service';
import { CronProcessor } from './cron.processor';

describe('CronProcessor', () => {
  const prisma = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    refreshToken: { deleteMany: jest.fn() },
    passwordReset: { deleteMany: jest.fn() },
  };
  let processor: CronProcessor;

  beforeEach(() => {
    jest.clearAllMocks();
    processor = new CronProcessor(prisma as unknown as PrismaService);
  });

  it('does not delete audit rows while retention is unapproved', async () => {
    await processor.process({ name: 'prune-old-audit' } as Job);

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
  });

  it('cleans up expired authentication credentials', async () => {
    prisma.refreshToken.deleteMany.mockResolvedValue({ count: 2 });
    prisma.passwordReset.deleteMany.mockResolvedValue({ count: 3 });

    await processor.process({ name: 'cleanup-expired-sessions' } as Job);

    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: expect.any(Date) } },
    });
    expect(prisma.passwordReset.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: expect.any(Date) } },
    });
  });
});
