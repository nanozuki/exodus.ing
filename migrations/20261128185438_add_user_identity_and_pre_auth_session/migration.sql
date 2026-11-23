CREATE TABLE "pre_auth_session" (
	"id" text PRIMARY KEY,
	"secret_hash" text NOT NULL,
	"purpose" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_identity" (
	"provider" text,
	"subject" text,
	"user_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_identity_pkey" PRIMARY KEY("subject","provider")
);
--> statement-breakpoint
CREATE INDEX "user_identity_user_id_idx" ON "user_identity" ("user_id");