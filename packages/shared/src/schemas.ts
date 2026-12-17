import { z } from 'zod';

export const SqlEngineSchema = z.enum([
  'sqlite',
  'postgres',
  'mysql',
  'mariadb',
  'mssql',
  'duckdb',
  'loftydb',
]);

export const SqlConnectionConfigSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  engine: SqlEngineSchema,
  host: z.string().optional(),
  port: z.number().int().positive().max(65535).optional(),
  database: z.string().optional(),
  schema: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
  credentialRef: z.string().optional(),
  filePath: z.string().optional(),
  ssl: z
    .object({
      enabled: z.boolean(),
      rejectUnauthorized: z.boolean().optional(),
      caPath: z.string().optional(),
    })
    .optional(),
  allowPublicKeyRetrieval: z.boolean().optional(),
  readOnlyDefault: z.boolean().optional(),
  timeoutMs: z.number().int().min(500).max(300000).optional(),
  maxRows: z.number().int().min(1).max(100000).optional(),
});

export const ChatMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string(),
});

export const ChatCompletionRequestSchema = z.object({
  model: z.string().min(1),
  messages: z.array(ChatMessageSchema).min(1),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  repeat_penalty: z.number().min(0.5).max(2).optional(),
  max_tokens: z.number().int().positive().max(32768).optional(),
  stream: z.boolean().optional(),
  stop: z.array(z.string()).optional(),
  response_format: z
    .object({
      type: z.enum(['json_object', 'text']),
    })
    .optional(),
});

export const RoutingPolicySchema = z.object({
  mode: z.enum(['manual', 'adaptive']),
  simpleTasksModelId: z.string().optional(),
  complexSqlModelId: z.string().optional(),
  explanationModelId: z.string().optional(),
  preferLowMemory: z.boolean(),
  avoidUnnecessaryReloads: z.boolean(),
  maxMemoryBudgetMb: z.number().int().positive().optional(),
});
