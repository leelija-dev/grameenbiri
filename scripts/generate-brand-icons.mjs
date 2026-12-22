/**
 * Regenerate the brand raster assets from the Grameen Biri mark geometry:
 *
 *   public/icons/icon-192.png   PWA icon (manifest.ts)
 *   public/icons/icon-512.png   PWA icon + maskable (manifest.ts)
 *   src/app/favicon.ico         browser favicon (Next app-dir convention)
 *
 * Style matches the previous icons: a navy (#0f172a, the manifest
 * background_color) rounded square with the mark centered, hexagon height
 * ~60% of the canvas (same proportions as the icons this replaces).
 *
 * Playwright renders the SVG, so the PNGs always match
 * src/components/brand/grameenbiri-mark.tsx exactly. Run: pnpm icons
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Geometry copied from src/components/brand/grameenbiri-mark.tsx (100×100 viewBox). */
const HEXAGON_PATH = "M50 3 L90.7 26.5 V73.5 L50 97 L9.3 73.5 V26.5 Z";
const BIDI_PATH = "M39 18H61L56 82H44Z";
const BAND_PATH = "M36 62H64";

const NAVY = "#0f172a";
/** Corner radius of the rounded square, as a share of the canvas (90/512). */
const CORNER_RADIUS = 0.1758;
/** Hexagon height as a share of the canvas (306/512); the mark box is 94% hexagon. */
const MARK_SCALE = (306 / 512) / 0.94;

function markSvg(canvas) {
  const box = Math.round(canvas * MARK_SCALE);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${box}" height="${box}">
  <defs>
    <linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="100">
      <stop offset="0" stop-color="#4F7DF9"/>
      <stop offset="1" stop-color="#2563EB"/>
    </linearGradient>
  </defs>
  <path d="${HEXAGON_PATH}" fill="url(#g)" stroke="url(#g)" stroke-width="4" stroke-linejoin="round"/>
  <g transform="rotate(45 50 50)">
    <path fill="#fff" d="${BIDI_PATH}"/>
    <path d="${BAND_PATH}" stroke="url(#g)" stroke-width="7"/>
  </g>
</svg>`;
  return { box, svg };
}

function iconPage(canvas) {
  const { svg } = markSvg(canvas);
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html, body { margin: 0; background: transparent; }
  #frame {
    width: ${canvas}px; height: ${canvas}px;
    background: ${NAVY};
    border-radius: ${Math.round(canvas * CORNER_RADIUS)}px;
    display: flex; align-items: center; justify-content: center;
  }
</style></head>
<body><div id="frame">${svg}</div></body></html>`;
}

async function renderPng(browser, canvas) {
  const page = await browser.newPage({
    viewport: { width: canvas, height: canvas },
    deviceScaleFactor: 1,
  });
  await page.setContent(iconPage(canvas));
  const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: canvas, height: canvas } });
  await page.close();
  return png;
}

/** The whole icon frame (rounded navy square + mark) as one SVG string. */
function frameSvg(canvas) {
  const { box, svg } = markSvg(canvas);
  const inner = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
  const offset = (canvas - box) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">
  <rect width="${canvas}" height="${canvas}" rx="${Math.round(canvas * CORNER_RADIUS)}" fill="${NAVY}"/>
  <g transform="translate(${offset} ${offset}) scale(${box / 100})">${inner}</g>
</svg>`;
}

/** Render the frame to raw RGBA pixels (in-page canvas; no PNG decoder needed). */
async function renderRgba(browser, canvas) {
  const page = await browser.newPage({ viewport: { width: canvas, height: canvas } });
  const svgUrl = `data:image/svg+xml;base64,${Buffer.from(frameSvg(canvas)).toString("base64")}`;
  const rgba = await page.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return Array.from(ctx.getImageData(0, 0, c.width, c.height).data);
  }, svgUrl);
  await page.close();
  return Buffer.from(rgba);
}

/**
 * Pack frames into a .ico using BMP (BITMAPINFOHEADER) entries — the
 * spec-compliant format for sizes under 256, accepted by GDI+ as well as
 * browsers. 32bpp BGRA, bottom-up, plus an all-zero AND mask (alpha carries
 * the transparency, as in the favicon this replaces).
 */
function framesToIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(frames.length, 4);

  const blobs = frames.map(({ size, rgba }) => {
    const xor = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
      // BMP rows are bottom-up.
      rgba.copy(xor, (size - 1 - y) * size * 4, y * size * 4, (y + 1) * size * 4);
    }
    for (let i = 0; i < xor.length; i += 4) {
      // BGRA byte order for BMP.
      const r = xor[i];
      xor[i] = xor[i + 2];
      xor[i + 2] = r;
    }
    const maskRowBytes = Math.ceil(size / 32) * 4;
    const and = Buffer.alloc(maskRowBytes * size); // all 0 = opaque
    const dib = Buffer.alloc(40);
    dib.writeUInt32LE(40, 0); // biSize
    dib.writeInt32LE(size, 4); // biWidth
    dib.writeInt32LE(size * 2, 8); // biHeight (XOR + AND)
    dib.writeUInt16LE(1, 12); // biPlanes
    dib.writeUInt16LE(32, 14); // biBitCount
    dib.writeUInt32LE(xor.length + and.length, 20); // biSizeImage
    return Buffer.concat([dib, xor, and]);
  });

  let offset = header.length + frames.length * 16;
  const entries = frames.map(({ size }, i) => {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size; // width
    entry[1] = size >= 256 ? 0 : size; // height
    entry[4] = 1; // planes
    entry.writeUInt16LE(32, 6); // bit count
    entry.writeUInt32LE(blobs[i].length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += blobs[i].length;
    return entry;
  });

  return Buffer.concat([header, ...entries, ...blobs]);
}

const browser = await chromium.launch();
try {
  const iconDir = path.join(ROOT, "public", "icons");
  await mkdir(iconDir, { recursive: true });

  for (const size of [192, 512]) {
    const png = await renderPng(browser, size);
    const file = path.join(iconDir, `icon-${size}.png`);
    await writeFile(file, png);
    console.log(`wrote ${path.relative(ROOT, file)} (${png.length} B)`);
  }

  const faviconFrames = [];
  for (const size of [16, 32, 48]) {
    faviconFrames.push({ size, rgba: await renderRgba(browser, size) });
  }
  const ico = framesToIco(faviconFrames);
  const icoFile = path.join(ROOT, "src", "app", "favicon.ico");
  await writeFile(icoFile, ico);
  console.log(`wrote ${path.relative(ROOT, icoFile)} (${ico.length} B, ${faviconFrames.map((f) => f.size).join("+")})`);
} finally {
  await browser.close();
}
