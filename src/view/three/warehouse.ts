import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { battery, kinds, sameTile, type Kind, type RackId, type Tile, type WarehouseMap, type WarehouseSnapshot } from '../../shared/warehouse.ts'
import { label } from './models.ts'
import { Motion, shelfHeight, size, type Point } from './motion.ts'
import { shots, tourPose, type Pose, type Shot } from './tour.ts'

/** What the user clicked: a red robot, a blue rack robot, a box, or nothing. */
export type WarehouseSelection = { type: 'floor', id: number } | { type: 'lift', rack: RackId } | { type: 'box', id: number } | null

export interface WarehouseScene {
  /** Call every animation frame. `elapsed` is simulated seconds since the snapshot's last step. */
  update(s: WarehouseSnapshot, selected: WarehouseSelection, elapsed: number): void
  /** Relative zoom: +0.25 zooms in, -0.25 out, 0 restores the default view. Returns the new level (1 = default). */
  zoom(delta: number): number
  /**
   * Fly to one named shot, or through all of them on repeat with 'all'. null stops. Dragging,
   * scrolling or zooming also stops it.
   */
  tour(name: string | null): void
  /** Restore the default camera view. */
  reset(): void
  /** Positions of everything that moves, for QA. */
  motion: Motion
  dispose(): void
}

export const kindColor: Record<Kind, number> = { parts: 0xc8914a, electronics: 0xa997fb, consumables: 0xf585c0, tools: 0x3fd9c0 }
const red = 0xe5483d, blue = 0x2f7df6, yellow = 0xffd155

const mat = (color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05, ...opts })
/** The floor fills most of the screen, so it uses a cheaper material. */
const paintMat = (color: number) => new THREE.MeshLambertMaterial({ color })
const glow = (color: number, strength = 1.6) => mat(color, { emissive: color, emissiveIntensity: strength })
const steel = () => mat(0x93a0a8, { metalness: 0.55, roughness: 0.35 })

function block(parent: THREE.Object3D, [w, h, d]: number[], [x, y, z]: number[], material: THREE.Material, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
  m.position.set(x, y, z)
  m.castShadow = shadow
  m.receiveShadow = true
  parent.add(m)
  return m
}

/** Many boxes of one size drawn in a single call. */
function repeat(parent: THREE.Object3D, [w, h, d]: number[], points: number[][], material: THREE.Material, shadow = true) {
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(w, h, d), material, points.length)
  points.forEach(([x, y, z], i) => m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y, z)))
  m.castShadow = shadow
  m.receiveShadow = true
  parent.add(m)
}

function tag(parent: THREE.Object3D, text: string, color: string, scale: number, [x, y, z]: number[], background?: string) {
  const sprite = label(text, color, scale, background)
  sprite.position.set(x, y, z)
  parent.add(sprite)
  return sprite
}

function boxMaterial(kind: Kind) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const g = canvas.getContext('2d')!
  g.fillStyle = '#' + kindColor[kind].toString(16).padStart(6, '0')
  g.fillRect(0, 0, 128, 128)
  g.fillStyle = 'rgba(255,255,255,0.28)'
  g.fillRect(52, 0, 24, 128)
  g.strokeStyle = 'rgba(0,0,0,0.38)'
  g.lineWidth = 8
  g.strokeRect(4, 4, 120, 120)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return new THREE.MeshStandardMaterial({ map, roughness: 0.65 })
}

// --------------------------------------------------------------- building

function ground(map: WarehouseMap) {
  const g = new THREE.Group()
  const { width: w, height: h } = map
  const cx = (w - 1) / 2, cz = (h - 1) / 2
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w + 60, h + 60), paintMat(0x20282d))
  floor.rotation.x = -Math.PI / 2
  floor.position.set(cx, -0.01, cz)
  floor.receiveShadow = true
  g.add(floor)
  block(g, [w + 1, 0.02, h + 0.6], [cx, -0.008, cz], paintMat(0x343f45), false)

  const bays = [...map.parking, ...map.ports]
  const lanes = map.lanes.filter(t => !bays.some(b => sameTile(b, t)))
  repeat(g, [1, 0.01, 1], lanes.map(([x, z]) => [x, 0.006, z]), paintMat(0x4a565d), false)
  repeat(g, [0.92, 0.01, 0.92], map.parking.map(([x, z]) => [x, 0.006, z]), paintMat(0x3d4950), false)

  // Yellow centre line between the two directions, and solid lines along the lane edges.
  const key = (x: number, z: number) => `${x},${z}`
  const has = new Set(lanes.map(([x, z]) => key(x, z)))
  const all = new Set(map.lanes.map(([x, z]) => key(x, z)))
  const line = new THREE.MeshBasicMaterial({ color: yellow })
  const across: number[][] = [], down: number[][] = [], edgeX: number[][] = [], edgeZ: number[][] = []
  for (const [x, z] of lanes) {
    if (has.has(key(x + 1, z))) across.push([x + 0.5, 0.014, z])
    if (has.has(key(x, z + 1))) down.push([x, 0.014, z + 0.5])
    for (const d of [-1, 1]) {
      if (!all.has(key(x, z + d))) edgeX.push([x, 0.013, z + d * 0.48])
      if (!all.has(key(x + d, z))) edgeZ.push([x + d * 0.48, 0.013, z])
    }
  }
  repeat(g, [0.45, 0.004, 0.035], across, line, false)
  repeat(g, [0.035, 0.004, 0.45], down, line, false)
  repeat(g, [1, 0.004, 0.03], edgeX, line, false)
  repeat(g, [0.03, 0.004, 1], edgeZ, line, false)

  // Low walls, open where the truck backs in and where boxes leave.
  const wall = mat(0x55636b), west = -0.85, east = w - 0.15, north = -0.85, south = h - 0.4
  const { at: dock, size: dockSize } = map.delivery.area
  const gapFrom = dock[1] - 0.1, gapTo = dock[1] + dockSize[1] - 0.6
  block(g, [east - west, 0.6, 0.16], [(east + west) / 2, 0.3, north], wall)
  block(g, [0.16, 0.6, south - north], [east, 0.3, (south + north) / 2], wall)
  block(g, [0.16, 0.6, gapFrom - north], [west, 0.3, (gapFrom + north) / 2], wall)
  block(g, [0.16, 0.6, south - gapTo], [west, 0.3, (south + gapTo) / 2], wall)
  const hatch = map.ship.services[0][0] - 0.45
  block(g, [hatch - west, 0.6, 0.16], [(hatch + west) / 2, 0.3, south], wall)
  return g
}

function rackModel(map: WarehouseMap) {
  const g = new THREE.Group()
  const frame = mat(0x3565a8, { metalness: 0.3, roughness: 0.5 }), shelfMat = mat(0x8c979d, { metalness: 0.35, roughness: 0.55 })
  const rail = steel()
  for (const r of map.racks) {
    const rows = r.rows[1] - r.rows[0] + 1, mid = (r.rows[0] + r.rows[1]) / 2, x = (r.columns[0] + r.columns[1]) / 2
    const top = shelfHeight(r.levels) - 0.04
    const uprights: number[][] = []
    for (let i = 0; i <= rows; i++) for (const dx of [-0.78, 0, 0.78]) uprights.push([x + dx, top / 2, r.rows[0] - 0.5 + i])
    repeat(g, [0.05, top, 0.05], uprights, frame)
    for (let level = 0; level < r.levels; level++) block(g, [1.6, 0.04, rows], [x, shelfHeight(level) - 0.02, mid], shelfMat)
    for (const dx of [-0.78, 0.78]) block(g, [0.05, 0.05, rows], [x + dx, top, mid], frame)
    // Rail for the blue robot and the PAD conveyor at its end.
    block(g, [0.12, 0.05, rows + 1.4], [r.rail + 0.35, 0.025, mid + 0.5], rail, false)
    const [px, pz] = r.pad
    block(g, [0.48, 0.22, 1], [px - 0.02, 0.11, pz + 0.22], mat(0x2a3338))
    block(g, [0.48, 0.05, 1.02], [px - 0.02, 0.265, pz + 0.22], mat(0x1f5fc4))
    repeat(g, [0.42, 0.02, 0.05], Array.from({ length: 9 }, (_, i) => [px - 0.02, 0.288, pz - 0.22 + i * 0.11]), rail, false)
    tag(g, r.id, '#ffffff', 1.5, [x, top + 0.75, r.rows[1]], 'rgba(47,125,246,0.92)')
    tag(g, 'PAD', '#ffffff', 0.5, [px - 0.02, 0.75, pz + 0.1], 'rgba(31,95,196,0.85)')
  }
  return g
}

function zones(map: WarehouseMap) {
  const g = new THREE.Group()
  const paint = (at: Tile, area: Tile, color: number) => block(g, [area[0] - 0.04, 0.006, area[1] - 0.04],
    [at[0] + area[0] / 2 - 0.5, 0.008, at[1] + area[1] / 2 - 0.5], mat(color, { transparent: true, opacity: 0.4 }), false)
  const { delivery, pile, ship } = map
  paint(delivery.area.at, delivery.area.size, 0x6f7f88)
  tag(g, 'DELIVERY', '#ffd155', 1, [delivery.area.at[0] + 1.5, 3.4, delivery.area.at[1] + 1.4])

  const [px, pz] = pile.area.at, [pw, pd] = pile.area.size
  block(g, [pw, size.pileFloor, pd], [px + pw / 2 - 0.5, size.pileFloor / 2, pz + pd / 2 - 0.5], mat(0x9a774b, { roughness: 0.9 }))
  tag(g, 'INVENTORY', '#ffd155', 1, [px + 1, 3.4, pz + 0.4])

  // Frame that carries both pile cranes.
  const frame = steel(), x0 = delivery.area.at[0] - 0.4, x1 = px + pw + 0.05, z0 = pz - 1.42, z1 = pz + pd - 0.42
  for (const x of [x0, x1]) for (const z of [z0, z1]) block(g, [0.09, 2.8, 0.09], [x, 1.4, z], frame)
  for (const z of [z0, z1]) block(g, [x1 - x0, 0.1, 0.1], [(x0 + x1) / 2, 2.8, z], frame)

  for (const [x, z] of ship.services) {
    block(g, [0.48, 0.24, 2.9], [x, 0.12, z + 1.72], mat(0x2a3338))
    block(g, [0.48, 0.05, 2.9], [x, 0.265, z + 1.72], mat(0x2f9e5b))
    repeat(g, [0.42, 0.02, 0.05], Array.from({ length: 26 }, (_, i) => [x, 0.288, z + 0.33 + i * 0.11]), frame, false)
  }
  const [sx, sz] = ship.area.at, sw = ship.area.size[0], cx = sx + sw / 2 - 0.5
  paint(ship.area.at, ship.area.size, 0x2f9e5b)
  // Loading tunnel: boxes ride in and leave the scene under its roof.
  const tunnel = mat(0x46535a)
  block(g, [sw + 0.1, 0.1, 1.5], [cx, 0.85, sz + 2.3], tunnel)
  for (const x of [sx - 0.5, sx + sw - 0.5]) block(g, [0.1, 0.85, 1.5], [x, 0.42, sz + 2.3], tunnel)
  block(g, [sw, 0.85, 0.06], [cx, 0.42, sz + 3.02], mat(0x11171a), false)
  tag(g, 'PACK / SHIP', '#8ff0b0', 1, [cx, 1.7, sz + 1.6])

  const chargers = map.ports.map(([x, z], i) => {
    block(g, [0.9, 0.012, 0.95], [x, 0.007, z], mat(0x2d5a46), false)
    block(g, [0.5, 0.85, 0.22], [x, 0.42, z + 0.7], mat(0x39464d))
    const lamp = block(g, [0.36, 0.08, 0.02], [x, 0.68, z + 0.58], glow(0x47e07a, 0.4), false)
    tag(g, `${i + 1}`, '#47e07a', 0.45, [x, 1.1, z + 0.7])
    return lamp.material as THREE.MeshStandardMaterial
  })
  const mid = map.ports.reduce((n, p) => n + p[0], 0) / map.ports.length
  tag(g, 'CHARGING', '#47e07a', 1, [mid, 1.75, map.ports[0][1] + 0.9])
  return { group: g, chargers }
}

// --------------------------------------------------------------- machines

function floorRobot(id: number) {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const w = size.robot, dark = mat(0x1a2023)
  const shell = block(body, [w, 0.15, w], [0, 0.145, 0], mat(red, { roughness: 0.4 }))
  block(body, [w - 0.04, 0.05, w - 0.04], [0, 0.245, 0], dark)
  const deck = block(body, [w - 0.02, 0.025, w - 0.02], [0, size.deck - 0.0135, 0], mat(0xaab4ba, { metalness: 0.5, roughness: 0.4 }))
  const wheel = new THREE.CylinderGeometry(0.06, 0.06, 0.04, 14)
  wheel.rotateX(Math.PI / 2)
  for (const x of [-0.13, 0.13]) for (const z of [-0.19, 0.19]) {
    const m = new THREE.Mesh(wheel, dark)
    m.position.set(x, 0.06, z)
    body.add(m)
  }
  const lights = [-1, 1].map(end => block(body, [0.012, 0.035, 0.26], [end * (w / 2 + 0.003), 0.15, 0], glow(0xfff2c0, 1.2), false))
  const led = lights[0].material as THREE.MeshStandardMaterial
  lights[1].material = led
  tag(group, `R${id}`, '#ffffff', 0.5, [0, 0.98, 0], 'rgba(200,52,42,0.92)')
  const bar = new THREE.Group()
  bar.position.y = 0.78
  const plane = (bw: number, bh: number, color: number, order: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), new THREE.MeshBasicMaterial({ color, depthTest: false }))
    m.renderOrder = order
    bar.add(m)
    return m
  }
  plane(0.42, 0.06, 0x11171a, 11)
  const charge = plane(0.39, 0.035, 0x47e07a, 12)
  group.add(bar)
  const halo = ring(0.36, 0.44)
  group.add(halo)
  return { group, body, led, bar, charge, halo, pick: [shell, deck] }
}

function rackRobot(id: number, rail: number) {
  const group = new THREE.Group(), steelMat = steel(), shell = mat(blue, { roughness: 0.4 })
  const height = shelfHeight(3) + size.hop + size.boxHeight + 0.35, x = rail + 0.35
  const base = block(group, [0.24, 0.2, 0.5], [x, 0.15, 0], shell)
  const masts = [-0.15, 0.15].map(z => block(group, [0.07, height, 0.07], [x, height / 2 + 0.1, z], shell))
  block(group, [0.1, 0.08, 0.42], [x, height + 0.12, 0], shell)
  const carriage = new THREE.Group()
  group.add(carriage)
  block(carriage, [0.16, 0.16, 0.24], [x, 0, 0], mat(0x16428c))
  const arm = block(carriage, [1, 0.045, 0.09], [x, 0.035, 0], steelMat)
  const plate = block(carriage, [0.3, 0.03, 0.3], [rail, 0, 0], mat(0x1c2327))
  const label = tag(group, `B${id}`, '#ffffff', 0.6, [x, height + 0.5, 0], 'rgba(31,95,196,0.92)')
  const halo = ring(0.4, 0.5)
  halo.position.x = x
  group.add(halo)
  return { group, carriage, arm, plate, halo, label, x, pick: [base, ...masts] }
}

function ring(inner: number, outer: number) {
  const m = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }))
  m.rotation.x = -Math.PI / 2
  m.position.y = 0.03
  m.visible = false
  return m
}

/** The Hive: a beacon over the floor with a link to every robot it guides. */
function hiveBeacon(map: WarehouseMap, robots: number) {
  const group = new THREE.Group(), at = new THREE.Vector3((map.width - 1) / 2, 5.6, map.height - 5)
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.42), glow(yellow, 1.4))
  core.position.copy(at)
  group.add(core)
  const online = tag(group, 'HIVE', '#13191d', 1, [at.x, at.y + 0.9, at.z], 'rgba(255,209,85,0.95)')
  const offline = tag(group, 'HIVE OFFLINE', '#ffffff', 1, [at.x, at.y + 0.9, at.z], 'rgba(200,52,42,0.95)')
  const geometry = new THREE.BufferGeometry(), points = new THREE.BufferAttribute(new Float32Array(robots * 6), 3)
  geometry.setAttribute('position', points)
  const links = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: yellow, transparent: true, opacity: 0.22, depthWrite: false }))
  links.frustumCulled = false
  group.add(links)
  return {
    group, core,
    set(connected: boolean, to: Point[]) {
      online.visible = links.visible = connected
      offline.visible = !connected
      const m = core.material as THREE.MeshStandardMaterial
      m.color.setHex(connected ? yellow : 0x7a2b25)
      m.emissive.setHex(connected ? yellow : 0x7a2b25)
      if (!connected) return
      to.forEach((p, i) => { points.setXYZ(i * 2, at.x, at.y, at.z); points.setXYZ(i * 2 + 1, ...p) })
      points.needsUpdate = true
    }
  }
}

/** A pile crane: a bridge across the frame, a hoist and a gripper plate. */
function crane(map: WarehouseMap, color: number, y: number) {
  const g = new THREE.Group(), [, pz] = map.pile.area.at
  const z0 = pz - 1.42, z1 = pz + map.pile.area.size[1] - 0.42
  const bridge = block(g, [0.12, 0.1, z1 - z0], [0, y, (z0 + z1) / 2], mat(color))
  const trolley = block(g, [0.24, 0.12, 0.24], [0, y, 0], mat(0x2a3338))
  const hoist = block(g, [0.05, 1, 0.05], [0, 0, 0], steel())
  const plate = block(g, [0.32, 0.03, 0.32], [0, 0, 0], mat(color))
  return {
    group: g,
    set([x, bottom, z]: number[]) {
      const grip = bottom + size.boxHeight + 0.018
      bridge.position.x = trolley.position.x = x
      trolley.position.z = z
      plate.position.set(x, grip, z)
      hoist.position.set(x, (grip + y) / 2, z)
      hoist.scale.y = Math.max(0.05, y - grip)
    }
  }
}

function truckModel(map: WarehouseMap) {
  const g = new THREE.Group(), [x, z] = map.delivery.area.at
  const dark = mat(0x1a2023), white = mat(0xdfe6ea, { roughness: 0.45 }), cz = z + 1.24
  block(g, [2.95, 0.1, 2], [x + 1.25, size.truckBed - 0.05, cz], mat(0x77848b))
  block(g, [2.95, 0.12, 0.8], [x + 1.25, size.truckBed - 0.17, cz], dark)
  for (const side of [-1, 1]) block(g, [2.95, 0.22, 0.05], [x + 1.25, size.truckBed + 0.1, cz + side * 1], white)
  block(g, [0.95, 1.25, 1.9], [x - 0.78, 0.95, cz], white)
  block(g, [0.04, 0.45, 1.6], [x - 1.27, 1.2, cz], mat(0x1c2c36, { roughness: 0.15, metalness: 0.4 }))
  const wheel = new THREE.CylinderGeometry(0.27, 0.27, 0.22, 20)
  wheel.rotateX(Math.PI / 2)
  for (const wx of [x - 0.8, x + 1.5, x + 2.15]) for (const side of [-0.85, 0.85]) {
    const m = new THREE.Mesh(wheel, dark)
    m.position.set(wx, 0.27, cz + side)
    m.castShadow = true
    g.add(m)
  }
  return g
}

// --------------------------------------------------------------- scene

/** Picture quality steps, best first: resolution, and how many frames share one shadow update. */
const quality = [{ scale: 1, shadows: 1 }, { scale: 0.85, shadows: 2 }, { scale: 0.7, shadows: 2 }, { scale: 0.6, shadows: 3 }]

/**
 * Three.js warehouse. Reads snapshots only and never advances the sim. Positions
 * come from Motion, which the overlap tests check without a browser.
 */
export function createWarehouse(canvas: HTMLCanvasElement, select: (value: WarehouseSelection) => void,
  /** Called with the shot on screen when a tour starts, moves on or stops. */
  toured: (shot: string | null) => void = () => {}): WarehouseScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  const sharpest = Math.min(2, window.devicePixelRatio)
  renderer.setPixelRatio(sharpest)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.1
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x13191d)
  scene.fog = new THREE.Fog(0x13191d, 45, 85)
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200)
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.maxPolarAngle = Math.PI / 2.1
  controls.minDistance = 3
  controls.maxDistance = 60
  const home = { target: new THREE.Vector3(8, 0, 12.2), offset: new THREE.Vector3(3, 27, 20) }
  let level = 1
  function view() {
    // Narrow windows need to stand further back to fit the floor's width.
    const fit = Math.max(1, 1.35 / camera.aspect)
    controls.target.copy(home.target)
    camera.position.copy(home.target).addScaledVector(home.offset, fit)
    controls.update()
  }

  scene.add(new THREE.HemisphereLight(0xe6f1ff, 0x2a2420, 1.25))
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.3)
  sun.position.set(20, 30, 22)
  sun.target.position.set(8, 0, 11)
  sun.castShadow = true
  sun.shadow.mapSize.set(4096, 4096)
  Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 5, far: 75 })
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.02
  scene.add(sun, sun.target)

  const motion = new Motion()
  const boxGeometry = new THREE.BoxGeometry(size.box, size.boxHeight, size.box)
  const capacity = 600
  const stacks = kinds.map(kind => {
    const mesh = new THREE.InstancedMesh(boxGeometry, boxMaterial(kind), capacity)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.count = 0
    scene.add(mesh)
    return { kind, mesh, ids: [] as number[] }
  })
  const marker = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size.box + 0.06, size.boxHeight + 0.06, size.box + 0.06)),
    new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }))
  marker.renderOrder = 13
  marker.visible = false
  scene.add(marker)

  let map: WarehouseMap | null = null
  let layout = new THREE.Group()
  let chargers: THREE.MeshStandardMaterial[] = []
  let truck: THREE.Group
  let hive: ReturnType<typeof hiveBeacon>
  let cranes: Record<'unload' | 'load', ReturnType<typeof crane>>
  const robots = new Map<number, ReturnType<typeof floorRobot>>()
  const lifts = new Map<RackId, ReturnType<typeof rackRobot>>()

  function discard(root: THREE.Object3D) {
    root.traverse(o => {
      const { geometry, material } = o as Partial<THREE.Mesh>
      geometry?.dispose()
      for (const m of [material ?? []].flat()) {
        ;(m as THREE.MeshBasicMaterial).map?.dispose()
        m.dispose()
      }
    })
    scene.remove(root)
  }

  function build(s: WarehouseSnapshot) {
    discard(layout)
    robots.clear()
    lifts.clear()
    layout = new THREE.Group()
    const area = zones(s.map)
    chargers = area.chargers
    truck = truckModel(s.map)
    cranes = { unload: crane(s.map, 0xd98a2b, 2.68), load: crane(s.map, yellow, 2.5) }
    hive = hiveBeacon(s.map, s.floor.length + s.lifts.length)
    layout.add(hive.group, ground(s.map), rackModel(s.map), area.group, truck, cranes.unload.group, cranes.load.group)
    for (const r of s.floor) {
      const m = floorRobot(r.id)
      for (const o of m.pick) o.userData.select = { type: 'floor', id: r.id }
      robots.set(r.id, m)
      layout.add(m.group)
    }
    for (const l of s.lifts) {
      const m = rackRobot(l.id, s.map.racks.find(r => r.id === l.rack)!.rail)
      for (const o of m.pick) o.userData.select = { type: 'lift', rack: l.rack }
      lifts.set(l.rack, m)
      layout.add(m.group)
    }
    scene.add(layout)
    map = s.map
  }

  const ray = new THREE.Raycaster()
  let down: { x: number, y: number } | null = null
  const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY } }
  const onUp = (e: PointerEvent) => {
    const start = down
    down = null
    if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return
    const rect = canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, 1 - (e.clientY - rect.top) / rect.height * 2), camera)
    for (const { mesh } of stacks) mesh.computeBoundingSphere()
    for (const hit of ray.intersectObjects([layout, ...stacks.map(b => b.mesh)], true)) {
      const stack = stacks.find(b => b.mesh === hit.object)
      const id = stack && hit.instanceId !== undefined ? stack.ids[hit.instanceId] : undefined
      if (id !== undefined && id > 0) return select({ type: 'box', id })
      if (hit.object.userData.select) return select(hit.object.userData.select)
    }
    select(null)
  }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointerup', onUp)

  let sized = false
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    if (!sized) { sized = true; view() }
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  let latest: WarehouseSnapshot | null = null
  let frame = 0, last = 0, frames = 0

  let trip: { list: Shot[], from: Pose, loop: boolean, seconds: number, shot: string } | null = null
  function tour(name: string | null) {
    const all = map ? shots(map) : []
    // Narrow windows need to stand further back to fit the same subject.
    const fit = Math.max(1, 1.35 / camera.aspect)
    const back = ({ eye, target }: Pose): Point => [0, 1, 2].map(i => target[i] + (eye[i] - target[i]) * fit) as Point
    const list = all.filter(s => name === 'all' || s.name === name)
      .map(s => ({ ...s, eye: back(s), eyeTo: back({ eye: s.eyeTo, target: s.target }) }))
    if (!list.length) {
      if (trip) toured(null)
      trip = null
      return
    }
    trip = { list, loop: name === 'all', seconds: 0, shot: list[0].name, from: { eye: camera.position.toArray(), target: controls.target.toArray() } }
    toured(trip.shot)
  }
  const stopTour = () => tour(null)
  controls.addEventListener('start', stopTour)
  function fly(seconds: number) {
    if (!trip) return
    trip.seconds += seconds
    const pose = tourPose(trip.from, trip.list, trip.seconds, trip.loop), { name } = trip.list[pose.shot]
    camera.position.set(...pose.eye)
    controls.target.set(...pose.target)
    if (name !== trip.shot) toured(trip.shot = name)
    if (pose.done) stopTour()
  }

  // Lower the picture quality while frames come slowly, and try the next step up again
  // after a smooth spell. Each failed try doubles the wait, so it does not flicker.
  let step = 0, spent = 0, counted = 0, smoothFor = 0, patience = 10
  function adapt(ms: number) {
    // Long gaps come from a hidden tab, not from a slow picture.
    if (ms <= 0 || ms > 400) return
    spent += ms
    if (++counted < 30) return
    const mean = spent / counted
    smoothFor = mean < 18 ? smoothFor + spent / 1000 : 0
    spent = counted = 0
    if (mean > 20 && step < quality.length - 1) { step++; patience = Math.min(160, patience * 2) }
    else if (smoothFor > patience && step > 0) { step--; smoothFor = 0 }
    else return
    renderer.setPixelRatio(sharpest * quality[step].scale)
  }

  function loop(t: number) {
    frame = requestAnimationFrame(loop)
    const ms = last ? t - last : 0
    last = t
    adapt(ms)
    fly(Math.min(0.1, ms / 1000))
    controls.update()
    renderer.shadowMap.needsUpdate = frames++ % quality[step].shadows === 0
    if (latest) {
      const pulse = 0.5 + 0.5 * Math.sin(t / 160)
      const alone = latest.hiveOnline === false
      for (const m of robots.values()) {
        m.bar.quaternion.copy(camera.quaternion)
        m.led.emissiveIntensity = alone ? 0.3 + 2.5 * pulse : 1.2
      }
      hive.core.rotation.y = alone ? 0 : t / 900
      latest.map.ports.forEach((port, i) => {
        const busy = latest!.floor.some(r => r.port === i && sameTile(r.at, port) && !r.travelRemaining)
        chargers[i].emissiveIntensity = busy ? 0.6 + 2.2 * pulse : 0.4
      })
    }
    renderer.render(scene, camera)
  }
  frame = requestAnimationFrame(loop)

  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3()
  function update(s: WarehouseSnapshot, selected: WarehouseSelection, elapsed: number) {
    if (map !== s.map) build(s)
    latest = s
    motion.update(s, elapsed)

    for (const r of s.floor) {
      const m = robots.get(r.id)!, p = motion.robots.get(r.id)!
      m.group.position.set(p.x, 0, p.z)
      m.body.rotation.y = p.yaw
      const full = r.battery / battery.full
      m.charge.scale.x = Math.max(0.01, full)
      ;(m.charge.material as THREE.MeshBasicMaterial).color.setHex(r.battery < battery.goCharge ? 0xff4b3a : r.battery < 45 ? 0xffb02e : 0x47e07a)
      const color = r.port !== null ? 0x47e07a : s.hiveOnline === false ? 0xff8a1f : r.job ? 0xfff2c0 : 0x66737a
      m.led.color.setHex(color)
      m.led.emissive.setHex(color)
      m.halo.visible = selected?.type === 'floor' && selected.id === r.id
    }
    for (const l of s.lifts) {
      const m = lifts.get(l.rack)!, p = motion.lifts.get(l.rack)!
      m.group.position.z = p.z
      m.carriage.position.y = p.y + size.boxHeight + 0.018
      m.plate.position.x = p.x
      m.arm.scale.x = m.x - p.x + 0.1
      m.arm.position.x = (m.x + p.x - 0.1) / 2
      m.halo.visible = selected?.type === 'lift' && selected.rack === l.rack
    }
    hive.set(s.hiveOnline !== false, [...[...motion.robots.values()].map((p): Point => [p.x, size.deck, p.z]),
      ...s.lifts.map((l): Point => [lifts.get(l.rack)!.x, shelfHeight(3) + 0.9, motion.lifts.get(l.rack)!.z])])
    cranes.unload.set(motion.cranes.unload)
    cranes.load.set(motion.cranes.load)
    truck.visible = motion.truck !== null
    truck.position.x = motion.truck ?? 0

    for (const b of stacks) b.ids.length = 0
    marker.visible = false
    for (const b of motion.boxes) {
      if (b.at[1] < -5) continue
      const stack = stacks[kinds.indexOf(b.kind)]
      if (stack.ids.length === capacity) continue
      turn.setFromAxisAngle(up, b.yaw)
      stack.mesh.setMatrixAt(stack.ids.length, matrix.compose(at.set(...b.at), turn, one))
      stack.ids.push(b.id)
      if (selected?.type === 'box' && selected.id === b.id) {
        marker.visible = true
        marker.position.copy(at)
        marker.quaternion.copy(turn)
      }
    }
    for (const { mesh, ids } of stacks) {
      mesh.count = ids.length
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  return {
    update,
    motion,
    tour,
    zoom(delta) {
      stopTour()
      level = delta ? Math.min(3, Math.max(0.5, level + delta)) : 1
      view()
      if (delta) {
        camera.position.sub(controls.target).divideScalar(level).add(controls.target)
        controls.update()
      }
      return level
    },
    reset() { stopTour(); level = 1; view() },
    dispose() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      controls.dispose()
      discard(layout)
      for (const { mesh } of stacks) discard(mesh)
      discard(marker)
      renderer.dispose()
    }
  }
}
