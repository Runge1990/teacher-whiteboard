const fs = require('fs');
const path = require('path');
const { createCanvas, Image, ImageData, DOMMatrix, Path2D } = require('@napi-rs/canvas');

global.Image = Image;
global.ImageData = ImageData;
global.DOMMatrix = DOMMatrix;
global.Path2D = Path2D;

let pdfjsPromise = null;

function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsPromise;
}

async function renderPdfToPngs(pdfPath, outDir, maxWidth = 1600, maxHeight = 900) {
  const pdfjsLib = await loadPdfjs();
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const doc = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;

  const firstPage = await doc.getPage(1);
  const baseViewport = firstPage.getViewport({ scale: 1 });
  const scale = Math.min(maxWidth / baseViewport.width, maxHeight / baseViewport.height);
  const width = Math.floor(baseViewport.width * scale);
  const height = Math.floor(baseViewport.height * scale);

  const slides = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
    const context = canvas.getContext('2d');
    await page.render({ canvasContext: context, viewport }).promise;
    const name = `slide-${String(i).padStart(3, '0')}.png`;
    const target = path.join(outDir, name);
    fs.writeFileSync(target, canvas.toBuffer('image/png'));
    slides.push(target);
  }

  return { width, height, count: slides.length, slides };
}

module.exports = { renderPdfToPngs };
