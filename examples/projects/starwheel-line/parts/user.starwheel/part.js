// Indexing Starwheel: separates a stream of small products (vials, bottles, tubes) into evenly spaced single items.
//
// The wheel is a ring of pockets. Each pocket is one copy of a posable gripper array (`pocket`), so each one grips on
// its own. Nothing here is physics: the behavior places every pocket on the wheel's circle each step, a pocket that
// reaches the intake closes on the product standing there and carries it round rigidly, and it opens when it reaches
// the release point, which drops the product where the outfeed is. Spacing on the outfeed is the pocket pitch.
// Only the SDK's per-copy grip (`ctx.setGrip(link, on, index)`) is used.
//
// Angles are measured on the floor plane from +X toward +Z. The wheel's own turn is `theta`, the progress of pocket 0
// past the intake. A pocket's progress `u` is 0 at the intake and grows in the direction the wheel turns.

const TAU = Math.PI * 2
const D2R = Math.PI / 180
const HUB_R = 0.045
const DISC_T = 0.014 // thickness of the plate, whose top face stands level with the carrier's lip
const SEGS = 10 // facets in a scallop's arc

const r8 = (n) => (Math.abs(n) < 1e-9 ? 0 : +n.toFixed(8))
const srgb = (code) => {
  const h = code.replace('#', '')
  const lin = (i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return +(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)).toFixed(4) }
  return [lin(0), lin(2), lin(4)]
}
const wrapPi = (a) => { let r = a % TAU; if (r > Math.PI) r -= TAU; else if (r <= -Math.PI) r += TAU; return r }

// the wheel's state lives in the script
let theta = 0 // rad turned, 0..TAU
let target = 0 // indexed mode: where the wheel is going
let idxPrev = false
let wait = 0

// the same carry arc step() uses, so the release marker stands where the pockets let go
function carryArc(p, pitch) {
  return p.mode === 'indexed' ? Math.max(1, Math.round((p.releaseArc * D2R) / pitch)) * pitch : p.releaseArc * D2R
}

// A flat ring on the circle where a product stands, with an arrow beside it along the flow. `into` puts the arrow
// upstream of the ring (the way products arrive), otherwise downstream (the way they leave).
function flowMarker(g, p, phi, flowSign, into, material) {
  const px = p.radius * Math.cos(phi)
  const pz = p.radius * Math.sin(phi)
  // the direction the pockets travel here, and across it
  const tx = -flowSign * Math.sin(phi)
  const tz = flowSign * Math.cos(phi)
  const nx = -tz
  const nz = tx
  const w = p.pocketWidth
  const ro = w / 2 + 0.012
  const ri = w / 2 + 0.002
  const parts = []
  parts.push({ desc: g.subtract(g.cylinder(ro, 0.004, [r8(px), 0.002, r8(pz)]), g.cylinder(ri, 0.02, [r8(px), 0.002, r8(pz)])), material })
  // arrow: tip first, in (along, across) coordinates, then mapped onto the floor plane
  const len = w * 1.1
  const head = len * 0.45
  const hw = w * 0.5
  const sw = w * 0.18
  const local = [[len / 2, 0], [len / 2 - head, hw / 2], [len / 2 - head, sw / 2], [-len / 2, sw / 2], [-len / 2, -sw / 2], [len / 2 - head, -sw / 2], [len / 2 - head, -hw / 2]]
  const centre = ro + 0.02 + len / 2
  const at = (into ? -1 : 1) * centre
  let pts = local.map(([a, b]) => [r8(px + (at + a) * tx + b * nx), r8(pz + (at + a) * tz + b * nz)])
  let area = 0
  for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; area += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1] }
  if (area < 0) pts = pts.reverse()
  parts.push({ desc: g.extrude(pts, 0.0005, 0.0035, { axis: 'y' }), material })
  return parts
}

function flowMarkers(g, p, N, R, phi0, pitch) {
  const dir = p.reverse ? 1 : -1
  return [
    ...flowMarker(g, p, phi0, dir, true, 'markIn'),
    ...flowMarker(g, p, phi0 + dir * carryArc(p, pitch), dir, false, 'markOut'),
  ]
}

definePart({
  manifest: {
    id: 'user.starwheel',
    name: 'Indexing Starwheel',
    category: 'Equipment',
    materials: [
      { id: 'wheel', color: srgb('#b8bec6'), metalness: 0.55, roughness: 0.35 },
      { id: 'hub', color: srgb('#5d646c'), metalness: 0.4, roughness: 0.45 },
      { id: 'post', color: srgb('#24507a'), metalness: 0.2, roughness: 0.55 },
      { id: 'markIn', color: srgb('#1fb33a'), metalness: 0, roughness: 0.6 },
      { id: 'markOut', color: srgb('#f2a20f'), metalness: 0, roughness: 0.6 },
    ],
  },
  joints: ['spin'],
  params: {
    pockets: { type: 'number', default: 12, min: 3, max: 48, step: 1, label: 'Pockets', group: 'Wheel', desc: 'How many pockets the wheel has. The spacing of the separated products is the circle length divided by this. Keep each pocket wider than the product and the pitch more than twice the pocket width, or the scallops overlap.' },
    radius: { type: 'number', default: 0.2, min: 0.06, max: 1.5, step: 0.005, label: 'Pitch radius (m)', group: 'Wheel', desc: 'Radius of the circle the pocket centres run on.' },
    pocketWidth: { type: 'number', default: 0.05, min: 0.01, max: 0.4, step: 0.005, label: 'Pocket width (m)', group: 'Wheel', desc: 'Width of one pocket and of its pickup volume. Make it a little wider than the product: a pocket takes a product by its centre.' },
    cargoHeight: { type: 'number', default: 0.08, min: 0.02, max: 0.5, step: 0.005, label: 'Product height (m)', group: 'Wheel', desc: 'Height of the product. The pickup volume is this tall, centred at half of it above the belt surface the part stands on.' },
    standHeight: { type: 'number', default: 0.8, min: 0.1, max: 2.5, step: 0.01, label: 'Stand height (m)', group: 'Wheel', desc: 'Height of the belt surface the wheel works over. The part stands with its origin on that surface and its post runs down to the floor.' },
    intakeAngle: { type: 'number', default: 90, min: -180, max: 180, step: 1, label: 'Intake angle (deg)', group: 'Layout', desc: 'Where on the circle products are taken, in degrees from +X toward +Z. 90 is the +Z side.' },
    releaseArc: { type: 'number', default: 180, min: 20, max: 340, step: 1, label: 'Carry arc (deg)', group: 'Layout', desc: 'How far a pocket carries a product from the intake before it lets go. In indexed mode it is rounded to a whole number of pockets.' },
    grabWindow: { type: 'number', default: 12, min: 1, max: 40, step: 1, label: 'Grab window (deg)', group: 'Layout', desc: 'How far either side of the intake a pocket tries to take a product. An empty pocket past it stops trying.' },
    showMarkers: { type: 'boolean', default: true, label: 'Show flow markers', group: 'Layout', desc: 'Draw a green ring and arrow where products are taken in and an orange ring and arrow where they are released. They are flat marks over the deck and never touch a product.' },
    reverse: { type: 'boolean', default: false, label: 'Reverse the turn', group: 'Layout', desc: 'Off, the wheel turns so its pockets move toward +X at an intake on the +Z side. On, the other way.' },
    mode: {
      type: 'enum', default: 'continuous', label: 'Mode', group: 'Drive',
      desc: 'Continuous turns steadily while it runs. Indexed moves one pocket at a time and stands between moves, so a pocket is always at rest at the intake and at the release point.',
      options: [{ value: 'continuous', label: 'Continuous' }, { value: 'indexed', label: 'Indexed' }],
    },
    speed: { type: 'number', default: 8, min: 0.5, max: 120, step: 0.5, label: 'Speed (rpm)', group: 'Drive', desc: 'Turning speed, also the speed of an index move.' },
    dwell: { type: 'number', default: 0.5, min: 0, max: 30, step: 0.05, label: 'Dwell (s)', group: 'Drive', desc: 'Indexed mode with no index tag: the pause between moves.' },
    enableComms: { type: 'boolean', default: false, label: 'Enable comms', group: 'Comms', desc: 'Connect the wheel to a PLC program. Its tags appear once this is on. Without it the wheel runs by itself.' },
    runTag: { type: 'tag', dir: 'in', stType: 'BOOL', default: '', label: 'Run tag', group: 'Comms', desc: 'Continuous mode: the wheel turns while this is true. Indexed mode: false holds the wheel.' },
    indexTag: { type: 'tag', dir: 'in', stType: 'BOOL', default: '', label: 'Index tag (rising edge)', group: 'Comms', desc: 'Indexed mode: each rising edge moves the wheel one pocket. An edge during a move is ignored.' },
    atRestTag: { type: 'tag', dir: 'out', stType: 'BOOL', default: '', label: 'At rest tag', group: 'Comms', desc: 'True while the wheel stands still with a pocket at the intake.' },
    heldTag: { type: 'tag', dir: 'out', stType: 'INT', default: '', label: 'Pockets full tag', group: 'Comms', desc: 'How many pockets hold a product now.' },
  },
  rig(p) {
    return {
      links: [
        { name: 'wheel', shape: { kind: 'frame' }, offset: [0, 0, 0] },
        // one frame per pocket. Where it stands at rest does not matter, the behavior poses every copy each step.
        // A grip takes a product by its centre, so the volume is centred at half the product's height.
        {
          name: 'pocket',
          shape: { kind: 'frame' },
          offset: [0, r8(p.cargoHeight / 2), 0],
          grip: { zone: { size: [p.pocketWidth, p.cargoHeight, p.pocketWidth] } },
          array: { count: 'pockets', step: [0, 0, 0], posable: true },
        },
      ],
      joints: [{ name: 'spin', link: 'wheel', type: 'revolute', axis: [0, 1, 0], min: -Math.PI, max: Math.PI }],
      bounds: { length: r8(2 * (p.radius + p.pocketWidth)), width: r8(2 * (p.radius + p.pocketWidth)), top: r8(p.cargoHeight + 0.02), bottom: r8(-p.standHeight) },
    }
  },
  geometry(g, p) {
    const out = []
    const N = Math.max(3, Math.round(p.pockets))
    const R = p.radius
    const rs = p.pocketWidth / 2 + 0.004 // scallop radius
    const Rout = R + rs * 0.25
    const pitch = TAU / N
    const phi0 = p.intakeAngle * D2R
    // The rim, with a round scallop at each pocket, one loop round the origin in the x-z plane.
    const cosA = Math.min(1, Math.max(-1, (R * R + Rout * Rout - rs * rs) / (2 * R * Rout)))
    const alpha = Math.acos(cosA)
    const outline = []
    for (let k = 0; k < N; k++) {
      const phi = phi0 + k * pitch
      const cx = R * Math.cos(phi)
      const cz = R * Math.sin(phi)
      // rim point where the scallop starts, then the scallop through its deepest point, then the rim point where it ends
      const p1 = [Rout * Math.cos(phi - alpha), Rout * Math.sin(phi - alpha)]
      const p2 = [Rout * Math.cos(phi + alpha), Rout * Math.sin(phi + alpha)]
      const rel = (pt) => wrapPi(Math.atan2(pt[1] - cz, pt[0] - cx) - (phi + Math.PI))
      const r1 = rel(p1)
      const r2 = rel(p2)
      for (let s = 0; s <= SEGS; s++) {
        const r = r1 + ((r2 - r1) * s) / SEGS
        outline.push([r8(cx + rs * Math.cos(phi + Math.PI + r)), r8(cz + rs * Math.sin(phi + Math.PI + r))])
      }
    }
    out.push({ desc: g.extrude(outline, -DISC_T, 0, { axis: 'y' }), material: 'wheel', link: 'wheel' })
    out.push({ desc: g.cylinder(HUB_R, 0.03, [0, 0.015 - DISC_T / 2, 0], { axis: 'y' }), material: 'hub', link: 'wheel' })
    // the post and foot, standing still
    out.push({ desc: g.cylinder(0.035, Math.max(p.standHeight - DISC_T, 0.05), [0, -DISC_T - (p.standHeight - DISC_T) / 2, 0]), material: 'post' })
    out.push({ desc: g.cylinder(Math.max(0.12, R * 0.6), 0.02, [0, -p.standHeight + 0.01, 0]), material: 'post' })
    if (p.showMarkers) out.push(...flowMarkers(g, p, N, R, phi0, pitch))
    return out
  },
  step(ctx) {
    const p = ctx.params
    const N = Math.max(3, Math.round(p.pockets))
    const pitch = TAU / N
    const dir = p.reverse ? 1 : -1 // direction of the angle on the circle
    const comms = p.enableComms
    const w = (p.speed * TAU) / 60
    const phi0 = p.intakeAngle * D2R
    const indexed = p.mode === 'indexed'

    // Only a program with a run tag stops the wheel. An unwired or disconnected wheel runs by itself.
    const run = !(comms && p.runTag) || !!ctx.readTag(p.runTag)
    let moving = false
    if (indexed) {
      if (comms && p.indexTag) {
        const edge = !!ctx.readTag(p.indexTag)
        if (run && edge && !idxPrev && theta === target) target += pitch
        idxPrev = edge
      } else if (run && theta === target) {
        wait += ctx.dt
        if (wait >= p.dwell) { target += pitch; wait = 0 }
      }
      if (run) theta = ctx.approach(theta, target, w * ctx.dt)
      moving = theta !== target
      if (target >= TAU - 1e-9) { target -= TAU; theta -= TAU }
    } else if (run) {
      theta = (theta + w * ctx.dt) % TAU
      moving = true
    }

    // an indexed wheel carries a whole number of pockets, so the release stands exactly on a pocket
    const carry = indexed ? Math.max(1, Math.round((p.releaseArc * D2R) / pitch)) * pitch : p.releaseArc * D2R
    const win = p.grabWindow * D2R
    const got = ctx.measured && ctx.measured.grips
    const y = p.cargoHeight / 2
    let held = 0
    for (let i = 0; i < N; i++) {
      // progress past the intake, from -win to TAU - win: a pocket reaching the intake is already inside the window
      const u = ((((theta + i * pitch + win) % TAU) + TAU) % TAU) - win
      const phi = phi0 + dir * u
      ctx.setSubPose('pocket', { position: [p.radius * Math.cos(phi), y, p.radius * Math.sin(phi)], rotation: [0, -phi, 0] }, i)
      const isHeld = !!(got && got['pocket#' + i])
      if (isHeld) held++
      // closed from the window's start until the release; past the window only a pocket with a product keeps closing
      ctx.setGrip('pocket', u < carry - 1e-6 && (u <= win || isHeld), i)
    }
    // the plate turns by the part of the move that does not repeat: it looks the same every pitch
    ctx.joints.spin = -dir * (theta % pitch)

    if (comms) {
      if (p.atRestTag) ctx.writeTag(p.atRestTag, !moving && Math.abs(((theta + pitch / 2) % pitch) - pitch / 2) < 1e-6)
      if (p.heldTag) ctx.writeNumber(p.heldTag, held)
    }
  },
})
