// Live Hive panel for the warehouse preview: demand per rack, who holds which job, and a feed of
// what the robots just did. Everything is read from the snapshot, so it shows what the sim really does.
import { allSlots } from '../../shared/warehouse-fixture.ts'
import type { RackId, WarehouseSnapshot } from '../../shared/warehouse.ts'

const esc = (t: string) => t.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

export function createHivePanel(root: HTMLElement) {
  const feed: string[] = []
  const last = new Map<string, string>()
  let lastTime = -1

  function note(s: WarehouseSnapshot, key: string, state: string, text: string) {
    if (last.get(key) === state) return
    const first = !last.has(key)
    last.set(key, state)
    if (!first && text) { feed.unshift(`${s.time.toFixed(0)}s  ${text}`); feed.length = Math.min(feed.length, 8) }
  }

  function show(s: WarehouseSnapshot) {
    if (s.time < lastTime) { feed.length = 0; last.clear() }
    lastTime = s.time
    const rackOf = (box: number | null) => {
      const p = s.boxes.find(b => b.id === box)?.place
      return p && (p.at === 'slot' ? p.slot.rack : p.at === 'pad' || p.at === 'lift' ? p.rack : null)
    }
    const slots = allSlots(s.map)
    const racks = s.map.racks.map(r => {
      const waiting = s.orders.filter(o => o.status === 'fetching' && rackOf(o.box) === r.id).length
      const inbound = s.floor.filter(f => f.job?.type === 'inbound' && f.job.rack === r.id).length
      const fill = s.boxes.filter(b => b.place.at === 'slot' && b.place.slot.rack === r.id).length /
        slots.filter(x => x.rack === r.id).length
      return { id: r.id as RackId, waiting, inbound, fill, urgency: waiting * 2 + inbound }
    })
    const top = Math.max(4, ...racks.map(r => r.urgency))
    const pile = s.boxes.filter(b => b.place.at === 'pile').length
    const open = s.orders.filter(o => o.status === 'open').length

    for (const r of s.floor) {
      const state = r.port !== null ? `c${r.port}` : r.job ? `${r.job.type}${'box' in r.job ? r.job.box : r.job.order}` : 'idle'
      const text = r.port !== null ? `R${r.id} → charging port ${r.port + 1} (${r.battery.toFixed(0)}%)` :
        r.job?.type === 'inbound' ? `Hive → R${r.id}: store box ${r.job.box} in rack ${r.job.rack}` :
        r.job?.type === 'outbound' ? `Hive → R${r.id}: ship order ${r.job.order} from rack ${r.job.rack}` : ''
      note(s, `R${r.id}`, state, text)
    }
    for (const o of s.orders) if (o.status === 'shipped') note(s, `o${o.id}`, 'shipped', `Order ${o.id} shipped in ${(o.shipped! - o.created).toFixed(0)} s`)
    note(s, 'truck', String(s.trucks.length), `Truck arrived with a big batch`)

    const jobs = s.floor.map(r => {
      const what = r.port !== null ? `charging · port ${r.port + 1}` : r.job?.type === 'inbound' ? `store box ${r.job.box} → ${r.job.rack}` :
        r.job?.type === 'outbound' ? `order ${r.job.order} ← ${r.job.rack}` : 'free'
      return `<li class="${r.job ? r.job.type : r.port !== null ? 'charge' : 'free'}"><b>R${r.id}</b><span>${esc(what)}</span><i>${r.battery.toFixed(0)}%</i></li>`
    }).join('')

    root.innerHTML = `
      <h2>Hive <em>live</em></h2>
      <p class="policy">Policy: <b>Rule-based Hive</b> · orders first, a waiting inbound robot gets every other PAD turn</p>
      <p class="sub">Demand per rack <small>(orders waiting ×2 + inbound robots)</small></p>
      ${racks.map(r => `<div class="bar"><b>${r.id}</b><span><i style="width:${(100 * r.urgency / top).toFixed(0)}%"></i></span>
        <em>${r.urgency}</em><small>${(r.fill * 100).toFixed(0)}% full</small></div>`).join('')}
      <p class="sub">Queue: ${open} open orders · ${pile} boxes in the pile${s.trucks.length ? ` · next truck ${Math.max(0, s.trucks[0].at - s.time).toFixed(0)} s` : ''}</p>
      <p class="sub">Who holds which job</p>
      <ul class="jobs">${jobs}</ul>
      <p class="sub">Messages</p>
      <ol class="feed">${feed.map(f => `<li>${esc(f)}</li>`).join('') || '<li>Waiting for the first claims…</li>'}</ol>`
  }
  return { show }
}
