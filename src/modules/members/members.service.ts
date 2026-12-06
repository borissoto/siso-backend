import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { CreateMemberDto } from './dto/create-member.dto';
import { ListMembersDto } from './dto/list-members.dto';
import { UpdateMemberDto } from './dto/update-member.dto';

const memberSelect = {
  id: true,
  usuarioId: true,
  organizacionId: true,
  nivelId: true,
  rol: true,
  estadoVida: true,
  fechaAlta: true,
  fechaBaja: true,
  motivoBaja: true,
  hash: true,
  createdAt: true,
  updatedAt: true,
  usuario: { select: { ci: true, nombreCompleto: true } },
  nivel: { select: { nombreLocal: true } },
} satisfies Prisma.MiembroSelect;

type MemberRecord = Prisma.MiembroGetPayload<{ select: typeof memberSelect }>;

@Injectable()
export class MembersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(organizacionId: string, { cursor, limit, estadoVida }: ListMembersDto) {
    const members = await this.prisma.miembro.findMany({
      where: {
        organizacionId,
        estadoVida,
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: limit + 1,
      select: memberSelect,
    });
    const hasMore = members.length > limit;
    const items = members.slice(0, limit).map((member) => this.toResponse(member));
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].id : null,
      hasMore,
    };
  }

  async create(organizacionId: string, input: CreateMemberDto) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { ci: input.ci },
      select: { id: true },
    });
    if (!usuario) throw new NotFoundException('No existe un usuario con esa CI');

    await this.assertLevelInOrganization(organizacionId, input.nivelId);
    const createdAt = new Date();
    const hash = this.hash({
      usuarioId: usuario.id,
      organizacionId,
      nivelId: input.nivelId,
      rol: input.rol,
      fechaAlta: createdAt.toISOString(),
    });

    try {
      const member = await this.prisma.miembro.create({
        data: {
          usuarioId: usuario.id,
          organizacionId,
          nivelId: input.nivelId,
          rol: input.rol,
          audioConsentimientoUrl: input.audioConsentimientoUrl,
          fechaAlta: createdAt,
          hash,
        },
        select: memberSelect,
      });
      return this.toResponse(member);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('El usuario ya pertenece a esta organización');
      }
      throw error;
    }
  }

  async findOne(organizacionId: string, id: string) {
    const member = await this.prisma.miembro.findFirst({
      where: { id, organizacionId },
      select: memberSelect,
    });
    if (!member) throw new NotFoundException('Miembro no encontrado');
    return this.toResponse(member);
  }

  async update(organizacionId: string, id: string, input: UpdateMemberDto) {
    if (Object.keys(input).length === 0) {
      throw new BadRequestException('Debe proporcionar al menos un campo para actualizar');
    }
    if (input.nivelId) await this.assertLevelInOrganization(organizacionId, input.nivelId);

    const current = await this.prisma.miembro.findFirst({
      where: { id, organizacionId },
      select: { hash: true },
    });
    if (!current) throw new NotFoundException('Miembro no encontrado');

    const updated = await this.prisma.miembro.updateMany({
      where: { id, organizacionId, hash: current.hash },
      data: this.createUpdateData(input, current.hash),
    });
    if (updated.count === 0) {
      throw new ConflictException('El miembro cambió durante la actualización; vuelva a intentar');
    }
    return this.findOne(organizacionId, id);
  }

  async softDelete(organizacionId: string, id: string) {
    const current = await this.prisma.miembro.findFirst({
      where: { id, organizacionId },
      select: { hash: true },
    });
    if (!current) throw new NotFoundException('Miembro no encontrado');

    const fechaBaja = new Date();
    const updated = await this.prisma.miembro.updateMany({
      where: { id, organizacionId, hash: current.hash },
      data: {
        estadoVida: 'RETIRADO',
        fechaBaja,
        motivoBaja: 'RETIRO',
        hash: this.hash({
          previousHash: current.hash,
          estadoVida: 'RETIRADO',
          at: fechaBaja.toISOString(),
        }),
      },
    });
    if (updated.count === 0) {
      throw new ConflictException('El miembro cambió durante la baja; vuelva a intentar');
    }
    return this.findOne(organizacionId, id);
  }

  private async assertLevelInOrganization(organizacionId: string, nivelId: string): Promise<void> {
    const level = await this.prisma.nivel.findFirst({
      where: { id: nivelId, organizacionId },
      select: { id: true },
    });
    if (!level) throw new NotFoundException('Nivel no encontrado en esta organización');
  }

  private toResponse(member: MemberRecord) {
    return {
      id: member.id,
      usuarioId: member.usuarioId,
      ci: member.usuario.ci,
      nombreCompleto: member.usuario.nombreCompleto,
      organizacionId: member.organizacionId,
      nivelId: member.nivelId,
      nivel: member.nivel.nombreLocal,
      rol: member.rol,
      estadoVida: member.estadoVida,
      fechaAlta: member.fechaAlta,
      fechaBaja: member.fechaBaja,
      motivoBaja: member.motivoBaja,
      hash: member.hash,
      createdAt: member.createdAt,
      updatedAt: member.updatedAt,
    };
  }

  private createUpdateData(
    input: UpdateMemberDto,
    previousHash: string,
  ): Prisma.MiembroUncheckedUpdateManyInput {
    const data: Prisma.MiembroUncheckedUpdateManyInput = {
      hash: this.hash({ previousHash, input, at: new Date().toISOString() }),
    };
    if (input.nivelId !== undefined) data.nivelId = input.nivelId;
    if (input.rol !== undefined) data.rol = input.rol;
    if (input.audioConsentimientoUrl !== undefined) {
      data.audioConsentimientoUrl = input.audioConsentimientoUrl;
    }
    return data;
  }

  private hash(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }
}
