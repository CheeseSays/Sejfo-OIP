#!/usr/bin/env node
// Generates the `assembly` block for a vial tray: ROWS rows of COLS vials, each vial its own slot.
// Row 1 is against the far wall and row N is nearest the opening. Row k is `after` every slot of row k-1,
// so only one row's slots are open at a time and a pushed vial can't be caught by a slot further along.
//
// Frame (the tray part's own frame, origin at its bounding-box centre, metres): y is up. Rows run along the tray's
// length axis, the one the opening is on (--open names it: +x/-x or +z/-z); the 8 vials of a row lie across the other.
//
// Usage:
//   node gen-vial-tray-slots.mjs --vial user.vial --tray-height 0.03 --floor 0.003 --vial-height 0.1 [--open +x] [--out assembly.json]
//
// --tray-height   overall height of the tray's bounding box (m)
// --floor         thickness of the tray floor (m)
// --vial-height   height of one vial (m)
// --open          which end of the tray is the opening: +x (default), -x, +z or -z
// --reach         furthest a vial's centre may be from its slot and still be caught (m, default 0.02)
// --tolerance     slot box margin (m, default 0.002)
// --becomes       package id of a one-body finished tray (optional), --becomes-y its centre height in the tray frame

import { writeFileSync } from 'node:fs'

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split(/\s--/)
    .map((s) => s.replace(/^--/, '').trim())
    .filter(Boolean)
    .map((s) => {
      const [k, ...v] = s.split(/\s+/)
      return [k, v.join(' ')]
    }),
)

const need = (k) => {
  if (!(k in args)) throw new Error(`missing --${k}`)
  return args[k]
}
const num = (k) => {
  const v = Number(need(k))
  if (!Number.isFinite(v) || v <= 0) throw new Error(`--${k} must be a positive number (metres)`)
  return v
}

const vial = need('vial')
const trayH = num('tray-height')
const floorT = num('floor')
const vialH = num('vial-height')
const open = args.open ?? '+x'
if (!/^[+-][xz]$/.test(open)) throw new Error('--open must be +x, -x, +z or -z')
const lengthAxis = open[1] === 'z' ? 2 : 0 // index into `at`
const reach = args.reach ? Number(args.reach) : 0.02
const tolerance = args.tolerance ? Number(args.tolerance) : 0.002

const ROWS = 9
const COLS = 8
const PITCH = 0.05
const TRAY_LENGTH = 0.5
const WALL = 0.0029

// the far wall is opposite the opening
const sign = open[0] === '+' ? 1 : -1 // direction from the far wall toward the opening
const farInner = -sign * (TRAY_LENGTH / 2 - WALL) // x of the far wall's inner face
const y = round(-trayH / 2 + floorT + vialH / 2)

const slots = []
for (let r = 1; r <= ROWS; r++) {
  const along = round(farInner + sign * (PITCH / 2 + (r - 1) * PITCH))
  for (let c = 1; c <= COLS; c++) {
    const across = round((c - (COLS + 1) / 2) * PITCH)
    const at = lengthAxis === 0 ? [along, y, across] : [across, y, along]
    const slot = { name: `r${String(r).padStart(2, '0')}c${c}`, part: vial, at, reach, tolerance }
    if (r > 1) slot.after = Array.from({ length: COLS }, (_, i) => `r${String(r - 1).padStart(2, '0')}c${i + 1}`)
    slots.push(slot)
  }
}

const assembly = { product: 'vial-tray', slots }
if (args.becomes) assembly.becomes = { part: args.becomes, at: [0, round(Number(args['becomes-y'] ?? 0)), 0] }

const json = JSON.stringify({ assembly }, null, 2)
if (args.out) writeFileSync(args.out, json + '\n')
else console.log(json)

function round(v) {
  return Math.round(v * 1e6) / 1e6
}
