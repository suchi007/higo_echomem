import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMessageTarget1742800000000 implements MigrationInterface {
  name = 'AddMessageTarget1742800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    const hasTargetColumn = await queryRunner.hasColumn('messages', 'target');
    if (!hasTargetColumn) {
      await queryRunner.query(`
        ALTER TABLE messages
        ADD COLUMN target VARCHAR(1024) NULL
      `);
    }

    const indexCheckResult: any = isSqlite
      ? await queryRunner.query(`PRAGMA index_list('messages')`)
      : await queryRunner.query(`
          SHOW INDEX FROM messages WHERE Key_name = 'idx_messages_session_context_seq'
        `);
    const indexExists = Array.isArray(indexCheckResult)
      && indexCheckResult.some((row: any) => (isSqlite ? row.name : row.Key_name) === 'idx_messages_session_context_seq');

    if (!indexExists) {
      await queryRunner.query(`
        CREATE INDEX idx_messages_session_context_seq
        ON messages (session_id, context_path, seq)
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    const indexCheckResult: any = isSqlite
      ? await queryRunner.query(`PRAGMA index_list('messages')`)
      : await queryRunner.query(`
          SHOW INDEX FROM messages WHERE Key_name = 'idx_messages_session_context_seq'
        `);
    const indexExists = Array.isArray(indexCheckResult)
      && indexCheckResult.some((row: any) => (isSqlite ? row.name : row.Key_name) === 'idx_messages_session_context_seq');
    if (indexExists) {
      await queryRunner.query(
        isSqlite
          ? 'DROP INDEX idx_messages_session_context_seq'
          : 'DROP INDEX idx_messages_session_context_seq ON messages',
      );
    }

    const hasTargetColumn = await queryRunner.hasColumn('messages', 'target');
    if (hasTargetColumn) {
      await queryRunner.query(`ALTER TABLE messages DROP COLUMN target`);
    }
  }
}
