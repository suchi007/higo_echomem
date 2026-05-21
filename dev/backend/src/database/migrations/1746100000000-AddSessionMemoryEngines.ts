import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSessionMemoryEngines1746100000000 implements MigrationInterface {
  name = 'AddSessionMemoryEngines1746100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE IF NOT EXISTS session_memory_engines (
          session_id varchar(36) NOT NULL PRIMARY KEY,
          enabled boolean NOT NULL DEFAULT 0,
          endpoint varchar(1000) NULL,
          last_test_status varchar(16) NOT NULL DEFAULT 'unknown',
          last_test_message text NULL,
          last_tested_at datetime NULL,
          updated_by_user_id varchar(36) NULL,
          created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT fk_session_memory_engine_session
            FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
        )
      `);
      await queryRunner.query(
        'CREATE INDEX IF NOT EXISTS idx_session_memory_engines_updated_by ON session_memory_engines (updated_by_user_id)',
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS session_memory_engines (
        session_id varchar(36) NOT NULL,
        enabled tinyint NOT NULL DEFAULT 0,
        endpoint varchar(1000) NULL,
        last_test_status varchar(16) NOT NULL DEFAULT 'unknown',
        last_test_message text NULL,
        last_tested_at datetime NULL,
        updated_by_user_id varchar(36) NULL,
        created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (session_id),
        CONSTRAINT fk_session_memory_engine_session
          FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      'CREATE INDEX idx_session_memory_engines_updated_by ON session_memory_engines (updated_by_user_id)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query('DROP INDEX IF EXISTS idx_session_memory_engines_updated_by');
    } else {
      await queryRunner.query('DROP INDEX idx_session_memory_engines_updated_by ON session_memory_engines');
    }

    await queryRunner.query('DROP TABLE IF EXISTS session_memory_engines');
  }
}
