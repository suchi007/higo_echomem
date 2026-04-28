import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSectionArgsReady1742600000000 implements MigrationInterface {
  name = 'AddSectionArgsReady1742600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hasColumn = await queryRunner.hasColumn('sections', 'args_ready');
    if (!hasColumn) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN args_ready BOOLEAN NOT NULL DEFAULT 0
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasColumn = await queryRunner.hasColumn('sections', 'args_ready');
    if (hasColumn) {
      await queryRunner.query(`
        CREATE TABLE sections_new (
          parent_seq INTEGER NOT NULL,
          sub_seq INTEGER NOT NULL,
          session_id VARCHAR(36) NOT NULL,
          context_path VARCHAR(255) NOT NULL,
          completed BOOLEAN NOT NULL DEFAULT 0,
          last_chunk_index INTEGER NOT NULL DEFAULT 0,
          type VARCHAR(20) NOT NULL DEFAULT 'content',
          reasoning TEXT,
          content TEXT,
          toolname VARCHAR(100),
          tool_call_id VARCHAR(100),
          toolargs TEXT,
          toolrsp TEXT,
          tool_execution_state VARCHAR(20),
          error TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (parent_seq, sub_seq, session_id)
        )
      `);

      await queryRunner.query(`
        INSERT INTO sections_new (
          parent_seq, sub_seq, session_id, context_path, completed, last_chunk_index,
          type, reasoning, content, toolname, tool_call_id, toolargs,
          toolrsp, tool_execution_state, error, created_at, updated_at
        )
        SELECT
          parent_seq, sub_seq, session_id, context_path, completed, last_chunk_index,
          type, reasoning, content, toolname, tool_call_id, toolargs,
          toolrsp, tool_execution_state, error, created_at, updated_at
        FROM sections
      `);

      await queryRunner.query(`DROP TABLE sections`);
      await queryRunner.query(`ALTER TABLE sections_new RENAME TO sections`);

      await queryRunner.query(`CREATE INDEX idx_sections_session_id ON sections(session_id)`);
      await queryRunner.query(`CREATE INDEX idx_sections_context_path ON sections(context_path)`);
      await queryRunner.query(`CREATE INDEX idx_sections_parent_seq ON sections(session_id, parent_seq)`);
      await queryRunner.query(`CREATE INDEX idx_sections_tool_execution_state ON sections(tool_execution_state)`);
    }
  }
}
