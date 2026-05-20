import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { request as createHttpRequest } from 'http';
import type { ClientRequest, IncomingMessage, OutgoingHttpHeaders } from 'http';
import type { Socket } from 'net';
import { HTTPAgent as SshHttpAgent } from 'ssh2';
import { AccessMappingService } from '../services/access-mapping.service';
import { SshConnectionPoolService } from '../services/ssh-connection-pool.service';
import { AuthService } from '../../auth/auth.service';
import { AccessMappingStatus } from '../enums/access-mapping-status.enum';

@Injectable()
export class AccessMappingGatewayMiddleware implements NestMiddleware {
  private readonly logger = new Logger(AccessMappingGatewayMiddleware.name);
  private readonly domainSuffix = (process.env.BASE_DOMAIN || 'higooffice.ai')
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '');
  private readonly configuredLoginUrl = (process.env.ACCESS_MAPPING_LOGIN_URL || '').trim();

  constructor(
    private readonly accessMappingService: AccessMappingService,
    private readonly authService: AuthService,
    private readonly sshConnectionPool: SshConnectionPoolService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const host = this.getHostFromHeader(req.headers.host);
    if (!host) {
      next();
      return;
    }

    if (!this.isMappedHost(host)) {
      next();
      return;
    }

    const mapping = await this.resolveMappingByHost(host);
    if (!mapping) {
      res.status(404).send('Not Found');
      return;
    }

    if (mapping.status === AccessMappingStatus.INACTIVE) {
      res.status(404).send('Not Found');
      return;
    }

    const userId = await this.authenticateViaCookieHeader(req.headers.cookie);
    if (!userId) {
      this.redirectToLogin(req, res, host);
      return;
    }

    const hasPermission = await this.accessMappingService.canUserAccessMapping(userId, mapping);
    if (!hasPermission) {
      // Hide authorization details to avoid domain probing.
      res.status(404).send('Not Found');
      return;
    }

    try {
      await this.proxyToSshPort(req, res, userId, mapping.sshEnvironmentId, mapping.targetPort, host);
      if (mapping.status !== AccessMappingStatus.ACTIVE) {
        await this.accessMappingService.markMappingStatus(mapping.id, AccessMappingStatus.ACTIVE);
      }
    } catch (error) {
      const message = String((error as Error)?.message || error);
      const stage = this.classifyProxyFailureStage(message);
      this.logger.warn(`Mapping proxy failed stage=${stage} host=${host} env=${mapping.sshEnvironmentId} port=${mapping.targetPort}: ${message}`);
      await this.accessMappingService.markMappingStatus(mapping.id, AccessMappingStatus.ERROR);
      if (!res.headersSent) {
        res.status(502).send('Bad Gateway');
      }
    }
  }

  async handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): Promise<void> {
    const host = this.getHostFromHeader(req.headers.host);
    if (!host || !this.isMappedHost(host)) {
      socket.destroy();
      return;
    }

    const mapping = await this.resolveMappingByHost(host);
    if (!mapping || mapping.status === AccessMappingStatus.INACTIVE) {
      this.writeUpgradeError(socket, 404, 'Not Found');
      return;
    }

    const userId = await this.authenticateViaCookieHeader(req.headers.cookie);
    if (!userId) {
      this.writeUpgradeError(socket, 401, 'Unauthorized');
      return;
    }

    const hasPermission = await this.accessMappingService.canUserAccessMapping(userId, mapping);
    if (!hasPermission) {
      this.writeUpgradeError(socket, 404, 'Not Found');
      return;
    }

    try {
      await this.proxyWebSocketToSshPort(req, socket, head, userId, mapping.sshEnvironmentId, mapping.targetPort, host);
      if (mapping.status !== AccessMappingStatus.ACTIVE) {
        await this.accessMappingService.markMappingStatus(mapping.id, AccessMappingStatus.ACTIVE);
      }
    } catch (error) {
      const message = String((error as Error)?.message || error);
      const stage = this.classifyProxyFailureStage(message);
      this.logger.warn(`Mapping websocket proxy failed stage=${stage} host=${host} env=${mapping.sshEnvironmentId} port=${mapping.targetPort}: ${message}`);
      await this.accessMappingService.markMappingStatus(mapping.id, AccessMappingStatus.ERROR);
      if (!socket.destroyed) {
        this.writeUpgradeError(socket, 502, 'Bad Gateway');
      }
    }
  }

  private getHostFromHeader(header: string | string[] | undefined): string | null {
    if (!header || Array.isArray(header)) {
      return null;
    }
    return header.split(':')[0].trim().toLowerCase();
  }

  private isMappedHost(host: string): boolean {
    if (!host.endsWith(`.${this.domainSuffix}`)) {
      return false;
    }

    const mappedLabel = host.slice(0, -1 * (`.${this.domainSuffix}`).length);
    // Single-label format: {label}-{envHash}.{baseDomain}
    return Boolean(mappedLabel) && !mappedLabel.includes('.');
  }

  private async resolveMappingByHost(host: string) {
    const mappingByDomain = await this.accessMappingService.findByDomain(host);
    if (mappingByDomain) {
      return mappingByDomain;
    }

    const mappedLabel = host.slice(0, -1 * (`.${this.domainSuffix}`).length);
    const match = mappedLabel.match(/^(.*)-([a-f0-9]{10})$/);
    if (!match) {
      return null;
    }

    const label = match[1];
    const envHash = match[2];
    if (!label) {
      return null;
    }

    return this.accessMappingService.findByLabelAndEnvHash(label, envHash);
  }

  private readCookie(rawCookie: string | undefined, name: string): string | null {
    if (!rawCookie) {
      return null;
    }

    const part = rawCookie
      .split(';')
      .map((item) => item.trim())
      .find((item) => item.startsWith(`${name}=`));

    if (!part) {
      return null;
    }

    const value = part.slice(name.length + 1);
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  private async authenticateViaCookieHeader(rawCookie: string | undefined): Promise<string | null> {
    const token = this.readCookie(rawCookie, 'access_token');
    if (!token) {
      return null;
    }

    const user = await this.authService.authenticateAccessToken(token);
    return user?.id || null;
  }

  private redirectToLogin(req: Request, res: Response, originalHost: string): void {
    const loginUrl = this.buildLoginUrl(req, originalHost);
    if (!loginUrl) {
      res.status(401).send('Unauthorized');
      return;
    }

    res.redirect(302, loginUrl.toString());
  }

  private buildLoginUrl(req: Request, originalHost: string): URL | null {
    const fallbackBase = `${this.getForwardedProto(req)}://${this.domainSuffix}/login`;
    const rawLoginUrl = this.configuredLoginUrl || fallbackBase;

    let loginUrl: URL;
    try {
      loginUrl = new URL(rawLoginUrl);
    } catch {
      return null;
    }

    if (loginUrl.protocol !== 'http:' && loginUrl.protocol !== 'https:') {
      return null;
    }

    const originalPath = req.originalUrl || req.url || '/';
    const originalUrl = `${this.getForwardedProto(req)}://${originalHost}${originalPath}`;
    loginUrl.searchParams.set('redirect', originalUrl);
    return loginUrl;
  }

  private writeUpgradeError(socket: Socket, statusCode: number, text: string): void {
    if (socket.destroyed) {
      return;
    }
    const body = text;
    socket.write(
      `HTTP/1.1 ${statusCode} ${text}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
    socket.destroy();
  }

  private async proxyWebSocketToSshPort(
    req: IncomingMessage,
    socket: Socket,
    head: Buffer,
    userId: string,
    envId: string,
    targetPort: number,
    originalHost: string,
  ): Promise<void> {
    const sshConnection = await this.sshConnectionPool.getConnection(envId, userId);
    const client = sshConnection.getClient();

    await new Promise<void>((resolve, reject) => {
      client.forwardOut('127.0.0.1', 0, '127.0.0.1', targetPort, (err, stream) => {
        if (err || !stream) {
          reject(err || new Error('Failed to open SSH forward stream'));
          return;
        }

        let settled = false;
        const finish = () => {
          if (settled) {
            return;
          }
          settled = true;
          resolve();
        };
        const fail = (proxyErr: Error) => {
          if (settled) {
            return;
          }
          settled = true;
          reject(proxyErr);
        };

        const onSocketError = (error: Error) => fail(error);
        const onStreamError = (error: Error) => fail(error);
        const onSocketClose = () => finish();
        const onStreamClose = () => finish();

        socket.once('error', onSocketError);
        stream.once('error', onStreamError);
        socket.once('close', onSocketClose);
        stream.once('close', onStreamClose);

        const headers = { ...req.headers } as Record<string, string | string[] | undefined>;
        headers.host = `127.0.0.1:${targetPort}`;
        headers['x-forwarded-host'] = originalHost;
        headers['x-forwarded-proto'] = this.getForwardedProto(req);
        headers['x-forwarded-for'] = this.getForwardedFor(req);
        if (!headers.connection) {
          headers.connection = 'Upgrade';
        }

        const requestHead = this.buildHttpRequestHead(req.method || 'GET', req.url || '/', headers);

        try {
          stream.write(requestHead);
          if (head.length > 0) {
            stream.write(head);
          }
          socket.pipe(stream);
          stream.pipe(socket);
        } catch (proxyErr) {
          fail(proxyErr as Error);
        }
      });
    });
  }

  private async proxyToSshPort(
    req: Request,
    res: Response,
    userId: string,
    envId: string,
    targetPort: number,
    originalHost: string,
  ): Promise<void> {
    const sshConfig = await this.sshConnectionPool.getConnectionConfig(envId, userId);
    const method = (req.method || 'GET').toUpperCase();
    const path = req.originalUrl || req.url || '/';
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const bodySource = Buffer.isBuffer(rawBody)
      ? 'rawBody'
      : req.readable && !req.readableEnded
        ? 'request-stream'
        : 'none';
    const headers = this.buildStreamingProxyRequestHeaders(req, targetPort, originalHost, rawBody);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const agent = new SshHttpAgent(
        {
          host: sshConfig.host,
          port: sshConfig.port,
          username: sshConfig.username,
          ...(sshConfig.authType === 'password'
            ? { password: sshConfig.authValue }
            : { privateKey: sshConfig.authValue }),
          readyTimeout: 20000,
        },
        {
          keepAlive: false,
          maxSockets: 1,
        },
      );

      const cleanup = () => {
        agent.destroy();
      };
      const complete = () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve();
      };
      const fail = (proxyErr: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(proxyErr);
      };

      if (this.shouldLogPayloadDiagnostics(method, path)) {
        const contentType = this.getHeaderValue(req.headers['content-type']) || '-';
        const contentLength = this.getHeaderValue(req.headers['content-length']) || '-';
        this.logger.warn(
          `Mapping request payload host=${originalHost} method=${method} path=${path} source=${bodySource} contentType=${contentType} contentLength=${contentLength}`,
        );
      }

      const proxyReq = createHttpRequest({
        host: '127.0.0.1',
        port: targetPort,
        method,
        path,
        headers,
        agent,
      });

      proxyReq.once('response', (proxyRes) => {
        const statusCode = proxyRes.statusCode || 0;
        if (statusCode >= 300 && statusCode < 400) {
          const location = this.getHeaderValue(proxyRes.headers.location);
          this.logger.warn(
            `Mapping upstream redirect host=${originalHost} method=${method} path=${path} status=${statusCode} location=${location || '-'} targetPort=${targetPort}`,
          );
        }

        this.forwardStreamingProxyResponse(proxyRes, res);
        proxyRes.once('end', complete);
        proxyRes.once('error', fail);
        proxyRes.once('aborted', () => fail(new Error('Upstream response aborted')));
      });

      proxyReq.once('error', fail);

      req.once('aborted', () => {
        proxyReq.destroy(new Error('Client request aborted'));
      });

      res.once('close', () => {
        if (!res.writableEnded) {
          proxyReq.destroy(new Error('Client response closed'));
        }
      });

      try {
        this.writeStreamingProxyRequestBody(req, proxyReq, rawBody, method);
      } catch (proxyErr) {
        fail(proxyErr as Error);
      }
    });
  }

  private buildStreamingProxyRequestHeaders(
    req: Request,
    targetPort: number,
    originalHost: string,
    rawBody: Buffer | undefined,
  ): OutgoingHttpHeaders {
    const headers = { ...req.headers } as Record<string, string | string[] | undefined>;

    const hopByHopRequestHeaders = [
      'connection',
      'keep-alive',
      'proxy-connection',
      'proxy-authenticate',
      'proxy-authorization',
      'te',
      'trailers',
      'transfer-encoding',
      'upgrade',
    ];

    for (const header of hopByHopRequestHeaders) {
      delete headers[header];
    }

    // Preserve the mapped domain host so upstream virtual-host routing remains correct.
    const forwardedProto = this.getForwardedProto(req);
    const forwardedPort = this.getForwardedPort(req);
    const forwardedFor = this.getForwardedFor(req);

    headers.host = originalHost;
    headers['x-forwarded-host'] = originalHost;
    headers['x-forwarded-proto'] = forwardedProto;
    headers['x-forwarded-port'] = forwardedPort;
    headers['x-forwarded-for'] = forwardedFor;
    headers['x-forwarded-server'] = originalHost;

    // Compatibility headers for upstream frameworks/proxies that do not
    // rely solely on X-Forwarded-Proto when deciding HTTPS redirect logic.
    headers.forwarded = `for=${forwardedFor};proto=${forwardedProto};host=${originalHost}`;
    headers['x-forwarded-ssl'] = forwardedProto === 'https' ? 'on' : 'off';
    headers['x-url-scheme'] = forwardedProto;
    headers['x-scheme'] = forwardedProto;
    headers['front-end-https'] = forwardedProto === 'https' ? 'on' : 'off';

    if (Buffer.isBuffer(rawBody)) {
      headers['content-length'] = String(rawBody.length);
    }

    return headers;
  }

  private writeStreamingProxyRequestBody(
    req: Request,
    proxyReq: ClientRequest,
    rawBody: Buffer | undefined,
    method: string,
  ): void {
    if (method === 'GET' || method === 'HEAD') {
      proxyReq.end();
      return;
    }

    if (Buffer.isBuffer(rawBody)) {
      proxyReq.end(rawBody);
      return;
    }

    if (req.readable && !req.readableEnded) {
      req.pipe(proxyReq, { end: true });
      return;
    }

    proxyReq.end();
  }

  private forwardStreamingProxyResponse(proxyRes: IncomingMessage, res: Response): void {
    const hopByHopHeaders = new Set([
      'connection',
      'keep-alive',
      'proxy-authenticate',
      'proxy-authorization',
      'te',
      'trailers',
      'transfer-encoding',
      'upgrade',
    ]);

    res.status(proxyRes.statusCode || 502);

    for (const [name, rawValue] of Object.entries(proxyRes.headers)) {
      if (rawValue === undefined || hopByHopHeaders.has(name.toLowerCase())) {
        continue;
      }

      if (Array.isArray(rawValue)) {
        for (const value of rawValue) {
          res.append(name, value);
        }
      } else {
        res.append(name, String(rawValue));
      }
    }

    const contentTypeHeader = proxyRes.headers['content-type'];
    const contentType = Array.isArray(contentTypeHeader)
      ? (contentTypeHeader[0] || '')
      : (contentTypeHeader || '');

    if (this.isSseContentType(contentType)) {
      res.setHeader('X-Accel-Buffering', 'no');
      if (!res.hasHeader('Cache-Control')) {
        res.setHeader('Cache-Control', 'no-cache, no-transform');
      }
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }
    }

    proxyRes.pipe(res, { end: true });
  }

  private getHeaderValue(value: string | string[] | undefined): string | undefined {
    if (Array.isArray(value)) {
      return value[0];
    }
    return value;
  }

  private isSseContentType(contentType: string): boolean {
    return contentType.toLowerCase().includes('text/event-stream');
  }

  private buildHttpRequestHead(
    method: string,
    path: string,
    headers: Record<string, string | string[] | undefined>,
  ): string {
    const lines = [`${method} ${path} HTTP/1.1`];
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) {
        continue;
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          lines.push(`${key}: ${item}`);
        }
        continue;
      }
      lines.push(`${key}: ${value}`);
    }

    return `${lines.join('\r\n')}\r\n\r\n`;
  }

  private shouldLogPayloadDiagnostics(method: string, path: string): boolean {
    const normalizedMethod = method.toUpperCase();
    if (normalizedMethod === 'POST' || normalizedMethod === 'PUT' || normalizedMethod === 'PATCH') {
      return true;
    }
    return path.includes('/api/elements');
  }

  private getForwardedProto(req: { headers: Record<string, unknown>; secure?: boolean }): string {
    const forwardedProto = req.headers['x-forwarded-proto'];
    if (typeof forwardedProto === 'string' && forwardedProto.trim()) {
      return forwardedProto.split(',')[0].trim();
    }
    return req.secure ? 'https' : 'http';
  }

  private getForwardedFor(req: { headers: Record<string, unknown>; ip?: string; socket?: { remoteAddress?: string } }): string {
    const forwardedFor = req.headers['x-forwarded-for'];
    if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
      return forwardedFor;
    }
    return req.ip || req.socket?.remoteAddress || '0.0.0.0';
  }

  private getForwardedPort(req: { headers: Record<string, unknown>; secure?: boolean }): string {
    const forwardedPort = req.headers['x-forwarded-port'];
    if (typeof forwardedPort === 'string' && forwardedPort.trim()) {
      return forwardedPort.split(',')[0].trim();
    }
    return this.getForwardedProto(req) === 'https' ? '443' : '80';
  }

  private classifyProxyFailureStage(message: string): string {
    const normalized = message.toLowerCase();
    if (normalized.includes('upstream response aborted')) {
      return 'upstream_aborted';
    }
    if (normalized.includes('client request aborted')) {
      return 'client_request_aborted';
    }
    if (normalized.includes('client response closed')) {
      return 'client_response_closed';
    }
    if (normalized.includes('failed to open ssh forward stream')) {
      return 'ssh_forward_open_failed';
    }
    if (normalized.includes('connect') || normalized.includes('econn') || normalized.includes('socket')) {
      return 'upstream_connect_or_socket';
    }
    return 'proxy_unknown';
  }
}
