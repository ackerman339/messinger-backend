import type { MigrationInterface, QueryRunner } from 'typeorm';

export class StatusesMigration1795006000000 implements MigrationInterface {
  name = 'StatusesMigration1795006000000';

  async up(queryRunner: QueryRunner) {
    await queryRunner.query(`
      CREATE TABLE statuses (
        id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        author_id uuid REFERENCES users (id) ON DELETE SET NULL,
        ciphered_content text NOT NULL,
        iv varchar(24) NOT NULL,
        auth_tag varchar(32) NOT NULL,
        storage_key varchar(500),
        content_type varchar(100),
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL
      )
    `);
    await queryRunner.query('CREATE INDEX idx_statuses_expires_at ON statuses (expires_at)');
    await queryRunner.query('CREATE INDEX idx_statuses_author_id ON statuses (author_id)');
    await queryRunner.query(`
      CREATE TABLE status_views (
        status_id uuid NOT NULL REFERENCES statuses (id) ON DELETE CASCADE,
        viewer_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        viewed_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (status_id, viewer_id)
      )
    `);
    await queryRunner.query('CREATE INDEX idx_status_views_viewer_id ON status_views (viewer_id)');
  }

  async down(queryRunner: QueryRunner) {
    await queryRunner.query('DROP TABLE status_views');
    await queryRunner.query('DROP TABLE statuses');
  }
}
