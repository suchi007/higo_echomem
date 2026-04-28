import { MigrationInterface, QueryRunner } from 'typeorm';

export class EnforceSshEnvironmentOwnerNotNull1745400000000 implements MigrationInterface {
  name = 'EnforceSshEnvironmentOwnerNotNull1745400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await this.upSqlite(queryRunner);
      return;
    }

    await this.upMysql(queryRunner);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await this.downSqlite(queryRunner);
      return;
    }

    await this.downMysql(queryRunner);
  }

  private async upSqlite(queryRunner: QueryRunner): Promise<void> {
    const unresolved: Array<{ cnt: number }> = await queryRunner.query(
      `SELECT COUNT(*) AS cnt FROM ssh_environments WHERE owner_user_id IS NULL`,
    );

    if ((unresolved[0]?.cnt ?? 0) > 0) {
      throw new Error('Cannot enforce NOT NULL: some ssh_environments rows still have NULL owner_user_id.');
    }

    await queryRunner.query('PRAGMA foreign_keys = OFF');

    try {
      await queryRunner.query(`
        CREATE TABLE ssh_environments_new (
          id VARCHAR(36) PRIMARY KEY NOT NULL,
          created_at DATETIME NOT NULL DEFAULT (datetime('now')),
          updated_at DATETIME NOT NULL DEFAULT (datetime('now')),
          name VARCHAR(255) NOT NULL,
          network_environment_id VARCHAR(36),
          host VARCHAR(255) NOT NULL,
          port INTEGER NOT NULL DEFAULT 22,
          username VARCHAR(100) NOT NULL,
          auth_type VARCHAR(20) NOT NULL DEFAULT 'password',
          auth_value TEXT NOT NULL,
          source_type VARCHAR(30) NOT NULL DEFAULT 'manual',
          is_default BOOLEAN NOT NULL DEFAULT 0,
          provision_status VARCHAR(20) NOT NULL DEFAULT 'ready',
          provision_error TEXT,
          remote_home_directory VARCHAR(500),
          owner_user_id VARCHAR(36) NOT NULL,
          FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);

      await queryRunner.query(`
        INSERT INTO ssh_environments_new (
          id,
          created_at,
          updated_at,
          name,
          network_environment_id,
          host,
          port,
          username,
          auth_type,
          auth_value,
          source_type,
          is_default,
          provision_status,
          provision_error,
          remote_home_directory,
          owner_user_id
        )
        SELECT
          id,
          created_at,
          updated_at,
          name,
          network_environment_id,
          host,
          port,
          username,
          auth_type,
          auth_value,
          source_type,
          is_default,
          provision_status,
          provision_error,
          remote_home_directory,
          owner_user_id
        FROM ssh_environments
      `);

      await queryRunner.query(`DROP TABLE ssh_environments`);
      await queryRunner.query(`ALTER TABLE ssh_environments_new RENAME TO ssh_environments`);

      await queryRunner.query(`CREATE INDEX idx_ssh_env_network_id ON ssh_environments(network_environment_id)`);
      await queryRunner.query(`CREATE INDEX idx_ssh_env_owner_user_id ON ssh_environments(owner_user_id)`);
      await queryRunner.query(`CREATE INDEX idx_ssh_env_owner_default ON ssh_environments(owner_user_id, is_default)`);
    } finally {
      await queryRunner.query('PRAGMA foreign_keys = ON');
    }
  }

  private async downSqlite(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('PRAGMA foreign_keys = OFF');

    try {
      await queryRunner.query(`
        CREATE TABLE ssh_environments_old (
          id VARCHAR(36) PRIMARY KEY NOT NULL,
          created_at DATETIME NOT NULL DEFAULT (datetime('now')),
          updated_at DATETIME NOT NULL DEFAULT (datetime('now')),
          name VARCHAR(255) NOT NULL,
          network_environment_id VARCHAR(36),
          host VARCHAR(255) NOT NULL,
          port INTEGER NOT NULL DEFAULT 22,
          username VARCHAR(100) NOT NULL,
          auth_type VARCHAR(20) NOT NULL DEFAULT 'password',
          auth_value TEXT NOT NULL,
          source_type VARCHAR(30) NOT NULL DEFAULT 'manual',
          is_default BOOLEAN NOT NULL DEFAULT 0,
          provision_status VARCHAR(20) NOT NULL DEFAULT 'ready',
          provision_error TEXT,
          remote_home_directory VARCHAR(500),
          owner_user_id VARCHAR(36),
          FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);

      await queryRunner.query(`
        INSERT INTO ssh_environments_old (
          id,
          created_at,
          updated_at,
          name,
          network_environment_id,
          host,
          port,
          username,
          auth_type,
          auth_value,
          source_type,
          is_default,
          provision_status,
          provision_error,
          remote_home_directory,
          owner_user_id
        )
        SELECT
          id,
          created_at,
          updated_at,
          name,
          network_environment_id,
          host,
          port,
          username,
          auth_type,
          auth_value,
          source_type,
          is_default,
          provision_status,
          provision_error,
          remote_home_directory,
          owner_user_id
        FROM ssh_environments
      `);

      await queryRunner.query(`DROP TABLE ssh_environments`);
      await queryRunner.query(`ALTER TABLE ssh_environments_old RENAME TO ssh_environments`);

      await queryRunner.query(`CREATE INDEX idx_ssh_env_network_id ON ssh_environments(network_environment_id)`);
      await queryRunner.query(`CREATE INDEX idx_ssh_env_owner_user_id ON ssh_environments(owner_user_id)`);
      await queryRunner.query(`CREATE INDEX idx_ssh_env_owner_default ON ssh_environments(owner_user_id, is_default)`);
    } finally {
      await queryRunner.query('PRAGMA foreign_keys = ON');
    }
  }

  private async upMysql(queryRunner: QueryRunner): Promise<void> {
    const unresolved: Array<{ cnt: number }> = await queryRunner.query(
      `SELECT COUNT(*) AS cnt FROM ssh_environments WHERE owner_user_id IS NULL`,
    );

    if ((unresolved[0]?.cnt ?? 0) > 0) {
      throw new Error('Cannot enforce NOT NULL: some ssh_environments rows still have NULL owner_user_id.');
    }

    await queryRunner.query(`ALTER TABLE ssh_environments MODIFY owner_user_id VARCHAR(36) NOT NULL`);
  }

  private async downMysql(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE ssh_environments MODIFY owner_user_id VARCHAR(36) NULL`);
  }
}
