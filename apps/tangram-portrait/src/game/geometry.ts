export type Point = { x: number; y: number }

export type PieceKind = "large" | "medium" | "small" | "square" | "para"

export type Pose = {
  x: number
  y: number
  rotation: number
  flipped: boolean
}

export const UNIT = 54
const R = Math.SQRT2

export const SNAP_DISTANCE = 34
export const MATCH_EPSILON = 3.5

function center(points: Point[]): Point[] {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length
  return points.map((p) => ({ x: p.x - cx, y: p.y - cy }))
}

const RAW_SHAPES: Record<PieceKind, Point[]> = {
  small: [
    { x: 0, y: 0 },
    { x: UNIT, y: 0 },
    { x: 0, y: UNIT },
  ],
  medium: [
    { x: 0, y: 0 },
    { x: UNIT * R, y: 0 },
    { x: 0, y: UNIT * R },
  ],
  large: [
    { x: 0, y: 0 },
    { x: UNIT * 2, y: 0 },
    { x: 0, y: UNIT * 2 },
  ],
  square: [
    { x: 0, y: 0 },
    { x: UNIT, y: 0 },
    { x: UNIT, y: UNIT },
    { x: 0, y: UNIT },
  ],
  para: [
    { x: 0, y: 0 },
    { x: UNIT * R, y: 0 },
    { x: UNIT * R + (UNIT * R) / 2, y: (UNIT * R) / 2 },
    { x: (UNIT * R) / 2, y: (UNIT * R) / 2 },
  ],
}

export const LOCAL_SHAPES: Record<PieceKind, Point[]> = {
  small: center(RAW_SHAPES.small),
  medium: center(RAW_SHAPES.medium),
  large: center(RAW_SHAPES.large),
  square: center(RAW_SHAPES.square),
  para: center(RAW_SHAPES.para),
}

export const PIECE_COLORS: Record<PieceKind, string> = {
  large: "#c45c4a",
  medium: "#d0893b",
  small: "#c4a15a",
  square: "#5b8f7a",
  para: "#4f7ea8",
}

export const PIECE_LABELS: Record<PieceKind, string> = {
  large: "大三角",
  medium: "中三角",
  small: "小三角",
  square: "正方形",
  para: "平行四边形",
}

export function rotatePoint(point: Point, degrees: number): Point {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return {
    x: point.x * cos - point.y * sin,
    y: point.x * sin + point.y * cos,
  }
}

export function transformPoint(point: Point, pose: Pose): Point {
  const flipped = pose.flipped ? { x: -point.x, y: point.y } : point
  const rotated = rotatePoint(flipped, pose.rotation)
  return { x: rotated.x + pose.x, y: rotated.y + pose.y }
}

export function worldVertices(kind: PieceKind, pose: Pose): Point[] {
  return LOCAL_SHAPES[kind].map((point) => transformPoint(point, pose))
}

export function centroid(points: Point[]): Point {
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  }
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function normalizeRotation(degrees: number): number {
  return ((degrees % 360) + 360) % 360
}

export function pointsAttr(points: Point[]): string {
  return points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ")
}

export function bounds(points: Point[]): {
  minX: number
  minY: number
  maxX: number
  maxY: number
} {
  return {
    minX: Math.min(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)),
    maxY: Math.max(...points.map((p) => p.y)),
  }
}
