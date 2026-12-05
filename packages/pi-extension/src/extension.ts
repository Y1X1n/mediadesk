import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { engineTools } from './tools/engine.js';
import { mdeskPingTool } from './tools/ping.js';

/** pi 扩展入口：外部 pi CLI 用 `pi -e ./packages/pi-extension` 加载。 */
export function mediaDeskExtension(pi: ExtensionAPI): void {
  pi.registerTool(mdeskPingTool);
  for (const tool of engineTools) {
    pi.registerTool(tool);
  }
}

export default mediaDeskExtension;