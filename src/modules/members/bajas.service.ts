import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { createHash, randomUUID } from 'node:crypto';
import { MinioService } from '../../storage/minio.service';
import { PrismaService } from '../../database/prisma.service';

export interface TenantContext {
  organizacionId: string;
  miembroId: string;
  nivelId: string;
  rol: string;
}

interface NotificationRecipient {
  miembroId: string;
  usuarioId: string;
  nivelId: string;
}

interface Evidence {
  buffer: Buffer;
  mimetype: string;
}

type HashedEvent = Prisma.InputJsonObject & {
  hash: string;
  hashAnterior: string | null;
};

@Injectable()
export class BajasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly minio: MinioService,
    @InjectQueue('push-notification') private readonly queue: Queue,
  ) {}

  async requestDeceased(
    organizacionId: string,
    miembroId: string,
    tenant: TenantContext,
    actorId: string,
    evidence: Evidence,
  ) {
    const member = await this.prisma.miembro.findFirst({
      where: { id: miembroId, organizacionId },
      select: {
        id: true,
        usuarioId: true,
        nivelId: true,
        estadoVida: true,
        nivel: { select: { padreId: true } },
      },
    });
    if (!member) throw new NotFoundException('Miembro no encontrado');
    if (member.estadoVida !== 'ACTIVO') {
      throw new ConflictException('Solo se puede iniciar la baja de un miembro activo');
    }

    const nivelAprobadorId = member.nivel.padreId;
    if (!nivelAprobadorId) {
      throw new ConflictException('El nivel del miembro no tiene un superior inmediato');
    }
    const superiorNivel = await this.prisma.nivel.findFirst({
      where: { id: nivelAprobadorId, organizacionId },
      select: { id: true },
    });
    if (!superiorNivel) throw new ConflictException('El nivel superior no existe en la organización');

    const superior = await this.prisma.miembro.findFirst({
      where: {
        organizacionId,
        nivelId: nivelAprobadorId,
        estadoVida: 'ACTIVO',
      },
      orderBy: { id: 'asc' },
      select: { id: true, usuarioId: true },
    });
    if (!superior) throw new ConflictException('No hay una autoridad activa en el nivel superior');

    const pending = await this.prisma.bajaDefinitiva.findFirst({
      where: {
        miembroId,
        estado: { in: ['PENDIENTE', 'NOTIFICADA'] },
      },
      select: { id: true },
    });
    if (pending) throw new ConflictException('El miembro ya tiene una baja definitiva en curso');

    const evidenceKey = `evidencias/bajas/${organizacionId}/${randomUUID()}`;
    await this.minio.client.putObject(
      this.minio.bucket,
      evidenceKey,
      evidence.buffer,
      evidence.buffer.length,
      { 'Content-Type': evidence.mimetype },
    );

    const now = new Date();
    const requestEvent = this.createEvent(
      {
        accion: 'SOLICITUD',
        actorId,
        actorMiembroId: tenant.miembroId,
        nivelId: tenant.nivelId,
        fecha: now.toISOString(),
      },
      null,
    );
    const hash = requestEvent.hash;
    let baja: { id: string; estado: string };

    try {
      baja = await this.prisma.$transaction(async (tx) => {
        const duplicate = await tx.bajaDefinitiva.findFirst({
          where: {
            miembroId,
            estado: { in: ['PENDIENTE', 'NOTIFICADA'] },
          },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException('El miembro ya tiene una baja definitiva en curso');
        }

        const created = await tx.bajaDefinitiva.create({
          data: {
            miembroId,
            usuarioId: member.usuarioId,
            organizacionId,
            tipo: 'FALLECIMIENTO',
            motivo: 'Fallecimiento acreditado mediante evidencia',
            evidenciaUrl: `minio://${this.minio.bucket}/${evidenceKey}`,
            autoridadInmediataId: tenant.miembroId,
            autoridadAprobadoraId: superior.id,
            nivelAprobadorId,
            estado: 'PENDIENTE',
            cadenaNotificaciones: [requestEvent],
            fechaSolicitud: now,
            hash,
          },
          select: { id: true, estado: true },
        });
        await this.recordAuditAndAnchor(tx, {
          organizacionId,
          bajaId: created.id,
          actorId,
          action: 'BAJA_SOLICITADA',
          previousHash: null,
          hash,
        });
        return created;
      });
    } catch (error) {
      try {
        await this.minio.client.removeObject(this.minio.bucket, evidenceKey);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'No se pudo guardar la solicitud ni limpiar la evidencia cargada',
        );
      }
      throw error;
    }

    await this.enqueueNotification(
      superior.usuarioId,
      baja.id,
      `death-request-${tenant.miembroId}-${superior.id}`,
      'Solicitud de baja definitiva',
      'Hay una solicitud de baja por fallecimiento pendiente de aprobación.',
      hash,
    );
    return { id: baja.id, estado: baja.estado };
  }

  async approve(id: string, tenant: TenantContext, actorId: string) {
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const baja = await tx.bajaDefinitiva.findUnique({ where: { id } });
      if (!baja) throw new NotFoundException('Solicitud de baja no encontrada');
      this.assertOrganization(baja.organizacionId, tenant.organizacionId);
      this.assertPending(baja.estado);
      this.assertApprover(baja.nivelAprobadorId, tenant.nivelId);

      const currentLevel = await tx.nivel.findFirst({
        where: { id: baja.nivelAprobadorId, organizacionId: baja.organizacionId },
        select: { padreId: true },
      });
      if (!currentLevel) throw new ConflictException('El nivel aprobador ya no existe');

      const recipients: NotificationRecipient[] = [];
      let nextLevelId = currentLevel.padreId;
      let nextApproverId: string | null = null;
      while (nextLevelId) {
        const level = await tx.nivel.findFirst({
          where: { id: nextLevelId, organizacionId: baja.organizacionId },
          select: { id: true, padreId: true },
        });
        if (!level) throw new ConflictException('La jerarquía de niveles no es válida');

        const superiors = await tx.miembro.findMany({
          where: {
            organizacionId: baja.organizacionId,
            nivelId: level.id,
            estadoVida: 'ACTIVO',
          },
          orderBy: { id: 'asc' },
          select: { id: true, usuarioId: true },
        });
        if (superiors.length === 0) {
          throw new ConflictException(`No hay una autoridad activa en el nivel ${level.id}`);
        }
        if (!nextApproverId) nextApproverId = superiors[0].id;
        recipients.push(
          ...superiors.map((superior) => ({
            miembroId: superior.id,
            usuarioId: superior.usuarioId,
            nivelId: level.id,
          })),
        );
        nextLevelId = level.padreId;
      }

      await tx.miembro.updateMany({
        where: { usuarioId: baja.usuarioId },
        data: {
          estadoVida: 'FALLECIDO',
          fechaBaja: now,
          motivoBaja: baja.motivo,
        },
      });

      const nextState = currentLevel.padreId ? 'NOTIFICADA' : 'CERRADA';
      const event = this.createEvent(
        {
          accion: 'APROBACION',
          actorId,
          actorMiembroId: tenant.miembroId,
          nivelId: tenant.nivelId,
          siguienteNivelId: currentLevel.padreId,
          estado: nextState,
          fecha: now.toISOString(),
        },
        baja.hash,
      );
      const nextHash = event.hash;
      const timeline = this.appendEvent(baja.cadenaNotificaciones, event);
      const updated = await tx.bajaDefinitiva.updateMany({
        where: {
          id,
          estado: baja.estado,
          nivelAprobadorId: baja.nivelAprobadorId,
        },
        data: {
          estado: nextState,
          nivelAprobadorId: currentLevel.padreId ?? baja.nivelAprobadorId,
          autoridadAprobadoraId: tenant.miembroId,
          fechaAprobacion: now,
          fechaNotificacion: now,
          cadenaNotificaciones: timeline,
          hash: nextHash,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException('La solicitud cambió durante la aprobación; vuelva a intentar');
      }

      await this.recordAuditAndAnchor(tx, {
        organizacionId: baja.organizacionId,
        bajaId: id,
        actorId,
        action: 'BAJA_APROBADA',
        previousHash: baja.hash,
        hash: nextHash,
      });

      return { id, estado: nextState, hash: nextHash, recipients };
    });

    await this.enqueueRecipients(result.recipients, id, result.hash);
    return { id: result.id, estado: result.estado, hash: result.hash };
  }

  async reject(id: string, tenant: TenantContext, actorId: string, motivo: string) {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const baja = await tx.bajaDefinitiva.findUnique({ where: { id } });
      if (!baja) throw new NotFoundException('Solicitud de baja no encontrada');
      this.assertOrganization(baja.organizacionId, tenant.organizacionId);
      this.assertPending(baja.estado);
      this.assertApprover(baja.nivelAprobadorId, tenant.nivelId);

      const event = this.createEvent(
        {
          accion: 'RECHAZO',
          actorId,
          actorMiembroId: tenant.miembroId,
          nivelId: tenant.nivelId,
          motivo,
          estado: 'RECHAZADA',
          fecha: now.toISOString(),
        },
        baja.hash,
      );
      const hash = event.hash;
      const updated = await tx.bajaDefinitiva.updateMany({
        where: {
          id,
          estado: baja.estado,
          nivelAprobadorId: baja.nivelAprobadorId,
        },
        data: {
          estado: 'RECHAZADA',
          autoridadAprobadoraId: tenant.miembroId,
          cadenaNotificaciones: this.appendEvent(baja.cadenaNotificaciones, event),
          hash,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException('La solicitud cambió durante el rechazo; vuelva a intentar');
      }

      await this.recordAuditAndAnchor(tx, {
        organizacionId: baja.organizacionId,
        bajaId: id,
        actorId,
        action: 'BAJA_RECHAZADA',
        previousHash: baja.hash,
        hash,
      });
      return { id, estado: 'RECHAZADA', hash };
    });
  }

  async history(id: string, tenant: TenantContext) {
    const baja = await this.prisma.bajaDefinitiva.findUnique({
      where: { id },
      select: {
        id: true,
        organizacionId: true,
        estado: true,
        hash: true,
        cadenaNotificaciones: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!baja) throw new NotFoundException('Solicitud de baja no encontrada');
    this.assertOrganization(baja.organizacionId, tenant.organizacionId);
    return {
      id: baja.id,
      estado: baja.estado,
      hash: baja.hash,
      timeline: baja.cadenaNotificaciones,
      createdAt: baja.createdAt,
      updatedAt: baja.updatedAt,
    };
  }

  private assertOrganization(recordOrgId: string, tenantOrgId: string): void {
    if (recordOrgId !== tenantOrgId) {
      throw new ForbiddenException('La solicitud no pertenece a la organización activa');
    }
  }

  private assertPending(estado: string): void {
    if (estado !== 'PENDIENTE' && estado !== 'NOTIFICADA') {
      throw new ConflictException('La solicitud ya fue resuelta');
    }
  }

  private assertApprover(nivelAprobadorId: string, nivelActualId: string): void {
    if (nivelAprobadorId !== nivelActualId) {
      throw new ForbiddenException('Solo el superior inmediato puede resolver esta solicitud');
    }
  }

  private createEvent(
    data: Record<string, string | null>,
    previousHash: string | null,
  ): HashedEvent {
    const hash = createHash('sha256')
      .update(JSON.stringify({ previousHash, ...data }))
      .digest('hex');
    return { ...data, hashAnterior: previousHash, hash } as HashedEvent;
  }

  private appendEvent(
    history: Prisma.JsonValue,
    event: Prisma.InputJsonObject,
  ): Prisma.InputJsonArray {
    const events = Array.isArray(history) ? history : [];
    return [...events, event] as Prisma.InputJsonArray;
  }

  private async recordAuditAndAnchor(
    tx: Prisma.TransactionClient,
    record: {
      organizacionId: string;
      bajaId: string;
      actorId: string;
      action: string;
      previousHash: string | null;
      hash: string;
    },
  ): Promise<void> {
    await tx.auditoria.create({
      data: {
        organizacionId: record.organizacionId,
        entidad: 'BajaDefinitiva',
        entidadId: record.bajaId,
        accion: record.action,
        actorId: record.actorId,
        hashAnterior: record.previousHash,
        hashNuevo: record.hash,
      },
    });
    await tx.blockchainAnchor.create({
      data: {
        organizacionId: record.organizacionId,
        entidad: 'BajaDefinitiva',
        entidadId: record.bajaId,
        hash: record.hash,
        hashAnterior: record.previousHash,
      },
    });
  }

  private async enqueueNotification(
    recipientUserId: string,
    bajaId: string,
    suffix: string,
    title: string,
    body: string,
    hash: string,
  ): Promise<void> {
    await this.queue.add(
      'push-notification',
      {
        recipientUserId,
        bajaId,
        title,
        body,
        tipo: 'FALLECIMIENTO',
        hash,
      },
      { jobId: `${bajaId}-${suffix}` },
    );
  }

  private async enqueueRecipients(
    recipients: NotificationRecipient[],
    bajaId: string,
    hash: string,
  ): Promise<void> {
    await Promise.all(
      recipients.map((recipient) =>
        this.enqueueNotification(
          recipient.usuarioId,
          bajaId,
          `${hash.slice(0, 12)}-${recipient.miembroId}`,
          'Solicitud de baja definitiva',
          `Una solicitud de baja requiere revisión en el nivel ${recipient.nivelId}.`,
          hash,
        ),
      ),
    );
  }
}
