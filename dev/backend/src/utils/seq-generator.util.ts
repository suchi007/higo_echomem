/**
 * 序号生成器工具
 * 
 * 简化版本：序号为简单的数字，由数据库自动分配
 * 保留用于未来可能的扩展需求
 */

/**
 * Seq 分配失败错误
 */
export class SeqAllocationError extends Error {
  constructor(message: string = 'SEQ_ALLOCATION_FAILED') {
    super(message);
    this.name = 'SeqAllocationError';
  }
}

// 保留类定义以备将来扩展
export class SeqGenerator {
  // TODO: 根据需要实现序号生成逻辑
  // 当前设计：序号为简单的数字，由数据库自动分配
}
