CREATE TABLE "agent_context_paths" (
	"agent_id" uuid NOT NULL,
	"path" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "agent_context_paths_agent_id_path_pk" PRIMARY KEY("agent_id","path"),
	CONSTRAINT "agent_context_paths_position_check" CHECK ("agent_context_paths"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "skill_context_paths" (
	"skill_id" uuid NOT NULL,
	"path" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "skill_context_paths_skill_id_path_pk" PRIMARY KEY("skill_id","path"),
	CONSTRAINT "skill_context_paths_position_check" CHECK ("skill_context_paths"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "agent_context_paths" ADD CONSTRAINT "agent_context_paths_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_context_paths" ADD CONSTRAINT "skill_context_paths_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;