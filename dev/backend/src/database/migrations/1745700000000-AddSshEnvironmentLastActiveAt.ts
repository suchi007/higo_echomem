import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSshEnvironmentLastActiveAt1745700000000 implements MigrationInterface {
  name = 'AddSshEnvironmentLastActiveAt1745700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN last_active_at DATETIME NULL`);
      await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_ssh_env_last_active ON ssh_environments(last_active_at)`);
      return;
    }

    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN last_active_at DATETIME NULL
    `);
    await queryRunner.query(`CREATE INDEX idx_ssh_env_last_active ON ssh_environments(last_active_at)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await queryRunner.query(`DROP INDEX IF EXISTS idx_ssh_env_last_active`);
      return;
    }

    await queryRunner.query(`DROP INDEX idx_ssh_env_last_active ON ssh_environments`);
    await queryRunner.query(`
      ALTER TABLE ssh_environments
      DROP COLUMN last_active_at
    `);
  }
}
