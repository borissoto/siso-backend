import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';
import { Observable, catchError, finalize, throwError } from 'rxjs';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest & { user?: { id?: string; tenantId?: string } }>();
    const response = http.getResponse<FastifyReply>();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return next.handle();
    let exceptionStatus: number | undefined;

    return next.handle().pipe(
      catchError((error: unknown) => {
        exceptionStatus = error instanceof HttpException ? error.getStatus() : 500;
        return throwError(() => error);
      }),
      finalize(() => {
        this.logger.log(
          JSON.stringify({
            event: 'http.mutation',
            method: request.method,
            path: request.routeOptions.url ?? request.url,
            statusCode: exceptionStatus ?? response.statusCode,
            userId: request.user?.id ?? null,
            tenantId: request.user?.tenantId ?? null,
          }),
        );
      }),
    );
  }
}