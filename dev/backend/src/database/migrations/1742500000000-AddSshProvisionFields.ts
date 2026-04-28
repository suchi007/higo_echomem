import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSshProvisionFields1742500000000 implements MigrationInterface {
  name = 'AddSshProvisionFields1742500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN source_type VARCHAR(30) NOT NULL DEFAULT 'manual'
    `);

    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN is_default BOOLEAN NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN provision_status VARCHAR(20) NOT NULL DEFAULT 'ready'
    `);

    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN provision_error TEXT
    `);

    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN remote_home_directory VARCHAR(500)
    `);

    await queryRunner.query(`
      CREATE INDEX idx_ssh_env_owner_default ON ssh_environments(owner_user_id, is_default)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX idx_ssh_env_owner_default`);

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
        owner_user_id VARCHAR(36),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await queryRunner.query(`
      INSERT INTO ssh_environments_new (
        id, name, network_environment_id, host, port,
        username, auth_type, auth_value, owner_user_id, created_at, updated_at
      )
      SELECT
        id, name, network_environment_id, host, port,
        username, auth_type, auth_value, owner_user_id, created_at, updated_at
      FROM ssh_environments
    `);

    await queryRunner.query(`DROP TABLE ssh_environments`);
    await queryRunner.query(`ALTER TABLE ssh_environments_new RENAME TO ssh_environments`);
    await queryRunner.query(`CREATE INDEX idx_ssh_env_network_id ON ssh_environments(network_environment_id)`);
    await queryRunner.query(`CREATE INDEX idx_ssh_env_owner_user_id ON ssh_environments(owner_user_id)`);
  }
}
