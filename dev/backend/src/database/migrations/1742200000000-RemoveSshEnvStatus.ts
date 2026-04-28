import { MigrationInterface, QueryRunner } from 'typeorm';

export class RemoveSshEnvStatus1742200000000 implements MigrationInterface {
  name = 'RemoveSshEnvStatus1742200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // SQLite 不支持直接删除列，需要重新创建表
    // 1. 创建临时表（不包含 status 列）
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

    // 2. 复制数据（不包含 status 列）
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

    // 3. 删除旧表
    await queryRunner.query(`DROP TABLE ssh_environments`);

    // 4. 重命名新表
    await queryRunner.query(`ALTER TABLE ssh_environments_new RENAME TO ssh_environments`);

    // 5. 重新创建索引
    await queryRunner.query(`
      CREATE INDEX idx_ssh_env_network_id ON ssh_environments(network_environment_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 回滚：添加 status 列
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
        status VARCHAR(20) DEFAULT 'disconnected',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await queryRunner.query(`
      INSERT INTO ssh_environments_new (
        id, name, network_environment_id, host, port, 
        username, auth_type, auth_value, status, created_at, updated_at
      )
      SELECT 
        id, name, network_environment_id, host, port,
        username, auth_type, auth_value, 'disconnected', created_at, updated_at
      FROM ssh_environments
    `);

    await queryRunner.query(`DROP TABLE ssh_environments`);
    await queryRunner.query(`ALTER TABLE ssh_environments_new RENAME TO ssh_environments`);
    await queryRunner.query(`
      CREATE INDEX idx_ssh_env_network_id ON ssh_environments(network_environment_id)
    `);
  }
}
