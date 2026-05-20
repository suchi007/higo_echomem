import { Client, ClientChannel, SFTPWrapper } from 'ssh2';
import { EventEmitter } from 'events';
import { ConnectionState } from '../enums/connection-state.enum';

export interface SSHConnectionConfig {
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'key';
  authValue: string;
  keepaliveInterval?: number;
  keepaliveCountMax?: number;
  connectTimeout?: number;
  readyTimeout?: number;
}

export class SSHConnection extends EventEmitter {
  private client: Client;
  private state: ConnectionState = ConnectionState.DISCONNECTED;
  private config: SSHConnectionConfig;
  private idleTimer: NodeJS.Timeout | null = null;
  private readonly idleTimeout = 15 * 60 * 1000; // 15分钟

  constructor(config: SSHConnectionConfig) {
    super();
    this.config = {
      keepaliveInterval: 30000,
      keepaliveCountMax: 3,
      connectTimeout: 30000,
      readyTimeout: 20000,
      ...config,
    };
    this.client = new Client();
    this.setupEventHandlers();
  }

  private setupEventHandlers() {
    this.client.on('ready', () => {
      this.state = ConnectionState.CONNECTED;
      this.emit('ready');
    });

    this.client.on('close', () => {
      this.state = ConnectionState.DISCONNECTED;
      this.clearIdleTimer();
      this.emit('close');
    });

    this.client.on('error', (err) => {
      this.state = ConnectionState.DISCONNECTED;
      this.clearIdleTimer();
      this.emit('error', err);
    });

    this.client.on('end', () => {
      this.emit('end');
    });
  }

  async connect(): Promise<void> {
    if (this.state === ConnectionState.CONNECTING || this.state === ConnectionState.CONNECTED) {
      return;
    }

    this.state = ConnectionState.CONNECTING;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.state = ConnectionState.DISCONNECTED;
        reject(new Error('Connection timeout'));
      }, this.config.connectTimeout);

      this.client.once('ready', () => {
        clearTimeout(timeout);
        resolve();
      });

      this.client.once('error', (err) => {
        clearTimeout(timeout);
        this.state = ConnectionState.DISCONNECTED;
        reject(err);
      });

      const connectConfig: any = {
        host: this.config.host,
        port: this.config.port,
        username: this.config.username,
        keepaliveInterval: this.config.keepaliveInterval,
        keepaliveCountMax: this.config.keepaliveCountMax,
        readyTimeout: this.config.readyTimeout,
      };

      if (this.config.authType === 'password') {
        connectConfig.password = this.config.authValue;
      } else {
        connectConfig.privateKey = this.config.authValue;
      }

      try {
        this.client.connect(connectConfig);
      } catch (err) {
        clearTimeout(timeout);
        this.state = ConnectionState.DISCONNECTED;
        reject(err);
      }
    });
  }

  async exec(
    command: string,
    timeout: number = 30000,
  ): Promise<{ stdout: string; stderr: string; code: number }> {
    if (this.state !== ConnectionState.CONNECTED) {
      await this.connect();
    }

    this.resetIdleTimer();

    return new Promise((resolve, reject) => {
      let timeoutId: NodeJS.Timeout | null = null;
      let streamRef: ClientChannel | null = null;

      this.client.exec(command, (err, stream: ClientChannel) => {
        if (err) {
          reject(err);
          return;
        }

        streamRef = stream;
        let stdout = '';
        let stderr = '';
        let isCompleted = false;

        // 设置超时
        timeoutId = setTimeout(() => {
          if (!isCompleted) {
            isCompleted = true;
            // 中断执行 - 先发送 SIGTERM，然后关闭 stream
            if (streamRef) {
              try {
                streamRef.signal('TERM');
              } catch {
                // 忽略信号发送错误
              }
              // 给进程 1 秒时间清理，然后强制关闭
              setTimeout(() => {
                try {
                  streamRef?.close();
                } catch {
                  // 忽略关闭错误
                }
              }, 1000);
            }
            reject(new Error(`Command execution timeout after ${timeout}ms`));
          }
        }, timeout);

        stream.on('close', (code: number) => {
          if (isCompleted) return;
          isCompleted = true;
          if (timeoutId) clearTimeout(timeoutId);
          resolve({ stdout, stderr, code });
        });

        stream.on('data', (data: Buffer) => {
          stdout += data.toString();
        });

        stream.stderr.on('data', (data: Buffer) => {
          stderr += data.toString();
        });

        stream.on('error', (err: Error) => {
          if (isCompleted) return;
          isCompleted = true;
          if (timeoutId) clearTimeout(timeoutId);
          reject(err);
        });
      });
    });
  }

  /**
   * 执行命令（支持流式输出）
   * @param command - 要执行的命令
   * @param onOutput - 流式输出回调，用于实时推送 stdout/stderr
   * @param timeout - 超时时间（毫秒）
   * @param signal - 取消信号，用于中止命令执行
   * @param pty - 是否启用 PTY 模式，用于交互式命令
   */
  async execStream(
    command: string,
    onOutput: (output: string) => void,
    timeout: number = 30000,
    signal?: AbortSignal,
    pty?: boolean | { term?: string; cols?: number; rows?: number },
  ): Promise<{ stdout: string; stderr: string; code: number }> {
    if (this.state !== ConnectionState.CONNECTED) {
      await this.connect();
    }

    this.resetIdleTimer();

    return new Promise((resolve, reject) => {
      let timeoutId: NodeJS.Timeout | null = null;
      let streamRef: ClientChannel | null = null;
      let abortHandler: (() => void) | null = null;

      // 构建 exec 选项
      const execOptions: any = {};
      if (pty) {
        if (typeof pty === 'boolean') {
          execOptions.pty = true;
        } else {
          execOptions.pty = {
            term: pty.term || 'xterm-256color',
            cols: pty.cols || 80,
            rows: pty.rows || 24,
          };
        }
      }

      this.client.exec(command, execOptions, (err, stream: ClientChannel) => {
        if (err) {
          reject(err);
          return;
        }

        streamRef = stream;
        let stdout = '';
        let stderr = '';
        let isCompleted = false;

        // 设置超时
        timeoutId = setTimeout(() => {
          if (!isCompleted) {
            isCompleted = true;
            // 中断执行
            if (streamRef) {
              try {
                streamRef.signal('TERM');
              } catch {
                // 忽略信号发送错误
              }
              setTimeout(() => {
                try {
                  streamRef?.close();
                } catch {
                  // 忽略关闭错误
                }
              }, 1000);
            }
            reject(new Error(`Command execution timeout after ${timeout}ms`));
          }
        }, timeout);

        // 监听取消信号
        if (signal) {
          abortHandler = () => {
            if (!isCompleted && streamRef) {
              isCompleted = true;
              if (timeoutId) clearTimeout(timeoutId);
              
              // 发送 TERM 信号优雅退出
              try {
                streamRef.signal('TERM');
              } catch {
                // 忽略信号发送错误
              }
              
              // 1秒后发送 KILL 强制终止
              setTimeout(() => {
                try {
                  streamRef?.signal('KILL');
                } catch {
                  // 忽略信号发送错误
                }
                // 再等待 500ms 后关闭 stream
                setTimeout(() => {
                  try {
                    streamRef?.close();
                  } catch {
                    // 忽略关闭错误
                  }
                }, 500);
              }, 1000);
              
              reject(new Error('Command execution aborted by user'));
            }
          };
          
          if (signal.aborted) {
            abortHandler();
          } else {
            signal.addEventListener('abort', abortHandler);
          }
        }

        stream.on('close', (code: number) => {
          if (isCompleted) return;
          isCompleted = true;
          if (timeoutId) clearTimeout(timeoutId);
          // 清理取消信号监听器
          if (signal && abortHandler) {
            signal.removeEventListener('abort', abortHandler);
          }
          resolve({ stdout, stderr, code });
        });

        stream.on('data', (data: Buffer) => {
          const text = data.toString();
          stdout += text;
          // 实时推送输出
          onOutput(text);
        });

        stream.stderr.on('data', (data: Buffer) => {
          const text = data.toString();
          stderr += text;
          // 实时推送错误输出（带标记）
          onOutput(`[STDERR] ${text}`);
        });

        stream.on('error', (err: Error) => {
          if (isCompleted) return;
          isCompleted = true;
          if (timeoutId) clearTimeout(timeoutId);
          // 清理取消信号监听器
          if (signal && abortHandler) {
            signal.removeEventListener('abort', abortHandler);
          }
          reject(err);
        });
      });
    });
  }

  /**
   * 执行交互式命令（支持动态输入）
   * @param command - 要执行的命令
   * @param onOutput - 流式输出回调
   * @param signal - 取消信号
   * @returns 包含 write 方法的对象，用于向命令发送输入
   */
  async execInteractive(
    command: string,
    onOutput: (output: string) => void,
    timeout: number = 30000,
    signal?: AbortSignal,
  ): Promise<{
    write: (input: string) => void;
    resize: (cols: number, rows: number) => void;
    close: () => void;
    waitForCompletion: () => Promise<{ stdout: string; stderr: string; code: number }>;
  }> {
    if (this.state !== ConnectionState.CONNECTED) {
      await this.connect();
    }

    this.resetIdleTimer();

    return new Promise((resolve, reject) => {
      let streamRef: ClientChannel | null = null;
      let abortHandler: (() => void) | null = null;
      let timeoutId: NodeJS.Timeout | null = null;
      let exitGraceTimeoutId: NodeJS.Timeout | null = null;
      let stdout = '';
      let stderr = '';
      let isCompleted = false;
      let exitCode = 0;
      let hasExitCode = false;
      let completionResult: { stdout: string; stderr: string; code: number } | null = null;
      let completionError: Error | null = null;
      let completionResolve: ((value: { stdout: string; stderr: string; code: number }) => void) | null = null;
      let completionReject: ((err: Error) => void) | null = null;

      const execOptions = { pty: true };

      this.client.exec(command, execOptions, (err, stream: ClientChannel) => {
        if (err) {
          reject(err);
          return;
        }

        streamRef = stream;

        const finalizeWithError = (err: Error) => {
          if (isCompleted) return;
          isCompleted = true;
          completionError = err;
          if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          if (exitGraceTimeoutId) {
            clearTimeout(exitGraceTimeoutId);
            exitGraceTimeoutId = null;
          }
          if (signal && abortHandler) {
            signal.removeEventListener('abort', abortHandler);
          }
          if (completionReject) {
            completionReject(err);
          }
        };

        const finalizeWithResult = (result: { stdout: string; stderr: string; code: number }) => {
          if (isCompleted) return;
          isCompleted = true;
          completionResult = result;
          if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          if (exitGraceTimeoutId) {
            clearTimeout(exitGraceTimeoutId);
            exitGraceTimeoutId = null;
          }
          if (signal && abortHandler) {
            signal.removeEventListener('abort', abortHandler);
          }
          if (completionResolve) {
            completionResolve(result);
          }
        };

        const scheduleFinalizeAfterExit = () => {
          if (isCompleted || exitGraceTimeoutId) {
            return;
          }

          // 对于 PTY 会话，部分服务端会先发 exit/end/eof，close 可能延后甚至不来。
          // 远端进程退出后给一个极短缓冲窗口，让尾部输出先冲刷，再结束本地等待。
          exitGraceTimeoutId = setTimeout(() => {
            exitGraceTimeoutId = null;
            finalizeWithResult({
              stdout,
              stderr,
              code: hasExitCode ? exitCode : 0,
            });
          }, 50);
        };

        timeoutId = setTimeout(() => {
          if (!streamRef || isCompleted) {
            return;
          }

          finalizeWithError(new Error(`Command execution timeout after ${timeout}ms`));
          try {
            streamRef.signal('TERM');
          } catch {
            // 忽略信号发送错误
          }
          setTimeout(() => {
            try {
              streamRef?.signal('KILL');
            } catch {
              // 忽略信号发送错误
            }
            setTimeout(() => {
              try {
                streamRef?.close();
              } catch {
                // 忽略关闭错误
              }
            }, 500);
          }, 1000);
        }, timeout);

        // 监听取消信号
        if (signal) {
          abortHandler = () => {
            if (!isCompleted && streamRef) {
              finalizeWithError(new Error('Command execution aborted by user'));
              try {
                streamRef.signal('TERM');
              } catch {
                // 忽略信号发送错误
              }
              setTimeout(() => {
                try {
                  streamRef?.signal('KILL');
                } catch {}
                setTimeout(() => {
                  try {
                    streamRef?.close();
                  } catch {}
                }, 500);
              }, 1000);
            }
          };

          if (signal.aborted) {
            abortHandler();
          } else {
            signal.addEventListener('abort', abortHandler);
          }
        }

        stream.on('close', (code: number) => {
          exitCode = typeof code === 'number' ? code : exitCode;
          hasExitCode = typeof code === 'number' ? true : hasExitCode;
          finalizeWithResult({ stdout, stderr, code });
        });

        stream.on('exit', (code?: number) => {
          if (typeof code === 'number') {
            exitCode = code;
            hasExitCode = true;
          }
          scheduleFinalizeAfterExit();
        });

        stream.on('end', () => {
          scheduleFinalizeAfterExit();
        });

        stream.on('eof', () => {
          scheduleFinalizeAfterExit();
        });

        stream.on('data', (data: Buffer) => {
          const text = data.toString();
          stdout += text;
          onOutput(text);
        });

        stream.stderr.on('data', (data: Buffer) => {
          const text = data.toString();
          stderr += text;
          onOutput(`[STDERR] ${text}`);
        });

        stream.on('error', (err: Error) => {
          finalizeWithError(err);
        });

        // 返回交互接口
        resolve({
          write: (input: string) => {
            if (streamRef && !isCompleted) {
              console.log(`[SSH_CONNECTION] Writing to stdin: "${input.replace(/\n/g, '\\n')}" (length=${input.length})`);
              streamRef.write(input);
            } else {
              console.log(`[SSH_CONNECTION] Cannot write: streamRef=${!!streamRef}, isCompleted=${isCompleted}`);
            }
          },
          resize: (cols: number, rows: number) => {
            if (!streamRef || isCompleted) {
              return;
            }
            try {
              // ssh2 setWindow uses rows first, then cols.
              streamRef.setWindow(rows, cols, 0, 0);
            } catch (error) {
              console.log(
                `[SSH_CONNECTION] Failed to resize PTY: cols=${cols}, rows=${rows}, error=${
                  (error as Error)?.message || String(error)
                }`,
              );
            }
          },
          close: () => {
            if (streamRef && !isCompleted) {
              finalizeWithError(new Error('Command execution aborted by user'));
              try {
                streamRef.close();
              } catch {
                // 忽略关闭错误
              }
            }
          },
          waitForCompletion: () => {
            return new Promise((res, rej) => {
              if (completionError) {
                rej(completionError);
                return;
              }
              if (completionResult) {
                res(completionResult);
                return;
              }
              completionResolve = res;
              completionReject = rej;
            });
          },
        });
      });
    });
  }

  async healthCheck(): Promise<boolean> {
    if (this.state !== ConnectionState.CONNECTED && this.state !== ConnectionState.IDLE) {
      return false;
    }

    try {
      const result = await this.exec('echo higo_health_check');
      return result.code === 0;
    } catch {
      return false;
    }
  }

  async getSftp(): Promise<SFTPWrapper> {
    if (this.state !== ConnectionState.CONNECTED) {
      await this.connect();
    }

    this.resetIdleTimer();

    return new Promise((resolve, reject) => {
      this.client.sftp((err, sftp) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(sftp);
      });
    });
  }

  getState(): ConnectionState {
    return this.state;
  }

  isConnected(): boolean {
    return this.state === ConnectionState.CONNECTED || this.state === ConnectionState.IDLE;
  }

  startIdleTimer(onIdle: () => void) {
    this.clearIdleTimer();
    this.state = ConnectionState.IDLE;
    this.idleTimer = setTimeout(() => {
      onIdle();
    }, this.idleTimeout);
  }

  resetIdleTimer() {
    this.clearIdleTimer();
  }

  clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  async disconnect(): Promise<void> {
    this.clearIdleTimer();
    return new Promise((resolve) => {
      if (this.state === ConnectionState.DISCONNECTED) {
        resolve();
        return;
      }

      this.client.once('close', () => {
        resolve();
      });

      this.client.end();
    });
  }

  getClient(): Client {
    return this.client;
  }

  getConfig(): SSHConnectionConfig {
    return this.config;
  }
}
