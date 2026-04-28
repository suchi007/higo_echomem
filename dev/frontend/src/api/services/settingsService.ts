import { del, get, put } from '../client'
import type { UserGlobalPromptSettings } from '../types'

export interface UpdateUserGlobalPromptRequest {
  content: string
}

export async function getUserGlobalPrompt(): Promise<UserGlobalPromptSettings> {
  return get<UserGlobalPromptSettings>('/settings/user-global-prompt')
}

export async function updateUserGlobalPrompt(
  data: UpdateUserGlobalPromptRequest
): Promise<UserGlobalPromptSettings> {
  return put<UserGlobalPromptSettings>('/settings/user-global-prompt', data)
}

export async function clearUserGlobalPrompt(): Promise<void> {
  await del('/settings/user-global-prompt')
}