import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../database/prisma.service';

interface JwtPayload {
  sub?: string;
  userId?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload): Promise<{ userId: string }> {
    const userId = payload.userId ?? payload.sub;
    if (!userId) throw new UnauthorizedException('JWT does not contain a user identifier');
    const user = await this.prisma.usuario.findUnique({
      where: { id: userId },
      select: { id: true, estado: true },
    });
    if (!user || user.estado !== 'ACTIVO') {
      throw new UnauthorizedException('JWT user is not active');
    }
    return { userId };
  }
}
