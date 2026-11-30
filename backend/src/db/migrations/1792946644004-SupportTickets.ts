import { MigrationInterface, QueryRunner } from 'typeorm';

/** Support tickets and their messages, for people who cannot sign in (design 2026-11-29). */
export class SupportTickets1792946644004 implements MigrationInterface {
  name = 'SupportTickets1792946644004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."support_topic" AS ENUM('account_suspended', 'sign_in', 'other')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."support_status" AS ENUM('open', 'answered', 'closed')`,
    );
    await queryRunner.query(`CREATE TYPE "public"."support_author" AS ENUM('requester', 'staff')`);
    await queryRunner.query(
      `CREATE TABLE "support_tickets" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "reference" character varying(10) NOT NULL, "topic" "public"."support_topic" NOT NULL, "account_email" character varying(254) NOT NULL, "user_id" uuid, "reply_email" character varying(254) NOT NULL, "status" "public"."support_status" NOT NULL, "access_token_hash" character varying(128) NOT NULL, "sent_signed_in" boolean NOT NULL DEFAULT false, "closed_at" TIMESTAMP WITH TIME ZONE, "last_email_error" character varying(255), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_message_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_942e8d8f5df86100471d2324643" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_support_tickets_reference" ON "support_tickets" ("reference") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_support_tickets_token_hash" ON "support_tickets" ("access_token_hash") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_support_tickets_status_last" ON "support_tickets" ("status", "last_message_at" DESC) `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_support_tickets_reply_email" ON "support_tickets" ("reply_email") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_support_tickets_account_email" ON "support_tickets" ("account_email") `,
    );
    await queryRunner.query(
      `CREATE TABLE "support_messages" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "ticket_id" uuid NOT NULL, "author" "public"."support_author" NOT NULL, "staff_user_id" uuid, "body" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_2aa37479e71ef29cbf4dba2b1a2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_support_messages_ticket" ON "support_messages" ("ticket_id", "created_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "support_tickets" ADD CONSTRAINT "fk_support_tickets_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "support_messages" ADD CONSTRAINT "fk_support_messages_ticket" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "support_messages" ADD CONSTRAINT "fk_support_messages_staff" FOREIGN KEY ("staff_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "support_messages" DROP CONSTRAINT "fk_support_messages_staff"`,
    );
    await queryRunner.query(
      `ALTER TABLE "support_messages" DROP CONSTRAINT "fk_support_messages_ticket"`,
    );
    await queryRunner.query(
      `ALTER TABLE "support_tickets" DROP CONSTRAINT "fk_support_tickets_user"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_support_messages_ticket"`);
    await queryRunner.query(`DROP TABLE "support_messages"`);
    await queryRunner.query(`DROP INDEX "public"."ix_support_tickets_account_email"`);
    await queryRunner.query(`DROP INDEX "public"."ix_support_tickets_reply_email"`);
    await queryRunner.query(`DROP INDEX "public"."ix_support_tickets_status_last"`);
    await queryRunner.query(`DROP INDEX "public"."uq_support_tickets_token_hash"`);
    await queryRunner.query(`DROP INDEX "public"."uq_support_tickets_reference"`);
    await queryRunner.query(`DROP TABLE "support_tickets"`);
    await queryRunner.query(`DROP TYPE "public"."support_author"`);
    await queryRunner.query(`DROP TYPE "public"."support_status"`);
    await queryRunner.query(`DROP TYPE "public"."support_topic"`);
  }
}
