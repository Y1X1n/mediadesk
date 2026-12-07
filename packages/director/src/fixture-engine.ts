import type {
  AngleEngine,
  DiscussionEngine,
  DiscussionInput,
  ExtractedAngleCandidate,
  OwnMediaSegment,
  ProposalDraft,
  ReferenceSegment,
  ReferenceSource,
  VerifyFinding,
} from './types.js';

/**
 * 离线 fixture 角度引擎：从段落首句提取候选角度（不编造原文之外的事实）。
 * 每条段落 → 一个候选；时间定位取该段范围；理由写明依据段落。
 */
export function createFixtureAngleEngine(): AngleEngine {
  return {
    async extract({ reference, segments }): Promise<ExtractedAngleCandidate[]> {
      return segments
        .filter((segment) => segment.text.trim().length > 0)
        .slice(0, 5)
        .map((segment) => ({
          statement: `用「${firstSentence(segment.text)}」建立可信度`,
          audience: '本地生活类账号受众',
          locator: {
            kind: 'time' as const,
            start_ms: segment.start_ms,
            end_ms: segment.end_ms,
          },
          limitations: '仅适用于有具体事实/数字的段落',
          rationale: `来自《${reference.title}》${formatMs(segment.start_ms)}–${formatMs(segment.end_ms)} 的原文`,
        }));
    },
  };
}

/**
 * 离线 fixture 讨论引擎：提案=角度×参考作品；核查只依据已附素材；
 * 复审检查标题/受众重复。所有输出确定性（无随机），便于测试与验收。
 */

/** 两段文本的最长公共子串长度（用于在不依赖 action_object 时定位同源片段）。 */
function sharedFragment(left: string, right: string): number {
  if (left.length === 0 || right.length === 0) {
    return 0;
  }
  let best = 0;
  for (let start = 0; start < left.length; start += 1) {
    for (let length = best + 1; start + length <= left.length; length += 1) {
      if (right.includes(left.slice(start, start + length))) {
        best = length;
      } else {
        break;
      }
    }
  }
  return best;
}

export function createFixtureDiscussionEngine(): DiscussionEngine {
  return {
    async propose(input: DiscussionInput): Promise<ProposalDraft[]> {
      if (input.angles.length === 0 || input.references.length === 0) {
        return [];
      }
      const angle = input.angles[0];
      const reference = input.references[0];
      if (angle === undefined || reference === undefined) {
        return [];
      }
      const segment = reference.segments[0];
      if (segment === undefined) {
        return [];
      }
      return [
        {
          title: `${reference.title} · ${angle.statement.slice(0, 20)}`,
          audience_reason: `面向 ${angle.audience}：${angle.rationale}`,
          angle_ids: [angle.angle_id],
          reference_ids: [reference.reference_id],
          evidence: [
            {
              source_kind: 'reference',
              source_id: reference.reference_id,
              quote: segment.text,
              shot_note: null,
              speaker: segment.speaker ?? null,
              action_object: null,
              time_range: { start_ms: segment.start_ms, end_ms: segment.end_ms },
              locator_kind: 'transcript',
              stale: false,
            },
          ],
          basis: [`依据《${reference.title}》${formatMs(segment.start_ms)}–${formatMs(segment.end_ms)} 原话`],
        },
      ];
    },
    async verify({ draft, media }): Promise<VerifyFinding[]> {
      const evidence = draft.evidence[0];
      if (evidence === undefined) {
        return [
          {
            kind: 'fact',
            verdict: 'missing_evidence',
            detail: '候选题未附证据片段',
            basis: '提案证据为空',
          },
        ];
      }
      if (media.length === 0) {
        return [
          {
            kind: 'shot',
            verdict: 'missing_evidence',
            detail: '本批未附自有素材，无法核实可用镜头与数字',
            basis: 'own_media_ids 为空',
          },
        ];
      }
      // 只核对阿拉伯数字：中文数词（三十/二十）无法可靠归一化，交由人工复核，不在此断言。
      const quote = evidence.quote ?? evidence.shot_note ?? '';
      const digits = (quote.match(/[0-9]+/g) ?? []).filter((value) => value.length > 0);
      const findings: VerifyFinding[] = [];
      for (const number of digits) {
        const hit = media.find((segment) => (segment.text ?? '').includes(number));
        findings.push(
          hit === undefined
            ? {
                kind: 'number',
                verdict: 'mismatch',
                detail: `数字“${number}”在自有素材中未找到`,
                locator: {
                  source_kind: 'own_media',
                  source_id: media[0]?.media_id ?? '',
                  start_ms: media[0]?.start_ms ?? 0,
                  end_ms: media[0]?.end_ms ?? 1,
                },
                basis: `证据原话含“${number}”；已附素材：${media.map((segment) => segment.text ?? '').join(' / ')}`,
              }
            : {
                kind: 'number',
                verdict: 'ok',
                detail: `数字“${number}”与素材一致`,
                locator: {
                  source_kind: 'own_media',
                  source_id: hit.media_id,
                  start_ms: hit.start_ms,
                  end_ms: hit.end_ms,
                },
                basis: `素材 ${formatMs(hit.start_ms)}–${formatMs(hit.end_ms)} 原话含“${number}”`,
              },
        );
      }
      // 角色核对（PRD §7 上线门槛：角色颠倒必须有可见提示）。
      // 只要证据声明了 speaker 就核对，不再要求 action_object 非空——
      // 默认讨论路径从参考段落构造证据时 action_object 为 null，旧逻辑会跳过核对。
      // 定位策略：优先用 action_object 匹配动作；否则用引用原话与素材文本的最长公共片段定位，
      // 避免把不相干素材硬拿来比对（误报）。
      const speaker = evidence.speaker ?? null;
      const actionObject = evidence.action_object ?? null;
      const actionOf = (segment: OwnMediaSegment): string | null =>
        segment.action_object ?? null;
      const mentionsAction = (segment: OwnMediaSegment): boolean =>
        actionObject !== null &&
        (actionOf(segment) === actionObject || (segment.text ?? '').includes(actionObject));
      const overlapsQuote = (segment: OwnMediaSegment): boolean =>
        quote.length > 0 && (segment.text ?? '').length > 0 && sharedFragment(quote, segment.text ?? '') >= 4;

      if (speaker !== null) {
        const hit =
          actionObject !== null
            ? media.find(mentionsAction)
            : media.find(overlapsQuote);
        if (actionObject !== null && hit === undefined) {
          findings.push({
            kind: 'object',
            verdict: 'missing_evidence',
            detail: `动作/对象“${actionObject}”未在已附素材中找到`,
            basis: `已附素材：${media.map((segment) => segment.text ?? '').join(' / ')}`,
          });
        } else if (hit !== undefined && hit.speaker !== undefined && hit.speaker !== speaker) {
          // 角色对调：同一动作/原话，提案把执行者写成了别人。
          const what = actionObject ?? '该片段';
          findings.push({
            kind: 'speaker',
            verdict: 'mismatch',
            detail: `角色对调：原片由“${hit.speaker}”完成“${what}”，提案写成“${speaker}”`,
            locator: {
              source_kind: 'own_media',
              source_id: hit.media_id,
              start_ms: hit.start_ms,
              end_ms: hit.end_ms,
            },
            basis: `素材 ${formatMs(hit.start_ms)}–${formatMs(hit.end_ms)}：${hit.speaker} · ${hit.text ?? what}`,
          });
        } else if (hit !== undefined) {
          findings.push({
            kind: 'speaker',
            verdict: 'ok',
            detail: `角色与素材一致：${speaker}${actionObject === null ? '' : ` · ${actionObject}`}`,
            locator: {
              source_kind: 'own_media',
              source_id: hit.media_id,
              start_ms: hit.start_ms,
              end_ms: hit.end_ms,
            },
            basis: `素材 ${formatMs(hit.start_ms)}–${formatMs(hit.end_ms)} 匹配`,
          });
        }
        // hit 为 undefined 且无 action_object：素材里找不到可比对片段，
        // 不做断言（不凭空认定对或错），交由数字核对与人工复核。
      }
      if (findings.length === 0) {
        findings.push({
          kind: 'fact',
          verdict: 'ok',
          detail: '证据片段未含可核对数字，人物/动作与素材无冲突',
          basis: '已附素材文本',
        });
      }
      return findings;
    },
    async review({ drafts }) {
      const seen = new Map<string, string>();
      const findings = [];
      for (const current of drafts) {
        const key = current.title;
        const prior = seen.get(key);
        if (prior !== undefined) {
          findings.push({
            kind: 'duplicate' as const,
            detail: `候选题重复：${key}`,
            related_titles: [prior, key],
            basis: '标题相同',
          });
        }
        seen.set(key, key);
      }
      // 分歧：同一动作/对象在不同候选题里被写成不同人物。
      const byAction = new Map<string, { title: string; speaker: string }>();
      for (const current of drafts) {
        const evidence = current.evidence[0];
        const actionObject = evidence?.action_object ?? null;
        const speaker = evidence?.speaker ?? null;
        if (actionObject === null || speaker === null) {
          continue;
        }
        const prior = byAction.get(actionObject);
        if (prior !== undefined && prior.speaker !== speaker) {
          findings.push({
            kind: 'disagreement' as const,
            detail: `分歧：“${actionObject}”在候选题里执行者不一致（${prior.speaker} vs ${speaker}）`,
            related_titles: [prior.title, current.title],
            basis: '同一动作/对象的执行者不同',
          });
        } else if (prior === undefined) {
          byAction.set(actionObject, { title: current.title, speaker });
        }
      }
      return findings;
    },
  };
}

function firstSentence(text: string): string {
  const match = /^[^。！？!?]{1,40}/.exec(text.trim());
  return match?.[0] ?? text.trim().slice(0, 40);
}

function formatMs(ms: number): string {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes)}:${String(seconds).padStart(2, '0')}`;
}

/** 提取阿拉伯数字（用于核查“数字是否与素材一致”）；中文数词不自动归一化。 */
export function extractNumbers(text: string): string[] {
  return [...new Set(text.match(/[0-9]+/g) ?? [])];
}

export type { ReferenceSegment, ReferenceSource };
