import { Body, Controller, Get, Headers, Logger, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { CapabilityGatewayService } from './capability-gateway.service';
import { CapabilityHttpError, SshCapabilityExecutionAuthService } from '../ssh/services/ssh-capability-execution-auth.service';
import { SshConnectionPoolService } from '../ssh/services/ssh-connection-pool.service';

@Public()
@Controller('capabilities')
export class CapabilityController {
  private readonly logger = new Logger(CapabilityController.name);

  constructor(
    private readonly capabilityGatewayService: CapabilityGatewayService,
    private readonly capabilityExecutionAuthService: SshCapabilityExecutionAuthService,
    private readonly sshConnectionPoolService: SshConnectionPoolService,
  ) {}

  @Get('help')
  getHelp(
    @Headers('authorization') authorization: string | undefined,
    @Res() response: Response,
  ): void {
    this.handle(response, undefined, () => {
      const auth = this.capabilityExecutionAuthService.authorizeOptional(authorization);
      return this.capabilityGatewayService.getHelpRoot(auth);
    });
  }

  @Get('help/routes')
  getRoutes(
    @Res() response: Response,
  ): void {
    this.handle(response, undefined, () => {
      return this.capabilityGatewayService.getHelpRoutes();
    });
  }

  @Get('help/routes/:routeId')
  getRouteDetail(
    @Param('routeId') routeId: string,
    @Res() response: Response,
  ): void {
    this.handle(response, undefined, () => {
      return this.capabilityGatewayService.getHelpRoute(routeId);
    });
  }

  @Get('help/capabilities')
  getCapabilityList(@Res() response: Response): void {
    this.handle(response, undefined, () => this.capabilityGatewayService.getHelpCapabilities());
  }

  @Get('help/capabilities/:method')
  getCapabilityDetail(
    @Param('method') method: string,
    @Res() response: Response,
  ): void {
    this.handle(response, undefined, () => this.capabilityGatewayService.getHelpCapability(method));
  }

  @Post('rpc/:method')
  async invokeRpc(
    @Headers('authorization') authorization: string | undefined,
    @Param('method') method: string,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    const requestId = this.extractRequestId(body);
    const startedAt = Date.now();
    let contextBindingId = '-';
    let sessionId = '-';
    let contextPath = '-';
    let mappingId = '-';

    try {
      const auth = this.capabilityExecutionAuthService.authorize(authorization, method);
      contextBindingId = auth.executionId;
      sessionId = auth.sessionId;
      contextPath = auth.contextPath;
      mappingId = auth.mappingId;

      const payload = await this.capabilityGatewayService.invokeRpc(method, body, auth);
      response.status(200).json(payload);
      this.logger.log(
        `Capability RPC success method=${method} requestId=${requestId || '-'} contextBindingId=${contextBindingId} sessionId=${sessionId} contextPath=${contextPath} mappingId=${mappingId} latencyMs=${Date.now() - startedAt}`,
      );
    } catch (error) {
      if (error instanceof CapabilityHttpError) {
        this.logger.warn(
          `Capability RPC rejected method=${method} requestId=${requestId || '-'} contextBindingId=${contextBindingId} sessionId=${sessionId} contextPath=${contextPath} mappingId=${mappingId} code=${error.code} status=${error.status} latencyMs=${Date.now() - startedAt}`,
        );
        response.status(error.status).json({
          ok: false,
          request_id: requestId,
          error: {
            code: error.code,
            message: error.message,
            detail: error.detail || {},
          },
        });
        return;
      }

      this.logger.error(
        `Capability RPC failed method=${method} requestId=${requestId || '-'} contextBindingId=${contextBindingId} sessionId=${sessionId} contextPath=${contextPath} mappingId=${mappingId} latencyMs=${Date.now() - startedAt}`,
        error instanceof Error ? error.stack : undefined,
      );
      response.status(500).json({
        ok: false,
        request_id: requestId,
        error: {
          code: 'CAP_INTERNAL_ERROR',
          message: error instanceof Error ? error.message : String(error),
          detail: {},
        },
      });
    }
  }

  private async handle(
    response: Response,
    requestId: string | undefined,
    fn: () => Promise<unknown> | unknown,
  ): Promise<void> {
    const startedAt = Date.now();
    try {
      const payload = await fn();
      response.status(200).json(payload);
      this.logger.debug(
        `Capability help success requestId=${requestId || '-'} latencyMs=${Date.now() - startedAt}`,
      );
    } catch (error) {
      if (error instanceof CapabilityHttpError) {
        this.logger.warn(
          `Capability help rejected requestId=${requestId || '-'} code=${error.code} status=${error.status} latencyMs=${Date.now() - startedAt}`,
        );
        response.status(error.status).json({
          ok: false,
          request_id: requestId,
          error: {
            code: error.code,
            message: error.message,
            detail: error.detail || {},
          },
        });
        return;
      }

      this.logger.error(
        `Capability help failed requestId=${requestId || '-'} latencyMs=${Date.now() - startedAt}`,
        error instanceof Error ? error.stack : undefined,
      );

      response.status(500).json({
        ok: false,
        request_id: requestId,
        error: {
          code: 'CAP_INTERNAL_ERROR',
          message: error instanceof Error ? error.message : String(error),
          detail: {},
        },
      });
    }
  }

  private extractRequestId(body: unknown): string | undefined {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return undefined;
    }
    const requestId = (body as { request_id?: unknown }).request_id;
    return typeof requestId === 'string' ? requestId : undefined;
  }
}