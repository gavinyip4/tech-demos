import type { PieceKind, Pose } from "./geometry"

export type TargetSlot = {
  id: string
  kind: PieceKind
  pose: Pose
}

export type PieceState = {
  id: string
  kind: PieceKind
  pose: Pose
}

export type BoardLayout = "wide" | "narrow"

const WIDE_SHIFT = { x: 36, y: 8 }
const NARROW_SHIFT = { x: 27, y: 16 }

function pose(
  x: number,
  y: number,
  rotation: number,
  shift: { x: number; y: number },
  flipped = false,
): Pose {
  return { x: x + shift.x, y: y + shift.y, rotation, flipped }
}

function targetsFor(shift: { x: number; y: number }): TargetSlot[] {
  return [
    { id: "head", kind: "square", pose: pose(210, 111.81623381592644, 45, shift) },
    { id: "arm-left", kind: "small", pose: pose(120, 132, 270, shift) },
    { id: "arm-right", kind: "small", pose: pose(300, 132, 180, shift) },
    { id: "bodice", kind: "medium", pose: pose(210, 168, 225, shift) },
    { id: "torso", kind: "para", pose: pose(183, 258, 135, shift, true) },
    { id: "skirt-left", kind: "large", pose: pose(120, 384, 180, shift) },
    { id: "skirt-right", kind: "large", pose: pose(192, 384, 270, shift) },
  ]
}

export const TARGETS = targetsFor(WIDE_SHIFT)
export const NARROW_TARGETS = targetsFor(NARROW_SHIFT)

const WIDE_START: Record<string, Pose> = {
  head: { x: 500, y: 86, rotation: 0, flipped: false },
  "arm-left": { x: 590, y: 78, rotation: 45, flipped: false },
  "arm-right": { x: 670, y: 128, rotation: 90, flipped: true },
  bodice: { x: 545, y: 210, rotation: 90, flipped: false },
  torso: { x: 660, y: 230, rotation: 0, flipped: true },
  "skirt-left": { x: 510, y: 370, rotation: 135, flipped: false },
  "skirt-right": { x: 660, y: 400, rotation: 0, flipped: false },
}

const NARROW_START: Record<string, Pose> = {
  head: { x: 64, y: 500, rotation: 0, flipped: false },
  "arm-left": { x: 150, y: 488, rotation: 45, flipped: false },
  "arm-right": { x: 230, y: 500, rotation: 90, flipped: true },
  torso: { x: 330, y: 510, rotation: 0, flipped: true },
  bodice: { x: 78, y: 575, rotation: 90, flipped: false },
  "skirt-left": { x: 175, y: 575, rotation: 0, flipped: false },
  "skirt-right": { x: 330, y: 608, rotation: 180, flipped: false },
}

function piecesFrom(
  targets: TargetSlot[],
  start: Record<string, Pose>,
): PieceState[] {
  return targets.map((target) => ({
    id: target.id,
    kind: target.kind,
    pose: { ...start[target.id] },
  }))
}

export const INITIAL_PIECES = piecesFrom(TARGETS, WIDE_START)
export const NARROW_INITIAL_PIECES = piecesFrom(NARROW_TARGETS, NARROW_START)

export function targetsForLayout(layout: BoardLayout): TargetSlot[] {
  return layout === "narrow" ? NARROW_TARGETS : TARGETS
}

export function initialPiecesForLayout(layout: BoardLayout): PieceState[] {
  return layout === "narrow" ? NARROW_INITIAL_PIECES : INITIAL_PIECES
}

export function clonePieces(pieces: PieceState[]): PieceState[] {
  return pieces.map((piece) => ({
    ...piece,
    pose: { ...piece.pose },
  }))
}

export function solvedPieces(layout: BoardLayout = "wide"): PieceState[] {
  return targetsForLayout(layout).map((target) => ({
    id: target.id,
    kind: target.kind,
    pose: { ...target.pose },
  }))
}

export const BOARD = {
  wide: { width: 740, height: 500 },
  narrow: { width: 420, height: 660 },
} as const
