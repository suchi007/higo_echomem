import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSectionViewState1742700000000 implements MigrationInterface {
  name = 'AddSectionViewState1742700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hasViewState = await queryRunner.hasColumn('sections', 'view_state');
    if (!hasViewState) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN view_state text NULL
      `);
    }

    const hasViewStateEventId = await queryRunner.hasColumn('sections', 'view_state_event_id');
    if (!hasViewStateEventId) {
      await queryRunner.query(`
        ALTER TABLE sections
        ADD COLUMN view_state_event_id int NULL
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasViewStateEventId = await queryRunner.hasColumn('sections', 'view_state_event_id');
    if (hasViewStateEventId) {
      await queryRunner.query(`
        ALTER TABLE sections
        DROP COLUMN view_state_event_id
      `);
    }

    const hasViewState = await queryRunner.hasColumn('sections', 'view_state');
    if (hasViewState) {
      await queryRunner.query(`
        ALTER TABLE sections
        DROP COLUMN view_state
      `);
    }
  }
}
