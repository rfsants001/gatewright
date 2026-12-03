import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

const columns = 96;
const rows = 40;
const outline = [
  [-8, -7], [7, -7], [9, -5], [9, -3], [4, -3], [4, -4], [-5, -4],
  [-6, -3], [-6, 3], [-5, 4], [4, 4], [5, 3], [5, 2], [0, 2], [0, -1],
  [9, -1], [9, 5], [7, 7], [-8, 7], [-10, 5], [-10, -5],
];
const glyphs = ".:+*#@";

function drawLetter(context, angle) {
  const tilt = 0.14;
  const yawCos = Math.cos(angle);
  const yawSin = Math.sin(angle);
  function project([x, y], z) {
    const depth = z * yawCos - x * yawSin;
    return [
      columns / 2 + (x * yawCos + z * yawSin) * 3.1,
      rows / 2 + (y * Math.cos(tilt) - depth * Math.sin(tilt)) * 2.15,
      depth,
    ];
  }

  const front = outline.map((point) => project(point, 2.6));
  const back = outline.map((point) => project(point, -2.6));
  const faces = outline.map((_, index) => {
    const next = (index + 1) % outline.length;
    return {
      points: [back[index], back[next], front[next], front[index]],
      color: front[index][1] < front[next][1] ? "#ce6c26" : "#a9501f",
    };
  });
  context.clearRect(0, 0, columns, rows);
  context.fillStyle = "#743714";
  paintFace(context, back);
  faces.sort((a, b) => (a.points[0][2] + a.points[1][2]) - (b.points[0][2] + b.points[1][2]));
  for (const face of faces) {
    context.fillStyle = face.color;
    paintFace(context, face.points);
  }
  context.fillStyle = "#ffb85f";
  paintFace(context, front);
}

function paintFace(context, points) {
  context.beginPath();
  context.moveTo(points[0][0], points[0][1]);
  for (const [x, y] of points.slice(1)) context.lineTo(x, y);
  context.closePath();
  context.fill();
}

function useSculpture(canvas, paused, reducedMotion) {
  const elapsed = useRef(0);

  useEffect(() => {
    const element = canvas.current;
    const context = element.getContext("2d");
    const mesh = document.createElement("canvas");
    mesh.width = columns;
    mesh.height = rows;
    const geometry = mesh.getContext("2d", { willReadFrequently: true });
    if (!context || !geometry) return;

    const animate = !paused && !reducedMotion;
    let frame;
    let lastPaint;
    let visible = true;
    let width = 0;
    let height = 0;
    let pixelRatio = 1;

    function paint(now) {
      if (animate && lastPaint !== undefined && now - lastPaint < 60) {
        frame = requestAnimationFrame(paint);
        return;
      }
      if (animate && lastPaint !== undefined) {
        elapsed.current += Math.min(now - lastPaint, 100);
      }
      lastPaint = now;

      drawLetter(geometry, -0.42 + Math.sin(elapsed.current / 1600) * 0.19);
      const pixels = geometry.getImageData(0, 0, columns, rows).data;
      const cellHeight = Math.min(height / rows, width / (columns * 0.57));
      const cellWidth = cellHeight * 0.57;
      const left = (width - columns * cellWidth) / 2;
      const top = (height - rows * cellHeight) / 2;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.font = `${cellHeight}px ui-monospace, monospace`;
      context.textAlign = "center";
      context.textBaseline = "middle";

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
          const index = (y * columns + x) * 4;
          if (pixels[index + 3] < 125) continue;
          const tone = pixels[index + 1];
          const pattern = (x * 17 + y * 29) % 3;
          const glyph = glyphs[(tone > 150 ? 3 : 0) + pattern];
          context.fillStyle = `rgb(${pixels[index]}, ${tone}, ${pixels[index + 2]})`;
          context.fillText(glyph, left + (x + 0.5) * cellWidth, top + (y + 0.5) * cellHeight);
        }
      }
      if (animate) frame = requestAnimationFrame(paint);
    }

    function schedule() {
      cancelAnimationFrame(frame);
      lastPaint = undefined;
      if (visible && !document.hidden && width && height) frame = requestAnimationFrame(paint);
    }

    const resize = new ResizeObserver(([entry]) => {
      ({ width, height } = entry.contentRect);
      pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      element.width = Math.round(width * pixelRatio);
      element.height = Math.round(height * pixelRatio);
      schedule();
    });
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    resize.observe(element);
    intersection.observe(element);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [canvas, paused, reducedMotion]);
}

const motionQuery = "(prefers-reduced-motion: reduce)";

export function GateSculpture() {
  const canvas = useRef(null);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia(motionQuery).matches);
  useEffect(() => {
    const preference = matchMedia(motionQuery);
    const update = (event) => setReducedMotion(event.matches);
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  useSculpture(canvas, paused, reducedMotion);
  const action = paused ? "Animar marca em ASCII" : "Pausar marca em ASCII";

  return <div className="project-sculpture">
    <canvas ref={canvas} role="img" aria-label="Letra G tridimensional desenhada com caracteres ASCII" />
    {!reducedMotion && <button className="icon-button" type="button" aria-label={action} title={action}
      onClick={() => setPaused((value) => !value)}>
      {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
    </button>}
  </div>;
}
