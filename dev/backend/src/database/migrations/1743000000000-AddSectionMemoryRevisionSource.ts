import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSectionMemoryRevisionSource1743000000000 implements MigrationInterface {
  name = 'AddSectionMemoryRevisionSource1743000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hasRevision = await queryRunner.hasColumn('sections', 'memory_revision');
    if (!hasRevision) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN memory_revision INT NOT NULL DEFAULT 1
      `);
    }

    const hasSource = await queryRunner.hasColumn('sections', 'memory_source');
    if (!hasSource) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN memory_source VARCHAR(16) NULL
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasSource = await queryRunner.hasColumn('sections', 'memory_source');
    if (hasSource) {
      await queryRunner.query('ALTER TABLE sections DROP COLUMN memory_source');
    }

    const hasRevision = await queryRunner.hasColumn('sections', 'memory_revision');
    if (hasRevision) {
      await queryRunner.query('ALTER TABLE sections DROP COLUMN memory_revision');
    }
  }
}
