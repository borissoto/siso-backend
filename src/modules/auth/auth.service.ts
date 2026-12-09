import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { compare, hash } from 'bcrypt';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { LoginDto, RegisterDto } from './dto/auth.dto';

const PASSWORD_HASH_ROUNDS = 12;
const MAX_BCRYPT_PASSWORD_BYTES = 72;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DUMMY_PASSWORD_HASH =
  '$2b$12$FG8YZl9TTlxdg1nvMMSWdeSRzW0GJetvNCe2r52pInDR84.eULDoW';

interface TokenMaterial {
  accessToken: string;
  refreshToken: string;
  refreshTokenHash: string;
  refreshTokenExpiresAt: Date;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async register(input: RegisterDto) {
    this.assertPasswordLength(input.password);
    const passwordHash = await hash(input.password, PASSWORD_HASH_ROUNDS);
    try {
      return await this.prisma.usuario.create({
        data: {
          ci: input.ci,
          nombreCompleto: input.nombreCompleto.trim(),
          passwordHash,
          fotoUrl: '',
          audioUrl: '',
          estado: 'ACTIVO',
        },
        select: {
          id: true,
          ci: true,
          nombreCompleto: true,
          estado: true,
          createdAt: true,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya existe una cuenta con esta CI');
      }
      throw error;
    }
  }

  async login(input: LoginDto) {
    const user = await this.prisma.usuario.findUnique({
      where: { ci: input.ci },
    });
    const passwordWithinBcryptLimit =
      Buffer.byteLength(input.password, 'utf8') <= MAX_BCRYPT_PASSWORD_BYTES;
    const passwordMatches = await compare(
      passwordWithinBcryptLimit ? input.password : '',
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || !passwordMatches || user.estado !== 'ACTIVO') {
      throw new UnauthorizedException('CI o contraseña incorrectos');
    }

    return this.issueTokens(user.id);
  }

  async refresh(rawRefreshToken: string) {
    const tokenHash = this.digest(rawRefreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { token: tokenHash },
      include: { usuario: true },
    });
    const now = new Date();
    if (
      !stored ||
      stored.expiresAt <= now ||
      stored.usuario.estado !== 'ACTIVO'
    ) {
      throw new UnauthorizedException('Refresh token inválido o expirado');
    }

    const material = await this.createTokenMaterial(stored.usuarioId);
    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.refreshToken.deleteMany({
        where: {
          id: stored.id,
          token: tokenHash,
          expiresAt: { gt: now },
        },
      });
      if (consumed.count !== 1) {
        throw new UnauthorizedException('Refresh token ya fue utilizado');
      }
      await tx.refreshToken.create({
        data: {
          usuarioId: stored.usuarioId,
          token: material.refreshTokenHash,
          expiresAt: material.refreshTokenExpiresAt,
        },
      });
    });
    return this.publicTokenPair(material);
  }

  private async issueTokens(userId: string) {
    const material = await this.createTokenMaterial(userId);
    await this.prisma.refreshToken.create({
      data: {
        usuarioId: userId,
        token: material.refreshTokenHash,
        expiresAt: material.refreshTokenExpiresAt,
      },
    });
    return this.publicTokenPair(material);
  }

  private async createTokenMaterial(userId: string): Promise<TokenMaterial> {
    const refreshToken = randomBytes(32).toString('base64url');
    const accessToken = await this.jwt.signAsync({
      sub: userId,
      userId,
    });
    return {
      accessToken,
      refreshToken,
      refreshTokenHash: this.digest(refreshToken),
      refreshTokenExpiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    };
  }

  private publicTokenPair({
    accessToken,
    refreshToken,
  }: TokenMaterial): { accessToken: string; refreshToken: string } {
    return { accessToken, refreshToken };
  }

  private assertPasswordLength(password: string): void {
    if (Buffer.byteLength(password, 'utf8') > MAX_BCRYPT_PASSWORD_BYTES) {
      throw new BadRequestException(
        'La contraseña no puede superar 72 bytes UTF-8',
      );
    }
  }

  private digest(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
