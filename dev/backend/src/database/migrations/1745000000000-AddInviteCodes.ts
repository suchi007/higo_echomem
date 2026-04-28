import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddInviteCodes1745000000000 implements MigrationInterface {
  name = 'AddInviteCodes1745000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const dbType = queryRunner.connection.options.type;

    if (dbType === 'sqlite') {
      await queryRunner.query(`
        ALTER TABLE users ADD COLUMN inviter_user_id VARCHAR(36) NULL
      `);
      await queryRunner.query(`
        ALTER TABLE users ADD COLUMN used_invite_code VARCHAR(32) NULL
      `);
      await queryRunner.query(`
        CREATE INDEX idx_users_inviter_user_id ON users(inviter_user_id)
      `);

      await queryRunner.query(`
        CREATE TABLE invite_codes (
          id VARCHAR(36) PRIMARY KEY NOT NULL,
          code VARCHAR(32) NOT NULL UNIQUE,
          created_by_user_id VARCHAR(36) NOT NULL,
          expires_at DATETIME NOT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'active',
          used_by_user_id VARCHAR(36) NULL,
          used_at DATETIME NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await queryRunner.query(
        `CREATE INDEX idx_invite_codes_created_by_user_id ON invite_codes(created_by_user_id)`,
      );
      await queryRunner.query(
        `CREATE INDEX idx_invite_codes_status ON invite_codes(status)`,
      );
      await queryRunner.query(
        `CREATE INDEX idx_invite_codes_expires_at ON invite_codes(expires_at)`,
      );
      await queryRunner.query(
        `CREATE INDEX idx_invite_codes_updated_at ON invite_codes(updated_at)`,
      );
      return;
    }

    await queryRunner.query(`
      ALTER TABLE users
      ADD COLUMN inviter_user_id VARCHAR(36) NULL,
      ADD COLUMN used_invite_code VARCHAR(32) NULL,
      ADD INDEX idx_users_inviter_user_id (inviter_user_id),
      ADD CONSTRAINT fk_users_inviter_user_id FOREIGN KEY (inviter_user_id) REFERENCES users(id) ON DELETE SET NULL
    `);

    await queryRunner.query(`
      CREATE TABLE invite_codes (
        id VARCHAR(36) NOT NULL,
        code VARCHAR(32) NOT NULL,
        created_by_user_id VARCHAR(36) NOT NULL,
        expires_at DATETIME NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'active',
        used_by_user_id VARCHAR(36) NULL,
        used_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY idx_invite_codes_code (code),
        KEY idx_invite_codes_created_by_user_id (created_by_user_id),
        KEY idx_invite_codes_used_by_user_id (used_by_user_id),
        KEY idx_invite_codes_status (status),
        KEY idx_invite_codes_expires_at (expires_at),
        KEY idx_invite_codes_updated_at (updated_at),
        CONSTRAINT fk_invite_codes_created_by_user_id FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_invite_codes_used_by_user_id FOREIGN KEY (used_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const dbType = queryRunner.connection.options.type;

    await queryRunner.query(`DROP TABLE invite_codes`);

    if (dbType === 'sqlite') {
      await queryRunner.query(`DROP INDEX idx_users_inviter_user_id`);
      await queryRunner.query(`ALTER TABLE users DROP COLUMN used_invite_code`);
      await queryRunner.query(`ALTER TABLE users DROP COLUMN inviter_user_id`);
      return;
    }

    await queryRunner.query(`
      ALTER TABLE users
      DROP FOREIGN KEY fk_users_inviter_user_id,
      DROP INDEX idx_users_inviter_user_id,
      DROP COLUMN used_invite_code,
      DROP COLUMN inviter_user_id
    `);
  }
}
