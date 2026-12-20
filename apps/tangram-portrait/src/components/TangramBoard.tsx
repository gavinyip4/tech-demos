import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import {
  BOARD,
  clonePieces,
  initialPiecesForLayout,
  targetsForLayout,
  type BoardLayout,
  type PieceState,
} from "@/game/level"
import {
  PIECE_COLORS,
  PIECE_LABELS,
  normalizeRotation,
  pointsAttr,
  worldVertices,
} from "@/game/geometry"
import { findSnapTarget, isSolved, occupiedTargets } from "@/game/match"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

function clientToSvg(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const point = svg.createSVGPoint()
  point.x = clientX
  point.y = clientY
  const ctm = svg.getScreenCTM()
  if (!ctm) return { x: 0, y: 0 }
  const mapped = point.matrixTransform(ctm.inverse())
  return { x: mapped.x, y: mapped.y }
}

function readLayout(): BoardLayout {
  if (typeof window === "undefined") return "wide"
  return window.matchMedia("(max-width: 720px)").matches ? "narrow" : "wide"
}

export function TangramBoard() {
  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<{
    id: string
    dx: number
    dy: number
  } | null>(null)
  const [layout, setLayout] = useState<BoardLayout>(readLayout)
  const targets = targetsForLayout(layout)
  const board = BOARD[layout]
  const [pieces, setPieces] = useState<PieceState[]>(() =>
    clonePieces(initialPiecesForLayout(readLayout())),
  )
  const [selectedId, setSelectedId] = useState<string | null>(
    initialPiecesForLayout(readLayout())[0]?.id ?? null,
  )
  const [revealed, setRevealed] = useState(false)

  useEffect(() => {
    const media = window.matchMedia("(max-width: 720px)")
    const sync = () => {
      const next = media.matches ? "narrow" : "wide"
      setLayout(next)
      setPieces(clonePieces(initialPiecesForLayout(next)))
      setSelectedId(initialPiecesForLayout(next)[0]?.id ?? null)
      setRevealed(false)
    }
    media.addEventListener("change", sync)
    return () => media.removeEventListener("change", sync)
  }, [])

  const placed = useMemo(() => occupiedTargets(pieces, targets), [pieces, targets])
  const solved = placed.size === targets.length
  const selected = pieces.find((piece) => piece.id === selectedId) ?? null

  function updatePiece(id: string, patch: Partial<PieceState["pose"]>) {
    setPieces((current) =>
      current.map((piece) =>
        piece.id === id ? { ...piece, pose: { ...piece.pose, ...patch } } : piece,
      ),
    )
  }

  function rotateSelected(delta: number) {
    if (!selected || solved) return
    updatePiece(selected.id, {
      rotation: normalizeRotation(selected.pose.rotation + delta),
    })
  }

  function flipSelected() {
    if (!selected || solved) return
    updatePiece(selected.id, { flipped: !selected.pose.flipped })
  }

  function reset() {
    const start = initialPiecesForLayout(layout)
    setPieces(clonePieces(start))
    setSelectedId(start[0]?.id ?? null)
    setRevealed(false)
  }

  function onPointerDown(
    event: PointerEvent<SVGPolygonElement>,
    piece: PieceState,
  ) {
    if (solved || !svgRef.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = clientToSvg(svgRef.current, event.clientX, event.clientY)
    dragRef.current = {
      id: piece.id,
      dx: point.x - piece.pose.x,
      dy: point.y - piece.pose.y,
    }
    setSelectedId(piece.id)
    setPieces((current) => {
      const moving = current.find((item) => item.id === piece.id)
      if (!moving) return current
      return [...current.filter((item) => item.id !== piece.id), moving]
    })
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current
    if (!drag || !svgRef.current) return
    const point = clientToSvg(svgRef.current, event.clientX, event.clientY)
    updatePiece(drag.id, { x: point.x - drag.dx, y: point.y - drag.dy })
  }

  function onPointerUp() {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag) return
    setPieces((current) => {
      const piece = current.find((item) => item.id === drag.id)
      if (!piece) return current
      const occupied = new Set(
        [...occupiedTargets(current, targets).entries()]
          .filter(([pieceId]) => pieceId !== piece.id)
          .map(([, targetId]) => targetId),
      )
      const snap = findSnapTarget(piece, targets, occupied)
      const next = snap
        ? current.map((item) =>
            item.id === piece.id ? { ...item, pose: { ...snap.pose } } : item,
          )
        : current
      if (isSolved(next, targets)) {
        window.setTimeout(() => setRevealed(true), 280)
      }
      return next
    })
  }

  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <header className="border-b px-4 py-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <p className="text-xs tracking-[0.18em] text-muted-foreground uppercase">
              七巧板
            </p>
            <h1 className="text-2xl font-medium tracking-tight">人像拼图</h1>
            <p className="max-w-xl text-sm text-muted-foreground max-lg:hidden">
              拖动七块板，旋转或翻转后填进剪影。拼好后会揭开画像。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              已就位 {placed.size}/{targets.length}
            </Badge>
            {solved ? <Badge>拼好了</Badge> : null}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 py-4 sm:px-6 lg:flex-row">
        <section className="relative order-2 mb-4 min-h-[280px] flex-1 overflow-hidden rounded-xl border bg-[#f6f1ea] lg:order-1 lg:mb-0 lg:min-h-[420px]">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${board.width} ${board.height}`}
            className={
              layout === "narrow"
                ? "mx-auto block h-auto max-h-[calc(100svh-22rem)] w-full touch-none select-none"
                : "h-full w-full touch-none select-none"
            }
            role="application"
            aria-label="七巧板棋盘"
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <g opacity={revealed ? 0 : 1} className="transition-opacity duration-500">
              {targets.map((target) => (
                <polygon
                  key={target.id}
                  points={pointsAttr(worldVertices(target.kind, target.pose))}
                  fill="#cfc3b6"
                  stroke="#cfc3b6"
                  strokeWidth="1.5"
                />
              ))}
            </g>

            {revealed ? (
              <image
                href="/portrait.jpg"
                x={layout === "narrow" ? 70 : 220}
                y={layout === "narrow" ? 48 : 40}
                width={layout === "narrow" ? 280 : 300}
                height={layout === "narrow" ? 374 : 400}
                preserveAspectRatio="xMidYMid slice"
                className="pointer-events-none"
              />
            ) : null}

            <g opacity={revealed ? 0 : 1} className="transition-opacity duration-500">
              {pieces.map((piece) => {
                const locked = placed.has(piece.id)
                return (
                  <polygon
                    key={piece.id}
                    data-piece-id={piece.id}
                    data-piece-kind={piece.kind}
                    points={pointsAttr(worldVertices(piece.kind, piece.pose))}
                    fill={PIECE_COLORS[piece.kind]}
                    fillOpacity={locked ? 0.96 : 0.9}
                    stroke={selectedId === piece.id ? "#1f1a17" : "#3b322c"}
                    strokeWidth={selectedId === piece.id ? 2.4 : 1.2}
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={(event) => onPointerDown(event, piece)}
                  >
                    <title>{PIECE_LABELS[piece.kind]}</title>
                  </polygon>
                )
              })}
            </g>
          </svg>

          {revealed ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#f6f1ea] via-[#f6f1ea]/80 to-transparent px-4 py-4 text-center">
              <p className="text-lg font-medium">拼好了</p>
              <p className="text-sm text-muted-foreground">画像已揭开</p>
            </div>
          ) : null}
        </section>

        <aside className="order-1 flex w-full flex-col gap-3 bg-background py-2 lg:order-2 lg:w-56 lg:bg-transparent lg:py-0">
          <div className="rounded-xl border p-3">
            <p className="mb-2 text-sm font-medium">当前板块</p>
            <p className="text-sm text-muted-foreground">
              {selected ? PIECE_LABELS[selected.kind] : "点选一块板"}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
            <Button
              variant="outline"
              onClick={() => rotateSelected(-45)}
              disabled={!selected || solved}
            >
              左转 45°
            </Button>
            <Button
              variant="outline"
              onClick={() => rotateSelected(45)}
              disabled={!selected || solved}
            >
              右转 45°
            </Button>
            <Button
              variant="outline"
              onClick={flipSelected}
              disabled={!selected || solved}
            >
              翻转
            </Button>
            <Button onClick={reset}>重置</Button>
          </div>
          <p className="hidden text-xs leading-5 text-muted-foreground lg:block">
            靠近正确位置且朝向吻合时会吸附。正方形和三角形翻面后外形不变，平行四边形需要翻到正确一面。
          </p>
        </aside>
      </main>
    </div>
  )
}
