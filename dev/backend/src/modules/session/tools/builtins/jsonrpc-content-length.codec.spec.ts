import {
  encodeJsonRpcContentLengthFrame,
  JsonRpcContentLengthDecoder,
  JsonRpcFramingError,
} from './jsonrpc-content-length.codec';

describe('jsonrpc content-length codec', () => {
  it('encodes payload with correct byte length header', () => {
    const frame = encodeJsonRpcContentLengthFrame({ jsonrpc: '2.0', method: 'ping', params: { text: '你好' } });
    const splitIndex = frame.indexOf('\r\n\r\n');
    expect(splitIndex).toBeGreaterThan(0);

    const headers = frame.slice(0, splitIndex);
    const body = frame.slice(splitIndex + 4);
    const expectedLength = Buffer.byteLength(body, 'utf8');

    expect(headers).toContain(`Content-Length: ${expectedLength}`);
  });

  it('decodes single frame', () => {
    const decoder = new JsonRpcContentLengthDecoder();
    const frame = encodeJsonRpcContentLengthFrame({ jsonrpc: '2.0', id: '1', method: 'ping' });

    const decoded = decoder.push(frame);
    expect(decoded).toHaveLength(1);
    expect(decoded[0].contentLength).toBe(Buffer.byteLength(decoded[0].bodyText, 'utf8'));
    expect(decoded[0].payload).toMatchObject({ jsonrpc: '2.0', method: 'ping' });
  });

  it('decodes multiple frames from one chunk', () => {
    const decoder = new JsonRpcContentLengthDecoder();
    const f1 = encodeJsonRpcContentLengthFrame({ jsonrpc: '2.0', id: '1', method: 'm1' });
    const f2 = encodeJsonRpcContentLengthFrame({ jsonrpc: '2.0', id: '2', method: 'm2' });

    const decoded = decoder.push(f1 + f2);
    expect(decoded).toHaveLength(2);
    expect(decoded[0].payload).toMatchObject({ id: '1', method: 'm1' });
    expect(decoded[1].payload).toMatchObject({ id: '2', method: 'm2' });
  });

  it('handles fragmented frame input', () => {
    const decoder = new JsonRpcContentLengthDecoder();
    const frame = encodeJsonRpcContentLengthFrame({ jsonrpc: '2.0', id: 'x', method: 'fragmented' });
    const part1 = frame.slice(0, 12);
    const part2 = frame.slice(12, 25);
    const part3 = frame.slice(25);

    expect(decoder.push(part1)).toHaveLength(0);
    expect(decoder.push(part2)).toHaveLength(0);

    const decoded = decoder.push(part3);
    expect(decoded).toHaveLength(1);
    expect(decoded[0].payload).toMatchObject({ id: 'x', method: 'fragmented' });
    expect(decoder.getBufferedByteLength()).toBe(0);
  });

  it('throws on missing content-length header', () => {
    const decoder = new JsonRpcContentLengthDecoder();
    expect(() => decoder.push('X-Test: 1\r\n\r\n{}')).toThrow(JsonRpcFramingError);
    expect(() => decoder.push('X-Test: 1\r\n\r\n{}')).toThrow('JSONRPC_FRAME_MISSING_CONTENT_LENGTH');
  });

  it('throws on invalid json body', () => {
    const decoder = new JsonRpcContentLengthDecoder();
    expect(() => decoder.push('Content-Length: 5\r\n\r\nabcde')).toThrow(JsonRpcFramingError);
    expect(() => decoder.push('Content-Length: 5\r\n\r\nabcde')).toThrow('JSONRPC_FRAME_INVALID_JSON_BODY');
  });

  it('throws when content-length exceeds configured max', () => {
    const decoder = new JsonRpcContentLengthDecoder(3);
    const payload = { jsonrpc: '2.0', method: 'too-big' };
    const frame = encodeJsonRpcContentLengthFrame(payload);

    expect(() => decoder.push(frame)).toThrow(JsonRpcFramingError);
    expect(() => decoder.push(frame)).toThrow('JSONRPC_FRAME_CONTENT_LENGTH_TOO_LARGE');
  });
});