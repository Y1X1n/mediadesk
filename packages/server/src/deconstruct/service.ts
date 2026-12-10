import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { ModelRegistry } from '../pi/models.js';
import type { RadarService, ReferenceItem } from '../radar/service.js';
import {
  ANGLE_SYSTEM_PROMPT,
  DECONSTRUCT_SYSTEM_PROMPT,
  buildAnglePrompt,
  buildDeconstructPrompt,
} from '../prompts/deconstruct.js';

export const DeconstructSchema = z.object({
  hook: z.string().min(1),
  structure: z
    .array(
      z.object({
        label: z.string(),
        summary: z.string(),
        technique: z.string(),
      }),
    )
    .min(1),
  emotionTurns: z.array(z.object({ moment: z.string(), emotion: z.string() })).default([]),
  goldenLines: z.array(z.string()).default([]),
  conversionDesign: z.string().default(''),
  limitations: z.array(z.string()).default([]),
  takeaways: z.array(z.string()).default([]),
});

export type DeconstructResult = z.infer<typeof DeconstructSchema>;

const AngleWireSchema = z.object({
  angles: z
    .array(
      z.object({
        statement: z.string().min(1),
        audience: z.string().default(''),
        locator: z.string().default(''),
        limitations: z.string().default(''),
        notes: z.string().default(''),
      }),
    )
    .min(1),
});

export interface Angle {
  id: string;
  referenceId: string | null;
  accountId: string | null;
  statement: string;
  audience: string;
  locatorText: string;
  limitations: string;
  notes: string;
  createdAt: string;
}

interface AngleRow {
  id: string;
  reference_id: string | null;
  account_id: string | null;
  statement: string;
  audience: string;
  locator_text: string;
  limitations: string;
  notes: string;
  created_at: string;
}

function rowToAngle(row: AngleRow): Angle {
  return {
    id: row.id,
    referenceId: row.reference_id,
    accountId: row.account_id,
    statement: row.statement,
    audience: row.audience,
    locatorText: row.locator_text,
    limitations: row.limitations,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', '模型未返回可解析的 JSON 结果。');
  }
  return candidate.slice(start, end + 1);
}

function assistantText(message: {
  content: ReadonlyArray<{ type: string; text?: string }>;
  stopReason: string;
  errorMessage?: string;
}): string {
  if (message.stopReason === 'error' || message.stopReason === 'aborted') {
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      message.errorMessage ?? '模型调用失败，请检查密钥与网络。',
    );
  }
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('')
    .trim();
}

export class DeconstructService {
  constructor(
    private readonly db: Db,
    private readonly radar: RadarService,
    private readonly models: ModelRegistry,
  ) {}

  async deconstruct(
    referenceId: string,
  ): Promise<{ result: DeconstructResult; reference: ReferenceItem }> {
    const reference = this.radar.get(referenceId);
    const model = await this.models.resolveWithFallback('chat');
    const message = await this.models.models.completeSimple(
      model,
      {
        systemPrompt: DECONSTRUCT_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: buildDeconstructPrompt({
              title: reference.title,
              author: reference.author,
              content: reference.contentText.length > 0 ? reference.contentText : reference.title,
            }),
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 4000, signal: AbortSignal.timeout(120_000) },
    );
    const raw = assistantText(message);
    let parsed: unknown;
    try {
      parsed = JSON.parse(extractJsonObject(raw));
    } catch (error) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        '拆解结果不是合法 JSON。',
        error instanceof Error ? error.message : raw.slice(0, 300),
      );
    }
    const result = DeconstructSchema.safeParse(parsed);
    if (!result.success) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        '拆解结果不符合约定结构，请重试。',
        JSON.stringify(result.error.issues.slice(0, 5)),
      );
    }
    this.radar.saveDeconstruct(referenceId, result.data);
    return { result: result.data, reference };
  }

  async extractAngles(referenceId: string): Promise<Angle[]> {
    const reference = this.radar.get(referenceId);
    const model = await this.models.resolveWithFallback('chat');
    const message = await this.models.models.completeSimple(
      model,
      {
        systemPrompt: ANGLE_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: buildAnglePrompt({
              title: reference.title,
              content: reference.contentText.length > 0 ? reference.contentText : reference.title,
              deconstruct: reference.deconstruct,
            }),
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 2500, signal: AbortSignal.timeout(120_000) },
    );
    const raw = assistantText(message);
    let parsed: unknown;
    try {
      parsed = JSON.parse(extractJsonObject(raw));
    } catch (error) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        '角度提取结果不是合法 JSON。',
        error instanceof Error ? error.message : raw.slice(0, 300),
      );
    }
    const wire = AngleWireSchema.safeParse(parsed);
    if (!wire.success) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        '角度提取结果不符合约定结构，请重试。',
        JSON.stringify(wire.error.issues.slice(0, 5)),
      );
    }
    const now = nowIso();
    const angles: Angle[] = [];
    for (const item of wire.data.angles) {
      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO angles (id, reference_id, account_id, statement, audience, locator_text,
            limitations, notes, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          referenceId,
          item.statement,
          item.audience,
          item.locator,
          item.limitations,
          item.notes,
          now,
        );
      angles.push({
        id,
        referenceId,
        accountId: null,
        statement: item.statement,
        audience: item.audience,
        locatorText: item.locator,
        limitations: item.limitations,
        notes: item.notes,
        createdAt: now,
      });
    }
    return angles;
  }

  listAngles(filter: { referenceId?: string; accountId?: string } = {}): Angle[] {
    if (filter.referenceId !== undefined) {
      return this.db
        .prepare('SELECT * FROM angles WHERE reference_id = ? ORDER BY created_at DESC')
        .all<AngleRow>(filter.referenceId)
        .map(rowToAngle);
    }
    if (filter.accountId !== undefined) {
      return this.db
        .prepare('SELECT * FROM angles WHERE account_id = ? ORDER BY created_at DESC')
        .all<AngleRow>(filter.accountId)
        .map(rowToAngle);
    }
    return this.db
      .prepare('SELECT * FROM angles ORDER BY created_at DESC')
      .all<AngleRow>()
      .map(rowToAngle);
  }

  getAngle(id: string): Angle {
    const row = this.db.prepare('SELECT * FROM angles WHERE id = ?').get<AngleRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `角度不存在：${id}`);
    }
    return rowToAngle(row);
  }

  createAngle(input: {
    referenceId?: string | null;
    accountId?: string | null;
    statement: string;
    audience?: string;
    locatorText?: string;
    limitations?: string;
    notes?: string;
  }): Angle {
    const statement = input.statement.trim();
    if (statement.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '角度内容不能为空。');
    }
    const id = randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO angles (id, reference_id, account_id, statement, audience, locator_text,
          limitations, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.referenceId ?? null,
        input.accountId ?? null,
        statement,
        input.audience ?? '',
        input.locatorText ?? '',
        input.limitations ?? '',
        input.notes ?? '',
        now,
      );
    return this.getAngle(id);
  }

  updateAngle(
    id: string,
    patch: {
      statement?: string;
      audience?: string;
      locatorText?: string;
      limitations?: string;
      notes?: string;
    },
  ): Angle {
    const current = this.getAngle(id);
    const next = { ...current, ...patch };
    if (next.statement.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '角度内容不能为空。');
    }
    this.db
      .prepare(
        'UPDATE angles SET statement = ?, audience = ?, locator_text = ?, limitations = ?, notes = ? WHERE id = ?',
      )
      .run(next.statement, next.audience, next.locatorText, next.limitations, next.notes, id);
    return this.getAngle(id);
  }

  deleteAngle(id: string): void {
    this.getAngle(id);
    this.db.prepare('DELETE FROM angles WHERE id = ?').run(id);
  }
}
