/**
 * 微信公众号官方 API 适配器（V22-WX2）。
 *
 * 与本地画布（markdown/html/cover/service）隔离在 `official/` 子目录，
 * 避免与 WX1 画布文件互相覆盖；仅从包根统一导出。
 */
export * from './api.js';
export * from './publish.js';
