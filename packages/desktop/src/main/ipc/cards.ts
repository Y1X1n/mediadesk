import { IPC, type CardSlideDto } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import { asRecord, handle, readOptionalString, readString } from './util.js';
import { exportDeckPng } from '../card-exporter.js';

function slidesOf(raw: unknown): CardSlideDto[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error('slides 必须是数组。');
  return raw.map((item) => {
    const record = asRecord(item);
    return {
      id: readOptionalString(record, 'id') ?? '',
      index: 0,
      kind:
        record['kind'] === 'step' ||
        record['kind'] === 'list' ||
        record['kind'] === 'quote' ||
        record['kind'] === 'summary'
          ? record['kind']
          : 'cover',
      kicker: readOptionalString(record, 'kicker') ?? '',
      heading: readOptionalString(record, 'heading') ?? '',
      body: readOptionalString(record, 'body') ?? '',
      bullets: Array.isArray(record['bullets'])
        ? record['bullets'].filter((bullet): bullet is string => typeof bullet === 'string')
        : [],
      highlightBox: readOptionalString(record, 'highlightBox') ?? '',
      footnote: readOptionalString(record, 'footnote') ?? '',
    };
  });
}

export function registerCardsIpc(ctx: IpcContext): void {
  handle(IPC.cardsList, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().cards.listDecks();
    }
    const record = asRecord(payload);
    return ctx.getEngine().cards.listDecks({
      ...(readOptionalString(record, 'projectId') === undefined
        ? {}
        : { projectId: readString(record, 'projectId') }),
    });
  });

  handle(IPC.cardsGet, async (payload) =>
    ctx.getEngine().cards.getDeck(readString(asRecord(payload), 'id')),
  );

  handle(IPC.cardsCreate, async (payload) => {
    const record = asRecord(payload);
    const projectId = readOptionalString(record, 'projectId');
    const themeId = readOptionalString(record, 'themeId');
    const slideCountRaw = record['slideCount'];
    const slideCount =
      typeof slideCountRaw === 'number' && slideCountRaw >= 1 && slideCountRaw <= 8
        ? Math.round(slideCountRaw)
        : 1;
    const slides = Array.from({ length: slideCount }, (_, index) => ({
      kind:
        index === 0
          ? ('cover' as const)
          : index === slideCount - 1
            ? ('summary' as const)
            : ('step' as const),
      kicker: index === 0 ? 'COVER' : `STEP ${String(index).padStart(2, '0')}`,
      heading: index === 0 ? readString(record, 'title').slice(0, 24) : '',
      body: '',
      bullets: [],
      highlightBox: '',
      footnote: '',
    }));
    return ctx.getEngine().cards.createDeck({
      title: readString(record, 'title'),
      slides,
      ...(projectId === undefined ? {} : { projectId }),
      ...(themeId === undefined ? {} : { themeId }),
    });
  });

  handle(IPC.cardsGenerate, async (payload) => {
    const record = asRecord(payload);
    const countRaw = record['count'];
    const count = countRaw === 4 || countRaw === 8 ? countRaw : 6;
    return ctx
      .getEngine()
      .cards.generateSlides(readString(record, 'deckId'), readString(record, 'sourceText'), count);
  });

  handle(IPC.cardsUpdate, async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const themeId = readOptionalString(record, 'themeId');
    const slides = slidesOf(record['slides']);
    return ctx.getEngine().cards.updateDeck(readString(record, 'id'), {
      ...(title === undefined ? {} : { title }),
      ...(themeId === undefined ? {} : { themeId }),
      ...(slides === undefined ? {} : { slides }),
    });
  });

  handle(IPC.cardsDelete, async (payload) => {
    ctx.getEngine().cards.deleteDeck(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });

  handle(IPC.cardsPreview, async (payload) => {
    const record = asRecord(payload);
    const deck = ctx.getEngine().cards.getDeck(readString(record, 'deckId'));
    const indexRaw = record['slideIndex'];
    const index = typeof indexRaw === 'number' ? indexRaw : 0;
    const slide = deck.slides[index] ?? deck.slides[0];
    if (slide === undefined) throw new Error('贴图作品没有卡片。');
    return { html: ctx.getEngine().cards.renderSlideHtml(slide, deck.themeId, deck.slides.length) };
  });

  handle(IPC.cardsExportPng, async (payload) =>
    exportDeckPng(ctx.getEngine(), readString(asRecord(payload), 'id')),
  );

  handle(IPC.cardsExportMd, async (payload) => ({
    markdown: ctx.getEngine().cards.exportMarkdown(readString(asRecord(payload), 'id')),
  }));
}
