/*
 * The shape of the club in the logo (docs/brand.md), drawn standing up with its head at the top, around (0, 0), before it is turned 45 degrees.
 * The badges and the logo draw it as SVG (badge.js, scripts/brand.js), the QR card on a canvas (qr-card.js). Circles are [across, down, radius].
 */
const round = (value) => Number(value.toFixed(1))
const edgeAt = (down) => round(-18 + ((down + 30) * 12.5) / 78)
export const bothSides = (bumps) =>
  bumps.flatMap(([down, radius]) => [
    [edgeAt(down), down, radius],
    [-edgeAt(down), down, radius],
  ])

export const CLUB_BODY = 'M-5.5 48L-18-30Q-18-43-6-43H6Q18-43 18-30L5.5 48Z'
export const CLUB_CIRCLES = [
  [0, 49, 7],
  ...bothSides([
    [-29, 4.7],
    [-17.5, 4.5],
    [-6, 4.2],
    [5.5, 3.9],
    [17, 3.6],
  ]),
  [-5.5, -44, 4.7],
  [5.5, -44, 4.7],
  [-15, -40, 4.7],
  [15, -40, 4.7],
]

/* How far down the middle of the largest circle that fits in the head is: where the stud is, and where an icon or a word takes its place. */
export const HEAD_CENTER = -25.5
