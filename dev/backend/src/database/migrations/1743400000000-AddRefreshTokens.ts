import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRefreshTokens1743400000000 implements MigrationInterface {
  name = 'AddRefreshTokens1743400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const dbType = queryRunner.connection.options.type;

    if (dbType === 'sqlite') {
      await queryRunner.query(`
        CREATE TABLE refresh_tokens (
          id VARCHAR(36) PRIMARY KEY NOT NULL,
          user_id VARCHAR(36) NOT NULL,
          token_jti VARCHAR(64) NOT NULL,
          token_hash VARCHAR(128) NOT NULL,
          expires_at DATETIME NOT NULL,
          revoked_at DATETIME NULL,
          replaced_by_jti VARCHAR(64) NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT fk_refresh_tokens_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await queryRunner.query(`CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens(user_id)`);
      await queryRunner.query(`CREATE UNIQUE INDEX idx_refresh_tokens_token_jti ON refresh_tokens(token_jti)`);
      return;
    }

    await queryRunner.query(`
      CREATE TABLE refresh_tokens (
        id VARCHAR(36) NOT NULL,
        user_id VARCHAR(36) NOT NULL,
        token_jti VARCHAR(64) NOT NULL,
        token_hash VARCHAR(128) NOT NULL,
        expires_at DATETIME NOT NULL,
        revoked_at DATETIME NULL,
        replaced_by_jti VARCHAR(64) NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY idx_refresh_tokens_token_jti (token_jti),
        KEY idx_refresh_tokens_user_id (user_id),
        CONSTRAINT fk_refresh_tokens_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE refresh_tokens`);
  }
}
