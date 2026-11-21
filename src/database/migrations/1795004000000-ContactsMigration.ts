import { MigrationInterface, QueryRunner } from 'typeorm';

export class ContactsMigration1795004000000 implements MigrationInterface {
  name = 'ContactsMigration1795004000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "contacts" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "owner_id" uuid NOT NULL,
        "contact_user_id" uuid NOT NULL,
        "name" varchar(100),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_contacts_owner_contact_user" UNIQUE ("owner_id", "contact_user_id"),
        CONSTRAINT "ck_contacts_distinct_users" CHECK ("owner_id" <> "contact_user_id"),
        CONSTRAINT "fk_contacts_owner" FOREIGN KEY ("owner_id") REFERENCES "users" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_contacts_contact_user" FOREIGN KEY ("contact_user_id") REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "idx_contacts_contact_user_id" ON "contacts" ("contact_user_id")'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "contacts"');
  }
}
