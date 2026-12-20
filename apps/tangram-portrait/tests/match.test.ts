import { describe, expect, test } from "bun:test"
import {
  BOARD,
  INITIAL_PIECES,
  NARROW_INITIAL_PIECES,
  NARROW_TARGETS,
  TARGETS,
  solvedPieces,
} from "../src/game/level"
import { isSolved, occupiedTargets } from "../src/game/match"
import { normalizeRotation, worldVertices } from "../src/game/geometry"

describe("tangram match", () => {
  test("solved layout is a win", () => {
    expect(isSolved(solvedPieces("wide"), TARGETS)).toBe(true)
    expect(isSolved(solvedPieces("narrow"), NARROW_TARGETS)).toBe(true)
  })

  test("scrambled start is not a win", () => {
    expect(isSolved(INITIAL_PIECES, TARGETS)).toBe(false)
    expect(occupiedTargets(INITIAL_PIECES, TARGETS).size).toBe(0)
    expect(isSolved(NARROW_INITIAL_PIECES, NARROW_TARGETS)).toBe(false)
  })

  test("rotation wraps", () => {
    expect(normalizeRotation(405)).toBe(45)
    expect(normalizeRotation(-45)).toBe(315)
  })

  test("start pieces stay inside each board", () => {
    for (const piece of INITIAL_PIECES) {
      for (const point of worldVertices(piece.kind, piece.pose)) {
        expect(point.x).toBeGreaterThan(0)
        expect(point.y).toBeGreaterThan(0)
        expect(point.x).toBeLessThan(BOARD.wide.width)
        expect(point.y).toBeLessThan(BOARD.wide.height)
      }
    }
    for (const piece of NARROW_INITIAL_PIECES) {
      for (const point of worldVertices(piece.kind, piece.pose)) {
        expect(point.x).toBeGreaterThan(0)
        expect(point.y).toBeGreaterThan(0)
        expect(point.x).toBeLessThan(BOARD.narrow.width)
        expect(point.y).toBeLessThan(BOARD.narrow.height)
      }
    }
  })

  test("target pieces stay inside each board", () => {
    for (const target of TARGETS) {
      for (const point of worldVertices(target.kind, target.pose)) {
        expect(point.x).toBeGreaterThan(0)
        expect(point.y).toBeGreaterThan(0)
        expect(point.x).toBeLessThan(BOARD.wide.width)
        expect(point.y).toBeLessThan(BOARD.wide.height)
      }
    }
    for (const target of NARROW_TARGETS) {
      for (const point of worldVertices(target.kind, target.pose)) {
        expect(point.x).toBeGreaterThan(0)
        expect(point.y).toBeGreaterThan(0)
        expect(point.x).toBeLessThan(BOARD.narrow.width)
        expect(point.y).toBeLessThan(BOARD.narrow.height)
      }
    }
  })
})
