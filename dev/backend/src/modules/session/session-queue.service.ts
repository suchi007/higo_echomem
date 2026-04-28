import { Injectable, Logger } from '@nestjs/common';

/**
 * 会话队列服务
 * 
 * 设计目标：
 * - 按 contextPath 分组，每个 contextPath 的请求串行处理
 * - 不同 contextPath 的请求可以并发处理
 * - 实现 Handler 管理（内存中的流式内容）
 */
@Injectable()
export class SessionQueueService {
  private readonly logger = new Logger(SessionQueueService.name);

  // 上下文锁: key = `${sessionId}:${contextPath}`
  private contextLocks = new Map<string, Promise<void>>();

  /**
   * 获取上下文锁
   * 返回 true 表示获取成功，false 表示上下文忙碌
   */
  async tryAcquireLock(sessionId: string, contextPath: string): Promise<boolean> {
    const lockKey = `${sessionId}:${contextPath}`;
    
    if (this.contextLocks.has(lockKey)) {
      return false;
    }

    // 创建锁
    let releaseLock: () => void;
    const lockPromise = new Promise<void>(resolve => {
      releaseLock = resolve;
    });

    // 存储释放函数
    (lockPromise as any).release = releaseLock!;

    this.contextLocks.set(lockKey, lockPromise);

    return true;
  }

  /**
   * 释放上下文锁
   */
  releaseLock(sessionId: string, contextPath: string): void {
    const lockKey = `${sessionId}:${contextPath}`;
    const lock = this.contextLocks.get(lockKey);

    if (lock && (lock as any).release) {
      (lock as any).release();
      this.contextLocks.delete(lockKey);
    }
  }

  /**
   * 检查上下文是否被锁定
   */
  isLocked(sessionId: string, contextPath: string): boolean {
    const lockKey = `${sessionId}:${contextPath}`;
    return this.contextLocks.has(lockKey);
  }

  /**
   * 等待上下文锁释放
   */
  async waitForLock(sessionId: string, contextPath: string): Promise<void> {
    const lockKey = `${sessionId}:${contextPath}`;
    const lock = this.contextLocks.get(lockKey);

    if (lock) {
      await lock;
    }
  }
}
