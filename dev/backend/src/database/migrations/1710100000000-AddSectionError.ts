import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSectionError1710100000000 implements MigrationInterface {
  name = 'AddSectionError1710100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 添加 error 字段到 sections 表
    const hasErrorColumn = await queryRunner.hasColumn('sections', 'error');
    if (!hasErrorColumn) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN error TEXT
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasErrorColumn = await queryRunner.hasColumn('sections', 'error');
    if (hasErrorColumn) {
      await queryRunner.query(`ALTER TABLE sections DROP COLUMN error`);
    }
  }
}
