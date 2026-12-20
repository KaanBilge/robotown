import * as CANNON from 'cannon-es'
import * as THREE from 'three'
import type { Cell, CellId } from '../../shared/contracts.ts'
import { dims, partColor } from './models.ts'

export type Owner = { kind: 'robot', id: number } | { kind: 'cell', id: CellId }
export interface Crate {
  body: CANNON.Body
  mesh: THREE.Mesh
  part: Cell['part']
  owner: Owner
  /** Scene time when the current owner took the crate. */
  since: number
  /** Scene time the crate started fading out, once consumed. */
  dying: number | null
  /** Bin spot index once the crate has been settled into its cell. */
  slot: number | null
  /** Kinematic glide into the bin spot, replacing free physics once settled. */
  parked: { from: THREE.Vector3, fromQ: THREE.Quaternion, to: THREE.Vector3, t0: number } | null
}

const half = dims.crate / 2
const step = 1 / 120

function crateMaterial(part: Cell['part']) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const g = canvas.getContext('2d')!
  const c = '#' + partColor[part].toString(16).padStart(6, '0')
  g.fillStyle = c; g.fillRect(0, 0, 64, 64)
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 6; g.strokeRect(3, 3, 58, 58)
  g.lineWidth = 3; g.beginPath(); g.moveTo(8, 32); g.lineTo(56, 32); g.stroke()
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return new THREE.MeshStandardMaterial({ map, roughness: 0.6 })
}

interface DeckPose { pos: THREE.Vector3, tilt: number }
interface Deck { body: CANNON.Body, gate: CANNON.Body, from: DeckPose, to: DeckPose, tilt: number }

/** Offsets of the four crates in a pallet stack, as [x, z]. */
export const stack: [number, number][] = [[-0.105, -0.105], [0.105, -0.105], [-0.105, 0.105], [0.105, 0.105]]
/** Eight crate spots in a cell bin (two pallet slots), relative to the service tile. */
export const binSpots: [number, number][] = [-0.22, 0.22].flatMap(x =>
  stack.map(([dx, dz]) => [x + dx, (dims.binNear + dims.binFar) / 2 + dz] as [number, number]))

/**
 * Crates are dynamic rigid bodies. Robot decks are kinematic bodies driven from the snapshot,
 * so crates ride, slide and tumble physically while the simulation stays authoritative.
 */
export class CrateWorld {
  world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0), allowSleep: true })
  crates: Crate[] = []
  decks = new Map<number, Deck>()
  private geometry = new THREE.BoxGeometry(dims.crate, dims.crate, dims.crate)
  private materials = { red: crateMaterial('red'), blue: crateMaterial('blue'), gold: crateMaterial('gold') }
  private crateMat = new CANNON.Material('crate')
  private deckMat = new CANNON.Material('deck')
  private groundMat = new CANNON.Material('ground')
  private parent: THREE.Object3D

  constructor(parent: THREE.Object3D, cells: Cell[]) {
    this.parent = parent
    const w = this.world
    w.broadphase = new CANNON.SAPBroadphase(w)
    ;(w.solver as CANNON.GSSolver).iterations = 12
    w.defaultContactMaterial.friction = 0.5
    w.addContactMaterial(new CANNON.ContactMaterial(this.crateMat, this.deckMat, { friction: 0.3, restitution: 0 }))
    w.addContactMaterial(new CANNON.ContactMaterial(this.crateMat, this.crateMat, { friction: 0.6, restitution: 0.02 }))
    w.addContactMaterial(new CANNON.ContactMaterial(this.crateMat, this.groundMat, { friction: 0.7, restitution: 0.05 }))
    const ground = new CANNON.Body({ mass: 0, material: this.groundMat, shape: new CANNON.Plane() })
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0)
    w.addBody(ground)
    for (const c of cells) this.bin(c)
  }

  private bin(c: Cell) {
    const body = new CANNON.Body({ mass: 0, material: this.groundMat })
    const near = dims.binNear, far = dims.binFar, hw = dims.binHalfWidth, mid = (near + far) / 2
    const add = (sx: number, sy: number, sz: number, x: number, y: number, z: number) =>
      body.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)), new CANNON.Vec3(x, y, z))
    add(hw * 2, dims.binTop, far - near, 0, dims.binTop / 2, mid)
    add(0.03, dims.binWall, far - near, -hw, dims.binTop + dims.binWall / 2, mid)
    add(0.03, dims.binWall, far - near, hw, dims.binTop + dims.binWall / 2, mid)
    add(hw * 2, dims.binWall, 0.03, 0, dims.binTop + dims.binWall / 2, far)
    body.position.set(c.at[0], 0, c.at[1])
    this.world.addBody(body)
  }

  /** Kinematic deck: a plate with a lip on every side. */
  deck(id: number, pos: THREE.Vector3) {
    const s = dims.deckSize, t = dims.deckThickness, lip = dims.lipHeight
    const body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, material: this.deckMat })
    body.addShape(new CANNON.Box(new CANNON.Vec3(s / 2, t / 2, s / 2)))
    for (const [x, z, sx, sz] of [[0, -s / 2, s, 0.02], [s / 2, 0, 0.02, s], [-s / 2, 0, 0.02, s]])
      body.addShape(new CANNON.Box(new CANNON.Vec3(sx / 2, lip / 2, sz / 2)), new CANNON.Vec3(x, lip / 2, z))
    body.position.set(pos.x, pos.y, pos.z)
    this.world.addBody(body)
    // Separate +z lip that drops out of the way while the deck tips.
    const gate = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, material: this.deckMat,
      shape: new CANNON.Box(new CANNON.Vec3(s / 2, lip / 2, 0.01)) })
    gate.position.set(pos.x, pos.y + lip / 2, pos.z + s / 2)
    this.world.addBody(gate)
    const pose = { pos: pos.clone(), tilt: 0 }
    this.decks.set(id, { body, gate, from: pose, to: { ...pose, pos: pos.clone() }, tilt: 0 })
  }

  /** Deck centre for a base position and a tilt (radians) about its +z edge. */
  static deckCentre(base: THREE.Vector3, tilt: number) {
    const s = dims.deckSize / 2
    return new THREE.Vector3(base.x, base.y + s * Math.sin(tilt), base.z + s - s * Math.cos(tilt))
  }

  setDeck(id: number, base: THREE.Vector3, tilt: number) {
    const d = this.decks.get(id)!
    d.from = d.to
    d.to = { pos: base.clone(), tilt }
  }

  spawn(part: Cell['part'], owner: Owner, at: THREE.Vector3, now: number, sleep = false) {
    const body = new CANNON.Body({
      mass: 0.3, material: this.crateMat, shape: new CANNON.Box(new CANNON.Vec3(half, half, half)),
      linearDamping: 0.05, angularDamping: 0.2, sleepSpeedLimit: 0.05, sleepTimeLimit: 0.4
    })
    body.position.set(at.x, at.y, at.z)
    this.world.addBody(body)
    if (sleep) body.sleep()
    const mesh = new THREE.Mesh(this.geometry, this.materials[part])
    mesh.castShadow = mesh.receiveShadow = true
    this.parent.add(mesh)
    const crate: Crate = { body, mesh, part, owner, since: now, dying: null, slot: null, parked: null }
    this.crates.push(crate)
    this.sync(crate)
    return crate
  }

  place(c: Crate, at: THREE.Vector3) {
    c.body.position.set(at.x, at.y, at.z)
    c.body.quaternion.set(0, 0, 0, 1)
    c.body.velocity.setZero()
    c.body.angularVelocity.setZero()
    c.body.wakeUp()
  }

  /**
   * Settle a crate into a fixed bin spot. It becomes kinematic and glides there, so
   * settled stock never jitters, stacks up or pokes through the bin walls.
   */
  park(c: Crate, slot: number, to: THREE.Vector3, now: number, instant = false) {
    const p = c.body.position, q = c.body.quaternion
    c.slot = slot
    c.parked = { from: new THREE.Vector3(p.x, p.y, p.z), fromQ: new THREE.Quaternion(q.x, q.y, q.z, q.w), to, t0: instant ? -Infinity : now }
    c.body.type = CANNON.Body.KINEMATIC
    c.body.velocity.setZero()
    c.body.angularVelocity.setZero()
    c.body.updateMassProperties()
  }

  /** Remove a crate's body now and fade its mesh out. */
  consume(c: Crate, now: number) {
    if (c.dying !== null) return
    c.dying = now
    this.world.removeBody(c.body)
  }

  clear() {
    for (const c of this.crates) { this.world.removeBody(c.body); this.parent.remove(c.mesh) }
    this.crates = []
  }

  owned(owner: Owner) {
    return this.crates.filter(c => c.dying === null && c.owner.kind === owner.kind && c.owner.id === owner.id)
  }

  advance(dt: number, now: number) {
    const n = Math.max(1, Math.min(8, Math.round(dt / step)))
    for (let i = 1; i <= n; i++) {
      const f = i / n
      for (const d of this.decks.values()) {
        const tilt = d.from.tilt + (d.to.tilt - d.from.tilt) * f
        const base = d.from.pos.clone().lerp(d.to.pos, f)
        const target = CrateWorld.deckCentre(base, tilt)
        const b = d.body
        // Drive the kinematic body by velocity so contacts carry crates along.
        b.velocity.set((target.x - b.position.x) / step, (target.y - b.position.y) / step, (target.z - b.position.z) / step)
        const prev = d.tilt
        b.angularVelocity.set((tilt - prev) / step, 0, 0)
        b.quaternion.setFromEuler(prev, 0, 0)
        d.tilt = tilt
        if (b.velocity.lengthSquared() > 1e-6 || Math.abs(b.angularVelocity.x) > 1e-4) b.wakeUp()
        // Gate: the +z lip, sunk below the plate while tipping.
        const lip = dims.lipHeight, half = dims.deckSize / 2
        const ly = tilt > 0.01 ? -lip - 0.05 : lip / 2
        const gx = target.x, gy = target.y + ly * Math.cos(tilt) - half * Math.sin(tilt), gz = target.z + ly * Math.sin(tilt) + half * Math.cos(tilt)
        const gb = d.gate
        gb.velocity.set((gx - gb.position.x) / step, (gy - gb.position.y) / step, (gz - gb.position.z) / step)
        gb.angularVelocity.set((tilt - prev) / step, 0, 0)
        gb.quaternion.setFromEuler(prev, 0, 0)
        // Wake crates resting on a deck that is about to move.
        if (b.velocity.lengthSquared() > 1e-6 || tilt !== prev)
          for (const c of this.crates) {
            const p = c.body.position, q = b.position
            if (c.dying === null && Math.abs(p.x - q.x) < 0.45 && Math.abs(p.z - q.z) < 0.45) c.body.wakeUp()
          }
      }
      for (const c of this.crates) if (c.parked && c.dying === null) {
        const k = Math.min(1, (now - c.parked.t0) / 0.35), e = k * k * (3 - 2 * k)
        const at = c.parked.from.clone().lerp(c.parked.to, e)
        at.y += 0.12 * Math.sin(Math.PI * e) * (k < 1 ? 1 : 0)
        const q = c.parked.fromQ.clone().slerp(new THREE.Quaternion(), e)
        c.body.position.set(at.x, at.y, at.z)
        c.body.quaternion.set(q.x, q.y, q.z, q.w)
        c.body.velocity.setZero()
        c.body.angularVelocity.setZero()
      }
      this.world.step(step)
    }
    for (const d of this.decks.values()) d.from = d.to
    for (const c of [...this.crates]) {
      if (c.dying !== null) {
        const k = 1 - (now - c.dying) / 0.35
        if (k <= 0) { this.parent.remove(c.mesh); this.crates.splice(this.crates.indexOf(c), 1); continue }
        c.mesh.scale.setScalar(k)
        continue
      }
      this.sync(c)
    }
  }

  private sync(c: Crate) {
    c.mesh.position.set(c.body.position.x, c.body.position.y, c.body.position.z)
    c.mesh.quaternion.set(c.body.quaternion.x, c.body.quaternion.y, c.body.quaternion.z, c.body.quaternion.w)
  }
}
