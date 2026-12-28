/**
 * A picture for every Fun sound, cut out of paper: flat silhouettes with holes for eyes and marks, the way a
 * lino stamp or a paper cut-out is made. Each is drawn here, in a square of 100 by 100, from a few plain shapes.
 * `k` cuts a shape out of what lies under it.
 */
const n = (v: number) => Math.round(v * 10) / 10
const pg = (...p: number[]) => `<polygon points="${p.map(n).join(' ')}"/>`
const ci = (x: number, y: number, r: number) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}"/>`
const el = (x: number, y: number, rx: number, ry: number, rot = 0) => `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" transform="rotate(${rot} ${n(x)} ${n(y)})"/>`
const rc = (x: number, y: number, w: number, h: number, r = 0) => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(r)}"/>`
const pa = (d: string) => `<path d="${d}"/>`
/** a line, as wide as a cut with scissors */
const ln = (d: string, w = 5) => `<path class="l" d="${d}" stroke-width="${w}"/>`
/** cut out of what is under it */
const k = (s: string) => s.replace(/<(\w+) (class="l" )?/g, (_m, tag: string, l?: string) => `<${tag} class="${l ? 'l ' : ''}k" `)
const g = (t: string, ...s: string[]) => `<g transform="${t}">${s.join('')}</g>`
/** a star or a burst: points, outer and inner reach */
function st(cx: number, cy: number, pts: number, ro: number, ri: number, rot = -90): string {
  const p: number[] = []
  for (let i = 0; i < pts * 2; i++) {
    const a = ((rot + (i * 180) / pts) * Math.PI) / 180
    const r = i % 2 ? ri : ro
    p.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r)
  }
  return pg(...p)
}

interface Quad {
  x?: number
  len?: number
  top?: number
  h?: number
  leg?: number
  ground?: number
  head?: [number, number, number]
  snout?: number
  ears?: 'up' | 'long' | 'round' | 'flop' | 'none'
  tail?: 'up' | 'down' | 'curl' | 'bush' | 'tuft' | 'none'
  run?: boolean
}
/** A beast on four legs, seen from the side, nose to the right. */
function quad(o: Quad): string {
  const { x = 20, len = 46, top = 44, h = 24, leg = 6, ground = 90, head = [76, 36, 10], snout = 6, ears = 'up', tail = 'down', run = false } = o
  const [hx, hy, r] = head
  const out: string[] = []
  const lx = [x + 2, x + leg + 5, x + len - 2 * leg - 5, x + len - leg - 2]
  lx.forEach((p, i) => {
    const dx = run ? (i % 2 ? 9 : -9) : 0
    out.push(pg(p, top + h - 6, p + leg, top + h - 6, p + leg - 0.5 + dx, ground, p + 0.5 + dx, ground))
  })
  out.push(rc(x, top, len, h, h * 0.38))
  out.push(pg(x + len - 16, top + 1, x + len - 1, top + h * 0.6, hx + r * 0.3, hy + r * 0.8, hx - r * 0.95, hy + r * 0.1))
  out.push(pg(hx - r, hy - r * 0.7, hx + r * 0.3, hy - r, hx + r + snout, hy - r * 0.15, hx + r + snout, hy + r * 0.55, hx + r * 0.1, hy + r, hx - r, hy + r * 0.5))
  if (ears === 'up' || ears === 'long') {
    const e = ears === 'long' ? 2.9 : 1.9
    out.push(pg(hx - r * 0.95, hy - r * 0.5, hx - r * 0.75, hy - r * e, hx - r * 0.05, hy - r * 0.8))
    out.push(pg(hx - r * 0.1, hy - r * 0.8, hx + r * 0.3, hy - r * (e - 0.1), hx + r * 0.6, hy - r * 0.8))
  } else if (ears === 'round') out.push(ci(hx - r * 0.5, hy - r * 0.95, r * 0.62))
  else if (ears === 'flop') out.push(pg(hx - r * 0.9, hy - r * 0.7, hx - r * 1.6, hy + r * 0.9, hx - r * 0.3, hy + r * 0.1))
  out.push(k(ci(hx + r * 0.3, hy - r * 0.2, Math.max(1.8, r * 0.2))))
  const ty = top + 6
  if (tail === 'up') out.push(ln(`M${x + 4},${ty} Q${x - 11},${ty - 4} ${x - 8},${ty - 22}`, 5))
  else if (tail === 'down') out.push(ln(`M${x + 4},${ty} Q${x - 9},${ty} ${x - 8},${ty + 22}`, 5))
  else if (tail === 'curl') out.push(ln(`M${x + 3},${ty + 2} q-11,-1 -9,-9 q3,-7 8,-2 q2,5 -4,5`, 3.5))
  else if (tail === 'bush') out.push(el(x - 7, ty - 2, 13, 6, -30))
  else if (tail === 'tuft') out.push(ln(`M${x + 4},${ty} Q${x - 8},${ty + 2} ${x - 7},${ty + 20}`, 3.5) + ci(x - 7, ty + 23, 4.5))
  return out.join('')
}

interface Bird {
  cx?: number
  cy?: number
  rx?: number
  ry?: number
  tilt?: number
  head?: [number, number, number]
  beak?: number
  open?: boolean
  tail?: 'flat' | 'up' | 'fan' | 'none'
  legs?: boolean
  neck?: boolean
}
/** A bird standing, beak to the right. */
function bird(o: Bird): string {
  const { cx = 46, cy = 56, rx = 22, ry = 14, tilt = -12, head = [70, 36, 9], beak = 9, open = false, tail = 'flat', legs = true, neck = false } = o
  const [hx, hy, r] = head
  const out: string[] = []
  if (legs) out.push(ln(`M${cx - 4},${cy + ry - 3} L${cx - 4},90 l7,0 M${cx + 7},${cy + ry - 3} L${cx + 7},90 l7,0`, 3))
  if (tail === 'flat') out.push(pg(cx - rx + 6, cy - 5, cx - rx - 16, cy - 12, cx - rx - 13, cy + 5, cx - rx + 4, cy + 5))
  else if (tail === 'up') out.push(pg(cx - rx + 8, cy - 2, cx - rx - 8, cy - 28, cx - rx + 2, cy - 30, cx - rx + 5, cy - 20, cx - rx + 12, cy - 26, cx - rx + 18, cy - 8))
  else if (tail === 'fan') for (let i = 0; i < 5; i++) out.push(el(cx - rx + 2, cy - 14, 6, 24, -70 + i * 26))
  out.push(el(cx, cy, rx, ry, tilt))
  if (neck) out.push(pg(cx + rx - 14, cy - 6, cx + rx - 2, cy + 2, hx + r * 0.6, hy + r * 0.6, hx - r * 0.8, hy + r * 0.2))
  else out.push(pg(cx + rx - 16, cy - 8, cx + rx - 3, cy, hx + r * 0.5, hy + r * 0.7, hx - r * 0.8, hy + r * 0.3))
  out.push(ci(hx, hy, r))
  if (open) out.push(pg(hx + r * 0.6, hy - r * 0.6, hx + r + beak, hy - r * 0.9, hx + r * 0.8, hy) + pg(hx + r * 0.8, hy + r * 0.1, hx + r + beak, hy + r * 0.9, hx + r * 0.5, hy + r * 0.7))
  else out.push(pg(hx + r * 0.6, hy - r * 0.55, hx + r + beak, hy, hx + r * 0.6, hy + r * 0.55))
  out.push(k(ci(hx + r * 0.15, hy - r * 0.2, Math.max(1.8, r * 0.24))))
  out.push(k(ln(`M${cx - 12},${cy - 3} q11,11 23,-1`, 3)))
  return out.join('')
}

const HEAD = 'M50,16 C73,15 87,34 85,56 C83,78 69,91 50,90 C31,91 15,77 15,54 C15,33 28,16 50,16Z'
type Eyes = 'dot' | 'arc' | 'x' | 'wide' | 'line' | 'none'
/** A round face with its eyes and mouth cut out. */
function face(eyes: Eyes, mouth: string, extra = ''): string {
  const e = (x: number) =>
    eyes === 'dot'
      ? ci(x, 46, 4.5)
      : eyes === 'arc'
        ? ln(`M${x - 7},48 q7,-9 14,0`, 4)
        : eyes === 'x'
          ? ln(`M${x - 5},41 l10,10 M${x + 5},41 l-10,10`, 3.5)
          : eyes === 'wide'
            ? ci(x, 45, 7.5)
            : eyes === 'line'
              ? ln(`M${x - 7},46 l14,0`, 4)
              : ''
  return pa(HEAD) + k(e(36) + e(64)) + (eyes === 'wide' ? ci(37, 46, 3) + ci(65, 46, 3) : '') + k(mouth) + extra
}

const CLOUD = 'M24,66 C9,66 9,46 24,46 C23,30 45,26 51,38 C59,27 80,33 76,49 C91,49 91,66 77,66Z'
const DROP = (x: number, y: number, s = 1) => pa(`M${x},${y} q${7 * s},${11 * s} 0,${15 * s} q${-7 * s},${-4 * s} 0,${-15 * s}Z`)
const FLAME = 'M50,10 C58,28 76,38 72,62 C70,80 60,90 50,90 C38,90 28,80 28,64 C28,52 36,48 38,36 C44,42 46,46 46,52 C52,40 52,26 50,10Z'
/** A horn with its mouth to the right. */
const HORN = (y = 50) => pg(14, y - 7, 44, y - 9, 84, y - 30, 84, y + 30, 44, y + 9, 14, y + 7)
const SOUND = (x: number, y: number) => ln(`M${x},${y - 14} l8,-6 M${x + 2},${y} l10,0 M${x},${y + 14} l8,6`, 4)
const HAND = 'M30,92 L28,58 L18,42 C15,36 22,32 26,38 L32,46 L32,18 C32,11 41,11 41,18 L41,40 L43,12 C43,5 52,5 52,12 L52,40 L55,16 C55,9 64,9 64,16 L63,44 L67,26 C68,19 77,21 76,28 L72,62 L70,92Z'
const FINGERS = k(ln('M41.8,16 L41.8,42 M52.8,14 L52.8,42 M64,20 L63.5,44', 2.2))
const CAR = (y = 0) => g(`translate(0 ${y})`, pa('M10,70 L10,56 C10,52 14,50 18,50 L28,50 L36,36 C38,33 40,32 44,32 L64,32 C68,32 70,33 72,36 L80,50 L86,52 C90,53 91,56 91,60 L91,70Z') + ci(30, 72, 9) + ci(72, 72, 9) + k(ci(30, 72, 3.5) + ci(72, 72, 3.5) + pg(40, 38, 52, 38, 52, 49, 34, 49) + pg(57, 38, 66, 38, 73, 49, 57, 49)))
const PUFF = (x: number, y: number, s: number) => g(`translate(${x} ${y}) scale(${s})`, ci(0, 0, 16) + ci(18, -6, 13) + ci(16, 10, 12) + ci(-14, 8, 11) + ci(-6, -12, 11))

export const FUN_ICONS: Record<string, string> = {
  // ---- horns
  'Air horn': rc(8, 38, 16, 24, 4) + pg(24, 42, 70, 22, 70, 78, 24, 58) + rc(70, 18, 7, 64, 3) + rc(30, 60, 9, 22, 3) + SOUND(84, 50),
  'Party horn': pg(8, 60, 60, 30, 70, 62) + k(ln('M24,56 l10,-12 M38,54 l12,-14 M52,56 l8,-10', 4)) + ln('M68,38 q10,-14 20,-6 q6,8 -4,10', 4) + st(84, 68, 5, 9, 4) + ci(72, 18, 4) + st(20, 28, 4, 9, 3),
  'Clown horn': ci(22, 58, 17) + pg(34, 50, 60, 44, 88, 24, 88, 84, 60, 64, 34, 66) + k(ci(17, 53, 5)) + k(ln('M70,40 l0,30', 4)),
  'Car horn': CAR(-2) + ln('M6,22 l10,6 M50,6 l0,12 M94,22 l-10,6', 4),
  'Truck horn': rc(6, 26, 54, 44, 4) + pa('M62,40 L78,40 L92,54 L92,70 L62,70Z') + ci(24, 74, 10) + ci(76, 74, 10) + k(ci(24, 74, 4) + ci(76, 74, 4) + pg(68, 45, 76, 45, 85, 55, 68, 55) + ln('M14,36 l38,0 M14,46 l38,0', 3)),
  Foghorn: pa('M8,60 L92,60 L80,80 L20,80Z') + rc(30, 44, 40, 16, 2) + rc(42, 22, 10, 24) + rc(56, 30, 8, 16) + k(ci(40, 52, 3) + ci(52, 52, 3) + ci(64, 52, 3)) + ln('M8,90 q8,-6 16,0 q8,6 16,0 q8,-6 16,0 q8,6 16,0 q8,-6 16,0', 4) + ci(47, 12, 5) + ci(58, 6, 3.5),
  'Train whistle': rc(10, 46, 56, 28, 4) + rc(58, 28, 28, 46, 3) + rc(18, 30, 10, 18) + pg(12, 24, 34, 24, 30, 32, 16, 32) + ci(24, 78, 9) + ci(48, 78, 9) + ci(74, 78, 11) + k(ci(24, 78, 3) + ci(48, 78, 3) + ci(74, 78, 4) + rc(66, 36, 12, 12, 1)) + ci(26, 12, 6) + ci(40, 8, 4.5) + pg(2, 74, 10, 66, 10, 82),
  Vuvuzela: pg(8, 46, 60, 42, 92, 26, 92, 74, 60, 58, 8, 54) + rc(4, 42, 6, 16, 2) + k(ln('M30,45 l0,10 M46,44 l0,12', 3)),
  'Sad trombone': face('arc', ln('M36,72 q14,-12 28,0', 5), k(DROP(27, 54, 0.8))) ,
  Fanfare: pg(14, 82, 10, 34, 30, 54, 50, 22, 70, 54, 90, 34, 86, 82) + ci(10, 30, 6) + ci(50, 16, 7) + ci(90, 30, 6) + k(rc(18, 68, 64, 5) + st(50, 54, 4, 8, 3)),

  // ---- comedy
  Ahooga: ci(26, 56, 16) + pa('M38,46 C54,44 60,30 90,20 L90,86 C62,78 54,66 38,66Z') + k(ci(26, 56, 6)) + k(ln('M74,36 q-8,18 0,34', 4)),
  'Party blower': rc(6, 44, 26, 14, 3) + ln('M32,51 L60,51 C80,51 84,30 70,28 C60,27 58,40 68,40', 9) + st(86, 70, 6, 10, 4) + st(20, 22, 4, 10, 3) + ci(44, 80, 4) + ci(84, 16, 4),
  Kazoo: pa('M8,44 L70,38 L92,44 L92,60 L70,66 L8,58Z') + ci(48, 34, 10) + k(ci(48, 34, 4)) + ln('M74,18 q6,-8 12,0 M78,84 q6,8 12,0', 4),
  'Whoopee cushion': el(46, 56, 34, 26) + pg(74, 44, 94, 38, 94, 62, 76, 62) + k(st(44, 56, 8, 16, 7)) ,
  Ratchet: st(42, 38, 9, 30, 20) + k(ci(42, 38, 8)) + rc(38, 60, 10, 34, 3) + pg(60, 60, 92, 50, 92, 62, 62, 70),
  'Slip and crash': pa('M10,56 C30,86 70,86 90,46 C88,42 84,42 82,46 C66,70 36,70 18,50 C14,48 10,50 10,56Z') + rc(84, 36, 8, 10, 2) + k(ln('M30,66 q20,10 40,-6', 3)) + ln('M16,24 l14,10 M40,12 l4,16 M66,14 l-4,14', 4),
  Tiptoe: g('rotate(-12 30 60)', el(30, 62, 11, 19) + ci(22, 36, 4.5) + ci(31, 33, 4.5) + ci(40, 37, 4)) + g('rotate(10 70 40)', el(70, 42, 11, 19) + ci(62, 16, 4.5) + ci(71, 13, 4.5) + ci(80, 17, 4)),
  Bonk: g('rotate(-35 50 50)', rc(30, 10, 40, 26, 4) + rc(45, 34, 10, 54, 3)) + st(82, 74, 7, 13, 5),
  'Magic twinkle': st(40, 46, 4, 36, 8) + st(78, 22, 4, 16, 4) + st(76, 78, 4, 13, 3.5) + ci(16, 82, 4) + ci(14, 16, 3),
  'Trumpet laugh': pg(8, 44, 56, 44, 92, 24, 92, 76, 56, 56, 8, 56) + rc(28, 30, 6, 16, 2) + rc(38, 28, 6, 18, 2) + rc(48, 30, 6, 16, 2) + ln('M24,62 q16,22 32,0', 5) ,

  // ---- party
  Applause: g('rotate(-14 34 60) translate(-14 6) scale(0.78)', pa(HAND) + FINGERS) + g('rotate(14 66 60) translate(34 6) scale(-0.78 0.78) translate(-100 0)', pa(HAND) + FINGERS) + ln('M50,8 l0,12 M30,12 l5,10 M70,12 l-5,10', 4),
  'Wolf whistle': face('arc', ci(50, 70, 6), ln('M88,34 q8,-10 2,-22 M96,44 l0,0', 4) + ci(92, 6, 3.5)),
  Laugh: face('arc', pa('M30,62 L70,62 C68,82 32,82 30,62Z'), k(DROP(18, 48, 0.6) + DROP(82, 48, 0.6))),
  'Cork pop': pa('M34,92 L34,58 C34,48 42,46 43,36 L43,24 L57,24 L57,36 C58,46 66,48 66,58 L66,92Z') + k(rc(38, 62, 24, 16, 2)) + g('rotate(24 70 12)', rc(64, 4, 12, 13, 3)) + ci(28, 16, 4) + ci(40, 8, 3) + ci(82, 30, 3.5) + ci(20, 34, 3),
  Firework: st(50, 40, 12, 38, 13) + k(ci(50, 40, 5)) + ln('M50,62 q-6,16 2,32', 4),
  'Slide up': g('rotate(-35 50 50)', rc(10, 42, 62, 16, 5) + rc(72, 46, 22, 8, 2) + k(rc(18, 47, 14, 6, 2))) + pg(74, 8, 94, 8, 94, 28),
  'Slide down': g('rotate(35 50 50)', rc(10, 42, 62, 16, 5) + rc(72, 46, 22, 8, 2) + k(rc(18, 47, 14, 6, 2))) + pg(74, 92, 94, 92, 94, 72),
  'Ba-dum-tss': pa('M14,46 L66,46 L62,84 L18,84Z') + el(40, 46, 26, 8) + k(el(40, 46, 20, 4.5)) + k(ln('M24,58 l6,20 M40,58 l0,20 M56,58 l-6,20', 3)) + el(78, 30, 18, 5, -12) + ln('M78,30 L84,90', 3.5) + ln('M12,12 L36,40 M60,10 L46,40', 4),
  Ding: pa('M50,12 C70,14 72,40 74,56 C76,66 84,70 86,76 L14,76 C16,70 24,66 26,56 C28,40 30,14 50,12Z') + ci(50, 84, 8) + ci(50, 10, 5) + k(ln('M36,62 q14,6 28,0', 3)),
  Buzzer: rc(10, 10, 80, 80, 12) + k(ln('M30,30 L70,70 M70,30 L30,70', 11)),

  // ---- cartoon
  Boing: ln('M26,90 C80,88 84,76 50,72 C16,68 22,56 50,54 C76,52 72,42 50,40 C32,38 36,30 50,28', 7) + ci(50, 16, 10),
  Zap: pg(58, 4, 20, 54, 44, 54, 34, 96, 80, 40, 54, 40),
  Whoosh: ln('M8,34 C40,24 66,30 62,42 C59,50 48,46 52,40', 6) + ln('M14,56 C50,48 88,52 86,66 C84,76 70,72 74,64', 6) + ln('M10,78 l34,-3', 6),
  Splat: st(50, 52, 9, 42, 22, -80) + ci(14, 18, 5) + ci(90, 84, 4) + ci(86, 14, 3.5) + k(ci(42, 46, 5) + ci(60, 58, 3.5)),
  Bubbles: ci(36, 62, 26) + ci(74, 30, 15) + ci(80, 76, 9) + ci(24, 18, 7) + k(ln('M22,56 q2,-14 14,-18', 4) + ln('M66,28 q2,-7 8,-8', 3)),
  'Squeaky toy': bird({ cx: 46, cy: 62, rx: 28, ry: 18, tilt: 0, head: [68, 34, 14], beak: 12, legs: false, tail: 'none' }) + pg(18, 56, 6, 44, 22, 48) + ln('M88,14 l6,-8 M92,24 l8,-2', 4),
  Balloon: el(50, 38, 28, 32) + pg(44, 68, 56, 68, 50, 76) + ln('M50,76 q-10,8 0,14 q8,4 2,8', 3) + k(ln('M34,30 q2,-12 12,-16', 4)),
  'Bomb drop': ci(44, 60, 30) + rc(56, 22, 16, 16, 2) + ln('M68,24 q12,-14 20,-4', 4) + st(90, 14, 6, 9, 3.5) + k(ln('M26,54 q2,-12 12,-16', 4)),
  Siren: pa('M26,70 L26,48 C26,24 74,24 74,48 L74,70Z') + rc(16, 70, 68, 14, 3) + k(rc(44, 40, 12, 22, 5)) + ln('M6,40 l10,4 M94,40 l-10,4 M22,12 l6,10 M78,12 l-6,10 M50,4 l0,10', 4),
  UFO: el(50, 52, 44, 13) + pa('M28,48 C28,18 72,18 72,48Z') + k(ci(30, 54, 3.5) + ci(50, 57, 3.5) + ci(70, 54, 3.5)) + pg(40, 66, 60, 66, 74, 96, 26, 96) + k(pg(46, 72, 54, 72, 60, 92, 40, 92)),

  // ---- voices
  'Duck talk': ci(38, 46, 28) + pa('M58,34 L96,26 L70,48Z') + pa('M60,54 L94,66 L56,66Z') + k(ci(44, 36, 5)) + rc(26, 70, 22, 24, 4) + ln('M84,44 l10,0', 4),
  Chipmunk: pa('M34,92 C20,92 16,72 26,60 C16,52 18,34 32,30 L30,16 L42,24 C56,20 70,30 70,46 C70,54 66,58 62,62 C70,70 68,92 56,92Z') + pa('M20,90 C0,84 0,52 14,44 C22,40 26,50 20,56 C14,64 18,76 28,82Z') + k(ci(52, 40, 4) + ln('M22,60 q-6,10 0,20', 3)) + ci(70, 48, 5) + k(el(58, 54, 7, 5)),
  Giggle: face('arc', pa('M36,62 L64,62 C62,74 38,74 36,62Z'), g('rotate(20 70 74)', pa('M58,70 C58,62 84,62 84,72 C84,84 58,82 58,70Z')) + k(ln('M64,72 l14,2', 2.5))),
  'Evil laugh': pg(20, 28, 14, 2, 38, 18) + pg(80, 28, 86, 2, 62, 18) + face('none', pg(28, 60, 36, 66, 43, 60, 50, 66, 57, 60, 64, 66, 72, 60, 66, 80, 34, 80), k(pg(26, 38, 44, 46, 28, 50) + pg(74, 38, 56, 46, 72, 50))),
  'Uh-oh': face('wide', el(50, 72, 7, 9), ln('M26,28 l14,-6 M74,28 l-14,-6', 4)),
  Wheee: face('arc', el(50, 68, 13, 11), ln('M4,30 l10,4 M2,52 l10,0 M4,74 l10,-4', 4)) ,
  'Yoo-hoo': g('translate(8 4) scale(0.86)', pa(HAND) + FINGERS) + ln('M82,20 q10,8 8,22 M8,26 q-8,10 -4,22', 4),
  Wow: face('wide', ci(50, 72, 10), st(88, 16, 4, 11, 3) + st(12, 20, 4, 8, 2.5)),
  Ouch: st(50, 52, 11, 46, 30, -80) + k(ln('M30,40 l10,10 M40,40 l-10,10 M60,40 l10,10 M70,40 l-10,10', 3.5) + ln('M36,68 q4,-8 9,0 q5,8 10,0 q5,-8 10,0', 3.5)),
  Grumble: face('line', ln('M34,74 q16,-12 32,0', 5), ln('M24,30 l16,8 M76,30 l-16,8', 5) + PUFF(84, 10, 0.5)),

  // ---- body
  Fart: PUFF(44, 50, 1.55) + k(ln('M30,50 q8,-8 14,0 q6,8 14,0', 4)) + ln('M82,70 l10,6 M84,54 l12,0', 4),
  'Long fart': PUFF(26, 56, 1.0) + PUFF(58, 44, 0.8) + PUFF(84, 34, 0.5) + ln('M8,86 l40,-4 M56,78 l30,-6', 4),
  Squeaker: PUFF(34, 62, 0.9) + st(74, 30, 4, 20, 5) + ln('M58,52 l-6,6', 4),
  'Wet fart': PUFF(46, 38, 1.3) + DROP(26, 66) + DROP(48, 72, 1.1) + DROP(70, 66),
  'Tiny toot': PUFF(40, 58, 1.0) + ln('M74,44 l12,-8 M76,60 l14,2 M66,30 l6,-12', 4),
  Burp: face('dot', el(50, 70, 14, 10), PUFF(86, 16, 0.55) + ci(74, 34, 4)),
  Raspberry: face('arc', pa('M34,62 L66,62 L64,70 C62,92 40,92 38,70Z'), k(ln('M51,70 l0,12', 2.5)) + ln('M82,70 l12,6 M84,84 l10,8', 4)),
  Hiccup: face('wide', rc(42, 66, 16, 7, 3), ln('M50,4 l0,8 M38,6 l3,7 M62,6 l-3,7', 4)),
  Snore: pa('M62,14 C34,14 14,34 14,56 C14,78 34,92 58,92 C42,84 34,70 34,54 C34,36 44,22 62,14Z') + k(ln('M22,58 q6,6 11,0', 3)) + ln('M60,34 l14,0 l-14,14 l14,0', 4) + ln('M80,10 l10,0 l-10,10 l10,0', 3.5),
  Kiss: pa('M6,50 C22,26 38,26 50,38 C62,26 78,26 94,50 C76,80 62,82 50,76 C38,82 24,80 6,50Z') + k(ln('M14,50 C34,58 66,58 86,50', 4)),

  // ---- farm
  Dog: quad({ ears: 'flop', tail: 'up', snout: 9 }) ,
  'Little dog': quad({ x: 28, len: 32, top: 56, h: 18, leg: 5, head: [70, 50, 9], snout: 6, ears: 'up', tail: 'up' }) + ln('M88,38 l8,-6 M90,50 l10,0', 4),
  Cat: pa('M30,92 C22,70 26,54 36,46 L30,22 L44,34 C48,33 52,33 56,34 L70,22 L64,46 C74,54 78,70 70,92Z') + ln('M70,88 C92,88 94,66 84,58', 6) + k(el(42, 46, 3.5, 5) + el(58, 46, 3.5, 5) + pg(47, 54, 53, 54, 50, 58)),
  Cow: quad({ x: 14, len: 54, top: 40, h: 28, leg: 7, head: [80, 40, 11], snout: 7, ears: 'none', tail: 'tuft' }) + ln('M72,30 q-2,-12 8,-14 M86,30 q8,-4 8,-14', 4) + k(el(34, 50, 9, 6, 20) + el(54, 58, 6, 5)) + el(40, 70, 7, 5),
  Sheep: ln('M30,60 L30,90 M42,60 L42,90 M58,60 L58,90 M70,60 L70,90', 5) + [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => ci(50 + Math.cos((i * 40 * Math.PI) / 180) * 22, 50 + Math.sin((i * 40 * Math.PI) / 180) * 13, 12)).join('') + ci(50, 50, 20) + k(el(84, 42, 10, 12)) + el(84, 42, 7.5, 9.5) + k(ci(86, 40, 2)),
  Pig: quad({ x: 16, len: 52, top: 40, h: 32, leg: 7, ground: 88, head: [78, 52, 12], snout: 4, ears: 'up', tail: 'curl' }) + k(ci(91, 53, 1.8)),
  Horse: quad({ x: 16, len: 46, top: 42, h: 20, leg: 5, head: [78, 22, 9], snout: 10, ears: 'up', tail: 'none', run: true }) + pa('M18,46 C2,44 0,62 6,76 C10,64 12,56 20,54Z') + k(ln('M62,40 L72,22', 3)),
  Rooster: bird({ tail: 'up', beak: 8, head: [70, 34, 9] }) + pg(62, 27, 62, 16, 67, 22, 70, 13, 74, 22, 78, 16, 77, 28) + el(76, 46, 3.5, 6),
  Duck: bird({ cx: 44, cy: 64, rx: 28, ry: 15, tilt: 0, head: [72, 36, 11], beak: 13, legs: false, tail: 'none' }) + pg(18, 58, 4, 46, 22, 50) + ln('M6,88 q8,-6 16,0 q8,6 16,0 q8,-6 16,0 q8,6 16,0 q8,-6 16,0', 4),
  Chicken: bird({ cx: 46, cy: 58, rx: 24, ry: 18, tilt: -6, head: [72, 36, 9], beak: 7, tail: 'flat' }) + pg(66, 28, 68, 20, 72, 26, 76, 20, 78, 29) + el(52, 88, 8, 5.5),

  // ---- zoo
  Donkey: quad({ x: 16, len: 46, top: 46, h: 22, head: [76, 36, 10], snout: 10, ears: 'long', tail: 'tuft' }),
  Goat: quad({ x: 18, len: 44, top: 46, h: 22, head: [76, 36, 9], snout: 7, ears: 'none', tail: 'up' }) + ln('M70,28 q-10,-10 -18,-2 M78,27 q-2,-14 -14,-16', 4) + pg(82, 46, 86, 58, 78, 46),
  Turkey: bird({ cx: 48, cy: 60, rx: 20, ry: 16, tilt: 0, head: [74, 34, 7], beak: 7, tail: 'fan' }) + el(80, 44, 3, 7),
  Goose: bird({ cx: 40, cy: 62, rx: 26, ry: 14, tilt: -4, head: [76, 18, 8], beak: 12, open: true, neck: true, tail: 'flat' }),
  Seagull: pa('M4,44 C20,26 38,30 50,50 C62,30 80,26 96,44 C80,40 64,44 54,64 L46,64 C36,44 20,40 4,44Z') + pg(46, 62, 54, 62, 50, 76) + ln('M10,84 q8,-6 16,0 q8,6 16,0 q8,-6 16,0 q8,6 16,0 q8,-6 16,0', 4),
  Lion: st(50, 50, 14, 46, 34) + k(ci(50, 52, 26)) + ci(50, 52, 22) + k(ci(41, 46, 3.5) + ci(59, 46, 3.5) + pg(45, 56, 55, 56, 50, 62) + ln('M40,68 q10,8 20,0', 3)),
  Mosquito: el(40, 56, 20, 8, -14) + ci(64, 48, 8) + ln('M71,48 L96,56', 3) + el(34, 34, 18, 7, 40) + el(52, 32, 16, 6, 70) + ln('M30,62 l-10,26 M42,64 l-2,26 M52,60 l8,28', 2.5),
  Mouse: pa('M18,78 C18,54 40,44 62,50 C76,54 90,66 94,74 C88,80 80,80 72,80 L18,80Z') + ci(60, 42, 13) + k(ci(60, 42, 6) + ci(80, 66, 2.5)) + ln('M20,78 C2,76 0,60 10,54', 4),
  Parrot: pg(34, 62, 22, 96, 38, 92, 46, 70) + bird({ cx: 46, cy: 52, rx: 14, ry: 24, tilt: 18, head: [58, 22, 11], beak: -4, legs: false, tail: 'none' }) + pa('M64,14 C82,14 84,34 70,36 C74,30 72,24 64,24Z') + pg(50, 12, 58, 2, 62, 14) + rc(8, 74, 70, 6, 3),
  Woodpecker: rc(76, 4, 20, 92, 3) + k(el(86, 60, 4, 8)) + pg(30, 62, 18, 92, 34, 88, 42, 70) + bird({ cx: 42, cy: 52, rx: 13, ry: 22, tilt: 22, head: [52, 22, 9], beak: 15, legs: false, tail: 'none' }) + pg(44, 16, 38, 4, 52, 12) + ln('M70,8 l-6,-4 M70,36 l-6,6', 3),

  // ---- wild
  Frog: el(50, 64, 34, 20) + ci(32, 42, 12) + ci(68, 42, 12) + k(ci(32, 41, 5) + ci(68, 41, 5) + ln('M30,66 q20,12 40,0', 4)) + pg(14, 70, 4, 90, 30, 84) + pg(86, 70, 96, 90, 70, 84),
  Owl: pa('M22,26 L34,34 C44,30 56,30 66,34 L78,26 C82,50 82,70 70,86 L30,86 C18,70 18,50 22,26Z') + k(ci(38, 50, 10) + ci(62, 50, 10)) + ci(38, 50, 4.5) + ci(62, 50, 4.5) + k(pg(46, 60, 54, 60, 50, 68) + ln('M36,76 l6,-4 l6,4 M52,76 l6,-4 l6,4', 2.5)),
  Wolf: pa('M20,92 L26,58 C26,48 34,44 40,38 L58,8 L60,26 L78,18 L70,34 L64,40 C62,50 70,60 72,92Z') + k(ci(58, 28, 2.5)) + ci(22, 20, 12) + k(ci(27, 17, 10)),
  Crow: bird({ cx: 44, cy: 58, rx: 26, ry: 13, tilt: -14, head: [72, 36, 10], beak: 14, open: true, tail: 'flat' }),
  Songbird: bird({ cx: 46, cy: 58, rx: 18, ry: 13, tilt: -18, head: [66, 40, 8], beak: 7, tail: 'flat' }) + ln('M82,26 l0,-16 l10,-3 l0,14', 3) + ci(79, 26, 4) + ci(89, 21, 4),
  Cuckoo: pg(12, 44, 50, 10, 88, 44) + rc(20, 44, 60, 46, 2) + k(ci(50, 60, 13)) + ci(50, 60, 6) + pg(54, 58, 64, 60, 54, 63) + k(rc(46, 30, 8, 8)),
  Cricket: el(46, 60, 26, 9, -8) + ci(74, 54, 8) + ln('M34,58 L24,34 L8,60 M48,58 L42,32 L26,56 M78,48 q8,-18 18,-20 M74,47 q2,-20 10,-26', 3) + k(ci(77, 53, 2)),
  Bee: el(50, 58, 26, 18) + k(rc(40, 38, 6, 40) + rc(54, 38, 6, 40)) + el(36, 32, 16, 9, 30) + el(64, 32, 16, 9, -30) + pg(76, 54, 92, 58, 76, 62) + k(ci(30, 54, 2.5)),
  Elephant: quad({ x: 22, len: 46, top: 34, h: 34, leg: 9, head: [74, 40, 14], snout: 0, ears: 'none', tail: 'tuft' }) + ln('M86,44 C94,58 90,78 80,80', 8) + k(el(68, 42, 8, 12)) + k(ci(80, 36, 2)),
  Monkey: ci(50, 44, 26) + ci(22, 40, 10) + ci(78, 40, 10) + k(el(50, 50, 16, 17)) + el(50, 52, 13, 14) + k(ci(44, 46, 2.5) + ci(56, 46, 2.5) + ln('M44,58 q6,5 12,0', 2.5)) + ln('M50,70 q-4,18 14,22', 6),

  // ---- crashes
  'Glass smash': pa('M30,8 L70,8 L64,34 L52,26 L44,40 L36,30Z') + rc(47, 42, 6, 38) + rc(30, 80, 40, 8, 3) + pg(72, 44, 90, 52, 76, 62) + pg(10, 46, 26, 42, 20, 58) + pg(80, 16, 92, 26, 82, 32),
  'Car crash': g('rotate(-10 40 60) translate(-12 8) scale(0.85)', CAR()) + st(80, 34, 9, 22, 9),
  'Pots and pans': ci(36, 44, 28) + k(ci(36, 44, 19)) + ci(36, 44, 14) + g('rotate(38 60 66)', rc(56, 60, 42, 9, 4)),
  Explosion: st(50, 50, 13, 48, 24, -85) + k(st(50, 50, 9, 20, 9)),
  'Door slam': rc(22, 6, 50, 88, 2) + k(rc(30, 14, 34, 30, 1) + rc(30, 52, 34, 34, 1)) + ci(60, 50, 3.5) + ln('M82,24 l12,-6 M84,48 l14,0 M82,72 l12,6', 4),
  Tumble: g('rotate(150 50 52)', ci(50, 18, 10) + pg(42, 30, 58, 30, 62, 60, 38, 60) + ln('M42,34 L22,48 M58,34 L80,24 M44,58 L34,88 M56,58 L72,82', 6)) + st(14, 16, 5, 9, 3.5) + st(88, 80, 5, 8, 3),
  Timber: pg(50, 4, 74, 40, 62, 40, 82, 70, 18, 70, 38, 40, 26, 40) + rc(44, 70, 12, 22),
  Punch: pa('M12,40 L50,34 C54,24 78,24 82,34 C92,36 92,46 86,48 C92,52 90,62 84,62 C86,70 80,74 74,72 C70,78 58,78 54,72 L12,70Z') + k(ln('M62,40 l20,0 M62,52 l22,0 M60,64 l18,0', 3)),
  Clang: pa('M6,30 L70,30 L70,24 L94,24 L94,40 C80,42 72,50 70,58 L70,64 L80,84 L22,84 L32,64 L32,52 C20,50 10,42 6,30Z') + st(86, 70, 6, 10, 4),
  Dishes: el(50, 78, 40, 9) + el(50, 62, 34, 8) + el(50, 47, 28, 7) + k(ln('M22,76 q28,8 56,0 M26,60 q24,7 48,0', 2.5)) + pg(60, 34, 76, 8, 84, 30) + pg(30, 30, 22, 12, 42, 22),

  // ---- nature
  Rain: g('translate(0 -22)', pa(CLOUD)) + ln('M28,56 l-6,16 M48,56 l-6,16 M68,56 l-6,16 M38,76 l-6,16 M58,76 l-6,16', 5),
  Downpour: g('translate(0 -24)', pa(CLOUD)) + ln('M22,52 l-10,40 M36,52 l-10,40 M50,52 l-10,40 M64,52 l-10,40 M78,52 l-10,40', 5),
  Wind: ln('M6,36 C40,36 62,38 62,26 C62,16 48,16 48,26', 6) + ln('M6,56 C50,56 86,58 86,44 C86,34 72,34 72,44', 6) + ln('M6,76 C30,76 52,74 52,84 C52,92 42,92 42,86', 6),
  'Howling wind': ln('M50,50 C50,40 66,40 66,52 C66,70 36,70 36,48 C36,22 82,22 82,52 C82,88 18,88 18,46 C18,26 30,14 44,10', 6),
  Fire: pa(FLAME) + k(pa('M50,50 C56,60 62,64 60,74 C59,82 54,86 50,86 C44,86 40,81 40,75 C40,68 46,64 50,50Z')),
  Thunder: g('translate(0 -24)', pa(CLOUD)) + pg(52, 44, 34, 70, 48, 70, 40, 96, 68, 62, 52, 62),
  'Sea waves': ln('M4,40 C14,22 30,22 36,40 C42,56 58,56 64,40 C70,24 86,24 96,40', 7) + ln('M4,62 C14,46 30,46 36,62 C42,78 58,78 64,62 C70,46 86,46 96,62', 7) + ln('M4,84 C14,68 30,68 36,84 C42,96 58,96 64,84 C70,70 86,70 96,84', 7),
  Stream: pa('M34,6 C50,26 22,40 40,58 C56,74 30,84 26,96 L74,96 C80,80 92,70 72,54 C56,42 80,26 62,6Z') + k(ln('M48,20 q6,10 -2,22 M58,60 q8,10 2,24', 3)) + ci(14, 30, 6) + ci(88, 36, 5),
  Night: pa('M64,10 C36,12 20,32 20,54 C20,78 40,92 62,90 C46,82 38,68 38,52 C38,34 48,18 64,10Z') + st(72, 36, 4, 14, 3.5) + st(84, 68, 4, 9, 2.5) + ci(62, 60, 3),
  Drips: DROP(50, 6, 3.2) + k(ln('M40,44 q0,10 8,14', 4)) + ln('M20,90 q30,-12 60,0', 4),
}
