import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSectionToolExecutionState1740000000000 implements MigrationInterface {
  name = 'AddSectionToolExecutionState1740000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 添加 tool_execution_state 字段到 sections 表
    const hasToolExecutionStateColumn = await queryRunner.hasColumn('sections', 'tool_execution_state');
    if (!hasToolExecutionStateColumn) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN tool_execution_state VARCHAR(20) NULL
        COMMENT '工具执行状态：wait/running/error/completed'
      `);
      console.log('Added tool_execution_state column to sections table');
    }

    // 添加索引优化查询性能（使用 SHOW INDEX 检查）
    const indexCheckResult: any = await queryRunner.query(`
      SHOW INDEX FROM sections WHERE Key_name = 'IDX_SECTIONS_TOOL_EXEC_STATE'
    `);
    const indexExists = indexCheckResult && indexCheckResult.length > 0;
    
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
    // 删除索引
    await queryRunner.query(`DROP INDEX IF EXISTS IDX_SECTIONS_TOOL_EXEC_STATE ON sections`);

    // 删除字段
    const hasToolExecutionStateColumn = await queryRunner.hasColumn('sections', 'tool_execution_state');
    if (hasToolExecutionStateColumn) {
      await queryRunner.query(`ALTER TABLE sections DROP COLUMN tool_execution_state`);
    }
  }
}
