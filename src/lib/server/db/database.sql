CREATE TABLE "article" (
	"id" text PRIMARY KEY,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"content_type" text NOT NULL,
	"path" text NOT NULL,
	"reply_count" integer DEFAULT 0 NOT NULL,
	"bookmark_count" integer DEFAULT 0 NOT NULL,
	"comment_count" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "bookmark" (
	"user_id" text NOT NULL,
	"article_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "comment" (
	"id" text PRIMARY KEY,
	"path" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"article_id" text NOT NULL,
	"content" text NOT NULL
);

CREATE TABLE "invite_code" (
	"id" serial PRIMARY KEY,
	"code" text NOT NULL CONSTRAINT "invite_code_code_unique" UNIQUE,
	"role_key" text NOT NULL,
	"inviter_id" text NOT NULL,
	"used_at" timestamp
);

CREATE TABLE "session" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"secret_hash" text NOT NULL,
	"expires_at" timestamp NOT NULL
);

CREATE TABLE "user" (
	"id" text PRIMARY KEY,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"username" text NOT NULL CONSTRAINT "user_username_unique" UNIQUE,
	"github_id" integer CONSTRAINT "user_github_id_unique" UNIQUE,
	"name" text NOT NULL CONSTRAINT "user_name_unique" UNIQUE,
	"about_me" text NOT NULL,
	"verify_code" text NOT NULL
);

CREATE TABLE "user_role" (
	"user_id" text,
	"role_key" text,
	"invited_at" timestamp DEFAULT now() NOT NULL,
	"inviter_id" text,
	CONSTRAINT "user_role_user_id_role_key_pk" PRIMARY KEY("user_id","role_key")
);

CREATE UNIQUE INDEX "article_title_idx" ON "article" ("title","user_id");
CREATE INDEX "article_user_id_idx" ON "article" ("user_id");
CREATE INDEX "article_path_idx" ON "article" ("path");
CREATE INDEX "bookmark_user_id_idx" ON "bookmark" ("user_id");
CREATE INDEX "bookmark_article_id_idx" ON "bookmark" ("article_id");
CREATE INDEX "comment_article_id_idx" ON "comment" ("article_id");
CREATE INDEX "comment_user_id_idx" ON "comment" ("user_id");
CREATE INDEX "comment_path_idx" ON "comment" ("path");
CREATE INDEX "invite_code_inviter_id_idx" ON "invite_code" ("inviter_id");
CREATE INDEX "session_user_id_idx" ON "session" ("user_id");
CREATE INDEX "expires_at_idx" ON "session" ("expires_at");
CREATE INDEX "user_role_inviter_id_idx" ON "user_role" ("inviter_id");
