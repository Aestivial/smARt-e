import type { Vec3 } from '../core/types';

/**
 * Exact first 4 36-bit codes from js-aruco2's ARUCO_MIP_36h12 dictionary
 * (6x6 inner payload, 1-cell dark border => 8x8 total cells, Hamming tau = 12).
 * Verified directly against AR.DICTIONARIES.ARUCO_MIP_36h12.codeList.
 */
export const BOARD_MARKER_IDS = [0, 1, 2, 3] as const;

export const BOARD_MARKER_CODES: Record<number, string> = {
  0: '110100101011011000111010000010011101', // 0xd2b63a09d
  1: '011000000000000100010011010011100101', // 0x6001134e5
  2: '000100100000011011111011111001110010', // 0x1206fbe72
  3: '111111111000101011010110110010110100', // 0xff8ad6cb4
};

export interface BoardMarkerLayout {
  id: number;
  /** Normalized UV center on screen in [0..1] x [0..1] (y down). */
  centerU: number;
  centerV: number;
  /** Metric center in TableRoot frame (Y = 0 on screen surface). */
  center: Vec3;
  /** 4 outer black-border corners in TableRoot frame: TL, TR, BR, BL viewed from +Y down. */
  corners: [Vec3, Vec3, Vec3, Vec3];
}

export interface BoardGeometry {
  widthM: number;
  heightM: number;
  markerSizeM: number;
  quietMarginM: number;
  markers: BoardMarkerLayout[];
}

/**
 * Computes exact metric coordinates for a 4-corner emitter board on the Base Phone screen.
 * TableRoot convention (right-handed):
 *  - Origin (0,0,0) at screen center
 *  - +X = right along screen short edge
 *  - +Y = straight UP out of the glass screen
 *  - +Z = toward bottom edge of screen (toward viewer)
 */
export function getBoardGeometry(widthM: number, aspect: number): BoardGeometry {
  const safeW = Math.max(0.04, Math.min(0.2, widthM));
  const safeAspect = Math.max(0.4, Math.min(2.6, aspect));
  const heightM = safeW * safeAspect;
  const shortEdge = Math.min(safeW, heightM);
  const isLandscape = safeW > heightM;
  const markerSizeM = shortEdge * (isLandscape ? 0.215 : 0.255);
  const quietMarginM = shortEdge * 0.068;

  const cx = safeW * 0.5 - quietMarginM - markerSizeM * 0.5;
  const cz = heightM * 0.5 - quietMarginM - markerSizeM * 0.5;
  const half = markerSizeM * 0.5;

  const defs: Array<{ id: number; x: number; z: number }> = [
    { id: 0, x: -cx, z: -cz }, // Top-Left
    { id: 1, x: cx, z: -cz },  // Top-Right
    { id: 2, x: cx, z: cz },   // Bottom-Right
    { id: 3, x: -cx, z: cz },  // Bottom-Left
  ];

  const markers: BoardMarkerLayout[] = defs.map(({ id, x, z }) => ({
    id,
    centerU: 0.5 + x / safeW,
    centerV: 0.5 + z / heightM,
    center: { x, y: 0, z },
    corners: [
      { x: x - half, y: 0, z: z - half }, // TL
      { x: x + half, y: 0, z: z - half }, // TR
      { x: x + half, y: 0, z: z + half }, // BR
      { x: x - half, y: 0, z: z + half }, // BL
    ],
  }));

  return { widthM: safeW, heightM, markerSizeM, quietMarginM, markers };
}

/**
 * Generates the 8x8 binary grid for one ARUCO_MIP_36h12 marker (0 = black, 1 = light).
 */
export function getMarkerGrid(id: number): number[][] {
  const bits = BOARD_MARKER_CODES[id] ?? BOARD_MARKER_CODES[0];
  const size = 8;
  const grid: number[][] = [];
  for (let row = 0; row < size; row++) {
    const line: number[] = [];
    for (let col = 0; col < size; col++) {
      if (row === 0 || row === size - 1 || col === 0 || col === size - 1) {
        line.push(0);
      } else {
        const idx = (row - 1) * 6 + (col - 1);
        line.push(bits[idx] === '1' ? 1 : 0);
      }
    }
    grid.push(line);
  }
  return grid;
}

/**
 * Draws a crisp ARUCO_MIP_36h12 marker with a glare-safe matte light quiet zone.
 * `x, y, sizePx` refer to the outer black square boundary (not including quiet zone).
 */
export function drawBoardMarker(
  ctx: CanvasRenderingContext2D,
  id: number,
  x: number,
  y: number,
  sizePx: number,
  lightColor = '#dce6ef',
  darkColor = '#020408',
): void {
  const grid = getMarkerGrid(id);
  const cell = sizePx / 8;
  const qPad = cell * 1.15;

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Quiet zone frame so adaptive thresholding separates the black border reliably even on dark OLED screens.
  ctx.fillStyle = lightColor;
  ctx.fillRect(x - qPad, y - qPad, sizePx + qPad * 2, sizePx + qPad * 2);

  // Outer black border fill.
  ctx.fillStyle = darkColor;
  ctx.fillRect(x, y, sizePx, sizePx);

  // Inner bright payload cells.
  ctx.fillStyle = lightColor;
  for (let row = 1; row < 7; row++) {
    for (let col = 1; col < 7; col++) {
      if (grid[row][col] === 1) {
        ctx.fillRect(
          Math.floor(x + col * cell),
          Math.floor(y + row * cell),
          Math.ceil(cell),
          Math.ceil(cell),
        );
      }
    }
  }

  ctx.restore();
}

/**
 * Renders the full Base Phone emitter screen onto any 2D canvas (reused for both #base and #sim virtual phone).
 */
export function drawEmitterPad(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  primaryHex: string,
  secondaryHex: string,
  timeSec: number,
  powered = true,
): void {
  // Obsidian background for high marker contrast and genuine glow emission in dim rooms.
  ctx.fillStyle = '#03060c';
  ctx.fillRect(0, 0, width, height);

  const pScale = powered ? 1.0 : 0.24;
  const cx = width * 0.5;
  const cy = height * 0.5;
  const minDim = Math.min(width, height);

  // Safe central emitter spine slits well clear of all 4 corner marker quiet zones (even on 1:1 screens).
  const slitY0 = height * 0.39;
  const slitY1 = height * 0.61;
  const slitW = Math.max(3, minDim * 0.012);
  ctx.save();
  ctx.globalAlpha = powered ? 0.85 : 0.18;
  ctx.fillStyle = primaryHex;
  ctx.fillRect(minDim * 0.018, slitY0, slitW, slitY1 - slitY0);
  ctx.fillRect(width - minDim * 0.018 - slitW, slitY0, slitW, slitY1 - slitY0);
  ctx.restore();

  // Subtle radial reactor ambient wash centered on the phone screen.
  const grad = ctx.createRadialGradient(cx, cy, minDim * 0.02, cx, cy, minDim * 0.62);
  grad.addColorStop(0, `${primaryHex}${powered ? '3a' : '12'}`);
  grad.addColorStop(0.45, `${secondaryHex}${powered ? '16' : '08'}`);
  grad.addColorStop(1, 'rgba(3, 6, 12, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle corner frame alignment ticks.
  ctx.strokeStyle = `${primaryHex}${powered ? '44' : '1f'}`;
  ctx.lineWidth = Math.max(1.5, minDim * 0.004);
  const inset = minDim * 0.028;
  const cornerLen = minDim * 0.08;
  const drawBracket = (bx: number, by: number, sx: number, sy: number) => {
    ctx.beginPath();
    ctx.moveTo(bx, by + sy * cornerLen);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + sx * cornerLen, by);
    ctx.stroke();
  };
  drawBracket(inset, inset, 1, 1);
  drawBracket(width - inset, inset, -1, 1);
  drawBracket(width - inset, height - inset, -1, -1);
  drawBracket(inset, height - inset, 1, -1);

  // Central animated Stark Arc Reactor emitter pad.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = pScale;

  // Outer fine reference ring.
  ctx.strokeStyle = `${primaryHex}45`;
  ctx.lineWidth = Math.max(1, minDim * 0.004);
  ctx.beginPath();
  ctx.arc(0, 0, minDim * 0.37, 0, Math.PI * 2);
  ctx.stroke();

  // Counter-rotating dashed arc ring.
  ctx.save();
  ctx.rotate(timeSec * (powered ? 0.38 : 0.06));
  ctx.strokeStyle = `${primaryHex}cc`;
  ctx.lineWidth = Math.max(2, minDim * 0.011);
  for (let i = 0; i < 6; i++) {
    const a0 = i * (Math.PI / 3) + 0.1;
    const a1 = a0 + 0.65;
    ctx.beginPath();
    ctx.arc(0, 0, minDim * 0.31, a0, a1);
    ctx.stroke();
  }
  ctx.restore();

  // Secondary amber/accent segmented ring.
  ctx.save();
  ctx.rotate(-timeSec * 0.55);
  ctx.strokeStyle = `${secondaryHex}dd`;
  ctx.lineWidth = Math.max(2, minDim * 0.015);
  for (let i = 0; i < 10; i++) {
    const a0 = i * (Math.PI / 5) + 0.06;
    const a1 = a0 + 0.36;
    ctx.beginPath();
    ctx.arc(0, 0, minDim * 0.23, a0, a1);
    ctx.stroke();
  }
  ctx.restore();

  // Degree tick marks.
  ctx.strokeStyle = `${primaryHex}88`;
  ctx.lineWidth = Math.max(1, minDim * 0.003);
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2 + timeSec * 0.08;
    const r0 = i % 3 === 0 ? minDim * 0.165 : minDim * 0.18;
    const r1 = minDim * 0.198;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.stroke();
  }

  // Pulsing bright inner core.
  const pulse = 0.92 + 0.08 * Math.sin(timeSec * 3.8);
  const coreGrad = ctx.createRadialGradient(0, 0, minDim * 0.008, 0, 0, minDim * 0.145 * pulse);
  coreGrad.addColorStop(0, '#ffffff');
  coreGrad.addColorStop(0.28, `${primaryHex}ee`);
  coreGrad.addColorStop(0.7, `${secondaryHex}55`);
  coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(0, 0, minDim * 0.15, 0, Math.PI * 2);
  ctx.fill();

  // Geometric crosshair lines linking toward the 4 anchors.
  ctx.strokeStyle = `${primaryHex}30`;
  ctx.lineWidth = Math.max(1, minDim * 0.003);
  ctx.beginPath();
  ctx.moveTo(-minDim * 0.42, 0);
  ctx.lineTo(-minDim * 0.19, 0);
  ctx.moveTo(minDim * 0.19, 0);
  ctx.lineTo(minDim * 0.42, 0);
  ctx.moveTo(0, -minDim * 0.42);
  ctx.lineTo(0, -minDim * 0.19);
  ctx.moveTo(0, minDim * 0.19);
  ctx.lineTo(0, minDim * 0.42);
  ctx.stroke();

  ctx.restore();

  // Top & bottom subtle technical labels positioned cleanly inside the ring margin.
  ctx.fillStyle = `${primaryHex}${powered ? '99' : '44'}`;
  ctx.font = `600 ${Math.max(10, Math.round(minDim * 0.026))}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ANCHOR // PAD-01', cx, minDim * 0.095 + (height - minDim) * 0.08);
  ctx.fillText(
    powered ? 'EMITTER ONLINE' : 'EMITTER STANDBY',
    cx,
    height - minDim * 0.095 - (height - minDim) * 0.08,
  );

  // Draw the 4 exact ARUCO_MIP_36h12 fiducial markers in the 4 corners.
  // Scale by min(width, height) so both portrait phones and landscape tablets/desktops
  // render crisp, unclipped markers with full quiet-zone margins and clear center space.
  const isLandscape = width > height;
  const markerPx = Math.round(minDim * (isLandscape ? 0.215 : 0.255));
  const marginPx = Math.round(minDim * 0.068);
  const corners: Array<[number, number, number]> = [
    [0, marginPx, marginPx],
    [1, width - marginPx - markerPx, marginPx],
    [2, width - marginPx - markerPx, height - marginPx - markerPx],
    [3, marginPx, height - marginPx - markerPx],
  ];
  for (const [id, mx, my] of corners) {
    drawBoardMarker(ctx, id, mx, my, markerPx);
  }
}
