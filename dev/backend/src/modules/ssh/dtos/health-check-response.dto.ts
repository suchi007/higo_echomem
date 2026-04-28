export class HealthCheckResponseDto {
  id: string;
  status: 'healthy' | 'unhealthy' | 'disconnected';
  message?: string;
}
