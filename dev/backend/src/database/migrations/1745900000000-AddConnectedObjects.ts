import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddConnectedObjects1745900000000 implements MigrationInterface {
  name = 'AddConnectedObjects1745900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE IF NOT EXISTS connected_objects (
          id varchar(36) NOT NULL PRIMARY KEY,
          created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          user_id varchar(36) NOT NULL,
          object_type varchar(64) NOT NULL,
          object_idempotency_key varchar(128) NOT NULL,
          display_name varchar(255) NOT NULL DEFAULT '连接对象',
          metadata text NULL,
          state varchar(32) NOT NULL DEFAULT 'online',
          last_heartbeat_at datetime NULL,
          stale_at datetime NULL,
          cleanup_at datetime NULL,
          CONSTRAINT uk_user_object_key UNIQUE (user_id, object_type, object_idempotency_key)
        )
      `);

      await queryRunner.query(`
        CREATE TABLE IF NOT EXISTS connected_tool_definitions (
          id varchar(36) NOT NULL PRIMARY KEY,
          created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          tool_key varchar(160) NOT NULL,
          object_type varchar(64) NOT NULL,
          normalized_schema text NOT NULL,
          signature_hash varchar(64) NOT NULL,
          CONSTRAINT uk_connected_tool_key UNIQUE (tool_key)
        )
      `);

      await queryRunner.query(`
        CREATE TABLE IF NOT EXISTS connected_object_tool_bindings (
          id varchar(36) NOT NULL PRIMARY KEY,
          created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          object_id varchar(36) NOT NULL,
          tool_key varchar(160) NOT NULL,
          tool_name varchar(120) NOT NULL,
          description varchar(2000) NOT NULL,
          input_schema text NULL,
          enabled integer NOT NULL DEFAULT 1,
          CONSTRAINT uk_object_tool_name UNIQUE (object_id, tool_name)
        )
      `);

      await queryRunner.query(`
        CREATE TABLE IF NOT EXISTS connected_object_tool_call_results (
          id varchar(36) NOT NULL PRIMARY KEY,
          created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          object_id varchar(36) NOT NULL,
          call_id varchar(120) NOT NULL,
          tool_name varchar(120) NOT NULL,
          args_payload text NULL,
          ok integer NULL,
          result_payload text NULL,
          error_message varchar(4000) NULL,
          CONSTRAINT uk_connected_object_call UNIQUE (object_id, call_id)
        )
      `);

      await queryRunner.query('CREATE INDEX IF NOT EXISTS idx_connected_objects_state ON connected_objects (state)');
      await queryRunner.query('CREATE INDEX IF NOT EXISTS idx_connected_objects_user_updated ON connected_objects (user_id, updated_at)');
      return;
    }

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS connected_objects (
        id varchar(36) NOT NULL,
        created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        user_id varchar(36) NOT NULL,
        object_type varchar(64) NOT NULL,
        object_idempotency_key varchar(128) NOT NULL,
        display_name varchar(255) NOT NULL DEFAULT '连接对象',
        metadata text NULL,
        state varchar(32) NOT NULL DEFAULT 'online',
        last_heartbeat_at datetime NULL,
        stale_at datetime NULL,
        cleanup_at datetime NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_user_object_key (user_id, object_type, object_idempotency_key)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS connected_tool_definitions (
        id varchar(36) NOT NULL,
        created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        tool_key varchar(160) NOT NULL,
        object_type varchar(64) NOT NULL,
        normalized_schema text NOT NULL,
        signature_hash varchar(64) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_connected_tool_key (tool_key)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS connected_object_tool_bindings (
        id varchar(36) NOT NULL,
        created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        object_id varchar(36) NOT NULL,
        tool_key varchar(160) NOT NULL,
        tool_name varchar(120) NOT NULL,
        description varchar(2000) NOT NULL,
        input_schema text NULL,
        enabled tinyint NOT NULL DEFAULT 1,
        PRIMARY KEY (id),
        UNIQUE KEY uk_object_tool_name (object_id, tool_name)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS connected_object_tool_call_results (
        id varchar(36) NOT NULL,
        created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        object_id varchar(36) NOT NULL,
        call_id varchar(120) NOT NULL,
        tool_name varchar(120) NOT NULL,
        args_payload text NULL,
        ok tinyint NULL,
        result_payload text NULL,
        error_message varchar(4000) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_connected_object_call (object_id, call_id)
      )
    `);

    await queryRunner.query('CREATE INDEX idx_connected_objects_state ON connected_objects (state)');
    await queryRunner.query('CREATE INDEX idx_connected_objects_user_updated ON connected_objects (user_id, updated_at)');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';
    if (isSqlite) {
      await queryRunner.query('DROP INDEX IF EXISTS idx_connected_objects_user_updated');
      await queryRunner.query('DROP INDEX IF EXISTS idx_connected_objects_state');
    } else {
      await queryRunner.query('DROP INDEX idx_connected_objects_user_updated ON connected_objects');
      await queryRunner.query('DROP INDEX idx_connected_objects_state ON connected_objects');
    }
    await queryRunner.query('DROP TABLE IF EXISTS connected_object_tool_call_results');
    await queryRunner.query('DROP TABLE IF EXISTS connected_object_tool_bindings');
    await queryRunner.query('DROP TABLE IF EXISTS connected_tool_definitions');
    await queryRunner.query('DROP TABLE IF EXISTS connected_objects');
  }
}
