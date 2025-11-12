// Simple structural heuristics for ArcSketch geometry.

const DEFAULTS = {
  concrete: { density: 24.0 }, // kN/m3 approximated
  masonry: { density: 20.0 },
};

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function pxToMm(px, scale) {
  if (!scale) return px;
  return px / scale;
}

function segmentLengthMm(a, b, scale) {
  return pxToMm(Math.hypot(b.x - a.x, b.y - a.y), scale);
}

function analyzeWall(wall, options) {
  const scale = options.scale || 1;
  const pts = wall.pts || [];
  const heightMm = pxToMm(wall.h || 0, scale);
  const thickMm = pxToMm(wall.thick || 0, scale) || 100;
  let longestSpan = 0;
  let spans = [];
  for (let i = 1; i < pts.length; i++) {
    const len = segmentLengthMm(pts[i - 1], pts[i], scale);
    longestSpan = Math.max(longestSpan, len);
    spans.push(len);
  }
  const slenderness = heightMm && thickMm ? heightMm / thickMm : 0;
  const density = DEFAULTS[options.material || 'masonry'].density;
  const axialLoad = heightMm * thickMm * density * 1e-3; // kN per meter run

  let severity = 'ok';
  let message = 'Wall within nominal ranges.';
  if (longestSpan > (options.spanLimitMm || 6000)) {
    severity = 'warn';
    message = `Segment span ${longestSpan.toFixed(0)} mm exceeds ${options.spanLimitMm || 6000} mm.`;
  }
  if (slenderness > (options.slendernessFail || 40)) {
    severity = 'fail';
    message = `Slenderness ratio ${slenderness.toFixed(1)} too high (>${options.slendernessFail || 40}).`;
  } else if (slenderness > (options.slendernessWarn || 32) && severity !== 'fail') {
    severity = 'warn';
    message = `Slenderness ratio ${slenderness.toFixed(1)} above recommended range.`;
  }

  return {
    id: wall.id,
    type: 'wall',
    severity,
    message,
    spansMm: spans.map((len) => Number(len.toFixed(0))),
    longestSpanMm: Number(longestSpan.toFixed(0)),
    heightMm: Number(heightMm.toFixed(0)),
    thicknessMm: Number(thickMm.toFixed(0)),
    slenderness: Number(slenderness.toFixed(2)),
    axialLoadkN: Number(axialLoad.toFixed(2)),
  };
}

function analyzeFloor(poly, options) {
  const scale = options.scale || 1;
  if (!poly.pts || poly.pts.length < 3) {
    return null;
  }
  let areaPx2 = 0;
  const pts = poly.pts;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    areaPx2 += a.x * b.y - a.y * b.x;
  }
  const areaMm2 = Math.abs(areaPx2 / 2) / (scale * scale);
  const spanEstimate = Math.sqrt(areaMm2);
  const severity = spanEstimate > (options.deckSpanLimitMm || 8000) ? 'warn' : 'ok';
  return {
    id: poly.id,
    type: 'floor',
    severity,
    message: severity === 'warn'
      ? `Estimated bay span ${spanEstimate.toFixed(0)} mm is large; consider beams.`
      : 'Floor plate within heuristic span.',
    areaM2: Number((areaMm2 / 1_000_000).toFixed(2)),
    spanEstimateMm: Number(spanEstimate.toFixed(0)),
  };
}

export function evaluateStructure(shapes, options = {}) {
  const resultItems = [];
  const opts = {
    spanLimitMm: 6000,
    slendernessWarn: 32,
    slendernessFail: 40,
    deckSpanLimitMm: 8000,
    material: 'masonry',
    ...options,
  };

  let totalWalls = 0;
  let warnings = 0;
  let fails = 0;

  for (const shape of shapes || []) {
    if (shape.type === 'wall') {
      totalWalls += 1;
      const wallReport = analyzeWall(shape, opts);
      if (wallReport) {
        if (wallReport.severity === 'warn') warnings += 1;
        if (wallReport.severity === 'fail') fails += 1;
        resultItems.push(wallReport);
      }
    } else if (shape.type === 'poly' && (shape.closed || options.assumeClosed)) {
      const floorReport = analyzeFloor(shape, opts);
      if (floorReport) {
        if (floorReport.severity === 'warn') warnings += 1;
        resultItems.push(floorReport);
      }
    }
  }

  return {
    items: resultItems,
    summary: {
      totalWalls,
      warnings,
      fails,
      timestamp: Date.now(),
    },
  };
}

export function describeIssue(issue) {
  if (!issue) return 'OK';
  return `${issue.type === 'wall' ? 'Wall' : 'Floor'}: ${issue.message}`;
}
