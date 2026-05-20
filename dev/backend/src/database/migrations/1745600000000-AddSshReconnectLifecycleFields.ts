import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSshReconnectLifecycleFields1745600000000 implements MigrationInterface {
  name = 'AddSshReconnectLifecycleFields1745600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN last_connect_success_at DATETIME NULL`);
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN reconnect_state VARCHAR(20) NOT NULL DEFAULT 'idle'`);
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN reconnect_started_at DATETIME NULL`);
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN reconnect_failure_count INTEGER NOT NULL DEFAULT 0`);
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN reconnect_first_failure_at DATETIME NULL`);
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN reconnect_last_attempt_at DATETIME NULL`);
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN reconnect_next_attempt_at DATETIME NULL`);
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN reconnect_last_error TEXT NULL`);
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN reconnect_dead_at DATETIME NULL`);
      await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_ssh_env_reconnect_state ON ssh_environments(reconnect_state)`);
      await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_ssh_env_last_success ON ssh_environments(last_connect_success_at)`);
      return;
    }

    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN last_connect_success_at DATETIME NULL,
      ADD COLUMN reconnect_state VARCHAR(20) NOT NULL DEFAULT 'idle',
      ADD COLUMN reconnect_started_at DATETIME NULL,
      ADD COLUMN reconnect_failure_count INT NOT NULL DEFAULT 0,
      ADD COLUMN reconnect_first_failure_at DATETIME NULL,
      ADD COLUMN reconnect_last_attempt_at DATETIME NULL,
      ADD COLUMN reconnect_next_attempt_at DATETIME NULL,
      ADD COLUMN reconnect_last_error TEXT NULL,
      ADD COLUMN reconnect_dead_at DATETIME NULL
    `);
    await queryRunner.query(`CREATE INDEX idx_ssh_env_reconnect_state ON ssh_environments(reconnect_state)`);
    await queryRunner.query(`CREATE INDEX idx_ssh_env_last_success ON ssh_environments(last_connect_success_at)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await queryRunner.query(`DROP INDEX IF EXISTS idx_ssh_env_reconnect_state`);
      await queryRunner.query(`DROP INDEX IF EXISTS idx_ssh_env_last_success`);
      return;
    }

    await queryRunner.query(`DROP INDEX idx_ssh_env_reconnect_state ON ssh_environments`);
    await queryRunner.query(`DROP INDEX idx_ssh_env_last_success ON ssh_environments`);
    await queryRunner.query(`
      ALTER TABLE ssh_environments
      DROP COLUMN reconnect_dead_at,
      DROP COLUMN reconnect_last_error,
      DROP COLUMN reconnect_next_attempt_at,
      DROP COLUMN reconnect_last_attempt_at,
      DROP COLUMN reconnect_first_failure_at,
      DROP COLUMN reconnect_failure_count,
      DROP COLUMN reconnect_started_at,
      DROP COLUMN reconnect_state,
      DROP COLUMN last_connect_success_at
    `);
  }
}
