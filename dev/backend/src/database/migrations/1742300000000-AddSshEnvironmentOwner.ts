import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSshEnvironmentOwner1742300000000 implements MigrationInterface {
  name = 'AddSshEnvironmentOwner1742300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN owner_user_id VARCHAR(36)
    `);

    await queryRunner.query(`
      CREATE INDEX idx_ssh_env_owner_user_id ON ssh_environments(owner_user_id)
    `);

    // 历史数据回填：优先使用最早绑定该 SSH 环境的会话所属用户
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
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX idx_ssh_env_owner_user_id`);

    // SQLite 兼容：重建表以删除列
    await queryRunner.query(`
      CREATE TABLE ssh_environments_new (
        id VARCHAR(36) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        network_environment_id VARCHAR(36),
        host VARCHAR(255) NOT NULL,
        port INTEGER DEFAULT 22,
        username VARCHAR(100) NOT NULL,
        auth_type VARCHAR(20) DEFAULT 'password',
        auth_value TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await queryRunner.query(`
      INSERT INTO ssh_environments_new (
        id, name, network_environment_id, host, port,
        username, auth_type, auth_value, created_at, updated_at
      )
      SELECT
        id, name, network_environment_id, host, port,
        username, auth_type, auth_value, created_at, updated_at
      FROM ssh_environments
    `);

    await queryRunner.query(`DROP TABLE ssh_environments`);
    await queryRunner.query(`ALTER TABLE ssh_environments_new RENAME TO ssh_environments`);

    await queryRunner.query(`
      CREATE INDEX idx_ssh_env_network_id ON ssh_environments(network_environment_id)
    `);
  }
}
