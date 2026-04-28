import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';

interface PromptCache {
  filePath: string;
  exists: boolean;
  mtimeMs: number;
  content: string | null;
}

@Injectable()
export class GlobalSystemPromptService implements OnModuleInit {
  private readonly logger = new Logger(GlobalSystemPromptService.name);
  private cache: PromptCache | null = null;

  async onModuleInit(): Promise<void> {
    const resolvedPath = await this.resolvePromptPath();
    this.logger.log(`Resolved global prompt path: ${resolvedPath}`);
    try {
      const stat = await fs.stat(resolvedPath);
      this.logger.log(
        `Global prompt file found: ${resolvedPath} (size=${stat.size} bytes)`,
      );
    } catch {
      this.logger.warn(`Global prompt file not found at startup: ${resolvedPath}`);
    }
  }

  async getPrompt(): Promise<string | null> {
    const filePath = this.resolvePromptPath();

    try {
      const stat = await fs.stat(filePath);
      if (
        this.cache &&
        this.cache.exists &&
        this.cache.filePath === filePath &&
        this.cache.mtimeMs === stat.mtimeMs
      ) {
        return this.cache.content;
      }

      const fileContent = await fs.readFile(filePath, 'utf8');
      const promptContent = fileContent.trim() || null;

      this.cache = {
        filePath,
        exists: true,
        mtimeMs: stat.mtimeMs,
        content: promptContent,
      };

      this.logger.debug(
        `Loaded global prompt from ${filePath}, length=${promptContent?.length || 0}`,
      );

      return promptContent;
    } catch {
      this.cache = {
        filePath,
        exists: false,
        mtimeMs: 0,
        content: null,
      };
      this.logger.debug(`Global prompt file not found or unreadable at ${filePath}, skip injection`);
      return null;
    }
  }

  async getSystemMessage(): Promise<{ role: 'system'; content: string } | null> {
    const promptContent = await this.getPrompt();
    if (!promptContent) {
      return null;
    }

    return {
      role: 'system',
      content: promptContent,
    };
  }

  private resolvePromptPath(): string {
    const envFileAbsPath = process.env.ENV_FILE_ABSPATH;
    if (envFileAbsPath) {
      return path.join(path.dirname(envFileAbsPath), 'globalprompt.md');
    }

    // Fallback only when env absolute path is not injected by runtime.
    return path.resolve(process.cwd(), 'globalprompt.md');
  }
}
