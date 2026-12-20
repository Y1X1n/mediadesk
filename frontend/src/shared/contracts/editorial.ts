export interface Step {
  id: string;
  name: string;
  instruction: string;
  output: string;
}
export interface Flow {
  id: string;
  name: string;
  version: number;
  steps: Step[];
}
export interface Target {
  name: string;
  host: string;
  model: string;
  proof: string;
}
export interface Profile {
  allowMcp: boolean;
  id: string;
  name: string;
  business: string;
  facts: string;
  keywords: string;
  platforms: string[];
  accounts: string[];
  hours: number;
}
export interface Schedule {
  autoRun?: boolean;
  refresh: boolean;
  enabled: boolean;
  clock: string;
  zone: string;
  executor: string;
  proof: string;
  limit: number;
  catchUp: boolean;
  day: string;
  status: string;
}
export interface ResearchAccount {
  manual: boolean;
  selected: string[];
  suggested: string[];
  medianShares: number | null;
  id: string;
  name: string;
  platform: string;
  own: boolean;
  total: number;
  dated: number;
  recent: number;
  lastSync: string;
  latest: string;
  medianLikes: number | null;
  medianViews: number | null;
  topId: string;
  viewCount: number;
  likeCount: number;
}
export interface Research {
  references?: Record<string, string>;
  asOf: string;
  hours: number;
  accounts: ResearchAccount[];
  rows: Source[];
  notes: string[];
}
export interface SyncLine {
  id: string;
  name: string;
  role: 'news' | 'channel' | 'creator';
  platform: string;
  lastSync?: string;
  reason?: string;
  state?: string;
  updated?: string;
  message?: string;
}
export interface Rank {
  position: number;
  best: number;
  history: number[];
  delta: number;
  change: string;
}
export interface FeedPreview {
  items: Source[];
  excluded: number;
  duplicates: number;
  expired: number;
  unmatched: number;
}
export interface Source {
  summary?: string;
  observedOnly?: boolean;
  textOrigin?: string;
  accountId?: string;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  collectedAt?: string;
  id: string;
  kind: string;
  title: string;
  text: string;
  platform: string;
  url: string;
  author: string;
  date: string;
  metric: string;
  approved: boolean;
}
export interface Brief {
  audience?: string;
  decision?: string;
  position?: string;
  answer?: string;
  gap?: string;
  approach?: string;
}
export interface Finding {
  id: string;
  observation: string;
  question: string;
  quote?: string;
}
export interface Commission {
  facts?: string;
  brief: Brief;
  angle: string;
  findings?: Finding[];
}
export interface Review {
  opening: string;
  payoff: string;
  voice: string;
  facts: string;
  gap?: string;
}
export interface Topic {
  brief?: Brief;
  id: string;
  title: string;
  angle: string;
  reason: string;
  business: string;
  sources: string[];
  report: string;
  projectId: string;
  saved: boolean;
  createdAt: string;
  alternate: string;
}
export interface Quote {
  id: string;
  text: string;
}
export interface Part {
  speaker?: string;
  answer?: string;
  approach?: string;
  turn?: string;
  basis?: string;
  title: string;
  detail: string;
  sources: string[];
}
export interface MethodPick {
  id: string;
  reason: string;
  action: string;
}
export interface StudyNotes { focus: string; cases: Record<string, string> }
export interface Audit {
 verdict: 'pass' | 'return'
 target: string
 answer: string
 facts: string
 voice: string
 feedback: string
 coverage?: string[]
}
export interface Listening {meaning:string; keep:string; cut:string; why:string}
export interface Output {
  listening?: Listening;
  question?: string;
  checks?: string[];
  audit?: Audit;
  points?: string[];
  study?: StudyNotes;
  selection?: { approach: string; picks: MethodPick[]; guides?: Record<string, string[]> };
  uses?: { id: string; line: string; reason: string }[];
  findings?: Finding[];
  review?: Review;
  skipReason?: string;
  fit?: string;
  avoid?: string;
  title?: string;
  text?: string;
  check?: string;
  ideas?: Part[];
  choice: number;
  parts?: Part[];
  topics?: Topic[];
  quotes?: Quote[];
}
export interface Method {
  layers?: {creative:string;verify?:string};
  study?: StudyNotes;
  fit?: string;
  avoid?: string;
  review?: 'pending' | 'accepted' | 'dismissed';
  conflictId?: string;
  reviewedAt?: string;
  fromMethod?: string;
  id: string;
  title: string;
  text: string;
  quotes: Quote[];
  enabled: boolean;
  version: number;
  runId: string;
  history?: string[];
}
export interface Entry {
  at: string;
  stepId: string;
  state: string;
  executor: string;
  note: string;
  usage?: string;
}
export interface Run {
  researchIds?: string[];
  autoRun?: boolean;
  scriptStatus?: string;
  matchChoices?: Method[];
  callLimit?: number;
  snapshot?: Record<string, Source>;
  reviewer?: string;
  author?: string;
  returns?: {body:string; reviewer:string; review:Audit; listening?:Listening}[];
  matching?: { versions: Record<string, number>; book: boolean; pinned?: string[] };
  practice?: Record<string, Practice>;
  commission?: Commission;
  guides?: Record<string, Guide[]>;
  learnedId?: string;
  collecting: boolean;
  disposition: string;
  id: string;
  flow: Flow;
  index: number;
  stepId: string;
  state: string;
  revision: number;
  executor: string;
  stop: string;
  request: string;
  topicId: string;
  projectId: string;
  parentId: string;
  sources: string[];
  works: string[];
  methods: Method[];
  outputs: Record<string, Output>;
  actions: string[];
  issues: string[];
  log: Entry[];
  createdAt: string;
  updatedAt: string;
  until?: string;
  candidate?: string;
  base?: string;
  start: number;
  end: number;
  proof?: string;
  hashes: Record<string, string>;
  profile: Profile;
}
export interface Track {
  bookOff?: boolean;
  profile: Profile;
  revision: number;
  schedule: Schedule;
  materials: Source[];
  topics: Topic[];
  methods: Method[];
  runs: Run[];
  final: Record<string, string>;
  leases?: Record<string, string>;
}
export interface Summary {
  id: string;
  name: string;
}
export interface Guide {
  id: string;
  title: string;
  book: string;
  chapter: number;
  number: string;
  version: number;
  advice: string;
  check: string;
}
export interface Study {
  numbers: number[];
  kind: string;
  title: string;
  analysis: string;
  action?: string;
  check: string;
}
export interface Approach {
  id: string;
  title: string;
  fit: string;
  avoid: string;
  research: string;
  idea: string;
  outline: string;
  draft: string;
  analysis: string;
  book: number[];
  episodes: number[];
  monologues: number[];
  reading: Record<string, string[]>;
}
export interface Practice {
  applied?: (Pick<Approach, 'id' | 'title' | 'fit' | 'avoid'> & { action: string })[];
  version: number;
  questions: string[];
  options?: (Pick<Approach, 'id' | 'title' | 'fit' | 'avoid'> & { action: string })[];
}
export interface Foundation {
  version: number;
  approaches: Approach[];
  episodes: Study[];
  monologues: Study[];
}
export interface LocalCase {
  headline: string; intro: string; commentary: string; choice: string; comparison: string; label: string;
  approach: string; position: string; facts: string; report: string;
  materials: { number:number; title:string; quote:string; observation:string; question:string }[];
  topics: { title:string; reason:string; numbers:number[]; brief:Brief; angle:string }[];
  ideas: Part[];
  parts: (Part & {quote:string})[];
  draft: {text:string; check:string; review:{voice:string; facts:string; gap:string}};
}
export interface Catalog {
  patterns: Method[];
  example?:LocalCase;
  author?:string;
  series?:string;
  foundation: Foundation;
  title: string;
  edition: string;
  pages: (Guide & { stage: string; example: string })[];
  defaults: Record<string, string[]>;
  methodLimit: number;
  pageLimit: number;
}
export interface Desk {
  collection?: { lines: SyncLine[]; running: boolean; ranks: Record<string, Rank>; times: string[] };
  agents: string[];
  isolation: { privateLibrary:boolean; issue?:string };
  sharedCount: number;
  sampleCount: number;
  selectedCount: number;
  transcriptCount: number;
  research?: Research;
  catalog: Catalog;
  tracks: Summary[];
  track: Track | null;
  accounts: Summary[];
  sources: Source[];
  coverage: Record<string, string>;
  flows: Flow[];
  target: Target | null;
  mcp: boolean;
}
export interface Input {
  researchIds?: string[];
  syncIds?: string[];
  autoRun?: boolean;
  includePatterns?: boolean;
  includeShared?: boolean;
  callLimit?: number;
  reviewer?: string;
  autoMatch?: boolean;
  confirmedFacts?: string;
  brief?: Brief;
  guides: Record<string, string[]>;
  bookOff: boolean;
  refresh: boolean;
  skip: number[];
  requestId: string;
  trackId: string;
  revision: number;
  runId: string;
  stepId: string;
  leaseId: string;
  flowId: string;
  executor: string;
  stop: string;
  action: string;
  topicId: string;
  projectId: string;
  methodId: string;
  sourceId: string;
  kind: string;
  title: string;
  text: string;
  content: string;
  base: string;
  revisionKey: string;
  proof: string;
  usage: string;
  start: number;
  end: number;
  choice: number;
  works: string[];
  methods: string[];
  profile: Profile;
  schedule: Schedule;
  source: Source;
  output: Output;
  confirmed: boolean;
}
export interface Result {
  imported?: number;
  syncId?: string;
  learnedId?: string;
  trackId: string;
  runId?: string;
  projectId?: string;
  topicId?: string;
  leaseId?: string;
  state: string;
  revision: number;
  stepId?: string;
  actions: string[];
  issues: string[];
  candidate?: string;
}

import type { IpcResult } from './core';
import type { WorkflowDefinitionDto } from './workflow';
export type Command = Partial<Omit<Input, 'output' | 'source'>> & {
  output?: Partial<Output>;
  source?: Partial<Source>;
};
type Call<T = Result> = (input: Command) => Promise<IpcResult<T>>;
export interface WorkflowAPI {
  get(): Promise<IpcResult<WorkflowDefinitionDto>>;
  get(input: Command): Promise<IpcResult<Flow>>;
  list(): Promise<IpcResult<Flow[]>>;
  read: Call<Run>;
  claim: Call;
  submit: Call;
  start: Call;
  decide: Call;
  control: Call;
  onChange(handler: (event: Result) => void): () => void;
}
export interface Comparison {
  revisionKey: string;
  base: string;
  changes: { before: string; after: string }[];
}
export interface EditorialAPI {
  sync: Call;
  previewFeed: Call<FeedPreview>;
  importFeed: Call;
  compare: Call<Comparison>;
  reject: Call;
  view: Call<Desk>;
  search: Call<Pick<Source, 'id' | 'title' | 'platform'>[]>;
  profile: Call;
  source: Call;
  topic: Call;
  method: Call;
  schedule: Call;
  save: Call;
}
export interface MethodsAPI {
  list: Call<Method[]>;
  get: Call<Method>;
}
export interface DraftAPI {
  saveCandidate: Call;
  applyVersion(input: Command): Promise<IpcResult<Result>>;
  finalize: Call;
}
