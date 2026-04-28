import { MigrationInterface, QueryRunner } from 'typeorm';
import { createHash } from 'crypto';

export class ReviseAccessMappingsDomainModel1745100000000 implements MigrationInterface {
  name = 'ReviseAccessMappingsDomainModel1745100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.tryQuery(queryRunner, `ALTER TABLE access_mappings ADD COLUMN label VARCHAR(64)`);
    await this.tryQuery(queryRunner, `ALTER TABLE access_mappings ADD COLUMN env_hash VARCHAR(32)`);
    await this.tryQuery(queryRunner, `ALTER TABLE access_mappings ADD COLUMN domain VARCHAR(255)`);
    await this.tryQuery(queryRunner, `ALTER TABLE access_mappings ADD COLUMN owner_user_id VARCHAR(36)`);

    const rows: Array<{ id: string; ssh_environment_id: string; name?: string | null; label?: string | null; domain?: string | null }> =
      await queryRunner.query(`SELECT id, ssh_environment_id, name, label, domain FROM access_mappings`);

    const suffix = (process.env.BASE_DOMAIN || 'higooffice.ai')
      .trim()
      .toLowerCase()
      .replace(/^\.+/, '');
    const salt = process.env.MAPPING_ENV_HASH_SALT || 'higo-mapping';
    const usedDomains = new Set<string>();

    for (const row of rows) {
      const envHash = createHash('sha256')
        .update(`${row.ssh_environment_id}:${salt}`)
        .digest('hex')
        .slice(0, 10);

      const baseLabel = this.normalizeLabel(row.label || row.name) || `map-${row.id.slice(0, 8)}`;
      let label = baseLabel;
      let domain = `${label}-${envHash}.${suffix}`;
      let retry = 1;
      while (usedDomains.has(domain)) {
        label = `${baseLabel}-${retry}`;
        domain = `${label}-${envHash}.${suffix}`;
        retry += 1;
      }
      usedDomains.add(domain);

      const ownerRows: Array<{ owner_user_id: string | null }> = await queryRunner.query(
        `SELECT owner_user_id FROM ssh_environments WHERE id = ? LIMIT 1`,
        [row.ssh_environment_id],
      );
      const ownerUserId = ownerRows[0]?.owner_user_id || null;

      await queryRunner.query(
        `
          UPDATE access_mappings
          SET
            label = ?,
            env_hash = ?,
            domain = ?,
            owner_user_id = ?,
            subdomain = ?,
            name = ?,
            is_shared = 0
          WHERE id = ?
        `,
        [label, envHash, domain, ownerUserId, domain, label, row.id],
      );
    }

    await this.tryQuery(
      queryRunner,
      `CREATE UNIQUE INDEX idx_access_mappings_domain_unique ON access_mappings(domain)`,
    );
    await this.tryQuery(
      queryRunner,
      `CREATE UNIQUE INDEX idx_access_mappings_env_label_unique ON access_mappings(ssh_environment_id, label)`,
    );
    await this.tryQuery(
      queryRunner,
      `CREATE INDEX idx_access_mappings_owner_status ON access_mappings(owner_user_id, status)`,
    );
    await this.tryQuery(
      queryRunner,
      `CREATE INDEX idx_access_mappings_envhash_label ON access_mappings(env_hash, label)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.tryQuery(queryRunner, `DROP INDEX idx_access_mappings_envhash_label`);
    await this.tryQuery(queryRunner, `DROP INDEX idx_access_mappings_owner_status`);
    await this.tryQuery(queryRunner, `DROP INDEX idx_access_mappings_env_label_unique`);
    await this.tryQuery(queryRunner, `DROP INDEX idx_access_mappings_domain_unique`);

    await this.tryQuery(queryRunner, `ALTER TABLE access_mappings DROP COLUMN owner_user_id`);
    await this.tryQuery(queryRunner, `ALTER TABLE access_mappings DROP COLUMN domain`);
    await this.tryQuery(queryRunner, `ALTER TABLE access_mappings DROP COLUMN env_hash`);
    await this.tryQuery(queryRunner, `ALTER TABLE access_mappings DROP COLUMN label`);
  }

  private normalizeLabel(input?: string | null): string | null {
    if (!input) {
      return null;
    }
    const cleaned = input
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    if (!cleaned) {
      return null;
    }
    return cleaned.slice(0, 32);
  }

  private async tryQuery(queryRunner: QueryRunner, sql: string): Promise<void> {
    try {
      await queryRunner.query(sql);
    } catch {
      // Ignore duplicate/unsupported migration operations for compatibility across engines.
    }
  }
}
