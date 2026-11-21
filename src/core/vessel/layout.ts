import type { Attachment, PartDef, Vec2 } from '../types';

/**
 * THE ATTACHMENT RULE: where a child part's centre sits, given its parent and how it is attached.
 * Written by Session 0; the builder (S4) and the starter blueprint both use it so that a
 * hand-built rocket and a fixture agree exactly.
 *
 *  - stack:  the child's node lands exactly on the parent's node.
 *  - radial: the child's bounding box touches the parent's left or right side, with its centre
 *            `offsetY` metres above the parent's centre.
 *
 * Radial parts are drawn for the LEFT side by default (their inner edge is at local +x).
 * The right-hand copy has BlueprintPart.flip = true.
 */
export function attachedPosition(
  parentDef: PartDef,
  parentPos: Vec2,
  childDef: PartDef,
  attach: Attachment,
): Vec2 {
  if (attach.kind === 'stack') {
    const pn = parentDef.attachNodes.find((n) => n.id === attach.parentNode);
    const cn = childDef.attachNodes.find((n) => n.id === attach.childNode);
    if (!pn) throw new Error(`Part ${parentDef.id} has no attach node "${attach.parentNode}"`);
    if (!cn) throw new Error(`Part ${childDef.id} has no attach node "${attach.childNode}"`);
    return { x: parentPos.x + pn.pos.x - cn.pos.x, y: parentPos.y + pn.pos.y - cn.pos.y };
  }
  const gap = parentDef.size.w / 2 + childDef.size.w / 2;
  return {
    x: parentPos.x + (attach.side === 'left' ? -gap : gap),
    y: parentPos.y + attach.offsetY,
  };
}
