import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async registerFcmToken(userId: string, token: string): Promise<void> {
    const updated = await this.prisma.usuario.updateMany({
      where: { id: userId, estado: 'ACTIVO' },
      data: { fcmToken: token },
    });
    if (updated.count !== 1) {
      throw new NotFoundException('Active user not found');
    }
  }
}
