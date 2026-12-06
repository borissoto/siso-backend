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
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger(LoggingInterceptor.name);

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (_context.getType() !== 'http') return next.handle();

    const http = _context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const response = http.getResponse<FastifyReply>();
    const startedAt = Date.now();
    let exceptionStatus: number | undefined;

    return next.handle().pipe(
      catchError((error: unknown) => {
        exceptionStatus = error instanceof HttpException ? error.getStatus() : 500;
        return throwError(() => error);
      }),
      finalize(() => {
        this.logger.log(
          `${request.method} ${request.url} ${exceptionStatus ?? response.statusCode} ${Date.now() - startedAt}ms`,
        );
      }),
    );
  }
}