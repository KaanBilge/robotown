import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { CellId, Robot, Snapshot, Tile } from '../../shared/contracts.ts'
import { CrateWorld, binSpots, stack } from './physics.ts'
import * as model from './models.ts'
import { dims, partColor } from './models.ts'

/** Robot ID, cell ID, or nothing. Matches the 2D scene's Selection. */
export type Selection = number | CellId | null

export interface Scene3D {
  /** Call every animation frame. `elapsed` is simulated seconds since the snapshot's last step. */
  update(s: Snapshot, selected: Selection, elapsed: number): void
  /** Relative zoom: +0.25 zooms in, -0.25 out, 0 restores the default view. Returns the new level (1 = default). */
  zoom(delta: number): number
  /** Restore the default camera view. */
  reset(): void
  /** Crate positions by owner, for QA and tests. */
  inspect(): { owner: string, x: number, y: number, z: number }[]
  dispose(): void
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const same = (a: Tile, b: Tile) => a[0] === b[0] && a[1] === b[1]
const deckTop = dims.deckY + dims.deckThickness / 2

interface RobotView {
  model: model.RobotModel
  pos: THREE.Vector3
  yaw: number
  lift: number
  tilt: number
}

/**
 * Three.js factory floor with cannon-es crate physics. Reads snapshots only; never advances the sim.
 * Lanes, stations and docks come from snapshot.map, so a reset with a new map rebuilds the floor.
 */
export function createScene(canvas: HTMLCanvasElement, select: (value: Selection) => void): Scene3D {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x13191d)
  scene.fog = new THREE.Fog(0x13191d, 26, 48)
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200)
  const home = { target: new THREE.Vector3(6, 0, 4.2), offset: new THREE.Vector3(7.5, 13.5, 12.5) }
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.maxPolarAngle = Math.PI / 2.15
  controls.minDistance = 4
  controls.maxDistance = 40
  let level = 1
  function view() {
    controls.target.copy(home.target)
    camera.position.copy(home.target).add(home.offset)
    controls.update()
  }
  view()

  scene.add(new THREE.HemisphereLight(0xdfefff, 0x2a2420, 1.1))
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.4)
  sun.position.set(14, 20, 10)
  sun.target.position.set(6, 0, 4)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 60 })
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.02
  scene.add(sun, sun.target)

  let map: Snapshot['map'] | null = null
  let world: CrateWorld
  let layout = new THREE.Group()
  let head: THREE.Mesh
  const stations = new Map<CellId, model.StationModel>()
  const docks: ReturnType<typeof model.dock>[] = []
  const robots = new Map<number, RobotView>()
  const jobLines = new Map<number, THREE.Line>()
  let lastTime = -1, simClock = 0, wallClock = 0

  function build(s: Snapshot) {
    scene.remove(layout)
    world?.clear()
    layout = new THREE.Group()
    scene.add(layout)
    stations.clear(); docks.length = 0; robots.clear(); jobLines.clear()
    layout.add(model.floor(s))
    const wh = model.warehouse(s.map.warehouse)
    head = wh.head
    layout.add(wh.group)
    for (const c of s.cells) {
      const st = model.station(c)
      for (const o of st.pick) o.userData.select = c.id
      stations.set(c.id, st)
      layout.add(st.group)
    }
    for (const d of s.map.docks) {
      const m = model.dock(d)
      docks.push(m)
      layout.add(m.group)
    }
    world = new CrateWorld(layout, s.cells)
    for (const r of s.robots) {
      const m = model.robot(r.id)
      for (const o of m.pick) o.userData.select = r.id
      layout.add(m.group)
      const pos = model.world(r.at)
      world.deck(r.id, CrateWorld.deckCentre(pos.clone().setY(dims.deckY), 0))
      robots.set(r.id, { model: m, pos, yaw: 0, lift: 0, tilt: 0 })
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.18, gapSize: 0.12, transparent: true, opacity: 0.5 }))
      line.visible = false
      layout.add(line)
      jobLines.set(r.id, line)
    }
    map = s.map
  }

  /** Where the robot's deck should be this frame: travel interpolation from `from` to `at`. */
  function target(r: Robot, elapsed: number) {
    if (r.travelRemaining <= 0 || same(r.from, r.at)) return model.world(r.at)
    const total = 1 / (r.loaded ? 0.75 : 1)
    const p = Math.min(1, Math.max(0, 1 - (r.travelRemaining - elapsed) / total))
    return model.world(r.from).lerp(model.world(r.at), p)
  }

  /** Service progress 0..1 during a one-second transfer, or null. */
  function transfer(r: Robot, elapsed: number) {
    if (!r.busy) return null
    return Math.min(1, Math.max(0, 1 - (r.busyFor - elapsed)))
  }

  function deckSpot(v: RobotView, i: number, height = 0.004) {
    const [x, z] = stack[i % 4]
    return new THREE.Vector3(v.pos.x + x, deckTop + dims.crate / 2 + height + (i >= 4 ? dims.crate : 0), v.pos.z + z)
  }

  /** Make the physical crates agree with the snapshot: robots carry 4 when loaded, cells hold `stock`. */
  function reconcile(s: Snapshot, elapsed: number, now: number) {
    for (const r of s.robots) {
      const v = robots.get(r.id)!
      const cell = s.cells.find(c => c.id === r.job)
      const mine = world.owned({ kind: 'robot', id: r.id })
      const q = transfer(r, elapsed)
      if (r.busy === 'deliver' && cell) {
        // Hand the stack to the cell now; the tipping deck slides it into the bin.
        for (const c of mine) { c.owner = { kind: 'cell', id: cell.id }; c.since = now }
        continue
      }
      let want = r.loaded ? 4 : 0
      if (r.busy === 'pickup' && q !== null) want = Math.min(4, Math.floor(q * 5.2))
      for (const c of mine.slice(want)) world.consume(c, now)
      for (let i = mine.length; i < want; i++) {
        const part = cell?.part ?? mine[0]?.part ?? 'gold'
        const drop = r.busy === 'pickup'
        world.spawn(part, { kind: 'robot', id: r.id }, deckSpot(v, i, drop ? 0.55 : 0.004), now)
      }
      // Failsafe: anything that slid off the deck is put back on it.
      for (const [i, c] of world.owned({ kind: 'robot', id: r.id }).entries()) {
        const p = c.body.position
        const off = Math.abs(p.x - v.pos.x) > 0.3 || Math.abs(p.z - v.pos.z) > 0.3 || p.y < deckTop - 0.05
        if (off && now - c.since > 0.4) { world.place(c, deckSpot(v, i, 0.02)); c.since = now }
      }
    }
    for (const cell of s.cells) {
      const spot = (i: number) => new THREE.Vector3(cell.at[0] + binSpots[i][0], dims.binTop + dims.crate / 2 + 0.002, cell.at[1] + binSpots[i][1])
      const mine = world.owned({ kind: 'cell', id: cell.id })
      const incoming = s.robots.some(r => r.busy === 'deliver' && r.job === cell.id) ? 4 : 0
      const target = cell.stock + incoming
      if (mine.length > target) {
        // Consume from the pallet slot holding fewer crates, so one pallet empties before the next.
        const group = (c: typeof mine[number]) => (c.slot ?? 0) < 4 ? 0 : 1
        const count = [0, 1].map(g => mine.filter(c => c.slot !== null && group(c) === g).length)
        const order = [...mine].sort((a, b) => {
          const ga = a.slot === null ? 9 : count[group(a)] || 9, gb = b.slot === null ? 9 : count[group(b)] || 9
          return ga - gb || (b.slot ?? 0) - (a.slot ?? 0)
        })
        for (const c of order.slice(0, mine.length - target)) world.consume(c, now)
      }
      const kept = world.owned({ kind: 'cell', id: cell.id })
      const taken = () => new Set(world.owned({ kind: 'cell', id: cell.id }).map(c => c.slot).filter(i => i !== null))
      const freeSlot = (near: THREE.Vector3) => {
        const used = taken()
        const free = binSpots.map((_, i) => i).filter(i => !used.has(i))
        // Prefer the pallet slot that is completely empty, then the nearest spot.
        const emptyGroup = [0, 1].find(g => ![0, 1, 2, 3].some(k => used.has(g * 4 + k)))
        const pool = emptyGroup === undefined ? free : free.filter(i => Math.floor(i / 4) === emptyGroup)
        return (pool.length ? pool : free).sort((a, b) => spot(a).distanceTo(near) - spot(b).distanceTo(near))[0]
      }
      for (let i = kept.length; i < target; i++) {
        const slot = freeSlot(spot(0))
        const c = world.spawn(cell.part, { kind: 'cell', id: cell.id }, spot(slot ?? 0), now)
        if (slot !== undefined) world.park(c, slot, spot(slot), now, true)
      }
      // Delivered crates tumble off the deck, then glide into their spot once they've had a moment.
      for (const c of world.owned({ kind: 'cell', id: cell.id }))
        if (c.slot === null && now - c.since > 0.55) {
          const p = c.body.position
          const slot = freeSlot(new THREE.Vector3(p.x, p.y, p.z))
          if (slot !== undefined) world.park(c, slot, spot(slot), now)
        }
    }
    for (const c of world.crates) if (c.dying === null && c.body.position.y < -0.5) c.since = -Infinity
  }

  const ray = new THREE.Raycaster()
  let down: { x: number, y: number } | null = null
  const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY } }
  const onUp = (e: PointerEvent) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return }
    down = null
    const rect = canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1), camera)
    const hit = ray.intersectObjects(layout.children, true).find(h => h.object.userData.select !== undefined)
    select(hit ? hit.object.userData.select : null)
  }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointerup', onUp)

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  let latest: { s: Snapshot, selected: Selection, elapsed: number } | null = null
  let frame = 0, lastWall = performance.now()
  function loop(t: number) {
    frame = requestAnimationFrame(loop)
    wallClock += Math.min(0.1, (t - lastWall) / 1000)
    lastWall = t
    controls.update()
    if (latest) decorate(latest.s, latest.selected)
    renderer.render(scene, camera)
  }
  frame = requestAnimationFrame(loop)

  /** Animated bits that run on wall-clock time (pulses, billboards). */
  function decorate(s: Snapshot, selected: Selection) {
    const pulse = 0.5 + 0.5 * Math.sin(wallClock * 6)
    for (const c of s.cells) {
      const st = stations.get(c.id)!
      const m = st.light.material as THREE.MeshStandardMaterial
      const col = c.stock === 0 ? 0xff4b3a : c.stock <= 2 ? 0xffb02e : 0x47e07a
      m.color.setHex(col); m.emissive.setHex(col)
      m.emissiveIntensity = c.stock === 0 ? 0.6 + 2 * pulse : 1.5
      st.progress.scale.x = Math.max(0.001, c.stock ? c.progress : 0)
      st.progress.position.x = -0.4 + 0.4 * st.progress.scale.x
      const requested = s.requests.includes(c.id)
      st.ring.visible = requested || selected === c.id
      ;(st.ring.material as THREE.MeshBasicMaterial).opacity = selected === c.id ? 1 : 0.35 + 0.5 * pulse
      st.ring.scale.setScalar(selected === c.id ? 1.15 : 1)
      const rush = c.id === 'F' && s.time < s.rushUntil
      const text = rush ? 'F ×2' : c.id
      if (st.tag.userData.text !== text) { st.tag.draw(text, rush ? '#ff9a3c' : '#' + partColor[c.part].toString(16).padStart(6, '0')); st.tag.userData.text = text }
    }
    s.map.docks.forEach((d, i) => {
      const charging = s.robots.some(r => r.dock === i && same(r.at, d) && r.battery < 100)
      const m = docks[i].glow.material as THREE.MeshStandardMaterial
      m.emissiveIntensity = charging ? 0.6 + 2 * pulse : 0.4
    })
    for (const r of s.robots) {
      const v = robots.get(r.id)!
      v.model.halo.visible = selected === r.id
      v.model.batteryTrack.quaternion.copy(camera.quaternion)
      v.model.battery.quaternion.copy(camera.quaternion)
      const charging = r.dock !== null && same(r.at, s.map.docks[r.dock])
      const led = v.model.led.material as THREE.MeshStandardMaterial
      const col = r.battery < 20 ? 0xff4b3a : charging ? 0x4fb8ff : r.loaded ? 0xffc93c : r.job ? 0x47e07a : 0x8a979e
      led.color.setHex(col); led.emissive.setHex(col)
      led.emissiveIntensity = charging ? 0.8 + 2 * pulse : 2
    }
  }

  function update(s: Snapshot, selected: Selection, elapsed: number) {
    if (map !== s.map) build(s)
    const t = s.time + elapsed
    if (t < lastTime - 1e-6) { world.clear(); simClock = 0 }
    // Physics runs on simulated time so crates behave the same at any playback speed.
    const dt = lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, t - lastTime))
    lastTime = t
    simClock += dt
    latest = { s, selected, elapsed }

    for (const r of s.robots) {
      const v = robots.get(r.id)!
      const goal = target(r, elapsed)
      const k = dt > 0 ? 1 - Math.exp(-dt * 7) : 0
      if (v.pos.distanceTo(goal) > 2) v.pos.copy(goal)
      else v.pos.lerp(goal, k)
      const heading = goal.clone().sub(v.pos)
      if (heading.lengthSq() > 1e-4) {
        const yaw = Math.atan2(-heading.z, heading.x)
        let d = yaw - v.yaw
        while (d > Math.PI) d -= Math.PI * 2
        while (d < -Math.PI) d += Math.PI * 2
        v.yaw += d * Math.min(1, dt * 10)
      }
      const q = transfer(r, elapsed)
      // Deck lifts slightly for a pickup; for a delivery it tips toward the cell bin (+z) then levels.
      const lift = r.busy === 'pickup' && q !== null ? 0.06 * Math.sin(Math.PI * q) : 0
      const tilt = r.busy === 'deliver' && q !== null ? 0.6 * smooth(0.08, 0.5, q) * (1 - smooth(0.75, 0.98, q)) : 0
      v.lift = lift; v.tilt = tilt
      const m = v.model
      m.group.position.copy(v.pos)
      m.body.rotation.y = v.yaw
      const base = v.pos.clone().setY(dims.deckY + lift)
      const centre = CrateWorld.deckCentre(base, tilt)
      m.deck.position.copy(centre).sub(v.pos)
      m.deck.rotation.set(tilt, 0, 0)
      m.gate.visible = tilt < 0.01
      const top = dims.deckY + lift - 0.02, bottom = 0.18
      m.column.scale.y = top - bottom
      m.column.position.y = (top + bottom) / 2
      m.battery.scale.x = Math.max(0.01, r.battery / 100)
      ;(m.battery.material as THREE.MeshBasicMaterial).color.setHex(r.battery < 25 ? 0xff4b3a : r.battery < 50 ? 0xffb02e : 0x47e07a)
      world.setDeck(r.id, base, tilt)

      const line = jobLines.get(r.id)!
      const cell = s.cells.find(c => c.id === r.job)
      line.visible = !!cell && !r.busy
      if (cell) {
        const goalTile = r.loaded ? cell.at : s.map.warehouse
        line.geometry.setFromPoints([v.pos.clone().setY(0.03), model.world(goalTile, 0.03)])
        line.computeLineDistances()
        const mat = line.material as THREE.LineDashedMaterial
        mat.color.setHex(partColor[cell.part])
        mat.opacity = selected === r.id ? 0.95 : 0.4
      }
    }
    const pickup = s.robots.find(r => r.busy === 'pickup')
    head.position.y = pickup ? 1.1 - 0.35 * Math.sin(Math.PI * (transfer(pickup, elapsed) ?? 0)) : 1.1

    reconcile(s, elapsed, simClock)
    if (dt > 0) world.advance(dt, simClock)
  }

  return {
    update,
    zoom(delta: number) {
      level = delta ? Math.min(2.5, Math.max(0.75, level + delta)) : 1
      if (!delta) view()
      else {
        const dir = camera.position.clone().sub(controls.target)
        dir.setLength(home.offset.length() / level)
        camera.position.copy(controls.target).add(dir)
        controls.update()
      }
      return level
    },
    reset() { level = 1; view() },
    inspect: () => world.crates.filter(c => c.dying === null).map(c => ({
      owner: c.owner.kind === 'robot' ? 'R' + c.owner.id : c.owner.id,
      x: +c.body.position.x.toFixed(2), y: +c.body.position.y.toFixed(2), z: +c.body.position.z.toFixed(2)
    })),
    dispose() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      controls.dispose()
      world?.clear()
      renderer.dispose()
    }
  }
}
