import type { Vehicle } from '../../shared/types.ts';

// Drawn 40 wide around (0, 0). The plane is seen from above, nose to the right;
// the others from the side, facing right.
const SHAPES: Record<Vehicle, { body: string; glass?: string; dark?: string }> = {
  Plane: {
    body: 'M21 0C21-2.2 17-3 13-3L5-3-5-18-9.5-18-4.5-3-12-2.6-16-8-19-8-17 0-19 8-16 8-12 2.6-4.5 3-9.5 18-5 18 5 3 13 3C17 3 21 2.2 21 0z',
  },
  Car: {
    body: 'M-19 5v-6q0-3 4-3.6l4-.6 5-6q1.500-1.800 4-1.800h7q2.500 0 4 1.800l4.500 5.800 4 1q3 .8 3 3.500V5z',
    glass: 'M-8-5l4-5h4v5zM2.500-5v-5h4.500l3.500 5z',
    dark: 'M-11 1.500a4.500 4.500 0 100 9 4.500 4.500 0 000-9zM11 1.500a4.500 4.500 0 100 9 4.500 4.500 0 000-9z',
  },
  Train: {
    body: 'M-20 5V-10q0-2 2-2H8q6 0 10 8 2.500 4 2 9z',
    glass: 'M-16-8h5v6h-5zM-8-8h5v6h-5zM0-8h5v6H0zM8.500-8q4 1 6 6h-6z',
    dark: 'M-13 4a3 3 0 100 6 3 3 0 000-6zM-4 4a3 3 0 100 6 3 3 0 000-6zM5 4a3 3 0 100 6 3 3 0 000-6zM13 4a3 3 0 100 6 3 3 0 000-6z',
  },
  Ferry: {
    body: 'M-21 1H21l-4 9H-17zM-15 0v-7H10l4 7zM-9-8v-5H4v5zM-5-14v-5h5v5z',
    glass: 'M-12-5h3v3h-3zM-6-5h3v3h-3zM0-5h3v3H0zM6-5h3v3H6z',
  },
};
const paths = new Map<string, Path2D>();
const path = (d: string) => {
  let p = paths.get(d);
  if (!p) {
    p = new Path2D(d);
    paths.set(d, p);
  }
  return p;
};

/** Draws a vehicle at x, y heading along `angle` (0 is right, down is positive). */
export function drawVehicle(
  ctx: CanvasRenderingContext2D,
  v: Vehicle,
  x: number,
  y: number,
  angle: number,
  c: { fill: string; rim: string; dark: string },
) {
  const s = SHAPES[v];
  ctx.save();
  ctx.translate(x, y);
  if (v === 'Plane') ctx.rotate(angle);
  else {
    // Seen from the side: face left or right, and lean a little with the slope.
    const left = Math.cos(angle) < 0;
    const lean = Math.atan2(Math.sin(angle), Math.abs(Math.cos(angle)) + 0.6);
    ctx.scale(left ? -1 : 1, 1);
    ctx.rotate(lean);
    ctx.translate(0, -8);
  }
  ctx.scale(1.25, 1.25);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = c.rim;
  ctx.lineWidth = 5;
  ctx.stroke(path(s.body));
  if (s.dark) ctx.stroke(path(s.dark));
  ctx.fillStyle = c.fill;
  ctx.fill(path(s.body));
  if (s.glass) {
    ctx.fillStyle = c.rim;
    ctx.fill(path(s.glass));
  }
  if (s.dark) {
    ctx.fillStyle = c.dark;
    ctx.fill(path(s.dark));
  }
  ctx.restore();
}
