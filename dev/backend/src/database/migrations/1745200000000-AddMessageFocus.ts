import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMessageFocus1745200000000 implements MigrationInterface {
  name = 'AddMessageFocus1745200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hasFocusColumn = await queryRunner.hasColumn('messages', 'focus');
    if (!hasFocusColumn) {
      await queryRunner.query(`
        ALTER TABLE messages
        ADD COLUMN focus TEXT NULL
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasFocusColumn = await queryRunner.hasColumn('messages', 'focus');
    if (hasFocusColumn) {
      await queryRunner.query(`ALTER TABLE messages DROP COLUMN focus`);
    }
  }
}
