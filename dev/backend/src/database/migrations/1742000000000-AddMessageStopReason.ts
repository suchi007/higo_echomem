import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMessageStopReason1742000000000 implements MigrationInterface {
  name = 'AddMessageStopReason1742000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 添加 stop_reason 字段到 messages 表
    const hasStopReasonColumn = await queryRunner.hasColumn('messages', 'stop_reason');
    if (!hasStopReasonColumn) {
      await queryRunner.query(`
        ALTER TABLE messages
        ADD COLUMN stop_reason VARCHAR(20) NULL
      `);
      console.log('Added stop_reason column to messages table');
    }

    // 添加 error 字段到 messages 表
    const hasErrorColumn = await queryRunner.hasColumn('messages', 'error');
    if (!hasErrorColumn) {
      await queryRunner.query(`
        ALTER TABLE messages
        ADD COLUMN error TEXT NULL
      `);
      console.log('Added error column to messages table');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 删除 error 字段
    const hasErrorColumn = await queryRunner.hasColumn('messages', 'error');
    if (hasErrorColumn) {
      await queryRunner.query(`ALTER TABLE messages DROP COLUMN error`);
    }

    // 删除 stop_reason 字段
    const hasStopReasonColumn = await queryRunner.hasColumn('messages', 'stop_reason');
    if (hasStopReasonColumn) {
      await queryRunner.query(`ALTER TABLE messages DROP COLUMN stop_reason`);
    }
  }
}
