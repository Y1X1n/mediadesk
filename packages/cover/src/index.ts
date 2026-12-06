export {
  COVER_TEMPLATE_INVALID,
  IMAGE_CHANNEL_DISABLED,
  IMAGE_GENERATION_FAILED,
  coverError,
  type CoverErrorCode,
  type CoverErrorOptions,
} from './errors.js';
export {
  COVER_FONT_STACK,
  COVER_PRESETS,
  COVER_THEMES,
  assertCoverSvg,
  buildCoverPlan,
  charWidthEm,
  escapeXml,
  layoutTitle,
  measureText,
  minTitleFontPx,
  wrapText,
  type CoverPlan,
  type CoverPreset,
  type CoverPresetSpec,
  type CoverRequest,
  type CoverTheme,
  type CoverThemeTokens,
  type CoverTitleLayout,
} from './template.js';
export {
  cjkFontCandidates,
  displayHomePath,
  hasCjkFont,
  renderCover,
  type CoverArtifact,
  type CoverRasterizer,
  type RasterizeOptions,
} from './rasterize.js';
export {
  generateCoverImage,
  resolveImageChannel,
  type FetchLike,
  type GeneratedImage,
  type GenerateImageOptions,
  type ImageChannelConfig,
  type ImageChannelOptions,
  type ImageChannelResolution,
  type CoverSource,
} from './channel.js';
export {
  createCover,
  type CoverServiceOptions,
  type CoverServiceResult,
} from './service.js';
