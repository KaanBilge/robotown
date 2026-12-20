import assert from 'node:assert/strict'
import test from 'node:test'
import { Body } from 'cannon-es'
import { sample } from '../src/shared/fixture.ts'
import { step, command } from '../src/factory/index.ts'
import { boxSize, Load, palletThickness, Pallets, robotPosition, slotPosition } from '../src/view/pallets.ts'

test('gravity settles four dynamic crates on a moving deck without penetration', () => {
  const s = sample()
  const load = new Load(s.cells[0],0,[1,.4,0],4,1)
  const startingY = load.crates[3].position.y
  for (let i=1;i<=90;i++) load.advance([1+i/90,.4,0],1)
  assert.ok(load.crates[3].position.y < startingY-.07)
  for (const [i,box] of load.crates.entries()) {
    assert.equal(box.type,Body.DYNAMIC)
    assert.ok(Math.abs(box.position.x-2)<.01)
    assert.ok(Math.abs(box.position.y-(.4+palletThickness+(i+.5)*boxSize[1]))<.005)
  }
})

test('the same four crates travel to an empty cell, settle, and get consumed one at a time', () => {
  const s = sample('independent')
  const robot = s.robots[3] // short approach from the east side of the one-way loop
  const [cell] = s.cells
  s.cells = [cell]
  s.robots = [robot]
  s.requests = [cell.id]
  cell.stock = 0
  const cargo = new Pallets()
  const advance = () => {
    step(s)
    cargo.update(s,0)
  }
  while (!robot.busy && s.time<20) advance()
  assert.equal(robot.busy,'pickup')
  const [load] = cargo.loads
  const original = load.crates.map(c=>c.id)
  assert.equal(original.length,4)
  while (robot.job && s.time<40) {
    advance()
    assert.equal(cargo.loads[0],load)
    assert.deepEqual(load.crates.map(c=>c.id),original)
    if (robot.loaded && !robot.busy) {
      const [x,z] = robotPosition(robot,0)
      assert.ok(Math.abs(x-load.base.position.x)<.01)
      assert.ok(Math.abs(z-load.base.position.z)<.01)
    }
  }
  assert.equal(load.truck,null)
  assert.equal(cell.stock,4)
  const [x,,z] = slotPosition(cell,0)
  assert.ok(Math.hypot(load.base.position.x-x,load.base.position.z-z)<.01)
  while (!s.metrics.units && s.time<50) advance()
  assert.deepEqual(load.crates.map(c=>c.id),original.slice(0,3))
  assert.equal(cell.stock,3)
  command(s,{type:'reset',mode:'hive'})
  cargo.update(s,0)
  assert.equal(cargo.loads.length,6)
  assert.equal(cargo.loads.includes(load),false)
})

test('an inbound load uses the free slot without moving the partial pallet', () => {
  const s = sample()
  const [cell] = s.cells
  const [robot] = s.robots
  cell.stock = 2
  Object.assign(robot,{ job:cell.id, at:cell.at, from:cell.at, loaded:true })
  const cargo = new Pallets()
  cargo.update(s,0)
  const loads = cargo.loads.filter(l=>l.cell===cell.id)
  assert.deepEqual(loads.map(l=>l.slot),[0,1])
  for (let i=0;i<5;i++) { step(s); cargo.update(s,0) }
  assert.equal(cell.stock,6)
  assert.deepEqual(loads.map(l=>l.crates.length),[2,4])
  assert.ok(loads.every(l=>l.truck===null))
})

test('a pallet that sat still keeps carrying its crates when the robot drives off', () => {
  const s = sample()
  const load = new Load(s.cells[0],0,[4,.43,0],4,1)
  // Park long enough for every body to fall asleep, then drive one tile.
  for (let i=0;i<300;i++) load.advance([4,.43,0],1)
  for (let i=1;i<=90;i++) load.advance([4-i/90,.43,0],1)
  assert.ok(Math.abs(load.base.position.x-3)<.02)
  for (const box of load.crates) {
    assert.ok(Math.abs(box.position.x-3)<.03)
    assert.ok(box.position.y>.43)
  }
})

test('deliveries never sweep a pallet through the one already in the cell', () => {
  for (const mode of ['hive','independent']) {
    const s = sample(mode), cargo = new Pallets()
    const [hx,hy,hz] = boxSize.map(v=>v/2)
    let elapsed = 0
    while (s.time < 120) {
      elapsed += 4/60
      while (elapsed >= .25) { step(s); elapsed -= .25 }
      cargo.update(s,elapsed)
      const boxes = cargo.loads.flatMap(l=>l.crates.map(c=>({l,p:c.position})))
      for (const a of boxes) {
        assert.ok(a.p.y > 0, `crate of ${a.l.cell} fell through the floor at ${s.time}`)
        for (const b of boxes) if (a.l !== b.l && a.l.cell === b.l.cell)
          assert.ok(Math.abs(a.p.x-b.p.x) >= 2*hx-.01 || Math.abs(a.p.y-b.p.y) >= 2*hy-.01 || Math.abs(a.p.z-b.p.z) >= 2*hz-.01,
            `${mode}: pallets of cell ${a.l.cell} overlap at ${s.time}`)
      }
    }
  }
})
