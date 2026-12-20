import * as THREE from 'three'
import type { Cell, Snapshot, Tile } from '../../shared/contracts.ts'

/** Shared dimensions in world units. One tile is one unit; y is up, tile y maps to world z. */
export const dims = {
  crate: 0.2,
  deckSize: 0.56,
  deckY: 0.3,
  deckThickness: 0.04,
  lipHeight: 0.05,
  chassis: 0.6,
  /** Cell bin: a table south of the service tile, reaching up to the robot's edge. */
  binNear: 0.34,
  binFar: 1.06,
  binHalfWidth: 0.46,
  binTop: 0.16,
  binWall: 0.16,
}

export const partColor: Record<Cell['part'], number> = { red: 0xff6f52, blue: 0x4fb8ff, gold: 0xffc93c }
export const robotYellow = 0xffc531

export const world = (t: Tile, y = 0) => new THREE.Vector3(t[0], y, t[1])

const mat = (color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05, ...opts })

function box(w: number, h: number, d: number, material: THREE.Material, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
  m.castShadow = shadow
  m.receiveShadow = true
  return m
}

/** Text drawn on a canvas, shown as a camera-facing sprite. */
export function label(text: string, color = '#eff4f4', size = 0.5, background = 'rgba(19,25,29,0.78)') {
  const canvas = document.createElement('canvas')
  const w = Math.max(256, 48 + text.length * 44)
  canvas.width = w; canvas.height = 128
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }))
  sprite.renderOrder = 10
  sprite.scale.set(size * w / 256, size / 2, 1)
  const draw = (t: string, c = color) => {
    const g = canvas.getContext('2d')!
    g.clearRect(0, 0, w, 128)
    g.fillStyle = background
    g.beginPath(); g.roundRect(8, 16, w - 16, 96, 28); g.fill()
    g.fillStyle = c
    g.font = 'bold 64px ui-monospace, Menlo, monospace'
    g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(t, w / 2, 66)
    ;(sprite.material.map as THREE.CanvasTexture).needsUpdate = true
  }
  draw(text)
  return Object.assign(sprite, { draw })
}

export function floor(s: Snapshot) {
  const group = new THREE.Group()
  const w = 13, d = 9
  const concrete = new THREE.Mesh(new THREE.PlaneGeometry(w + 5, d + 6), mat(0x2a3338, { roughness: 0.95 }))
  concrete.rotation.x = -Math.PI / 2
  concrete.position.set(6, 0, 4.2)
  concrete.receiveShadow = true
  group.add(concrete)

  const grid = new THREE.GridHelper(Math.max(w + 5, d + 6), Math.max(w + 5, d + 6), 0x3a454b, 0x323c41)
  grid.position.set(6.5, 0.002, 4.5)
  ;(grid.material as THREE.Material).transparent = true
  ;(grid.material as THREE.Material).opacity = 0.35
  group.add(grid)

  const lane = mat(0x46525a, { roughness: 0.85 })
  const stripe = new THREE.MeshBasicMaterial({ color: 0xffd155 })
  for (const t of s.map.lanes) {
    const tile = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96), lane)
    tile.rotation.x = -Math.PI / 2
    tile.position.set(t[0], 0.004, t[1])
    tile.receiveShadow = true
    group.add(tile)
  }
  // Dashed centre lines along each lane run.
  const has = new Set(s.map.lanes.map(t => `${t[0]},${t[1]}`))
  for (const t of s.map.lanes) {
    for (const [dx, dz] of [[1, 0], [0, 1]]) {
      if (!has.has(`${t[0]+dx},${t[1]+dz}`)) continue
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(dx ? 0.34 : 0.035, dz ? 0.34 : 0.035), stripe)
      dash.rotation.x = -Math.PI / 2
      dash.position.set(t[0] + dx/2, 0.006, t[1] + dz/2)
      group.add(dash)
    }
  }
  // Perimeter walls.
  const wall = mat(0x3b474e)
  const walls: [number, number, number, number][] = [
    [6, -2.2, w + 4, 0.2], [6, 10.6, w + 4, 0.2], [-2, 4.2, 0.2, d + 5.8], [14, 4.2, 0.2, d + 5.8]
  ]
  for (const [x, z, sx, sz] of walls) {
    const m = box(sx, 0.5, sz, wall, false)
    m.position.set(x, 0.25, z)
    group.add(m)
  }
  return group
}

/** Warehouse along the north wall with racks of crates and a gantry over the pickup tile. */
export function warehouse(at: Tile) {
  const group = new THREE.Group()
  group.position.copy(world(at))
  const shell = box(5.6, 1.5, 1.4, mat(0x56636b, { roughness: 0.8 }))
  shell.position.set(0, 0.75, -1.45)
  group.add(shell)
  const roof = box(5.8, 0.08, 1.6, mat(0x39444a))
  roof.position.set(0, 1.54, -1.45)
  group.add(roof)
  const door = box(1.0, 0.9, 0.05, mat(0x1d2427))
  door.position.set(0, 0.45, -0.73)
  group.add(door)
  // Racks of colored crates visible on the front face: red, blue, gold.
  const crateGeo = new THREE.BoxGeometry(dims.crate, dims.crate, dims.crate)
  const racks: [number, number][] = [[-2.0, partColor.red], [-1.05, partColor.blue], [1.5, partColor.gold]]
  for (const [cx, color] of racks) {
    const mesh = new THREE.InstancedMesh(crateGeo, mat(color), 12)
    mesh.receiveShadow = true
    let n = 0
    for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++)
      mesh.setMatrixAt(n++, new THREE.Matrix4().makeTranslation(cx + (col - 1.5) * 0.23, 0.11 + row * 0.22, -0.64))
    mesh.castShadow = true
    group.add(mesh)
  }
  const head = gantry(group)
  const sign = label('WAREHOUSE', '#ffd155', 0.8)
  sign.position.set(0, 2.0, -1.45)
  group.add(sign)
  return { group, head }
}

// Shared by the pallet station and loose-crate preview.
export function gantry(group: THREE.Group) {
  const steel = mat(0x8a979e, { metalness: 0.6, roughness: 0.35 })
  for (const x of [-0.55, 0.55]) {
    const post = box(0.07, 1.25, 0.07, steel)
    post.position.set(x, 0.62, -0.5)
    group.add(post)
  }
  const beam = box(1.2, 0.08, 0.08, steel)
  beam.position.set(0, 1.25, -0.5)
  group.add(beam)
  const arm = box(0.08, 0.08, 0.55, steel)
  arm.position.set(0, 1.25, -0.25)
  group.add(arm)
  const head = box(0.34, 0.08, 0.34, mat(0xffd155, { emissive: 0x332200 }))
  head.position.set(0, 1.1, 0)
  group.add(head)
  return head
}

export interface StationModel {
  group: THREE.Group
  light: THREE.Mesh
  progress: THREE.Mesh
  ring: THREE.Mesh
  tag: ReturnType<typeof label>
  pick: THREE.Object3D[]
}

/** A cell: a walled bin table beside the service tile and an assembly machine behind it. */
export function station(c: Cell): StationModel {
  const group = new THREE.Group()
  group.position.copy(world(c.at))
  const color = partColor[c.part]
  const near = dims.binNear, far = dims.binFar, hw = dims.binHalfWidth
  const table = box(hw*2, dims.binTop, far - near, mat(0x5b6870))
  table.position.set(0, dims.binTop/2, (near + far)/2)
  group.add(table)
  const wallMat = mat(color, { roughness: 0.55 })
  const sides: [number, number, number, number][] = [
    [-hw, (near + far)/2, 0.03, far - near], [hw, (near + far)/2, 0.03, far - near], [0, far, hw*2, 0.03]
  ]
  for (const [x, z, sx, sz] of sides) {
    const w = box(sx, dims.binWall, sz, wallMat)
    w.position.set(x, dims.binTop + dims.binWall/2, z)
    group.add(w)
  }
  // Two pallet slots.
  for (const x of [-0.22, 0.22]) {
    const p = box(0.4, 0.02, 0.4, mat(0x9b7a4f, { roughness: 0.9 }), false)
    p.position.set(x, dims.binTop + 0.01, (near + far)/2)
    group.add(p)
  }
  // Assembly machine.
  const body = box(0.9, 0.5, 0.5, mat(0x3e4a51, { roughness: 0.6 }))
  body.position.set(0, 0.25, far + 0.32)
  group.add(body)
  const stripe = box(0.92, 0.06, 0.52, mat(color, { emissive: color, emissiveIntensity: 0.15 }))
  stripe.position.set(0, 0.47, far + 0.32)
  group.add(stripe)
  const arm = box(0.08, 0.36, 0.08, mat(0x9aa5ab, { metalness: 0.5 }))
  arm.position.set(0.25, 0.68, far + 0.25)
  group.add(arm)
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshStandardMaterial({ color: 0x47e07a, emissive: 0x47e07a, emissiveIntensity: 1.5 }))
  light.position.set(-0.28, 0.6, far + 0.32)
  group.add(light)
  const track = box(0.8, 0.05, 0.02, new THREE.MeshBasicMaterial({ color: 0x1b2226 }), false)
  track.position.set(0, 0.3, far + 0.06)
  group.add(track)
  const progress = box(0.8, 0.05, 0.025, new THREE.MeshBasicMaterial({ color }), false)
  progress.position.set(0, 0.3, far + 0.065)
  group.add(progress)
  // Request ring on the service tile.
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.44, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide }))
  ring.rotation.x = -Math.PI/2
  ring.position.y = 0.012
  group.add(ring)
  const tag = label(c.id, '#' + color.toString(16).padStart(6, '0'), 0.9)
  tag.position.set(0, 1.05, far + 0.32)
  group.add(tag)
  return { group, light, progress, ring, tag, pick: [table, body, stripe] }
}

export function dock(at: Tile) {
  const group = new THREE.Group()
  group.position.copy(world(at))
  const pad = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.42, 4, 1, Math.PI/4), new THREE.MeshBasicMaterial({ color: 0x47e07a, transparent: true, opacity: 0.55, side: THREE.DoubleSide }))
  pad.rotation.x = -Math.PI/2
  pad.position.y = 0.012
  group.add(pad)
  const post = box(0.5, 0.8, 0.25, mat(0x3e4a51))
  post.position.set(0, 0.4, 0.78)
  group.add(post)
  const glow = box(0.36, 0.06, 0.02, new THREE.MeshStandardMaterial({ color: 0x47e07a, emissive: 0x47e07a, emissiveIntensity: 1 }), false)
  glow.position.set(0, 0.6, 0.65)
  group.add(glow)
  const bolt = label('⚡', '#47e07a', 0.55, 'rgba(0,0,0,0)')
  bolt.position.set(0, 1.1, 0.78)
  group.add(bolt)
  return { group, glow }
}

export interface RobotModel {
  group: THREE.Group
  body: THREE.Group
  deck: THREE.Group
  gate: THREE.Mesh
  column: THREE.Mesh
  led: THREE.Mesh
  battery: THREE.Mesh
  batteryTrack: THREE.Mesh
  tag: ReturnType<typeof label>
  halo: THREE.Mesh
  pick: THREE.Object3D[]
}

/** Low-profile yellow platform robot with a lifting deck. The deck stays axis-aligned. */
export function robot(id: number, labels = true): RobotModel {
  const group = new THREE.Group()
  const body = new THREE.Group()
  group.add(body)
  const yellow = mat(robotYellow, { roughness: 0.45 })
  const c = dims.chassis
  const chassis = box(c, 0.14, c, yellow)
  chassis.position.y = 0.11
  body.add(chassis)
  const bumper = box(c + 0.02, 0.04, c + 0.02, mat(0x22292d))
  bumper.position.y = 0.06
  body.add(bumper)
  const wheel = new THREE.CylinderGeometry(0.07, 0.07, 0.05, 16)
  wheel.rotateZ(Math.PI/2)
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const w = new THREE.Mesh(wheel, mat(0x15191b))
    w.position.set(x * (c/2 - 0.02), 0.07, z * (c/2 - 0.12))
    body.add(w)
  }
  // Headlights on the front (+x is forward).
  for (const z of [-0.18, 0.18]) {
    const l = box(0.02, 0.04, 0.08, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2c0, emissiveIntensity: 2 }), false)
    l.position.set(c/2 + 0.005, 0.13, z)
    body.add(l)
  }
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 8), new THREE.MeshStandardMaterial({ color: 0x47e07a, emissive: 0x47e07a, emissiveIntensity: 2 }))
  led.position.set(-c/2 + 0.07, 0.2, 0)
  body.add(led)
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 12), mat(0x8a979e, { metalness: 0.6, roughness: 0.3 }))
  column.castShadow = true
  group.add(column)

  // Deck visuals; the physics body mirrors these dimensions.
  const deck = new THREE.Group()
  const s = dims.deckSize
  const plate = box(s, dims.deckThickness, s, mat(0xe0a91e, { roughness: 0.5 }))
  deck.add(plate)
  const lipMat = mat(0x22292d)
  const lips = [[0, s/2, s, 0.02], [0, -s/2, s, 0.02], [s/2, 0, 0.02, s], [-s/2, 0, 0.02, s]].map(([x, z, sx, sz]) => {
    const lip = box(sx, dims.lipHeight, sz, lipMat)
    lip.position.set(x, dims.lipHeight/2, z)
    deck.add(lip)
    return lip
  })
  // The +z lip is a gate that opens while the deck tips into a cell bin.
  const gate = lips[0]
  group.add(deck)

  const tag = label(`R${id}`, '#13191d', 0.6, '#ffc531')
  tag.position.y = 1.0
  group.add(tag)
  const batteryTrack = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.05), new THREE.MeshBasicMaterial({ color: 0x13191d, depthTest: false }))
  batteryTrack.renderOrder = 11
  batteryTrack.position.y = 0.8
  group.add(batteryTrack)
  const battery = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.03), new THREE.MeshBasicMaterial({ color: 0x47e07a, depthTest: false }))
  battery.renderOrder = 12
  battery.position.y = 0.8
  group.add(battery)
  tag.visible = battery.visible = batteryTrack.visible = labels
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, side: THREE.DoubleSide }))
  halo.rotation.x = -Math.PI/2
  halo.position.y = 0.015
  halo.visible = false
  group.add(halo)
  return { group, body, deck, gate, column, led, battery, batteryTrack, tag, halo, pick: [chassis, plate] }
}
