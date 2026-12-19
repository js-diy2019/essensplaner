ALTER TABLE "shopping_lists" ADD COLUMN "share_token" varchar(64);--> statement-breakpoint
ALTER TABLE "shopping_lists" ADD CONSTRAINT "shopping_lists_share_token_unique" UNIQUE("share_token");