import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ToolContext } from '../../entities/tool-context.entity';

@Injectable()
export class ToolContextStoreService {
  private readonly logger = new Logger(ToolContextStoreService.name);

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
    try {
      const existing = await this.toolContextRepository.findOne({
        where: { sessionId, contextPath, groupName },
      });

      if (existing) {
        existing.contextData = JSON.stringify(data);
        existing.updatedAt = new Date();
        await this.toolContextRepository.save(existing);
      } else {
        const toolContext = this.toolContextRepository.create({
          sessionId,
          contextPath,
          groupName,
          contextData: JSON.stringify(data),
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
}
