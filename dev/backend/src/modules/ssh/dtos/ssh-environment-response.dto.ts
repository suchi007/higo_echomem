import { AuthType } from '../enums/auth-type.enum';

export class SshEnvironmentResponseDto {
  id: string;
  name: string;
  networkEnvironmentId?: string | null;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  sourceType: 'manual' | 'auto_provisioned';
  isDefault: boolean;
  provisionStatus: 'pending' | 'ready' | 'failed';
  provisionError?: string | null;
  remoteHomeDirectory?: string | null;
  status: 'healthy' | 'disconnected' | 'reconnecting' | 'dead' | 'fault';
  lastConnectSuccessAt?: Date | null;
  lastActiveAt?: Date | null;
  lastCheckAt?: Date | null;
  reconnectState?: 'idle' | 'reconnecting' | 'dead';
  reconnectStartedAt?: Date | null;
  reconnectingDurationSeconds?: number;
  reconnectFailureCount?: number;
  reconnectNextAttemptAt?: Date | null;
  reconnectLastError?: string | null;
  createdAt: Date;
  updatedAt: Date;
}
