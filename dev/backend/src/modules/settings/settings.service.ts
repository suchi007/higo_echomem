import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';

export interface UserGlobalPromptSettingsResponse {
  content: string;
  isConfigured: boolean;
  updatedAt?: string;
}

@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  async getUserGlobalPrompt(userId: string): Promise<UserGlobalPromptSettingsResponse> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    const content = user?.globalPromptText?.trim() || '';

    return {
      content,
      isConfigured: content.length > 0,
      updatedAt: user?.globalPromptUpdatedAt?.toISOString(),
    };
  }

  async updateUserGlobalPrompt(userId: string, content: string): Promise<UserGlobalPromptSettingsResponse> {
    const normalizedContent = content.trim();
    const now = new Date();

    await this.userRepository.update(userId, {
      globalPromptText: normalizedContent || null,
      globalPromptUpdatedAt: normalizedContent ? now : null,
    });

    return {
      content: normalizedContent,
      isConfigured: normalizedContent.length > 0,
      updatedAt: normalizedContent ? now.toISOString() : undefined,
    };
  }

  async clearUserGlobalPrompt(userId: string): Promise<{ cleared: true }> {
    await this.userRepository.update(userId, {
      globalPromptText: null,
      globalPromptUpdatedAt: null,
    });

    return { cleared: true };
  }

  async getUserGlobalPromptText(userId: string): Promise<string | null> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    const content = user?.globalPromptText?.trim();
    return content ? content : null;
  }
}