/**
 * brief ports — what the PR Brief use case needs from the outside, as narrow slices of the
 * ports of the modules that own the facts. The service never reaches the database, GitHub or
 * the index directly.
 */
import type {
  BlastRadiusResponse,
  LLMProvider,
  PrBriefRecord,
  PrDetail,
  Provider,
} from '@devdigest/shared';
import type { AgentsPort } from '../agents/ports.js';
import type { IntentPort } from '../intent/ports.js';
import type { ResolvedProjectContext } from '../project-context/ports.js';
import type { PullsPort } from '../pulls/ports.js';
import type { SettingsReader } from '../settings/ports.js';

/** Minimal structured logger (pino-compatible: `(obj, msg)`). */
export type BriefLogger = {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
  debug: (obj: unknown, msg?: string) => void;
};

/** Persistence of generated briefs (`brief/repository.ts`, Drizzle). One row per PR. */
export interface BriefStore {
  /** The stored JSON as it is: the service validates it against the current contract. */
  get(prId: string): Promise<unknown | null>;
  /** Upsert on `pr_id`. */
  save(prId: string, record: PrBriefRecord): Promise<void>;
}

export interface BriefDeps {
  store: BriefStore;
  /** Workspace-scoped lookup; null for an unknown or foreign PR. */
  pulls: Pick<PullsPort, 'findPull'>;
  /** PR detail and where it came from (`github` answered, or the `stored` snapshot). */
  loadDetail(workspaceId: string, prId: string): Promise<{ detail: PrDetail; source: 'github' | 'stored' }>;
  blast(workspaceId: string, prId: string): Promise<BlastRadiusResponse>;
  /** Read-only: the brief never starts an intent derivation. */
  intent: Pick<IntentPort, 'peek'>;
  agents: Pick<AgentsPort, 'listEnabled'>;
  projectContext: {
    forRun(workspaceId: string, repoId: string, agentId: string): Promise<ResolvedProjectContext>;
  };
  /** The `risk_brief` feature model is resolved from the workspace settings. */
  settings: SettingsReader;
  /** Throws (ConfigError) when the provider's key is not configured. */
  llm: (id: Provider) => Promise<LLMProvider>;
  countTokens: (text: string) => number;
  now: () => Date;
}
