-- Legacy pr_intent rows predate M3 provenance (head_sha NOT NULL has no default) and are
-- re-derivable; the table was never written by app code, so clear it before the new columns.
DELETE FROM "pr_intent";--> statement-breakpoint
ALTER TABLE "pr_intent" ALTER COLUMN "intent" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_requests" ADD COLUMN "linked_refs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "findings" ADD COLUMN "scope" text;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "confidence" text;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "missing_context" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "head_sha" text NOT NULL;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "tokens_in" integer;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "tokens_out" integer;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "cost_usd" double precision;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "status" text DEFAULT 'ready' NOT NULL;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "pr_intent" ADD COLUMN "derived_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_linked_refs_check" CHECK (jsonb_typeof("pull_requests"."linked_refs") = 'array');--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_scope_check" CHECK ("findings"."scope" IN ('in', 'out'));--> statement-breakpoint
ALTER TABLE "pr_intent" ADD CONSTRAINT "pr_intent_confidence_check" CHECK ("pr_intent"."confidence" IN ('high', 'medium', 'low'));--> statement-breakpoint
ALTER TABLE "pr_intent" ADD CONSTRAINT "pr_intent_status_check" CHECK ("pr_intent"."status" IN ('ready', 'failed'));--> statement-breakpoint
ALTER TABLE "pr_intent" ADD CONSTRAINT "pr_intent_ready_check" CHECK ("pr_intent"."status" = 'failed' OR ("pr_intent"."intent" IS NOT NULL AND "pr_intent"."confidence" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "pr_intent" ADD CONSTRAINT "pr_intent_failed_check" CHECK ("pr_intent"."status" = 'ready' OR "pr_intent"."error" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "pr_intent" ADD CONSTRAINT "pr_intent_sources_check" CHECK (jsonb_typeof("pr_intent"."sources") = 'array');--> statement-breakpoint
ALTER TABLE "pr_intent" ADD CONSTRAINT "pr_intent_missing_context_check" CHECK (jsonb_typeof("pr_intent"."missing_context") = 'array');