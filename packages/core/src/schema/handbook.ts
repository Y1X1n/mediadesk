import { z } from 'zod';
import { accountIdSchema, isoUtcSchema, parseContract, relativePathSchema, schemaVersionSchema } from './common.js';

const personaSchema = z
  .object({
    role: z.string().max(200),
    target_audience: z.string().max(200),
    catchphrases: z.array(z.string().min(1)).max(20).optional(),
    conversion_cta: z.string().max(200).optional(),
    taboo_words: z.array(z.string().min(1)).max(100).optional(),
  })
  .strict();

const durationRangeSchema = z.tuple([z.number().min(5), z.number().max(600)]).refine((range) => {
  const [min, max] = range;
  return min < max;
}, { message: 'target_duration_sec 必须满足 5 <= min < max <= 600' });

const editingRulesSchema = z
  .object({
    master_template: relativePathSchema,
    hook_strategy: z.enum(['pull_climax_to_front', 'chronological']).optional(),
    max_hook_sec: z.number().min(0.5).max(10).optional(),
    target_duration_sec: durationRangeSchema.optional(),
    max_static_shot_sec: z.number().min(1).max(30).optional(),
    jump_cut_scale: z.number().min(1).max(1.5).optional(),
    max_silence_ms: z.number().int().min(0).max(2000).optional(),
    keep_ambient_real_sound: z.boolean().optional(),
    subtitle_max_chars_per_line: z.number().int().min(5).max(30).optional(),
    sfx_policy: z.enum(['minimal_realistic', 'energetic', 'none']).optional(),
  })
  .strict();

const learnedPatternSchema = z
  .object({
    id: z.string().min(1),
    pattern: z.string().min(1),
    evidence: z.string().min(1),
    confidence: z.number().min(0).max(1),
    source_sheet_id: z.string().min(1),
    learned_at: isoUtcSchema,
  })
  .strict();

export const handbookSchema = z
  .object({
    schema_version: schemaVersionSchema,
    account_id: accountIdSchema,
    display_name: z.string().min(1).max(40).optional(),
    mode: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    mode_label: z.string().max(40).optional(),
    matrix_group_id: z.string().regex(/^[a-z][a-z0-9_]{2,31}$/).optional(),
    persona: personaSchema,
    editing_rules: editingRulesSchema,
    learned_patterns: z.array(learnedPatternSchema).optional(),
  })
  .strict();

export type Handbook = z.infer<typeof handbookSchema>;
export type Persona = z.infer<typeof personaSchema>;
export type EditingRules = z.infer<typeof editingRulesSchema>;
export type LearnedPattern = z.infer<typeof learnedPatternSchema>;

export function parseHandbook(value: unknown): Handbook {
  return parseContract(handbookSchema, value, 'handbook');
}