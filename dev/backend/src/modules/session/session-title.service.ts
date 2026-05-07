import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiService } from '../ai/ai.service';
import { Session } from './entities/session.entity';

interface TitleHandlerState {
  buffer: { chunkIndex: number };
  generatedTitle?: string;
  subscribers: Set<(chunk: any) => void>;
  chunkHistory: any[];
}

interface TitleHolder {
  generatedTitle?: string;
}

@Injectable()
export class SessionTitleService {
  private readonly logger = new Logger(SessionTitleService.name);
  private readonly maxChunkHistorySize = 3000;

  constructor(
    private readonly aiService: AiService,
    @InjectRepository(Session)
    private readonly sessionRepository: Repository<Session>,
  ) {}

  maybeStartInitialTitleGeneration(
    sessionId: string,
    seq: number,
    contextPath: string,
    userContent: string,
    handler: TitleHandlerState,
  ): Promise<void> | undefined {
    if (contextPath !== '/' || seq !== 1) {
      return undefined;
    }

    return this.generateTitle(userContent)
      .then((title) => {
        if (!title) {
          return;
        }

        this.logger.log(`Generated title for session ${sessionId} at chunkIndex ${handler.buffer.chunkIndex}: ${title}`);
        handler.generatedTitle = title;

        const titleEvent = {
          chunkIndex: handler.buffer.chunkIndex,
          eventType: 'title',
          data: { title },
        };
        handler.subscribers.forEach((cb) => cb(titleEvent));
        handler.chunkHistory.push(titleEvent);
        if (handler.chunkHistory.length > this.maxChunkHistorySize) {
          handler.chunkHistory.splice(0, handler.chunkHistory.length - this.maxChunkHistorySize);
        }
        handler.buffer.chunkIndex++;

        return this.saveTitleToSession(sessionId, title);
      })
      .catch((error) => {
        this.logger.error(`Failed to generate title: ${error.message}`);
      });
  }

  async getGeneratedTitle(
    sessionId: string,
    seq: number,
    handlers: Map<string, { generatedTitle?: string }>,
  ): Promise<string | undefined> {
    const handlerKey = `${sessionId}:/:${seq}`;
    const handler = handlers.get(handlerKey);
    if (handler?.generatedTitle) {
      return handler.generatedTitle;
    }

    const session = await this.sessionRepository.findOne({
      where: { id: sessionId },
    });
    if (session && session.title !== '新会话') {
      return session.title;
    }
    return undefined;
  }

  async updateTitleFromContextTarget(
    sessionId: string,
    contextPath: string,
    target: string,
    holder?: TitleHolder,
  ): Promise<string | undefined> {
    if (contextPath !== '/') {
      return undefined;
    }

    const normalizedTarget = typeof target === 'string' ? target.trim() : '';
    if (!normalizedTarget) {
      return undefined;
    }

    const generated = await this.generateTitle(normalizedTarget);
    const nextTitle = generated?.trim();
    if (!nextTitle || nextTitle === '新会话') {
      return undefined;
    }

    const session = await this.sessionRepository.findOne({
      where: { id: sessionId },
      select: ['id', 'title'],
    });
    if (!session) {
      return undefined;
    }

    if (session.title === nextTitle) {
      if (holder) {
        holder.generatedTitle = nextTitle;
      }
      return undefined;
    }

    await this.saveTitleToSession(sessionId, nextTitle);
    if (holder) {
      holder.generatedTitle = nextTitle;
    }
    return nextTitle;
  }

  private async generateTitle(userContent: string): Promise<string> {
    return this.aiService.generateTitle(userContent);
  }

  private async saveTitleToSession(sessionId: string, title: string): Promise<void> {
    try {
      await this.sessionRepository.update(sessionId, { title });
      this.logger.log(`Saved title to session ${sessionId}: ${title}`);
    } catch (error) {
      this.logger.error(`Failed to save title to session: ${error.message}`);
    }
  }
}
