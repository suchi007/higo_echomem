export interface JsonRpcDecodedFrame {
  headers: Record<string, string>;
  contentLength: number;
  bodyText: string;
  payload: unknown;
}

export class JsonRpcFramingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JsonRpcFramingError';
  }
}

const HEADER_BODY_DELIMITER = Buffer.from('\r\n\r\n', 'utf8');

function parseHeaders(headerText: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const lines = headerText.split('\r\n');

  for (const line of lines) {
    const separatorIndex = line.indexOf(':');
    if (separatorIndex <= 0) {
      throw new JsonRpcFramingError('JSONRPC_FRAME_INVALID_HEADER_LINE');
    }

    const key = line.slice(0, separatorIndex).trim().toLowerCase();
    const value = line.slice(separatorIndex + 1).trim();
    if (!key) {
      throw new JsonRpcFramingError('JSONRPC_FRAME_EMPTY_HEADER_KEY');
    }
    headers[key] = value;
  }

  return headers;
}

function parseContentLength(headers: Record<string, string>, maxContentLength: number): number {
  const raw = headers['content-length'];
  if (!raw) {
    throw new JsonRpcFramingError('JSONRPC_FRAME_MISSING_CONTENT_LENGTH');
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new JsonRpcFramingError('JSONRPC_FRAME_INVALID_CONTENT_LENGTH');
  }

  if (parsed > maxContentLength) {
    throw new JsonRpcFramingError('JSONRPC_FRAME_CONTENT_LENGTH_TOO_LARGE');
  }

  return parsed;
}

export function encodeJsonRpcContentLengthFrame(payload: unknown): string {
  const bodyText = JSON.stringify(payload);
  const contentLength = Buffer.byteLength(bodyText, 'utf8');
  return `Content-Length: ${contentLength}\r\n\r\n${bodyText}`;
}

export class JsonRpcContentLengthDecoder {
  private readonly maxContentLength: number;
  private buffer: Buffer;

  constructor(maxContentLength: number = 2 * 1024 * 1024) {
    this.maxContentLength = maxContentLength;
    this.buffer = Buffer.alloc(0);
  }

  push(chunk: string | Buffer): JsonRpcDecodedFrame[] {
    const incoming = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    this.buffer = Buffer.concat([this.buffer, incoming]);

    const frames: JsonRpcDecodedFrame[] = [];

    while (true) {
      const delimiterIndex = this.buffer.indexOf(HEADER_BODY_DELIMITER);
      if (delimiterIndex < 0) {
        break;
      }

      const headerBuffer = this.buffer.subarray(0, delimiterIndex);
      const headerText = headerBuffer.toString('utf8');
      const headers = parseHeaders(headerText);
      const contentLength = parseContentLength(headers, this.maxContentLength);

      const frameTotalLength = delimiterIndex + HEADER_BODY_DELIMITER.length + contentLength;
      if (this.buffer.length < frameTotalLength) {
        break;
      }

      const bodyStart = delimiterIndex + HEADER_BODY_DELIMITER.length;
      const bodyBuffer = this.buffer.subarray(bodyStart, frameTotalLength);
      const bodyText = bodyBuffer.toString('utf8');

      let payload: unknown;
      try {
        payload = JSON.parse(bodyText);
      } catch {
        throw new JsonRpcFramingError('JSONRPC_FRAME_INVALID_JSON_BODY');
      }

      frames.push({
        headers,
        contentLength,
        bodyText,
        payload,
      });

      this.buffer = this.buffer.subarray(frameTotalLength);
    }

    return frames;
  }

  getBufferedByteLength(): number {
    return this.buffer.length;
  }

  reset(): void {
    this.buffer = Buffer.alloc(0);
  }
}