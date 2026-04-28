import { Injectable } from '@nestjs/common';
import { Terminal } from '@xterm/headless';
import { SerializeAddon } from '@xterm/addon-serialize';

type OutputStream = 'stdout' | 'stderr';

interface OutputRecord {
  eventIndex: number;
  stream: OutputStream;
  chunk: string;
}

interface CacheEntry {
  terminal: Terminal;
  serializer: SerializeAddon;
  records: OutputRecord[];
  stdout: string;
  stderr: string;
  cols: number;
  rows: number;
  pendingWrite: Promise<void>;
}

interface FinalOutput {
  stdout: string;
  stderr: string;
  screen: string;
  buffer: string;
}

interface ReplayResult {
  merged?: {
    mergeStartIndex: number;
    mergeEndIndex: number;
    chunk: string;
    stream: OutputStream;
  };
  appendEvents: OutputRecord[];
}

const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 40;
const DEFAULT_SCROLLBACK = 5000;
const MAX_RECORDS = 4000;

@Injectable()
export class ToolOutputCacheService {
  private readonly caches = new Map<string, CacheEntry>();

  create(cacheKey: string, cols = DEFAULT_COLS, rows = DEFAULT_ROWS): void {
    if (this.caches.has(cacheKey)) {
      return;
    }

    const terminal = new Terminal({
      cols,
      rows,
      scrollback: DEFAULT_SCROLLBACK,
      allowProposedApi: true,
    });
    const serializer = new SerializeAddon();
    terminal.loadAddon(serializer);

    this.caches.set(cacheKey, {
      terminal,
      serializer,
      records: [],
      stdout: '',
      stderr: '',
      cols,
      rows,
      pendingWrite: Promise.resolve(),
    });
  }

  append(cacheKey: string, eventIndex: number, stream: OutputStream, chunk: string): void {
    const entry = this.caches.get(cacheKey);
    if (!entry) {
      return;
    }

    entry.records.push({ eventIndex, stream, chunk });
    if (entry.records.length > MAX_RECORDS) {
      entry.records.shift();
    }

    if (stream === 'stderr') {
      entry.stderr += chunk;
    } else {
      entry.stdout += chunk;
    }

    // Keep terminal state updated for merged replay and final snapshot export.
    // xterm.write is async; chain writes to preserve order and enable final flush.
    entry.pendingWrite = entry.pendingWrite
      .catch(() => undefined)
      .then(
        () =>
          new Promise<void>((resolve) => {
            entry.terminal.write(chunk, () => resolve());
          }),
      );
  }

  async flush(cacheKey: string): Promise<void> {
    const entry = this.caches.get(cacheKey);
    if (!entry) {
      return;
    }

    await entry.pendingWrite.catch(() => undefined);
  }

  resize(cacheKey: string, cols: number, rows: number): void {
    const entry = this.caches.get(cacheKey);
    if (!entry) {
      return;
    }

    entry.cols = cols;
    entry.rows = rows;
    entry.terminal.resize(cols, rows);
  }

  buildReplay(cacheKey: string, fromEventIndex: number): ReplayResult {
    const entry = this.caches.get(cacheKey);
    if (!entry || entry.records.length === 0) {
      return { appendEvents: [] };
    }

    const earliest = entry.records[0].eventIndex;
    if (fromEventIndex < earliest) {
      const mergedChunk = this.exportScreen(cacheKey);
      return {
        merged: {
          mergeStartIndex: fromEventIndex,
          mergeEndIndex: earliest - 1,
          chunk: mergedChunk,
          stream: 'stdout',
        },
        appendEvents: [...entry.records],
      };
    }

    return {
      appendEvents: entry.records.filter((record) => record.eventIndex >= fromEventIndex),
    };
  }

  private exportBuffer(cacheKey: string): string {
    const entry = this.caches.get(cacheKey);
    if (!entry) {
      return '';
    }

    const active = entry.terminal.buffer.active;
    const lines: string[] = [];

    // Export full xterm buffer (scrollback + visible viewport) so overwritten
    // lines follow terminal semantics while already scrolled history is retained.
    for (let i = 0; i < active.length; i++) {
      const line = active.getLine(i);
      if (line) {
        lines.push(line.translateToString(true));
      }
    }

    const text = lines.join('\n').trimEnd();
    if (text.length > 0) {
      return text;
    }

    // Fallback: serialized ANSI buffer if plain-text extraction is empty.
    return entry.serializer.serialize();
  }

  exportScreen(cacheKey: string): string {
    const entry = this.caches.get(cacheKey);
    if (!entry) {
      return '';
    }

    const active = entry.terminal.buffer.active;
    const lines: string[] = [];
    const start = Math.max(0, active.length - entry.rows);

    for (let i = start; i < active.length; i++) {
      const line = active.getLine(i);
      if (line) {
        lines.push(line.translateToString(true));
      }
    }

    return lines.join('\n').trimEnd();
  }

  async getFinalOutput(cacheKey: string): Promise<FinalOutput> {
    const entry = this.caches.get(cacheKey);
    if (!entry) {
      return { stdout: '', stderr: '', screen: '', buffer: '' };
    }

    await this.flush(cacheKey);

    return {
      stdout: entry.stdout,
      stderr: entry.stderr,
      screen: this.exportScreen(cacheKey),
      buffer: this.exportBuffer(cacheKey),
    };
  }

  delete(cacheKey: string): void {
    const entry = this.caches.get(cacheKey);
    if (!entry) {
      return;
    }

    entry.terminal.dispose();
    this.caches.delete(cacheKey);
  }
}
