import type { Attachment, Blueprint, BlueprintPart, PartCatalogue } from '../core/types';
import { attachedPosition } from '../core/vessel/layout';
import { getPartDef } from '../core/vessel/massProps';
import { PART_CATALOGUE } from './parts';

/**
 * The reference two-stage rocket, "Intern One". Owned by Session 0.
 *
 * It is the fixture every session tests against, and the rocket the flagship scripted-flight
 * test must fly to orbit. Stages: 0 = first-stage engine, 1 = decoupler + second-stage engine,
 * 2 = parachute.
 */

interface PartSpec {
  id: string;
  defId: string;
  parentId: string | null;
  attach: Attachment | null;
  stage: number;
  flip?: boolean;
}

const below: Attachment = { kind: 'stack', parentNode: 'bottom', childNode: 'top' };
const above: Attachment = { kind: 'stack', parentNode: 'top', childNode: 'bottom' };

const SPEC: PartSpec[] = [
  { id: 'pod', defId: 'pod-s', parentId: null, attach: null, stage: -1 },
  { id: 'chute', defId: 'chute-s', parentId: 'pod', attach: above, stage: 2 },
  { id: 'tank-u', defId: 'tank-s-2000', parentId: 'pod', attach: below, stage: -1 },
  { id: 'engine-u', defId: 'engine-s-liquid', parentId: 'tank-u', attach: below, stage: 1 },
  { id: 'decoupler', defId: 'decoupler-s', parentId: 'engine-u', attach: below, stage: 1 },
  { id: 'tank-l1', defId: 'tank-s-2000', parentId: 'decoupler', attach: below, stage: -1 },
  { id: 'tank-l2', defId: 'tank-s-2000', parentId: 'tank-l1', attach: below, stage: -1 },
  { id: 'tank-l3', defId: 'tank-s-2000', parentId: 'tank-l2', attach: below, stage: -1 },
  { id: 'engine-l', defId: 'engine-s-liquid', parentId: 'tank-l3', attach: below, stage: 0 },
  {
    id: 'fin-left',
    defId: 'fin-s',
    parentId: 'tank-l3',
    attach: { kind: 'radial', side: 'left', offsetY: -0.4 },
    stage: -1,
  },
  {
    id: 'fin-right',
    defId: 'fin-s',
    parentId: 'tank-l3',
    attach: { kind: 'radial', side: 'right', offsetY: -0.4 },
    stage: -1,
    flip: true,
  },
];

/** Build a Blueprint from parent-first part specs, computing positions with the attachment rule. */
export function buildBlueprint(name: string, spec: PartSpec[], catalogue: PartCatalogue): Blueprint {
  const parts: BlueprintPart[] = [];
  for (const s of spec) {
    let pos = { x: 0, y: 0 };
    if (s.parentId !== null && s.attach) {
      const parent = parts.find((p) => p.id === s.parentId);
      if (!parent) throw new Error(`Part ${s.id} listed before its parent ${s.parentId}`);
      pos = attachedPosition(
        getPartDef(catalogue, parent.defId),
        parent.pos,
        getPartDef(catalogue, s.defId),
        s.attach,
      );
    }
    parts.push({
      id: s.id,
      defId: s.defId,
      parentId: s.parentId,
      attach: s.attach,
      pos,
      flip: s.flip ?? false,
      stage: s.stage,
    });
  }
  return { version: 1, name, rootId: spec[0].id, parts };
}

export const STARTER_ROCKET: Blueprint = buildBlueprint('Intern One', SPEC, PART_CATALOGUE);
