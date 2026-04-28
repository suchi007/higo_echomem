import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSectionType1710000000000 implements MigrationInterface {
  name = 'AddSectionType1710000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 检查 sections 表是否存在
    const tableExists = await queryRunner.hasTable('sections');
    
    if (!tableExists) {
      // 创建 sections 表（如果不存在）
      await queryRunner.query(`
        CREATE TABLE sections (
          parent_seq INT NOT NULL,
          sub_seq INT NOT NULL,
          session_id VARCHAR(36) NOT NULL,
          context_path VARCHAR(255) NOT NULL,
          type VARCHAR(20) NOT NULL DEFAULT 'content',
          completed BOOLEAN DEFAULT FALSE,
          last_chunk_index INT DEFAULT 0,
          reasoning TEXT,
          content TEXT,
          toolname VARCHAR(100),
          toolargs TEXT,
          toolrsp TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (session_id, parent_seq, sub_seq),
          INDEX idx_sections_session_id (session_id),
          INDEX idx_sections_context_path (context_path),
          INDEX idx_sections_parent_seq (session_id, parent_seq),
          CONSTRAINT fk_sections_session FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
        )
      `);
    } else {
      // sections 表已存在，添加 type 字段
      const hasTypeColumn = await queryRunner.hasColumn('sections', 'type');
      if (!hasTypeColumn) {
        await queryRunner.query(`
          ALTER TABLE sections 
          ADD COLUMN type VARCHAR(20) NOT NULL DEFAULT 'content' 
          AFTER context_path
        `);
      }

      // 确保其他字段存在
      const hasCompletedColumn = await queryRunner.hasColumn('sections', 'completed');
      if (!hasCompletedColumn) {
        await queryRunner.query(`
          ALTER TABLE sections 
          ADD COLUMN completed BOOLEAN DEFAULT FALSE 
          AFTER type
        `);
      }

      const hasLastChunkIndexColumn = await queryRunner.hasColumn('sections', 'last_chunk_index');
      if (!hasLastChunkIndexColumn) {
        await queryRunner.query(`
          ALTER TABLE sections 
          ADD COLUMN last_chunk_index INT DEFAULT 0 
          AFTER completed
        `);
      }

      const hasReasoningColumn = await queryRunner.hasColumn('sections', 'reasoning');
      if (!hasReasoningColumn) {
        await queryRunner.query(`
          ALTER TABLE sections 
          ADD COLUMN reasoning TEXT 
          AFTER last_chunk_index
        `);
      }

      const hasContentColumn = await queryRunner.hasColumn('sections', 'content');
      if (!hasContentColumn) {
        await queryRunner.query(`
          ALTER TABLE sections 
          ADD COLUMN content TEXT 
          AFTER reasoning
        `);
      }

      const hasToolnameColumn = await queryRunner.hasColumn('sections', 'toolname');
      if (!hasToolnameColumn) {
        await queryRunner.query(`
          ALTER TABLE sections 
          ADD COLUMN toolname VARCHAR(100) 
          AFTER content
        `);
      }

      const hasToolargsColumn = await queryRunner.hasColumn('sections', 'toolargs');
      if (!hasToolargsColumn) {
        await queryRunner.query(`
          ALTER TABLE sections 
          ADD COLUMN toolargs TEXT 
          AFTER toolname
        `);
      }

      const hasToolrspColumn = await queryRunner.hasColumn('sections', 'toolrsp');
      if (!hasToolrspColumn) {
        await queryRunner.query(`
          ALTER TABLE sections 
          ADD COLUMN toolrsp TEXT 
          AFTER toolargs
        `);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 如果表是我们创建的，则删除；否则只删除 type 字段
    const tableExists = await queryRunner.hasTable('sections');
    if (tableExists) {
      const hasTypeColumn = await queryRunner.hasColumn('sections', 'type');
      if (hasTypeColumn) {
        await queryRunner.query(`ALTER TABLE sections DROP COLUMN type`);
      }
    }
  }
}
