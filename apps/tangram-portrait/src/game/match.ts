import {
  MATCH_EPSILON,
  SNAP_DISTANCE,
  centroid,
  distance,
  worldVertices,
  type PieceKind,
  type Point,
  type Pose,
} from "./geometry"
import type { PieceState, TargetSlot } from "./level"

export function shapesMatch(a: Point[], b: Point[], epsilon: number): boolean {
  if (a.length !== b.length) return false
  const used = new Set<number>()
  for (const point of a) {
    let found = -1
    for (let i = 0; i < b.length; i += 1) {
      if (used.has(i)) continue
      if (distance(point, b[i]) <= epsilon) {
        found = i
        break
      }
    }
    if (found < 0) return false
    used.add(found)
  }
  return true
}

export function poseMatchesTarget(
  kind: PieceKind,
  pose: Pose,
  target: TargetSlot,
  epsilon: number,
): boolean {
  if (kind !== target.kind) return false
  return shapesMatch(
    worldVertices(kind, pose),
    worldVertices(target.kind, target.pose),
    epsilon,
  )
}

export function occupiedTargets(
  pieces: PieceState[],
  targets: TargetSlot[],
): Map<string, string> {
  const claimed = new Map<string, string>()
  const used = new Set<string>()
  for (const piece of pieces) {
    const match = targets.find(
      (target) =>
        !used.has(target.id) &&
        poseMatchesTarget(piece.kind, piece.pose, target, MATCH_EPSILON),
    )
    if (match) {
      used.add(match.id)
      claimed.set(piece.id, match.id)
    }
  }
  return claimed
}

export function findSnapTarget(
  piece: PieceState,
  targets: TargetSlot[],
  occupied: Set<string>,
): TargetSlot | null {
  const pieceCenter = centroid(worldVertices(piece.kind, piece.pose))
  let best: TargetSlot | null = null
  let bestDistance = SNAP_DISTANCE
  for (const target of targets) {
    if (occupied.has(target.id) || target.kind !== piece.kind) continue
    if (!poseMatchesTarget(piece.kind, piece.pose, target, SNAP_DISTANCE)) {
      continue
    }
    const targetCenter = centroid(worldVertices(target.kind, target.pose))
    const gap = distance(pieceCenter, targetCenter)
    if (gap <= bestDistance) {
      best = target
      bestDistance = gap
    }
  }
  return best
}

export function isSolved(pieces: PieceState[], targets: TargetSlot[]): boolean {
  return occupiedTargets(pieces, targets).size === targets.length
}
