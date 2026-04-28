import { MigrationInterface, QueryRunner } from 'typeorm';

export class EnforceSshEnvironmentOwnerForeignKey1745300000000 implements MigrationInterface {
  name = 'EnforceSshEnvironmentOwnerForeignKey1745300000000';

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
    const existingColumns = await this.getSqliteColumns(queryRunner);

    if (!existingColumns.has('owner_user_id')) {
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN owner_user_id VARCHAR(36)`);
    }

    // 优先按历史会话绑定关系回填 owner
    await queryRunner.query(`
      UPDATE ssh_environments
      SET owner_user_id = (
        SELECT s.user_id
        FROM sessions s
        WHERE s.ssh_environment_id = ssh_environments.id
        ORDER BY s.created_at ASC
        LIMIT 1
      )
      WHERE owner_user_id IS NULL
    `);

    // 兜底：兼容旧数据里把 username 当作系统用户名的情况
    await queryRunner.query(`
      UPDATE ssh_environments
      SET owner_user_id = (
        SELECT u.id
        FROM users u
        WHERE u.username = ssh_environments.username
        LIMIT 1
      )
      WHERE owner_user_id IS NULL
    `);

    const finalColumns = await this.getSqliteColumns(queryRunner);
    const hasSourceType = finalColumns.has('source_type');
    const hasIsDefault = finalColumns.has('is_default');
    const hasProvisionStatus = finalColumns.has('provision_status');
    const hasProvisionError = finalColumns.has('provision_error');
    const hasRemoteHomeDirectory = finalColumns.has('remote_home_directory');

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
          owner_user_id VARCHAR(36),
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
          ${hasSourceType ? 'source_type' : "'manual'"},
          ${hasIsDefault ? 'is_default' : '0'},
          ${hasProvisionStatus ? 'provision_status' : "'ready'"},
          ${hasProvisionError ? 'provision_error' : 'NULL'},
          ${hasRemoteHomeDirectory ? 'remote_home_directory' : 'NULL'},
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
          owner_user_id VARCHAR(36)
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
    await this.tryQuery(queryRunner, `ALTER TABLE ssh_environments ADD COLUMN owner_user_id VARCHAR(36) NULL`);

    await queryRunner.query(`
      UPDATE ssh_environments e
      JOIN (
        SELECT s.ssh_environment_id, MIN(s.created_at) AS min_created_at
        FROM sessions s
        WHERE s.ssh_environment_id IS NOT NULL
        GROUP BY s.ssh_environment_id
      ) earliest ON earliest.ssh_environment_id = e.id
      JOIN sessions picked ON picked.ssh_environment_id = earliest.ssh_environment_id AND picked.created_at = earliest.min_created_at
      SET e.owner_user_id = picked.user_id
      WHERE e.owner_user_id IS NULL
    `);

    await queryRunner.query(`
      UPDATE ssh_environments e
      JOIN users u ON u.username = e.username
      SET e.owner_user_id = u.id
      WHERE e.owner_user_id IS NULL
    `);

    await this.tryQuery(queryRunner, `CREATE INDEX idx_ssh_env_owner_user_id ON ssh_environments(owner_user_id)`);
    await this.tryQuery(queryRunner, `CREATE INDEX idx_ssh_env_owner_default ON ssh_environments(owner_user_id, is_default)`);
    await this.tryQuery(
      queryRunner,
      `ALTER TABLE ssh_environments ADD CONSTRAINT fk_ssh_env_owner_user FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE`,
    );
  }

  private async downMysql(queryRunner: QueryRunner): Promise<void> {
    await this.tryQuery(queryRunner, `ALTER TABLE ssh_environments DROP FOREIGN KEY fk_ssh_env_owner_user`);
    await this.tryQuery(queryRunner, `ALTER TABLE ssh_environments MODIFY owner_user_id VARCHAR(36) NULL`);
  }

  private async getSqliteColumns(queryRunner: QueryRunner): Promise<Set<string>> {
    const rows: Array<{ name: string }> = await queryRunner.query(`PRAGMA table_info('ssh_environments')`);
    return new Set(rows.map((row) => row.name));
  }

  private async tryQuery(queryRunner: QueryRunner, sql: string): Promise<void> {
    try {
      await queryRunner.query(sql);
    } catch {
      // 兼容不同数据库版本的 IF EXISTS/IF NOT EXISTS 支持差异
    }
  }
}
