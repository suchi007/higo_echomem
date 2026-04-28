# SSH 环境连接池设计

## 设计目标

| 目标 | 说明 |
|------|------|
| **按需连接** | 空闲时零连接，需要时临时建立 |
| **单连接限制** | 每个 SSH 环境最多维持 1 个连接 |
| **空闲释放** | 15 分钟无操作自动断开连接 |

---

## 连接状态流转

```mermaid
stateDiagram-v2
    [*] --> disconnected: 初始状态
    
    disconnected --> connecting: 需要执行操作
    connecting --> connected: 连接成功
    connecting --> disconnected: 连接失败
    
    connected --> connected: 操作完成<br/>有待处理操作
    connected --> idle: 操作完成<br/>无待处理操作
    
    idle --> connected: 新操作到达
    idle --> disconnected: 空闲15分钟
    
    connected --> disconnected: 网络断开/异常
```

---

## 核心机制

### 1. 获取连接

```
getConnection(sshEnvId)
    ├─ 检查该环境是否有现有连接
    │   ├─ 有且状态正常 → 重置空闲计时，返回连接
    │   └─ 无或已断开  → 创建新连接
    │       ├─ 检查是否正在连接中（防并发）
    │       │   ├─ 是 → 等待连接完成
    │       │   └─ 否 → 发起新连接
    │       └─ 配置 keepalive 保持 TCP 存活
    │           keepaliveInterval: 30000ms
    │           keepaliveCountMax: 3
    └─ 返回 Client 实例
```

### 2. 释放连接

```
releaseConnection(sshEnvId, options)
    ├─ 检查是否有待处理的操作
    │   ├─ 有 → 保持连接，不做处理
    │   └─ 无 → 启动空闲计时器 (15分钟)
    │       └─ 超时后执行 disconnect()
    │           ├─ 关闭 SSH 连接
    │           ├─ 清理连接池记录
    │           └─ 清除计时器
    └─ 完成
```

### 3. 健康检查（延迟探活）

**触发时机**: 仅在外部调用 health 接口时执行

**探活方式**:
```
healthCheck(sshEnvId)
    ├─ 检查连接是否存在
    │   └─ 不存在 → 返回 "disconnected"
    ├─ 应用层探活: exec('true')
    │   ├─ 成功   → 返回 "healthy"
    │   └─ 失败   → 标记断开，返回 "unhealthy"
    └─ 完成
```

**为何不在空闲时定期探活**:
- 避免不必要的资源消耗
- SSH 连接由 ssh2 keepalive 保持 TCP 层存活
- 应用层探活仅在需要确认可用性时执行

---

## 使用方式

### Service 层调用示例

```typescript
class SshEnvService {
  async executeCommand(envId: string, command: string) {
    // 1. 获取连接（自动处理连接/复用）
    const conn = await this.connMgr.getConnection(envId);
    
    try {
      // 2. 执行操作
      const result = await conn.exec(command);
      return result;
    } finally {
      // 3. 释放连接（触发空闲计时）
      await this.connMgr.releaseConnection(envId);
    }
  }

  async checkHealth(envId: string) {
    // 显式触发健康检查
    return await this.connMgr.healthCheck(envId);
  }
}
```

### 并发处理

同一环境的并发请求排队等待单连接：

```
请求A ──┐
        ├─→ [连接池: env-1] ──→ 获取连接 ──→ 执行 ──→ 释放 ──→ 下一个
请求B ──┘         ↑                                      │
                  └──────────────────────────────────────┘
                  
连接池内部维护队列，保证同一环境只有一个连接在使用
```

---

## 配置参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `idleTimeout` | 15分钟 (900000ms) | 空闲超时释放时间 |
| `keepaliveInterval` | 30秒 (30000ms) | TCP keepalive 发送间隔 |
| `keepaliveCountMax` | 3 | 允许的最大未响应 keepalive 次数 |
| `connectTimeout` | 30秒 (30000ms) | 连接超时时间 |
| `readyTimeout` | 20秒 (20000ms) | SSH ready 状态等待超时 |

---

## 异常处理

| 场景 | 处理策略 |
|------|----------|
| 连接失败 | 抛出错误，由调用方处理重试 |
| 执行超时 | 中断当前操作，标记连接需重建 |
| 网络断开 | ssh2 自动触发 close 事件，清理连接池 |
| 并发连接冲突 | 排队等待，复用正在建立的连接 |

---

## 数据库关联

连接池管理的 SSH 环境配置来源于 `ssh_environments` 表：

| 字段 | 说明 |
|------|------|
| `id` | 环境唯一标识（连接池 key）|
| `host` | SSH 服务器地址 |
| `port` | SSH 端口（默认 22）|
| `username` | 登录用户名 |
| `auth_type` | 认证方式: password/key |
| `auth_data` | 密码或私钥（加密存储）|

连接池仅缓存连接实例，不缓存配置信息。每次重连时从数据库读取最新配置。
