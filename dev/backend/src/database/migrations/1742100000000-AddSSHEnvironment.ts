import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSSHEnvironment1742100000000 implements MigrationInterface {
  name = 'AddSSHEnvironment1742100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 创建网络环境表
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS network_environments (
        id VARCHAR(36) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description VARCHAR(500),
        vpn_config TEXT,
        enabled BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 创建 SSH 环境表
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ssh_environments (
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

    // 创建访问映射表
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS access_mappings (
        id VARCHAR(36) PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        subdomain VARCHAR(255) NOT NULL,
        target_port INTEGER NOT NULL,
        status VARCHAR(20) DEFAULT 'inactive',
        is_shared BOOLEAN DEFAULT 0,
        ssh_environment_id VARCHAR(36) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (ssh_environment_id) REFERENCES ssh_environments(id) ON DELETE CASCADE
      )
    `);

    // 创建索引
    await queryRunner.query(`
      CREATE INDEX idx_ssh_env_network_id ON ssh_environments(network_environment_id)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_access_mapping_ssh_env_id ON access_mappings(ssh_environment_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS access_mappings`);
    await queryRunner.query(`DROP TABLE IF EXISTS ssh_environments`);
    await queryRunner.query(`DROP TABLE IF EXISTS network_environments`);
  }
}
