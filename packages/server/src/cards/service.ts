import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import { CARD_THEMES, renderCardSlideHtml } from './templates.js';
import type { CardDeck, CardSlide, CardThemeId } from './types.js';

const AiSlideSchema = z.object({
  kind: z.enum(['cover', 'step', 'list', 'quote', 'summary']),
  kicker: z.string(),
  heading: z.string().min(1).max(24),
  body: z.string().max(160),
  bullets: z.array(z.string()).max(5),
  highlightBox: z.string().max(80),
  footnote: z.string(),
});
const GenerateSchema = z.object({ slides: z.array(AiSlideSchema).min(4).max(8) });

type AiSlide = z.infer<typeof AiSlideSchema>;

export interface CardDeckSummary {
  id: string;
  title: string;
  projectId: string | null;
  themeId: CardThemeId;
  slideCount: number;
  exportDirRelPath: string | null;
  updatedAt: string;
}

interface DeckRow {
  id: string;
  project_id: string | null;
  account_id: string | null;
  title: string;
  deck_type: string;
  theme_id: string;
  publish_status: string;
  cards_json: string;
  export_dir_rel_path: string | null;
  created_at: string;
  updated_at: string;
}

function themeOf(value: string): CardThemeId {
  return value in CARD_THEMES ? (value as CardThemeId) : 'editorial_paper';
}

function parseSlides(json: string): CardSlide[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is CardSlide => typeof item === 'object' && item !== null)
      .map((slide, index) => ({
        ...slide,
        index: index + 1,
        bullets: Array.isArray(slide.bullets) ? slide.bullets : [],
        imageDataUrl: slide.imageDataUrl ?? null,
        imageRelPath: slide.imageRelPath ?? null,
      }));
  } catch {
    return [];
  }
}

function rowToDeck(row: DeckRow): CardDeck {
  return {
    id: row.id,
    projectId: row.project_id,
    accountId: row.account_id,
    title: row.title,
    deckType: row.deck_type,
    themeId: themeOf(row.theme_id),
    publishStatus: row.publish_status,
    slides: parseSlides(row.cards_json),
    exportDirRelPath: row.export_dir_rel_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class CardsService {
  constructor(
    private readonly db: Db,
    private readonly models: ModelRegistry,
  ) {}

  listDecks(filter: { projectId?: string } = {}): CardDeckSummary[] {
    const rows =
      filter.projectId === undefined
        ? this.db.prepare('SELECT * FROM card_decks ORDER BY updated_at DESC').all<DeckRow>()
        : this.db
            .prepare('SELECT * FROM card_decks WHERE project_id = ? ORDER BY updated_at DESC')
            .all<DeckRow>(filter.projectId);
    return rows.map((row) => {
      const deck = rowToDeck(row);
      return {
        id: deck.id,
        title: deck.title,
        projectId: deck.projectId,
        themeId: deck.themeId,
        slideCount: deck.slides.length,
        exportDirRelPath: deck.exportDirRelPath,
        updatedAt: deck.updatedAt,
      };
    });
  }

  getDeck(id: string): CardDeck {
    const row = this.db.prepare('SELECT * FROM card_decks WHERE id = ?').get<DeckRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `贴图作品不存在：${id}`);
    }
    return rowToDeck(row);
  }

  createDeck(input: {
    title: string;
    projectId?: string | null;
    accountId?: string | null;
    themeId?: string;
    slides?: Array<Partial<CardSlide>>;
  }): CardDeck {
    const title = input.title.trim();
    if (title.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '贴图标题不能为空。');
    }
    const id = randomUUID();
    const now = nowIso();
    const slides =
      input.slides === undefined
        ? [
            {
              id: randomUUID(),
              index: 1,
              kind: 'cover' as const,
              kicker: 'COVER',
              heading: title.slice(0, 24),
              body: '',
              bullets: [],
              highlightBox: '',
              imageDataUrl: null,
              imageRelPath: null,
              footnote: '',
            },
          ]
        : input.slides.map((slide, index) => this.normalizeSlide(slide, index));
    this.db
      .prepare(
        `INSERT INTO card_decks (id, project_id, account_id, title, deck_type, theme_id,
          publish_status, cards_json, export_dir_rel_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'cards', ?, 'unpublished', ?, NULL, ?, ?)`,
      )
      .run(
        id,
        input.projectId ?? null,
        input.accountId ?? null,
        title,
        themeOf(input.themeId ?? 'editorial_paper'),
        JSON.stringify(slides),
        now,
        now,
      );
    return this.getDeck(id);
  }

  private normalizeSlide(slide: Partial<CardSlide>, index: number): CardSlide {
    return {
      id: slide.id ?? randomUUID(),
      index: index + 1,
      kind: slide.kind ?? (index === 0 ? 'cover' : 'step'),
      kicker: slide.kicker ?? '',
      heading: slide.heading ?? '',
      body: slide.body ?? '',
      bullets: (slide.bullets ?? []).slice(0, 5),
      highlightBox: slide.highlightBox ?? '',
      imageDataUrl: slide.imageDataUrl ?? null,
      imageRelPath: slide.imageRelPath ?? null,
      footnote: slide.footnote ?? '',
    };
  }

  async generateSlides(deckId: string, sourceText: string, count: 4 | 6 | 8): Promise<CardDeck> {
    const deck = this.getDeck(deckId);
    if (sourceText.trim().length < 20) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '源稿太短，无法拆卡。');
    }
    const generated = await completeStructuredJson({
      models: this.models,
      schema: GenerateSchema,
      systemPrompt: `你是小绿书图文卡片编导。把源稿拆成 ${count} 张 3:4 知识卡片：
- 第 1 张固定 kind='cover'（主标题 ≤18 字极具点击欲，副标题点明收益）；
- 中间卡为 step 或 list（每卡正文 ≤120 字，3-4 条精炼短要点，避免大段文字溢出 540×720 画布）；
- 最后 1 张固定 kind='summary'（行动清单 + 互动收尾）。
只输出 JSON：{"slides":[{"kind":"cover","kicker":"","heading":"","body":"","bullets":[""],"highlightBox":"","footnote":""}]}，slides 数量必须正好 ${count}。`,
      userPrompt: `源稿：\n${sourceText.slice(0, 6000)}`,
      kind: 'chat',
      maxTokens: 4000,
    });
    const slides = generated.slides;
    if (slides.length !== count) {
      throw new MediaDeskError(
        'ERR_AI_SCHEMA_INVALID',
        `AI 返回 ${slides.length} 张卡，预期 ${count} 张，请重试。`,
      );
    }
    const normalized = slides.map((slide: AiSlide, index: number) => {
      const kind: CardSlide['kind'] =
        index === 0 ? 'cover' : index === slides.length - 1 ? 'summary' : slide.kind;
      return this.normalizeSlide(
        {
          kind,
          kicker: slide.kicker,
          heading: slide.heading.slice(0, 24),
          body: slide.body,
          bullets: slide.bullets,
          highlightBox: slide.highlightBox,
          footnote: slide.footnote,
        },
        index,
      );
    });
    this.db
      .prepare('UPDATE card_decks SET cards_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(normalized), nowIso(), deck.id);
    return this.getDeck(deckId);
  }

  updateDeck(
    id: string,
    patch: {
      title?: string;
      themeId?: string;
      slides?: Array<Partial<CardSlide>>;
      publishStatus?: string;
      exportDirRelPath?: string | null;
    },
  ): CardDeck {
    const current = this.getDeck(id);
    const slides =
      patch.slides === undefined
        ? current.slides
        : patch.slides.map((slide, index) => this.normalizeSlide(slide, index));
    this.db
      .prepare(
        `UPDATE card_decks SET title = ?, theme_id = ?, cards_json = ?, publish_status = ?,
          export_dir_rel_path = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        patch.title?.trim() || current.title,
        themeOf(patch.themeId ?? current.themeId),
        JSON.stringify(slides),
        patch.publishStatus ?? current.publishStatus,
        patch.exportDirRelPath === undefined ? current.exportDirRelPath : patch.exportDirRelPath,
        nowIso(),
        id,
      );
    return this.getDeck(id);
  }

  deleteDeck(id: string): void {
    this.getDeck(id);
    this.db.prepare('DELETE FROM card_decks WHERE id = ?').run(id);
  }

  renderSlideHtml(slide: CardSlide, themeId: string, total: number): string {
    return renderCardSlideHtml(slide, themeOf(themeId), total);
  }

  exportMarkdown(deckId: string): string {
    const deck = this.getDeck(deckId);
    const lines = [
      `# ${deck.title}`,
      `\n主题：${CARD_THEMES[deck.themeId].name} · 共 ${deck.slides.length} 张\n`,
    ];
    for (const slide of deck.slides) {
      lines.push(`\n## P${String(slide.index).padStart(2, '0')} ${slide.heading}`);
      if (slide.kicker.length > 0) lines.push(`*${slide.kicker}*`);
      if (slide.body.length > 0) lines.push('', slide.body);
      for (const bullet of slide.bullets) lines.push(`- ${bullet}`);
      if (slide.highlightBox.length > 0) lines.push('', `> ${slide.highlightBox}`);
      if (slide.footnote.length > 0) lines.push('', `---\n${slide.footnote}`);
    }
    return lines.join('\n');
  }
}
