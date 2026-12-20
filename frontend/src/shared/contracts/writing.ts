import type { ScriptVersionDto } from './core';

export interface DeaiHitDto {
  kind: 'term' | 'pattern';
  text: string;
  index: number;
  length: number;
  excerpt: string;
}

export interface DeaiScanDto {
  hits: DeaiHitDto[];
  termCount: number;
  patternCount: number;
  risk: 'clean' | 'low' | 'medium' | 'high';
  totalChars: number;
}

export interface DeaiRewriteResultDto {
  version: ScriptVersionDto;
  text: string;
  scan: DeaiScanDto;
}

export interface PrepDocsDto {
  teleprompter: string;
  shotList: string;
  teleprompterPath: string;
  shotListPath: string;
  generatedAt: string;
}

export type CreationEventDto =
  | {
      type: 'variant_start';
      requestId: string;
      projectId: string;
      index: number;
      label: string;
    }
  | {
      type: 'variant_delta';
      requestId: string;
      projectId: string;
      index: number;
      text: string;
    }
  | {
      type: 'variant_done';
      requestId: string;
      projectId: string;
      index: number;
      label: string;
      version: ScriptVersionDto;
    }
  | {
      type: 'variants_done';
      requestId: string;
      projectId: string;
      versions: ScriptVersionDto[];
      aborted: boolean;
    }
  | {
      type: 'variants_error';
      requestId: string;
      projectId: string;
      message: string;
    };

export interface ComplianceHitDto {
  id: string;
  start: number;
  end: number;
  matchedText: string;
  category: string;
  severity: 'high' | 'medium';
  reason: string;
  safeReplacement: string;
  source: 'local' | 'ai';
  manualOnly?: boolean;
}

export interface ViralDimensionDto {
  score: number;
  comment: string;
}

export interface ViralScoreDto {
  totalScore: number;
  gradeLabel: '待打磨' | '可发布' | '潜力爆款' | '高爆款潜质';
  estimatedSec: number;
  dimensions: {
    hookPower: ViralDimensionDto;
    infoDensity: ViralDimensionDto;
    emotionArc: ViralDimensionDto;
    oralFluency: ViralDimensionDto;
    conversionCta: ViralDimensionDto;
  };
  actionableFixes: Array<{ dimension: string; issue: string; suggestion: string }>;
}

export interface CopyStateDto {
  projectId: string;
  step: 'input' | 'rewrite' | 'compliance' | 'score' | 'final';
  compliance: { hits: ComplianceHitDto[]; aiUsed: boolean } | null;
  viralScore: ViralScoreDto | null;
}
