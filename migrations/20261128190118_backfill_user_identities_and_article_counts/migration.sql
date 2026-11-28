-- Copies each user's GitHub link into user_identity, keeping the user's creation time. An identity that already exists
-- is left unchanged. user.github_id stays in place; the code no longer reads it.
INSERT INTO "user_identity" ("provider", "subject", "user_id", "created_at")
SELECT 'github', "github_id"::text, "id", "created_at"
FROM "user"
WHERE "github_id" IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Recounts every article's comments, bookmarks, and direct replies. An article's path ends with its own ID, so a direct
-- reply's path is the parent's path followed by the reply's ID and a slash.
UPDATE "article" AS "a"
SET
	"comment_count" = (SELECT count(*) FROM "comment" AS "c" WHERE "c"."article_id" = "a"."id"),
	"bookmark_count" = (SELECT count(*) FROM "bookmark" AS "b" WHERE "b"."article_id" = "a"."id"),
	"reply_count" = (SELECT count(*) FROM "article" AS "r" WHERE "r"."path" = "a"."path" || "r"."id" || '/');
