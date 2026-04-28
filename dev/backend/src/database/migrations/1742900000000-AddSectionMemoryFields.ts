import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSectionMemoryFields1742900000000 implements MigrationInterface {
  name = 'AddSectionMemoryFields1742900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    const addColumnIfMissing = async (column: string, ddl: string): Promise<void> => {
      const hasColumn = await queryRunner.hasColumn('sections', column);
      if (!hasColumn) {
        await queryRunner.query(ddl);
      }
    };

    await addColumnIfMissing('memory_summary_text', `
      ALTER TABLE sections
      ADD COLUMN memory_summary_text TEXT NULL
    `);

    await addColumnIfMissing('memory_range_from_seq', `
      ALTER TABLE sections
      ADD COLUMN memory_range_from_seq INT NULL
    `);

    await addColumnIfMissing('memory_range_from_sub_seq', `
      ALTER TABLE sections
      ADD COLUMN memory_range_from_sub_seq INT NULL
    `);

    await addColumnIfMissing('memory_range_to_seq', `
      ALTER TABLE sections
      ADD COLUMN memory_range_to_seq INT NULL
    `);

    await addColumnIfMissing('memory_range_to_sub_seq', `
      ALTER TABLE sections
      ADD COLUMN memory_range_to_sub_seq INT NULL
    `);

    await addColumnIfMissing('memory_prev_summary_seq', `
      ALTER TABLE sections
      ADD COLUMN memory_prev_summary_seq INT NULL
    `);

    await addColumnIfMissing('memory_prev_summary_sub_seq', `
      ALTER TABLE sections
      ADD COLUMN memory_prev_summary_sub_seq INT NULL
    `);

    await addColumnIfMissing('memory_updated_at', `
      ALTER TABLE sections
      ADD COLUMN memory_updated_at DATETIME NULL
    `);

    const indexCheckResult: any = isSqlite
      ? await queryRunner.query(`PRAGMA index_list('sections')`)
      : await queryRunner.query(`
          SHOW INDEX FROM sections WHERE Key_name = 'idx_sections_memory_range_from'
        `);
    const indexExists = Array.isArray(indexCheckResult)
      && indexCheckResult.some((row: any) => (isSqlite ? row.name : row.Key_name) === 'idx_sections_memory_range_from');

    if (!indexExists) {
      await queryRunner.query(`
        CREATE INDEX idx_sections_memory_range_from
        ON sections (session_id, context_path, memory_range_from_seq, memory_range_from_sub_seq)
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    const indexCheckResult: any = isSqlite
      ? await queryRunner.query(`PRAGMA index_list('sections')`)
      : await queryRunner.query(`
          SHOW INDEX FROM sections WHERE Key_name = 'idx_sections_memory_range_from'
        `);
    const indexExists = Array.isArray(indexCheckResult)
      && indexCheckResult.some((row: any) => (isSqlite ? row.name : row.Key_name) === 'idx_sections_memory_range_from');
    if (indexExists) {
      await queryRunner.query(
        isSqlite
          ? 'DROP INDEX idx_sections_memory_range_from'
          : 'DROP INDEX idx_sections_memory_range_from ON sections',
      );
    }

    const dropIfExists = async (column: string): Promise<void> => {
      const hasColumn = await queryRunner.hasColumn('sections', column);
      if (hasColumn) {
        await queryRunner.query(`ALTER TABLE sections DROP COLUMN ${column}`);
      }
    };

    await dropIfExists('memory_updated_at');
    await dropIfExists('memory_prev_summary_sub_seq');
    await dropIfExists('memory_prev_summary_seq');
    await dropIfExists('memory_range_to_sub_seq');
    await dropIfExists('memory_range_to_seq');
    await dropIfExists('memory_range_from_sub_seq');
    await dropIfExists('memory_range_from_seq');
    await dropIfExists('memory_summary_text');
  }
}
