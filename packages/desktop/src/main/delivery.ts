import {
  buildSheetDelivery,
  type EvidenceSourceDescription,
  type SheetDeliveryView,
} from '@mediadesk/director';
import type {
  DeliveryBasisDto,
  DeliveryFactDto,
  DeliveryFileDto,
  DeliveryReferenceDto,
  PendingShotDto,
  SheetDeliveryDto,
} from '../shared/ipc.js';

function toDescription(
  description: EvidenceSourceDescription | null,
): DeliveryFactDto['sourceDescription'] {
  if (description === null) {
    return null;
  }
  return {
    title: description.title,
    author: description.author,
    source: description.source,
    observedAt: description.observed_at,
    canonicalUrl: description.canonical_url,
    localAssetPath: description.local_asset_path,
  };
}

function toFile(file: SheetDeliveryView['files']['final_script']): DeliveryFileDto {
  return {
    label: file.label,
    path: file.path,
    exists: file.exists,
    ...(file.source === undefined ? {} : { source: file.source }),
  };
}

function toFact(fact: SheetDeliveryView['facts'][number]): DeliveryFactDto {
  return {
    evidenceId: fact.evidence_id,
    sourceKind: fact.source_kind,
    sourceId: fact.source_id,
    startMs: fact.start_ms,
    endMs: fact.end_ms,
    quote: fact.quote,
    shotNote: fact.shot_note,
    locatorKind: fact.locator_kind,
    estimated: fact.estimated,
    available: fact.available,
    reason: fact.reason,
    sourceDescription: toDescription(fact.source_description),
    rebindPath: fact.rebind_path,
    unavailableReason: fact.unavailable_reason,
  };
}

function toReference(
  reference: SheetDeliveryView['basis']['references'][number],
): DeliveryReferenceDto {
  return {
    referenceId: reference.reference_id,
    description: toDescription(reference.description),
    available: reference.available,
  };
}

function toPending(shot: SheetDeliveryView['pending_shots'][number]): PendingShotDto {
  return {
    kind: shot.kind,
    note: shot.note,
    from: shot.from,
    decisionId: shot.decision_id,
  };
}

function toBasis(basis: SheetDeliveryView['basis']): DeliveryBasisDto {
  return {
    proposalId: basis.proposal_id,
    decisionId: basis.decision_id,
    angleIds: basis.angle_ids,
    referenceIds: basis.reference_ids,
    references: basis.references.map(toReference),
    decisions: basis.decisions.map((decision) => ({
      decisionId: decision.decision_id,
      outcome: decision.outcome,
      reason: decision.reason,
      confirmedFacts: decision.confirmed_facts,
      decidedAt: decision.decided_at,
    })),
  };
}

/** F07 桌面交付数据层：director 交付视图 → camelCase DTO（不传密钥/绝对路径）。 */
export async function readSheetDelivery(
  root: string,
  input: { accountId: string; sheetId: string },
): Promise<SheetDeliveryDto> {
  const view = await buildSheetDelivery(root, input);
  return {
    accountId: view.account_id,
    sheetId: view.sheet_id,
    status: view.status,
    coreStory: view.core_story,
    files: {
      finalScript: toFile(view.files.final_script),
      teleprompter: toFile(view.files.teleprompter),
      shotList: toFile(view.files.shot_list),
    },
    finalScriptText: view.final_script_text,
    teleprompterText: view.teleprompter_text,
    pendingShots: view.pending_shots.map(toPending),
    facts: view.facts.map(toFact),
    basis: toBasis(view.basis),
    notes: view.notes,
  };
}
