import { MigrationInterface, QueryRunner } from 'typeorm';

export class ContextPathScopedSeqKeys1743200000000 implements MigrationInterface {
  name = 'ContextPathScopedSeqKeys1743200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      return;
    }

    const legacyFkRows = await queryRunner.query(`
      SELECT CONSTRAINT_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'sections'
        AND REFERENCED_TABLE_NAME = 'messages'
      GROUP BY CONSTRAINT_NAME
    `);

    for (const row of legacyFkRows as Array<{ CONSTRAINT_NAME: string }>) {
      const fkName = row.CONSTRAINT_NAME;
      const cols = await queryRunner.query(`
        SELECT COLUMN_NAME
        FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'sections'
          AND CONSTRAINT_NAME = '${fkName}'
          AND REFERENCED_TABLE_NAME = 'messages'
        ORDER BY ORDINAL_POSITION
      `);
      const colList = (cols as Array<{ COLUMN_NAME: string }>).map((c) => c.COLUMN_NAME).join(',');
      if (colList === 'session_id,parent_seq') {
        await queryRunner.query(`ALTER TABLE sections DROP FOREIGN KEY ${fkName}`);
      }
    }

    const msgPkCols = await queryRunner.query(`
      SELECT COLUMN_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'messages'
        AND CONSTRAINT_NAME = 'PRIMARY'
      ORDER BY ORDINAL_POSITION
    `);
    const msgPk = (msgPkCols as Array<{ COLUMN_NAME: string }>).map((c) => c.COLUMN_NAME).join(',');
    if (msgPk !== 'session_id,context_path,seq') {
      await queryRunner.query(`ALTER TABLE messages DROP PRIMARY KEY`);
      await queryRunner.query(`ALTER TABLE messages ADD PRIMARY KEY (session_id, context_path, seq)`);
    }

    const secPkCols = await queryRunner.query(`
      SELECT COLUMN_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'sections'
        AND CONSTRAINT_NAME = 'PRIMARY'
      ORDER BY ORDINAL_POSITION
    `);
    const secPk = (secPkCols as Array<{ COLUMN_NAME: string }>).map((c) => c.COLUMN_NAME).join(',');
    if (secPk !== 'session_id,context_path,parent_seq,sub_seq') {
      await queryRunner.query(`ALTER TABLE sections DROP PRIMARY KEY`);
      await queryRunner.query(`ALTER TABLE sections ADD PRIMARY KEY (session_id, context_path, parent_seq, sub_seq)`);
    }

    const newFkRows = await queryRunner.query(`
      SELECT CONSTRAINT_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'sections'
        AND REFERENCED_TABLE_NAME = 'messages'
        AND COLUMN_NAME = 'session_id'
      GROUP BY CONSTRAINT_NAME
    `);

    const hasContextFk = (newFkRows as Array<{ CONSTRAINT_NAME: string }>).some((row) => row.CONSTRAINT_NAME === 'fk_sections_message_context');
    if (!hasContextFk) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD CONSTRAINT fk_sections_message_context
        FOREIGN KEY (session_id, context_path, parent_seq)
        REFERENCES messages(session_id, context_path, seq)
        ON DELETE CASCADE
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      return;
    }

    const hasContextFk = await queryRunner.query(`
      SELECT CONSTRAINT_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'sections'
        AND CONSTRAINT_NAME = 'fk_sections_message_context'
      LIMIT 1
    `);
    if (Array.isArray(hasContextFk) && hasContextFk.length > 0) {
      await queryRunner.query(`ALTER TABLE sections DROP FOREIGN KEY fk_sections_message_context`);
    }

    const secPkCols = await queryRunner.query(`
      SELECT COLUMN_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'sections'
        AND CONSTRAINT_NAME = 'PRIMARY'
      ORDER BY ORDINAL_POSITION
    `);
    const secPk = (secPkCols as Array<{ COLUMN_NAME: string }>).map((c) => c.COLUMN_NAME).join(',');
    if (secPk === 'session_id,context_path,parent_seq,sub_seq') {
      await queryRunner.query(`ALTER TABLE sections DROP PRIMARY KEY`);
      await queryRunner.query(`ALTER TABLE sections ADD PRIMARY KEY (parent_seq, sub_seq, session_id)`);
    }

    const msgPkCols = await queryRunner.query(`
      SELECT COLUMN_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'messages'
        AND CONSTRAINT_NAME = 'PRIMARY'
      ORDER BY ORDINAL_POSITION
    `);
    const msgPk = (msgPkCols as Array<{ COLUMN_NAME: string }>).map((c) => c.COLUMN_NAME).join(',');
    if (msgPk === 'session_id,context_path,seq') {
      await queryRunner.query(`ALTER TABLE messages DROP PRIMARY KEY`);
      await queryRunner.query(`ALTER TABLE messages ADD PRIMARY KEY (session_id, seq)`);
    }

    const hasLegacyFk = await queryRunner.query(`
      SELECT CONSTRAINT_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'sections'
        AND CONSTRAINT_NAME = 'fk_sections_message'
      LIMIT 1
    `);
    if (!Array.isArray(hasLegacyFk) || hasLegacyFk.length === 0) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD CONSTRAINT fk_sections_message
        FOREIGN KEY (session_id, parent_seq)
        REFERENCES messages(session_id, seq)
        ON DELETE CASCADE
      `);
    }
  }
}
