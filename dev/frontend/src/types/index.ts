export interface Session {
  id: string;
  title: string;
  timestamp: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
}

export type FeatureTab = 'session' | 'sandbox' | 'global-config' | 'promotion';
export type RightPanelTab = 'user' | 'focus' | 'context' | 'objects' | 'config' | 'graph';

// 消息相关类型
export * from './message';
