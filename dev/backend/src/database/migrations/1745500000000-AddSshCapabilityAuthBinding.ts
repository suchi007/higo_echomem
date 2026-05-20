import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSshCapabilityAuthBinding1745500000000 implements MigrationInterface {
  name = 'AddSshCapabilityAuthBinding1745500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await queryRunner.query(`
        CREATE TABLE IF NOT EXISTS ssh_capability_auth_binding (
          id VARCHAR(36) PRIMARY KEY NOT NULL,
          created_at DATETIME NOT NULL DEFAULT (datetime('now')),
          updated_at DATETIME NOT NULL DEFAULT (datetime('now')),
          session_id VARCHAR(36) NOT NULL,
          ssh_environment_id VARCHAR(36) NOT NULL,
          context_path VARCHAR(255) NOT NULL,
          execution_id VARCHAR(64) NOT NULL,
          mapping_id VARCHAR(64) NOT NULL,
          auth_key_hash VARCHAR(128) NOT NULL,
          auth_key_encrypted TEXT NOT NULL,
          allowed_methods_json TEXT NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'active'
        )
      `);

      await queryRunner.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_cap_auth_binding_scope ON ssh_capability_auth_binding(session_id, ssh_environment_id, context_path)`,
      );
      await queryRunner.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_cap_auth_binding_key_hash ON ssh_capability_auth_binding(auth_key_hash)`,
      );
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS idx_cap_auth_binding_status ON ssh_capability_auth_binding(status)`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ssh_capability_auth_binding (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        session_id VARCHAR(36) NOT NULL,
        ssh_environment_id VARCHAR(36) NOT NULL,
        context_path VARCHAR(255) NOT NULL,
        execution_id VARCHAR(64) NOT NULL,
        mapping_id VARCHAR(64) NOT NULL,
        auth_key_hash VARCHAR(128) NOT NULL,
        auth_key_encrypted TEXT NOT NULL,
        allowed_methods_json TEXT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        PRIMARY KEY (id),
        UNIQUE KEY idx_cap_auth_binding_scope (session_id, ssh_environment_id, context_path),
        UNIQUE KEY idx_cap_auth_binding_key_hash (auth_key_hash),
        KEY idx_cap_auth_binding_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS ssh_capability_auth_binding`);
  }
}
