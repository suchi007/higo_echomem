# 数据库改造方案

## 一、现状分析

### 1.1 当前 Section 表结构

```sql
CREATE TABLE sections (
  parent_seq INT NOT NULL,
  sub_seq INT NOT NULL,
  session_id VARCHAR(36) NOT NULL,
  context_path VARCHAR(255) NOT NULL,
  completed BOOLEAN DEFAULT FALSE,
  last_chunk_index INT DEFAULT 0,
  type VARCHAR(20) DEFAULT 'content',
  reasoning TEXT,
  content TEXT,
  toolname VARCHAR(100),
  toolargs TEXT,                    -- 已经是 TEXT 类型（JSON 字符串）✅
  toolrsp TEXT,                     -- 已经是 TEXT 类型（JSON 字符串）✅
  error TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (parent_seq, sub_seq, session_id),
  INDEX idx_sections_session_id (session_id),
  INDEX idx_sections_context_path (context_path),
  INDEX idx_sections_parent_seq (session_id, parent_seq)
);
```

### 1.2 字段类型检查

| 字段 | API 要求 | 当前类型 | 是否需要改造 |
|------|----------|----------|--------------|
| `toolargs` | `string` (JSON) | `TEXT` | ✅ 已符合 |
| `toolrsp` | `string` (JSON) | `TEXT` | ✅ 已符合 |
| `tool_execution_state` | `VARCHAR(20)` | **不存在** | ❌ 需要新增 |

**结论：** 只需要新增 `tool_execution_state` 字段，现有字段无需改动。

---

## 二、数据库迁移脚本

### 2.1 新增迁移文件

**文件路径：** `dev/service/backend/src/database/migrations/1740000000000-AddSectionToolExecutionState.ts`

```typescript
import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSectionToolExecutionState1740000000000 implements MigrationInterface {
  name = 'AddSectionToolExecutionState1740000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. 添加 tool_execution_state 字段到 sections 表
    const hasToolExecutionStateColumn = await queryRunner.hasColumn('sections', 'tool_execution_state');
    if (!hasToolExecutionStateColumn) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN tool_execution_state VARCHAR(20) NULL
        COMMENT '工具执行状态：wait/running/error/completed'
      `);
      console.log('Added tool_execution_state column to sections table');
    }

    // 2. （可选）添加索引优化查询性能
    // 如果需要按状态查询工具执行情况，可以添加索引
    // 例如：查询所有等待执行的工具
    const indexExists = await queryRunner.hasIndex('sections', 'IDX_SECTIONS_TOOL_EXEC_STATE');
    if (!indexExists) {
      await queryRunner.query(`
        CREATE INDEX IDX_SECTIONS_TOOL_EXEC_STATE 
        ON sections (tool_execution_state)
        WHERE tool_execution_state IS NOT NULL
      `);
      console.log('Created index on tool_execution_state');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 1. 删除索引
    const indexExists = await queryRunner.hasIndex('sections', 'IDX_SECTIONS_TOOL_EXEC_STATE');
    if (indexExists) {
      await queryRunner.query(`DROP INDEX IDX_SECTIONS_TOOL_EXEC_STATE ON sections`);
    }

    // 2. 删除字段
    const hasToolExecutionStateColumn = await queryRunner.hasColumn('sections', 'tool_execution_state');
    if (hasToolExecutionStateColumn) {
      await queryRunner.query(`ALTER TABLE sections DROP COLUMN tool_execution_state`);
    }
  }
}
```

### 2.2 迁移脚本说明

**向上迁移（up）：**
1. 添加 `tool_execution_state` 字段（VARCHAR(20)，可空）
2. 可选：添加索引优化按状态查询的性能
3. 添加字段注释说明枚举值

**向下迁移（down）：**
1. 删除索引
2. 删除字段

---

## 三、Section Entity 更新

### 3.1 更新 Entity 定义

**文件：** `dev/service/backend/src/modules/session/entities/section.entity.ts`

```typescript
import {
  Entity,
  Column,
  ManyToOne,
  JoinColumn,
  PrimaryColumn,
  Index,
} from 'typeorm';
import { Session } from './session.entity';
import { Message } from './message.entity';

@Entity('sections')
@Index('idx_sections_session_id', ['sessionId'])
@Index('idx_sections_context_path', ['contextPath'])
@Index('idx_sections_parent_seq', ['sessionId', 'parentSeq'])
@Index('idx_sections_tool_execution_state', ['toolExecutionState'])  // 新增索引
export class Section {
  // ... 现有字段 ...

  @Column({ name: 'toolname', type: 'varchar', length: 100, nullable: true })
  toolname: string;

  @Column({ type: 'text', nullable: true })
  toolargs: string;  // ✅ 已经是字符串类型

  @Column({ type: 'text', nullable: true })
  toolrsp: string;   // ✅ 已经是字符串类型

  // 新增字段
  @Column({ 
    name: 'tool_execution_state', 
    type: 'varchar', 
    length: 20, 
    nullable: true,
    comment: '工具执行状态：wait/running/error/completed'
  })
  toolExecutionState: 'wait' | 'running' | 'error' | 'completed';

  @Column({ type: 'text', nullable: true })
  error: string;

  // ... 时间戳字段 ...
}
```

---

## 四、数据兼容性处理

### 4.1 现有数据处理

**问题：** 迁移后，现有记录的 `tool_execution_state` 为 `NULL`，需要处理吗？

**分析：**
- 现有 tool section 已经是完整状态（completed=true）
- 新字段仅用于流式过程中的状态追踪
- 已完成的 tool section 不需要此字段

**方案：** 保持 `NULL` 即可，无需数据迁移

```sql
-- 可选：如果需要，可以更新已有 tool 类型 section 的状态
-- UPDATE sections 
-- SET tool_execution_state = 'completed' 
-- WHERE type = 'tool' AND completed = TRUE;
```

### 4.2 代码层兼容性

在读取 Section 时，需要处理 `tool_execution_state` 为 `NULL` 的情况：

```typescript
// 安全访问工具执行状态
const executionState = section.toolExecutionState ?? (
  section.completed ? 'completed' : 'wait'
);
```

---

## 五、MessageService 更新

### 5.1 创建 Section 时支持新字段

**文件：** `dev/service/backend/src/modules/session/message.service.ts`

```typescript
/**
 * 创建 Section
 */
async createSection(
  sessionId: string,
  seq: number,
  contextPath: string,
  data: {
    type: 'reasoning' | 'content' | 'tool';
    reasoning?: string;
    content?: string;
    toolname?: string;
    toolargs?: string;
    toolrsp?: string;
    toolExecutionState?: 'wait' | 'running' | 'error' | 'completed';
    completed?: boolean;
    lastChunkIndex?: number;
  }
): Promise<Section> {
  const section = this.sectionRepository.create({
    sessionId,
    parentSeq: seq,
    subSeq: await this.getNextSubSeq(sessionId, seq),
    contextPath,
    ...data,
  });

  return this.sectionRepository.save(section);
}
```

### 5.2 更新 Section 方法

```typescript
/**
 * 更新 Section 的工具执行状态
 */
async updateSectionToolExecutionState(
  sessionId: string,
  seq: number,
  subSeq: number,
  toolExecutionState: 'wait' | 'running' | 'error' | 'completed',
  lastChunkIndex?: number,
): Promise<void> {
  const updateData: any = { toolExecutionState };
  if (lastChunkIndex !== undefined) {
    updateData.lastChunkIndex = lastChunkIndex;
  }

  await this.sectionRepository.update(
    { sessionId, parentSeq: seq, subSeq },
    updateData
  );
}

/**
 * 更新 Section 内容（支持 toolargs/toolrsp）
 */
async updateSectionContent(
  sessionId: string,
  seq: number,
  subSeq: number,
  data: {
    reasoning?: string;
    content?: string;
    toolargs?: string;
    toolrsp?: string;
    toolExecutionState?: 'wait' | 'running' | 'error' | 'completed';
    lastChunkIndex?: number;
  }
): Promise<void> {
  await this.sectionRepository.update(
    { sessionId, parentSeq: seq, subSeq },
    {
      ...data,
      lastChunkIndex: data.lastChunkIndex ?? await this.getCurrentChunkIndex(sessionId, seq, subSeq),
    }
  );
}
```

---

## 六、执行迁移

### 6.1 生成迁移文件（如果使用 TypeORM CLI）

```bash
cd /root/buddy/higo2/dev/service/backend

# 如果使用 CLI 自动生成（可选）
npx typeorm migration:generate -d dist/data-source.js AddSectionToolExecutionState

# 或者手动创建（推荐，更可控）
# 将上述代码保存为：
# src/database/migrations/1740000000000-AddSectionToolExecutionState.ts
```

### 6.2 编译 TypeScript

```bash
npm run build
```

### 6.3 执行迁移

```bash
# 执行所有待运行的迁移
npx typeorm migration:run -d dist/data-source.js

# 或者指定迁移
npx typeorm migration:run -d dist/data-source.js --name AddSectionToolExecutionState1740000000000
```

### 6.4 验证迁移结果

```sql
-- 检查字段是否添加成功
DESCRIBE sections;

-- 检查索引
SHOW INDEX FROM sections WHERE Key_name = 'IDX_SECTIONS_TOOL_EXEC_STATE';

-- 测试插入数据
INSERT INTO sections (parent_seq, sub_seq, session_id, context_path, type, toolname, toolargs, tool_execution_state, completed)
VALUES (1, 1, 'test-session', '/', 'tool', 'get_weather', '{"city":"北京"}', 'wait', FALSE);
```

### 6.5 回滚（如果需要）

```bash
# 回滚最后一次迁移
npx typeorm migration:revert -d dist/data-source.js
```

---

## 七、测试验证

### 7.1 单元测试

```typescript
// src/modules/session/message.service.spec.ts
describe('MessageService - Tool Execution State', () => {
  it('should create section with tool_execution_state', async () => {
    const section = await messageService.createSection(
      'session-123',
      1,
      '/',
      {
        type: 'tool',
        toolname: 'get_weather',
        toolargs: '{"city":"北京"}',
        toolExecutionState: 'wait',
        completed: false,
      }
    );

    expect(section.toolExecutionState).toBe('wait');
  });

  it('should update tool_execution_state', async () => {
    await messageService.updateSectionToolExecutionState(
      'session-123',
      1,
      1,
      'running'
    );

    const section = await messageService.getSection('session-123', 1, 1);
    expect(section.toolExecutionState).toBe('running');
  });
});
```

### 7.2 集成测试

```typescript
// test/streaming-api.e2e-spec.ts
describe('Streaming API - Tool Execution State', () => {
  it('should emit tool execution state events', (done) => {
    const events: any[] = [];
    
    // 订阅 SSE 流
    eventSource.addEventListener('create', (e) => events.push({type: 'create', data: JSON.parse(e.data)}));
    eventSource.addEventListener('append', (e) => events.push({type: 'append', data: JSON.parse(e.data)}));
    eventSource.addEventListener('update', (e) => events.push({type: 'update', data: JSON.parse(e.data)}));
    
    // 发送消息触发工具调用
    sendMessage('查询北京天气');
    
    setTimeout(() => {
      // 验证事件顺序
      expect(events[0]).toMatchObject({
        type: 'create',
        data: {
          type: 'tool',
          tool_execution_state: 'wait'
        }
      });
      
      expect(events.find(e => e.type === 'update' && e.data.tool_execution_state === 'running')).toBeDefined();
      expect(events.find(e => e.type === 'update' && e.data.tool_execution_state === 'completed')).toBeDefined();
      
      done();
    }, 5000);
  });
});
```

---

## 八、监控与运维

### 8.1 监控指标

```sql
-- 监控工具执行状态分布
SELECT 
  tool_execution_state,
  COUNT(*) as count,
  AVG(TIMESTAMPDIFF(SECOND, created_at, updated_at)) as avg_duration_seconds
FROM sections
WHERE type = 'tool'
  AND updated_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)
GROUP BY tool_execution_state;
```

### 8.2 异常检测

```sql
-- 检测卡在 running 状态超过 5 分钟的工具
SELECT * FROM sections
WHERE type = 'tool'
  AND tool_execution_state = 'running'
  AND updated_at < DATE_SUB(NOW(), INTERVAL 5 MINUTE);
```

### 8.3 数据清理

```sql
-- 清理 30 天前的已完成 section（可选）
DELETE FROM sections
WHERE completed = TRUE
  AND created_at < DATE_SUB(NOW(), INTERVAL 30 DAY);
```

---

## 九、总结

### 9.1 数据库改造工作量

| 任务 | 工作量 | 说明 |
|------|--------|------|
| 编写迁移脚本 | 0.5 小时 | 新增 tool_execution_state 字段 |
| 更新 Section Entity | 0.5 小时 | 添加字段定义 |
| 更新 MessageService | 1 小时 | 支持新字段的 CRUD |
| 执行迁移 | 0.5 小时 | 编译 + 执行 + 验证 |
| 测试验证 | 1 小时 | 单元测试 + 集成测试 |
| **总计** | **3.5 小时** | 约半天 |

### 9.2 风险评估

| 风险 | 影响 | 缓解措施 |
|------|------|----------|
| 迁移失败 | 高 | 提前备份数据库，准备回滚脚本 |
| 现有代码不兼容 | 中 | 字段可空，代码层处理 NULL 值 |
| 性能影响 | 低 | 添加索引优化查询 |

### 9.3 关键检查点

- ✅ `toolargs` 和 `toolrsp` 已经是 TEXT 类型，无需改动
- ✅ 只需新增 `tool_execution_state` 字段
- ✅ 使用 TypeORM 迁移机制，安全可靠
- ✅ 现有数据无需迁移，新字段默认为 NULL
- ✅ 添加索引优化按状态查询的性能

---

## 十、迁移检查清单

- [ ] 备份生产数据库
- [ ] 编写迁移脚本
- [ ] 更新 Section Entity
- [ ] 更新 MessageService 方法
- [ ] 本地环境测试迁移
- [ ] 编写单元测试
- [ ] 执行集成测试
- [ ] 准备回滚方案
- [ ] 执行生产环境迁移
- [ ] 验证迁移结果
- [ ] 监控异常数据

完成！🎉
