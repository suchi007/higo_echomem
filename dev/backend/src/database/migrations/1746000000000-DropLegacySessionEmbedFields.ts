import { MigrationInterface, QueryRunner } from 'typeorm';

export class DropLegacySessionEmbedFields1746000000000 implements MigrationInterface {
  name = 'DropLegacySessionEmbedFields1746000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query('PRAGMA foreign_keys = OFF');
      await queryRunner.query(`
        CREATE TABLE sessions_new (
          id VARCHAR(36) PRIMARY KEY,
          title VARCHAR(255) NOT NULL,
          is_favorite BOOLEAN NOT NULL DEFAULT 0,
          ssh_environment_id VARCHAR(36),
          work_directory VARCHAR(500),
          user_id VARCHAR(36) NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await queryRunner.query(`
        INSERT INTO sessions_new (id, title, is_favorite, ssh_environment_id, work_directory, user_id, created_at, updated_at)
        SELECT id, title, is_favorite, ssh_environment_id, work_directory, user_id, created_at, updated_at
        FROM sessions
      `);
      await queryRunner.query('DROP TABLE sessions');
      await queryRunner.query('ALTER TABLE sessions_new RENAME TO sessions');
      await queryRunner.query('CREATE INDEX idx_sessions_user_id ON sessions (user_id)');
      await queryRunner.query('CREATE INDEX idx_sessions_is_favorite ON sessions (is_favorite)');
      await queryRunner.query('CREATE INDEX idx_sessions_updated_at ON sessions (updated_at)');
      await queryRunner.query('PRAGMA foreign_keys = ON');
      return;
    }

    await queryRunner.query('DROP INDEX IF EXISTS uk_session_user_embed_key ON sessions');
    await queryRunner.query(`
      ALTER TABLE sessions
        DROP COLUMN session_type,
        DROP COLUMN embed_source,
        DROP COLUMN external_session_key,
        DROP COLUMN readonly_in_main,
        DROP COLUMN embed_metadata
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query('PRAGMA foreign_keys = OFF');
      await queryRunner.query(`
        CREATE TABLE sessions_old (
          id VARCHAR(36) PRIMARY KEY,
          title VARCHAR(255) NOT NULL,
          is_favorite BOOLEAN DEFAULT FALSE,
          ssh_environment_id VARCHAR(36),
          work_directory VARCHAR(500),
          session_type VARCHAR(16) NOT NULL DEFAULT 'normal',
          embed_source VARCHAR(64),
          external_session_key VARCHAR(128),
          readonly_in_main BOOLEAN NOT NULL DEFAULT 0,
          embed_metadata TEXT,
          user_id VARCHAR(36) NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await queryRunner.query(`
        INSERT INTO sessions_old (
          id, title, is_favorite, ssh_environment_id, work_directory,
          session_type, embed_source, external_session_key, readonly_in_main,
          embed_metadata, user_id, created_at, updated_at
        )
        SELECT
          id, title, is_favorite, ssh_environment_id, work_directory,
          'normal', NULL, NULL, 0,
          NULL, user_id, created_at, updated_at
        FROM sessions
      `);
      await queryRunner.query('DROP TABLE sessions');
      await queryRunner.query('ALTER TABLE sessions_old RENAME TO sessions');
      await queryRunner.query('CREATE INDEX idx_sessions_user_id ON sessions (user_id)');
      await queryRunner.query('CREATE INDEX idx_sessions_is_favorite ON sessions (is_favorite)');
      await queryRunner.query('CREATE INDEX idx_sessions_updated_at ON sessions (updated_at)');
      await queryRunner.query('CREATE UNIQUE INDEX uk_session_user_embed_key ON sessions (user_id, embed_source, external_session_key)');
      await queryRunner.query('PRAGMA foreign_keys = ON');
      return;
    }

    await queryRunner.query(`
      ALTER TABLE sessions
        ADD COLUMN session_type VARCHAR(16) NOT NULL DEFAULT 'normal',
        ADD COLUMN embed_source VARCHAR(64) NULL,
        ADD COLUMN external_session_key VARCHAR(128) NULL,
        ADD COLUMN readonly_in_main BOOLEAN NOT NULL DEFAULT 0,
        ADD COLUMN embed_metadata TEXT NULL
    `);
    await queryRunner.query('CREATE UNIQUE INDEX uk_session_user_embed_key ON sessions (user_id, embed_source, external_session_key)');
  }
}
