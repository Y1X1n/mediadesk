export interface WorkflowNodeDto {
  id: string;
  label: string;
  kind: 'action' | 'ai' | 'gate';
  page: string;
  rpc: string;
  inputs: string[];
  outputs: string[];
  gates: string[];
  note: string;
}

export interface WorkflowEdgeDto {
  from: string;
  to: string;
  label: string;
}

export interface WorkflowDefinitionDto {
  version: number;
  title: string;
  nodes: WorkflowNodeDto[];
  edges: WorkflowEdgeDto[];
}