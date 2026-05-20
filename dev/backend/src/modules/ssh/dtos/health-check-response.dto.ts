export class HealthCheckResponseDto {
  id: string;
  status: 'healthy' | 'unhealthy' | 'disconnected' | 'reconnecting' | 'dead' | 'fault';
  message?: string;
}
