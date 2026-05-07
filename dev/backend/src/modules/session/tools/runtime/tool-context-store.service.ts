import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ToolContext } from '../../entities/tool-context.entity';

@Injectable()
export class ToolContextStoreService {
  private readonly logger = new Logger(ToolContextStoreService.name);
  private readonly saveQueueByKey = new Map<string, Promise<void>>();

  constructor(
    @InjectRepository(ToolContext)
    private readonly toolContextRepository: Repository<ToolContext>,
  ) {}

  async load(sessionId: string, contextPath: string, groupName: string): Promise<object> {
    try {
      const toolContext = await this.toolContextRepository.findOne({
        where: { sessionId, contextPath, groupName },
      });

      if (toolContext?.contextData) {
        return JSON.parse(toolContext.contextData);
      }
      return {};
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`[load] Failed to load tool context: ${message}`);
      return {};
    }
  }

  async save(sessionId: string, contextPath: string, groupName: string, data: object): Promise<void> {
    const queueKey = `${sessionId}:${contextPath}:${groupName}`;
    const previous = this.saveQueueByKey.get(queueKey) ?? Promise.resolve();

    const current = previous
      .catch(() => {
        // 忽略上一次失败，避免阻塞后续写入。
      })
      .then(async () => {
        await this.saveInternal(sessionId, contextPath, groupName, data);
      })
      .finally(() => {
        if (this.saveQueueByKey.get(queueKey) === current) {
          this.saveQueueByKey.delete(queueKey);
        }
      });

    this.saveQueueByKey.set(queueKey, current);
    return current;
  }

  private async saveInternal(sessionId: string, contextPath: string, groupName: string, data: object): Promise<void> {
    try {
      const existing = await this.toolContextRepository.findOne({
        where: { sessionId, contextPath, groupName },
      });

      const latestData = this.parseContextData(existing?.contextData);
      const mergedData = this.mergeContextData(latestData, data);
      const serialized = JSON.stringify(mergedData);

      if (existing) {
        existing.contextData = serialized;
        existing.updatedAt = new Date();
        await this.toolContextRepository.save(existing);
      } else {
        const toolContext = this.toolContextRepository.create({
          sessionId,
          contextPath,
          groupName,
          contextData: serialized,
        });
        await this.toolContextRepository.save(toolContext);
      }

      this.logger.log(`[save] Saved tool context for group ${groupName} (${sessionId}:${contextPath})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`[save] Failed to save tool context: ${message}`);
      throw error;
    }
  }

  private parseContextData(raw?: string): Record<string, unknown> {
    if (!raw) {
      return {};
    }

    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }

    return {};
  }

  private mergeContextData(
    latest: Record<string, unknown>,
    incoming: object,
  ): Record<string, unknown> {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      return { ...latest };
    }

    return {
      ...latest,
      ...(incoming as Record<string, unknown>),
    };
  }
}
