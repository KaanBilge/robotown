import type { Snapshot } from '../shared/contracts.ts'

// 3D / isometric warehouse scene. Owner: Kaan.
//
// The renderer only reads snapshots; it never advances the simulation.
// Robots move one tile at a time: r.at is the tile they are driving to and
// r.travelRemaining is the seconds left to get there (1 s per tile, 1.33 s
// when loaded), so interpolate from the previous tile.

export function createScene(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  return (s: Snapshot) => {
    // TODO(Kaan): floor and lanes from s.map.lanes, with one-way arrows
    //   (oneWay table in src/robots/index.ts).
    // TODO(Kaan): warehouse s.map.warehouse, cells s.cells (crate stacks =
    //   stock, red light when stock is 0), docks s.map.docks.
    // TODO(Kaan): robots s.robots with crates when loaded, collision boxes.
    // TODO(Kaan): s.messages as lines or bubbles between robots;
    //   s.policy label ('Rule-based' / 'Learned').
    // TODO(Kaan): props from the concept: racks, blue rail robots, truck dock.
    void ctx; void s
  }
}
