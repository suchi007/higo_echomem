import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSshEnvironmentLastCheckAt1745800000000 implements MigrationInterface {
  name = 'AddSshEnvironmentLastCheckAt1745800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await queryRunner.query(`ALTER TABLE ssh_environments ADD COLUMN last_check_at DATETIME NULL`);
      await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_ssh_env_last_check ON ssh_environments(last_check_at)`);
      return;
    }

    await queryRunner.query(`
      ALTER TABLE ssh_environments
      ADD COLUMN last_check_at DATETIME NULL
    `);
    await queryRunner.query(`CREATE INDEX idx_ssh_env_last_check ON ssh_environments(last_check_at)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type === 'sqlite') {
      await queryRunner.query(`DROP INDEX IF EXISTS idx_ssh_env_last_check`);
      return;
    }

    await queryRunner.query(`DROP INDEX idx_ssh_env_last_check ON ssh_environments`);
    await queryRunner.query(`
      ALTER TABLE ssh_environments
      DROP COLUMN last_check_at
    `);
  }
}