import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1700000000000 implements MigrationInterface {
  name = 'InitialSchema1700000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 创建用户表
    await queryRunner.query(`
      CREATE TABLE users (
        id VARCHAR(36) PRIMARY KEY,
        username VARCHAR(100) NOT NULL UNIQUE,
        email VARCHAR(255) NOT NULL UNIQUE,
        password VARCHAR(255) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // 创建会话表
    await queryRunner.query(`
      CREATE TABLE sessions (
        id VARCHAR(36) PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        is_favorite BOOLEAN DEFAULT FALSE,
        ssh_environment_id VARCHAR(36),
        work_directory VARCHAR(500),
        user_id VARCHAR(36) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_sessions_user_id (user_id),
        INDEX idx_sessions_is_favorite (is_favorite),
        INDEX idx_sessions_updated_at (updated_at),
        CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // 创建消息表
    await queryRunner.query(`
      CREATE TABLE messages (
        seq CHAR(8) NOT NULL,
        session_id VARCHAR(36) NOT NULL,
        user_id VARCHAR(36) NOT NULL,
        context_path VARCHAR(255) NOT NULL DEFAULT '/',
        role ENUM('user', 'assistant') NOT NULL,
        content TEXT,
        reasoning TEXT,
        images JSON,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (session_id, seq),
        INDEX idx_messages_session_id (session_id),
        INDEX idx_messages_user_id (user_id),
        INDEX idx_messages_context_path (context_path),
        CONSTRAINT fk_messages_session FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
        CONSTRAINT fk_messages_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // 创建流式片段表
    await queryRunner.query(`
      CREATE TABLE chunks (
        seq VARCHAR(17) NOT NULL,
        session_id VARCHAR(36) NOT NULL,
        user_id VARCHAR(36) NOT NULL,
        context_path VARCHAR(255) NOT NULL,
        type ENUM('reasoning', 'delta', 'delta_completed') NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (session_id, seq),
        INDEX idx_chunks_session_id (session_id),
        INDEX idx_chunks_user_id (user_id),
        INDEX idx_chunks_parent_seq (session_id, SUBSTRING_INDEX(seq, '.', 1)),
        CONSTRAINT fk_chunks_session FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
        CONSTRAINT fk_chunks_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE chunks');
    await queryRunner.query('DROP TABLE messages');
    await queryRunner.query('DROP TABLE sessions');
    await queryRunner.query('DROP TABLE users');
  }
}
