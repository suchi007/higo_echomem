import { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillSshEnvironmentLastCheckAt1745810000000 implements MigrationInterface {
  name = 'BackfillSshEnvironmentLastCheckAt1745810000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE ssh_environments
      SET last_check_at = COALESCE(last_active_at, last_connect_success_at)
      WHERE last_check_at IS NULL
        AND (last_active_at IS NOT NULL OR last_connect_success_at IS NOT NULL)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE ssh_environments
      SET last_check_at = NULL
      WHERE last_check_at = COALESCE(last_active_at, last_connect_success_at)
    `);
  }
}