import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MessageDetailsMigration1795005000000 implements MigrationInterface {
  name = 'MessageDetailsMigration1795005000000';

  async up(queryRunner: QueryRunner) {
    await queryRunner.query(
      'ALTER TABLE messages ADD COLUMN has_message_details boolean NOT NULL DEFAULT false'
    );
  }

  async down(queryRunner: QueryRunner) {
    const rows = (await queryRunner.query(
      'SELECT 1 FROM messages WHERE has_message_details LIMIT 1'
    )) as unknown[];
    if (rows.length)
      throw new Error('Messages with reply or forward details require this migration');
    await queryRunner.query('ALTER TABLE messages DROP COLUMN has_message_details');
  }
}
