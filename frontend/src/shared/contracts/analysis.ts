export interface BreakdownStageDto {
  id: string;
  rangeLabel: string;
  pct: number;
  name: string;
  kind: string;
  roleTag: 'hook' | 'body' | 'cta';
  color: string;
  purpose: string;
  transcriptSegment: string;
  timeMarks: Array<{ time: string; note: string }>;
  reusableStructureTip: string;
}

export interface DeepBreakdownReportDto {
  coreConclusion: {
    viralMechanism: string;
    bestActionsToCopy: string;
    forbiddenBoundaries: string;
    transcriptSourceLabel: string;
  };
  quantitative: {
    totalChars: number;
    durationSec: number;
    durationLabel: string;
    speechRateCharsPerSec: number;
    sentenceCount: number;
    avgCharsPerSentence: number;
    isDurationEstimated: boolean;
    basisNote: string;
  };
  copyArchitecture: {
    archetypeTag: string;
    flowChainText: string;
    overview: string;
    openingHook: { hookType: string; quote: string; analysis: string; catalogExpectation: string };
    transitions: {
      techniqueTag: string;
      items: Array<{ fromTo: string; sentence: string; whyItWorks: string }>;
    };
    metaphorsAndCases: {
      styleTag: string;
      mainMetaphor: string;
      runningExample: string;
      teasingBoundary: string;
      goldenQuotes: string[];
    };
    toneAndCompliance: {
      toneFingerprint: string;
      concreteNumbers: string[];
      complianceRisks: string[];
    };
  };
  stages: BreakdownStageDto[];
  visualAndShots: {
    formatSummary: string;
    pacingAdvice: string;
    subtitleAndAudioRule: string;
    shots: Array<{ title: string; timeRange: string; visualSpec: string }>;
  };
  fillBlankTemplate: {
    templateName: string;
    steps: Array<{
      stepName: string;
      secRange: string;
      patternWithSlots: string;
      functionNote: string;
    }>;
    hardConstraints: string[];
  };
  differentiation: {
    boundAccountName: string | null;
    upgradeActions: string[];
    structureNodes: string[];
    shootingPlaybooks: Array<{
      label: string;
      suitableScene: string;
      howToShoot: string;
      hookAndConversion: string;
    }>;
  };
  readyToShoot: {
    recommendedTitle: string;
    customProductPrompt: string | null;
    totalChars: number;
    estimatedDurationLabel: string;
    segments: Array<{
      no: string;
      name: string;
      timeRange: string;
      charCount: number;
      directorCue: string;
      spokenText: string;
    }>;
  };
}

export interface CommentDeskDto {
  projectState: '' | 'same' | 'changed' | 'check' | 'missing';
  version: string;
  sampleCount: number;
  choices: Array<{ key: string; kind: string; title: string; detail: string }>;
  discarded: number;
  invalid: boolean;
  stale: boolean;
  candidate: {
    id: string;
    title: string;
    script: string;
    manual: boolean;
    keys: string[];
    projectId?: string;
  } | null;
  projects: Array<{ id: string; title: string }>;
}

export interface CommentAnalysisDto {
  sampleCount: number;
  painPoints: Array<{
    keyword: string;
    frequencyHint: string;
    representativeQuote: string;
    angleOpportunity: string;
  }>;
  unansweredQuestions: Array<{
    question: string;
    audienceIntent: string;
    suggestedVideoTitle: string;
  }>;
  controversies: string[];
  recommendedTopics: Array<{ title: string; hook: string; whyItWorks: string }>;
}

export interface BreakdownSummaryDto {
  referenceId: string;
  title: string;
  platform: string;
  sourceUrl: string | null;
  updatedAt: string;
}

export interface PlaybookVerdictDto {
  id: string;
  title: string;
  verdict: 'pass' | 'warn' | 'fail' | 'unknown';
  evidence: string;
  advice: string;
}
