import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserGlobalPrompt1743300000000 implements MigrationInterface {
  name = 'AddUserGlobalPrompt1743300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const dbType = queryRunner.connection.options.type;

    if (dbType === 'sqlite') {
      await queryRunner.query(`
        ALTER TABLE users
        ADD COLUMN global_prompt_text TEXT NULL
      `);
      await queryRunner.query(`
        ALTER TABLE users
        ADD COLUMN global_prompt_updated_at DATETIME NULL
      `);
      return;
    }

    await queryRunner.query(`
      ALTER TABLE users
      ADD COLUMN global_prompt_text TEXT NULL,
      ADD COLUMN global_prompt_updated_at DATETIME NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const dbType = queryRunner.connection.options.type;

    if (dbType === 'sqlite') {
      await queryRunner.query(`
        CREATE TABLE users_new (
          id VARCHAR(36) PRIMARY KEY NOT NULL,
          username VARCHAR(100) NOT NULL UNIQUE,
          email VARCHAR(255) NOT NULL UNIQUE,
          password VARCHAR(255) NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await queryRunner.query(`
        INSERT INTO users_new (id, username, email, password, created_at, updated_at)
        SELECT id, username, email, password, created_at, updated_at
        FROM users
      `);
      await queryRunner.query(`DROP TABLE users`);
      await queryRunner.query(`ALTER TABLE users_new RENAME TO users`);
      return;
    }

    await queryRunner.query(`
      ALTER TABLE users
      DROP COLUMN global_prompt_updated_at,
      DROP COLUMN global_prompt_text
    `);
  }
}