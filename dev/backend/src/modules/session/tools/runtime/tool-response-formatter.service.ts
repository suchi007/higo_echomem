import { Injectable } from '@nestjs/common';
import { ToolResult } from '..';

const DEFAULT_RESULT_TAIL_LINES = 80;
const DEFAULT_RESULT_HEAD_LINES = 40;
const MAX_RESULT_TAIL_LINES = 1000;

interface LineWindowConfig {
  head: number;
  tail: number;
}

interface TruncatedLinesResult {
  head: string;
  tail: string;
  omitted: {
    from_line: number;
    to_line: number;
    count: number;
  };
  total_lines: number;
}

@Injectable()
export class ToolResponseFormatterService {
  buildFinalToolResponse(
    toolName: string,
    result: ToolResult,
    finalOutput: { stdout: string; stderr: string; screen: string; buffer?: string },
  ): Record<string, unknown> {
    const stdout = finalOutput.stdout || '';
    const stderr = finalOutput.stderr || '';
    const screen = finalOutput.screen || '';
    const buffer = finalOutput.buffer || '';

    const rawBase = result.success
      ? (typeof result.data === 'object' && result.data !== null
          ? (result.data as Record<string, unknown>)
          : { data: result.data })
      : { error: result.error };

    if (toolName !== 'ssh_execute') {
      return rawBase as Record<string, unknown>;
    }

    const baseObj = rawBase as Record<string, unknown>;

    const {
      stdout: _stdout,
      stderr: _stderr,
      outputBuffer: _outputBuffer,
      final_output: _existingFinalOutput,
      stdout_lines: _stdoutLines,
      stderr_lines: _stderrLines,
      executed_command: _executedCommand,
      executedCommand: _executedCommandCamel,
      command: _command,
      commandLine: _commandLine,
      ...metaBase
    } = baseObj;

    const commandCandidate = [
      _executedCommand,
      _executedCommandCamel,
      _command,
      _commandLine,
    ].find((value) => typeof value === 'string' && value.trim().length > 0) as string | undefined;

    const stdoutLineWindow = this.resolveLineWindow(
      _stdoutLines,
      DEFAULT_RESULT_HEAD_LINES,
      DEFAULT_RESULT_TAIL_LINES,
    );
    const stderrLineWindow = this.resolveLineWindow(
      _stderrLines,
      DEFAULT_RESULT_HEAD_LINES,
      DEFAULT_RESULT_TAIL_LINES,
    );

    const stdoutFullText = this.stripLeadingEchoedCommand(
      buffer || screen,
      commandCandidate,
    );
    const stderrFullText = stderr;

    const stdoutSegments = this.extractHeadTailWithOmitted(
      stdoutFullText,
      stdoutLineWindow,
    );
    const stderrSegments = this.extractHeadTailWithOmitted(
      stderrFullText,
      stderrLineWindow,
    );

    const sanitizedScreen = this.stripLeadingEchoedCommand(screen, commandCandidate);

    return {
      ...metaBase,
      final_output: {
        stdout: stdoutSegments,
        stderr: stderrSegments,
        screen: sanitizedScreen,
      },
      meta: {
        result_line_windows: {
          stdout: stdoutLineWindow,
          stderr: stderrLineWindow,
        },
        stdout_total_lines: stdoutSegments.total_lines,
        stderr_total_lines: stderrSegments.total_lines,
        stdout_head_lines: this.countLines(stdoutSegments.head),
        stdout_tail_lines: this.countLines(stdoutSegments.tail),
        stderr_head_lines: this.countLines(stderrSegments.head),
        stderr_tail_lines: this.countLines(stderrSegments.tail),
        stdout_returned_chars: stdoutSegments.head.length + stdoutSegments.tail.length,
        stderr_returned_chars: stderrSegments.head.length + stderrSegments.tail.length,
      },
    };
  }

  private countLines(input: string): number {
    if (!input) {
      return 0;
    }
    return input.split('\n').length;
  }

  private stripLeadingEchoedCommand(input: string, command?: string): string {
    if (!input || !command) {
      return input;
    }

    const normalizedCommand = command.trim();
    if (!normalizedCommand) {
      return input;
    }

    const lines = input.split('\n');
    if (lines.length === 0) {
      return input;
    }

    const firstLine = lines[0].trim();
    const directMatch = firstLine === normalizedCommand;
    const promptEchoMatch = firstLine.endsWith(normalizedCommand);

    if (!directMatch && !promptEchoMatch) {
      return input;
    }

    return lines.slice(1).join('\n').replace(/^\n+/, '');
  }

  private resolveTailLineCount(value: unknown, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fallback;
    }
    return Math.min(Math.max(Math.trunc(value), 0), MAX_RESULT_TAIL_LINES);
  }

  private resolveLineWindow(value: unknown, headFallback: number, tailFallback: number): LineWindowConfig {
    const obj = value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;

    return {
      head: this.resolveTailLineCount(obj?.head, headFallback),
      tail: this.resolveTailLineCount(obj?.tail, tailFallback),
    };
  }

  private extractHeadTailWithOmitted(input: string, window: LineWindowConfig): TruncatedLinesResult {
    if (!input) {
      return {
        head: '',
        tail: '',
        omitted: {
          from_line: 0,
          to_line: 0,
          count: 0,
        },
        total_lines: 0,
      };
    }

    const lines = input.split('\n');
    const totalLines = lines.length;

    const headCount = Math.min(window.head, totalLines);
    const headLines = lines.slice(0, headCount);

    // Overlap must belong to head; tail starts strictly after head region.
    const tailStartLine = Math.max(headCount + 1, totalLines - window.tail + 1);
    const tailLines = tailStartLine <= totalLines ? lines.slice(tailStartLine - 1) : [];

    const omittedFrom = headCount + 1;
    const omittedTo = tailStartLine - 1;
    const omittedCount = Math.max(0, omittedTo - omittedFrom + 1);

    return {
      head: headLines.join('\n'),
      tail: tailLines.join('\n'),
      omitted: {
        from_line: omittedCount > 0 ? omittedFrom : 0,
        to_line: omittedCount > 0 ? omittedTo : 0,
        count: omittedCount,
      },
      total_lines: totalLines,
    };
  }
}
