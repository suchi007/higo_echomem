import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddToolCallIdColumn1741800000000 implements MigrationInterface {
  name = 'AddToolCallIdColumn1741800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 添加 tool_call_id 字段到 sections 表
    const hasToolCallIdColumn = await queryRunner.hasColumn('sections', 'tool_call_id');
    if (!hasToolCallIdColumn) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN tool_call_id VARCHAR(100) NULL
      `);
      console.log('Added tool_call_id column to sections table');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 删除字段
    const hasToolCallIdColumn = await queryRunner.hasColumn('sections', 'tool_call_id');
    if (hasToolCallIdColumn) {
      // SQLite 不支持直接删除列，需要重建表
      await queryRunner.query(`
        CREATE TABLE sections_new (
          parent_seq INTEGER NOT NULL,
          sub_seq INTEGER NOT NULL,
          session_id VARCHAR(36) NOT NULL,
          context_path VARCHAR(255) NOT NULL,
          completed BOOLEAN DEFAULT 0,
          last_chunk_index INTEGER DEFAULT 0,
          type VARCHAR(20) DEFAULT 'content',
          reasoning TEXT NULL,
          content TEXT NULL,
          toolname VARCHAR(100) NULL,
          toolargs TEXT NULL,
          toolrsp TEXT NULL,
          tool_execution_state VARCHAR(20) NULL,
          error TEXT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (parent_seq, sub_seq, session_id)
        )
      `);
      
      await queryRunner.query(`
        INSERT INTO sections_new 
        SELECT parent_seq, sub_seq, session_id, context_path, completed, last_chunk_index, 
               type, reasoning, content, toolname, toolargs, toolrsp, tool_execution_state, 
               error, created_at, updated_at 
        FROM sections
      `);
      
      await queryRunner.query(`DROP TABLE sections`);
      await queryRunner.query(`ALTER TABLE sections_new RENAME TO sections`);
    }
  }
}
