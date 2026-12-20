import { kinds, racks, slotKey, type Box, type Kind, type Rack, type Slot, type Tile, type WarehouseMap, type WarehouseSnapshot } from './warehouse.ts'

const width = 17, height = 22
const aisles = [0, 4, 8, 12, 16]

/** Sude's layout: racks A-D between five aisles, zones along the south wall. */
export function warehouseMap(): WarehouseMap {
  const layout: Rack[] = racks.map((id, i) => {
    const x = aisles[i]
    return { id, columns: [x + 1, x + 2], rows: [1, 13], levels: 4, rail: x + 3, pad: [x + 3, 14], padService: [x + 3, 15] }
  })
  const pile = { service: [6, 19] as Tile, area: { at: [5, 20] as Tile, size: [3, 2] as Tile } }
  const ship = { services: [[14, 19], [15, 19], [16, 19]] as Tile[], area: { at: [14, 20] as Tile, size: [3, 2] as Tile } }
  const ports: Tile[] = [[9, 19], [10, 19], [11, 19], [12, 19]]
  const parking: Tile[] = [1, 2, 3, 5, 6, 7, 9, 10, 11, 13].map(x => [x, 17])
  const lanes: Tile[] = []
  for (let y = 0; y <= 18; y++)
    for (let x = 0; x < width; x++)
      if (y === 0 || y === 16 || y === 18 || aisles.includes(x)) lanes.push([x, y])
  lanes.push(...layout.map(r => r.padService), pile.service, ...ship.services, ...ports, ...parking)
  return {
    width, height, lanes, racks: layout,
    delivery: { area: { at: [0, 19], size: [4, 3] } },
    pile, ports, parking, ship
  }
}

export function allSlots(map: WarehouseMap): Slot[] {
  return map.racks.flatMap(r => Array.from({ length: (r.rows[1] - r.rows[0] + 1) * 2 * r.levels }, (_, i) => ({
    rack: r.id, row: Math.floor(i / (2 * r.levels)), column: (Math.floor(i / r.levels) % 2) as 0 | 1, level: i % r.levels
  })))
}

/** A fresh start of shift: racks about 70% full, a small pile, open orders and a truck due. */
export function warehouse(): WarehouseSnapshot {
  const map = warehouseMap()
  const boxes: Box[] = []
  const add = (kind: Kind, place: Box['place']) => boxes.push({ id: boxes.length + 1, kind, place })
  allSlots(map).forEach((slot, i) => {
    if ((i * 7 + slot.row * 3) % 10 < 7) add(kinds[(i + slot.row) % 4], { at: 'slot', slot })
  })
  for (let i = 0; i < 12; i++) add(kinds[i % 4], { at: 'pile' })
  const load = (n: number, offset: number) => Array.from({ length: n }, (_, i) => kinds[(i + offset) % 4])
  return {
    time: 0, map, boxes,
    orders: Array.from({ length: 12 }, (_, i) => ({
      id: i + 1, kind: kinds[(i * 3) % 4], created: 0, box: null, status: 'open' as const, shipped: null
    })),
    floor: map.parking.map((at, i) => ({
      id: i + 1, at, from: at, travelRemaining: 0, battery: 100 - i * 6,
      job: null, carrying: null, port: null, busy: null, busyFor: 0
    })),
    lifts: map.racks.map((r, i) => {
      const park = r.rows[1] - r.rows[0] + 1
      return {
        id: i + 1, rack: r.id, row: park, fromRow: park, level: 0, fromLevel: 0, travelRemaining: 0,
        task: null, carrying: null, busy: null, busyFor: 0, battery: 100
      }
    }),
    // Big truckloads of 40 boxes, due every 45 s; the replay holds one back while the pile is big.
    trucks: Array.from({ length: 24 }, (_, i) => ({ at: 10 + i * 45, boxes: load(40, i) })),
    metrics: { received: 0, stored: 0, shipped: 0, leadTime: 0, backlog: 12, charging: 0, dropped: 0, recovered: 0, returned: 0 }
  }
}

/** Problems that break the one-place-per-box rule; empty when the snapshot is consistent. */
export function inconsistencies(s: WarehouseSnapshot): string[] {
  const out: string[] = []
  const used = new Map<string, number>()
  const slots = new Set(allSlots(s.map).map(slotKey))
  const claim = (key: string, id: number) => {
    if (used.has(key)) out.push(`boxes ${used.get(key)} and ${id} share ${key}`)
    used.set(key, id)
  }
  for (const b of s.boxes) {
    const p = b.place
    if (p.at === 'slot') {
      if (!slots.has(slotKey(p.slot))) out.push(`box ${b.id} is in a slot that does not exist`)
      claim('slot ' + slotKey(p.slot), b.id)
    }
    if (p.at === 'pad') claim('pad ' + p.rack, b.id)
    if (p.at === 'floor') {
      claim('robot ' + p.robot, b.id)
      if (s.floor.find(r => r.id === p.robot)?.carrying !== b.id) out.push(`box ${b.id} is not on robot ${p.robot}`)
    }
    if (p.at === 'lift') {
      claim('lift ' + p.rack, b.id)
      if (s.lifts.find(r => r.rack === p.rack)?.carrying !== b.id) out.push(`box ${b.id} is not on lift ${p.rack}`)
    }
  }
  for (const r of s.floor) if (r.carrying !== null && used.get('robot ' + r.id) !== r.carrying) out.push(`robot ${r.id} carries a box that is elsewhere`)
  for (const r of s.lifts) if (r.carrying !== null && used.get('lift ' + r.rack) !== r.carrying) out.push(`lift ${r.rack} carries a box that is elsewhere`)
  if (new Set(s.boxes.map(b => b.id)).size !== s.boxes.length) out.push('box ids repeat')
  const ports = s.floor.filter(r => r.port !== null).map(r => r.port)
  if (new Set(ports).size !== ports.length) out.push('two robots hold one port')
  return out
}
