import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CallUserDeletionMigration1795007000000 implements MigrationInterface {
  name = 'CallUserDeletionMigration1795007000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await this.replaceForeignKeys(queryRunner, 'CASCADE');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await this.replaceForeignKeys(queryRunner, 'RESTRICT');
  }

  private async replaceForeignKeys(
    queryRunner: QueryRunner,
    onDelete: 'CASCADE' | 'RESTRICT'
  ): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "calls"
        DROP CONSTRAINT "FK_8d8b052cf7b6c41b6081c28e3f7",
        DROP CONSTRAINT "FK_fbb74a6e36357bfec4f668b18ae",
        ADD CONSTRAINT "FK_8d8b052cf7b6c41b6081c28e3f7"
          FOREIGN KEY ("caller_id") REFERENCES "users" ("id") ON DELETE ${onDelete},
        ADD CONSTRAINT "FK_fbb74a6e36357bfec4f668b18ae"
          FOREIGN KEY ("callee_id") REFERENCES "users" ("id") ON DELETE ${onDelete}
    `);
    await queryRunner.query(`
      ALTER TABLE "call_negotiations"
        DROP CONSTRAINT "FK_6a210cb88b6a17d6efdfd33779c",
        ADD CONSTRAINT "FK_6a210cb88b6a17d6efdfd33779c"
          FOREIGN KEY ("offerer_id") REFERENCES "users" ("id") ON DELETE ${onDelete}
    `);
  }
}
