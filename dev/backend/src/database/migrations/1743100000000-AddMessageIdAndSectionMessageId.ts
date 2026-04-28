import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMessageIdAndSectionMessageId1743100000000 implements MigrationInterface {
  name = 'AddMessageIdAndSectionMessageId1743100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    const hasMessageId = await queryRunner.hasColumn('messages', 'id');
    if (!hasMessageId) {
      if (isSqlite) {
        await queryRunner.query(`
          ALTER TABLE messages
          ADD COLUMN id INTEGER NULL
        `);
      } else {
        await queryRunner.query(`
          ALTER TABLE messages
          ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
          ADD UNIQUE KEY uk_messages_id (id)
        `);
      }
    }

    const hasMessageIdUnique = isSqlite
      ? await queryRunner.query(`PRAGMA index_list('messages')`)
      : await queryRunner.query(`SHOW INDEX FROM messages WHERE Key_name = 'uk_messages_id'`);
    const messageIdUniqueExists = Array.isArray(hasMessageIdUnique)
      && hasMessageIdUnique.some((row: any) => (isSqlite ? row.name : row.Key_name) === 'uk_messages_id');
    if (!messageIdUniqueExists) {
      await queryRunner.query(`CREATE UNIQUE INDEX uk_messages_id ON messages (id)`);
    }

    const hasSectionMessageId = await queryRunner.hasColumn('sections', 'message_id');
    if (!hasSectionMessageId) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN message_id BIGINT UNSIGNED NULL
      `);
    }

    const hasSectionMessageIndex = isSqlite
      ? await queryRunner.query(`PRAGMA index_list('sections')`)
      : await queryRunner.query(`
          SHOW INDEX FROM sections WHERE Key_name = 'idx_sections_message_id'
        `);
    const sectionMessageIndexExists = Array.isArray(hasSectionMessageIndex)
      && hasSectionMessageIndex.some((row: any) => (isSqlite ? row.name : row.Key_name) === 'idx_sections_message_id');
    if (!sectionMessageIndexExists) {
      await queryRunner.query(`
        CREATE INDEX idx_sections_message_id ON sections (message_id)
      `);
    }

    if (isSqlite) {
      await queryRunner.query(`
        UPDATE sections
        SET message_id = (
          SELECT m.id
          FROM messages m
          WHERE m.session_id = sections.session_id
            AND m.context_path = sections.context_path
            AND m.seq = sections.parent_seq
          LIMIT 1
        )
        WHERE message_id IS NULL
      `);
    } else {
      await queryRunner.query(`
        UPDATE sections s
        INNER JOIN messages m
          ON m.session_id = s.session_id
         AND m.seq = s.parent_seq
        SET s.message_id = m.id
        WHERE s.message_id IS NULL
      `);
    }

    if (isSqlite) {
      return;
    }

    const fkRows = await queryRunner.query(`
      SELECT CONSTRAINT_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'sections'
        AND COLUMN_NAME = 'message_id'
        AND REFERENCED_TABLE_NAME = 'messages'
      LIMIT 1
    `);

    if (!Array.isArray(fkRows) || fkRows.length === 0) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD CONSTRAINT fk_sections_message_id
        FOREIGN KEY (message_id) REFERENCES messages(id)
        ON DELETE CASCADE
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (!isSqlite) {
    const fkRows = await queryRunner.query(`
      SELECT CONSTRAINT_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'sections'
        AND COLUMN_NAME = 'message_id'
        AND REFERENCED_TABLE_NAME = 'messages'
      LIMIT 1
    `);

    if (Array.isArray(fkRows) && fkRows.length > 0) {
      const fkName = fkRows[0].CONSTRAINT_NAME;
      await queryRunner.query(`ALTER TABLE sections DROP FOREIGN KEY ${fkName}`);
    }
    }

    const hasSectionMessageIndex = isSqlite
      ? await queryRunner.query(`PRAGMA index_list('sections')`)
      : await queryRunner.query(`
          SHOW INDEX FROM sections WHERE Key_name = 'idx_sections_message_id'
        `);
    const sectionMessageIndexExists = Array.isArray(hasSectionMessageIndex)
      && hasSectionMessageIndex.some((row: any) => (isSqlite ? row.name : row.Key_name) === 'idx_sections_message_id');
    if (sectionMessageIndexExists) {
      await queryRunner.query(isSqlite ? 'DROP INDEX idx_sections_message_id' : 'DROP INDEX idx_sections_message_id ON sections');
    }

    const hasSectionMessageId = await queryRunner.hasColumn('sections', 'message_id');
    if (hasSectionMessageId && !isSqlite) {
      await queryRunner.query('ALTER TABLE sections DROP COLUMN message_id');
    }

    const hasMessageIdUnique = isSqlite
      ? await queryRunner.query(`PRAGMA index_list('messages')`)
      : await queryRunner.query(`SHOW INDEX FROM messages WHERE Key_name = 'uk_messages_id'`);
    const messageIdUniqueExists = Array.isArray(hasMessageIdUnique)
      && hasMessageIdUnique.some((row: any) => (isSqlite ? row.name : row.Key_name) === 'uk_messages_id');
    if (messageIdUniqueExists) {
      await queryRunner.query(isSqlite ? 'DROP INDEX uk_messages_id' : 'ALTER TABLE messages DROP INDEX uk_messages_id');
    }

    const hasMessageId = await queryRunner.hasColumn('messages', 'id');
    if (hasMessageId && !isSqlite) {
      await queryRunner.query('ALTER TABLE messages DROP COLUMN id');
    }
  }
}
