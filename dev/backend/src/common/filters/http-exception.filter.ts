import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 50000;
    let message = '服务器内部错误';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'object' && 'code' in exceptionResponse) {
        code = (exceptionResponse as any).code;
        message = (exceptionResponse as any).message;
      } else if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (typeof exceptionResponse === 'object' && 'message' in exceptionResponse) {
        // 处理 NestJS 默认错误格式 { statusCode, message, error }
        message = (exceptionResponse as any).message;
      }

      // 映射 HTTP 状态码到错误码
      switch (status) {
        case HttpStatus.BAD_REQUEST:
          code = code || 40000;
          break;
        case HttpStatus.UNAUTHORIZED:
          code = 40100;
          break;
        case HttpStatus.FORBIDDEN:
          code = 40300;
          break;
        case HttpStatus.NOT_FOUND:
          code = 40400;
          break;
        case HttpStatus.CONFLICT:
          code = 40900;
          break;
        case HttpStatus.UNPROCESSABLE_ENTITY:
          code = 42200;
          break;
        case HttpStatus.TOO_MANY_REQUESTS:
          code = 42900;
          break;
      }
    } else if (exception instanceof Error) {
      message = exception.message;
    }

    // 日志记录：500 错误记录详细堆栈，其他错误记录基本信息
    const timestamp = new Date().toISOString();
    if (status === HttpStatus.INTERNAL_SERVER_ERROR) {
      console.error(`[${timestamp}] [500 ERROR] ${request.method} ${request.url}`);
      console.error(`  Message: ${message}`);
      if (exception instanceof Error && exception.stack) {
        console.error(`  Stack: ${exception.stack}`);
      } else {
        console.error(`  Exception:`, exception);
      }
    } else {
      console.warn(`[${timestamp}] [${status}] ${request.method} ${request.url} - ${message}`);
    }

    response.status(status).json({
      code,
      message,
    });
  }
}
