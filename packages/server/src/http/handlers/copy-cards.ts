import { MediaDeskError } from '../../infra/errors.js';
import { exportDeckPng } from '../../browser/card-renderer.js';
import type { AppContext } from '../context.js';
import { asRecord, readBoolean, readOptionalString, readString } from './util.js';
import type { LegacyHandler } from './settings.js';

export function createCopyHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();
  handlers.set('copy.state', async (payload) =>
    ctx.engine.viral.getState(readString(asRecord(payload), 'projectId')),
  );
  handlers.set('copy.scan', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.compliance.scanCompliance(
      readString(record, 'projectId'),
      readOptionalString(record, 'text'),
      readBoolean(record, 'useAi') === true,
    );
  });
  handlers.set('copy.applyFixes', async (payload) => {
    const record = asRecord(payload);
    const fixIds = record['fixIds'];
    if (!Array.isArray(fixIds) || fixIds.some((id) => typeof id !== 'string')) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'fixIds 必须是字符串数组。');
    }
    return ctx.engine.compliance.applyFixes(
      readString(record, 'projectId'),
      readString(record, 'content'),
      fixIds,
    );
  });
  handlers.set('copy.score', async (payload) =>
    ctx.engine.viral.scoreViral(readString(asRecord(payload), 'projectId')),
  );
  handlers.set('copy.optimize', async (payload) =>
    ctx.engine.viral.optimizeByScore(readString(asRecord(payload), 'projectId')),
  );
  handlers.set('copy.setStep', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.viral.setCopyStep(
      readString(record, 'projectId'),
      readString(record, 'step'),
    );
  });
  return handlers;
}

export function createCardsHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('cards.list', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.cards.listDecks();
    }
    const projectId = readOptionalString(asRecord(payload), 'projectId');
    return ctx.engine.cards.listDecks(projectId === undefined ? {} : { projectId });
  });
  handlers.set('cards.get', async (payload) =>
    ctx.engine.cards.getDeck(readString(asRecord(payload), 'id')),
  );
  handlers.set('cards.create', async (payload) => {
    const record = asRecord(payload);
    const projectId = readOptionalString(record, 'projectId');
    const themeId = readOptionalString(record, 'themeId');
    const slideCountRaw = record['slideCount'];
    const slideCount =
      typeof slideCountRaw === 'number' && slideCountRaw >= 1 && slideCountRaw <= 8
        ? Math.round(slideCountRaw)
        : 1;
    const title = readString(record, 'title');
    const slides = Array.from({ length: slideCount }, (_, index) => ({
      kind:
        index === 0
          ? ('cover' as const)
          : index === slideCount - 1
            ? ('summary' as const)
            : ('step' as const),
      kicker: index === 0 ? 'COVER' : `STEP ${String(index).padStart(2, '0')}`,
      heading: index === 0 ? title.slice(0, 24) : '',
      body: '',
      bullets: [],
      highlightBox: '',
      footnote: '',
    }));
    return ctx.engine.cards.createDeck({
      title,
      slides,
      ...(projectId === undefined ? {} : { projectId }),
      ...(themeId === undefined ? {} : { themeId }),
    });
  });
  handlers.set('cards.generate', async (payload) => {
    const record = asRecord(payload);
    const countRaw = record['count'];
    return ctx.engine.cards.generateSlides(
      readString(record, 'deckId'),
      readString(record, 'sourceText'),
      countRaw === 4 || countRaw === 8 ? countRaw : 6,
    );
  });
  handlers.set('cards.update', async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const themeId = readOptionalString(record, 'themeId');
    const slidesRaw = record['slides'];
    let slides: Array<Record<string, unknown>> | undefined;
    if (slidesRaw !== undefined) {
      if (!Array.isArray(slidesRaw)) {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'slides 必须是数组。');
      }
      slides = slidesRaw.map((item) => {
        const slide = asRecord(item);
        return {
          id: readOptionalString(slide, 'id') ?? '',
          kind:
            slide['kind'] === 'step' ||
            slide['kind'] === 'list' ||
            slide['kind'] === 'quote' ||
            slide['kind'] === 'summary'
              ? slide['kind']
              : 'cover',
          kicker: readOptionalString(slide, 'kicker') ?? '',
          heading: readOptionalString(slide, 'heading') ?? '',
          body: readOptionalString(slide, 'body') ?? '',
          bullets: Array.isArray(slide['bullets'])
            ? slide['bullets'].filter((bullet): bullet is string => typeof bullet === 'string')
            : [],
          highlightBox: readOptionalString(slide, 'highlightBox') ?? '',
          footnote: readOptionalString(slide, 'footnote') ?? '',
        };
      });
    }
    return ctx.engine.cards.updateDeck(readString(record, 'id'), {
      ...(title === undefined ? {} : { title }),
      ...(themeId === undefined ? {} : { themeId }),
      ...(slides === undefined ? {} : { slides }),
    });
  });
  handlers.set('cards.delete', async (payload) => {
    ctx.engine.cards.deleteDeck(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });
  handlers.set('cards.preview', async (payload) => {
    const record = asRecord(payload);
    const deck = ctx.engine.cards.getDeck(readString(record, 'deckId'));
    const indexRaw = record['slideIndex'];
    const index = typeof indexRaw === 'number' ? indexRaw : 0;
    const slide = deck.slides[index] ?? deck.slides[0];
    if (slide === undefined) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '贴图作品没有卡片。');
    }
    return { html: ctx.engine.cards.renderSlideHtml(slide, deck.themeId, deck.slides.length) };
  });
  handlers.set('cards.exportPng', async (payload) =>
    exportDeckPng(ctx.engine, ctx.cdp, readString(asRecord(payload), 'id')),
  );
  handlers.set('cards.exportMarkdown', async (payload) => ({
    markdown: ctx.engine.cards.exportMarkdown(readString(asRecord(payload), 'id')),
  }));

  return handlers;
}
