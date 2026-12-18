const path = require('path');
const fs = require('fs');
const os = require('os');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { createWorker } = require('tesseract.js');

let workerPromise = null;

function ocrPaths() {
  let packaged = false;
  try {
    packaged = Boolean(require('electron').app?.isPackaged);
  } catch (_) {
    /* 纯 Node 测试环境按开发路径处理 */
  }
  if (packaged && process.resourcesPath) {
    return {
      langPath: path.join(process.resourcesPath, 'ocr', 'lang'),
      corePath: path.join(process.resourcesPath, 'ocr', 'core'),
      cachePath: path.join(os.tmpdir(), 'runge-ai-whiteboard-ocr-cache'),
    };
  }
  return {
    langPath: path.join(__dirname, 'assets', 'ocr'),
    corePath: path.join(__dirname, 'node_modules', 'tesseract.js-core'),
    cachePath: path.join(os.tmpdir(), 'runge-ai-whiteboard-ocr-cache'),
  };
}

async function getWorker() {
  if (!workerPromise) {
    const paths = ocrPaths();
    if (!fs.existsSync(paths.langPath)) {
      throw new Error('中文 OCR 模型缺失：' + paths.langPath);
    }
    workerPromise = createWorker('chi_sim', 1, {
      langPath: paths.langPath,
      corePath: paths.corePath,
      cachePath: paths.cachePath,
      gzip: true,
      logger: () => {},
    });
  }
  return workerPromise;
}

async function preprocessImage(imagePath) {
  const image = await loadImage(imagePath);
  const targetWidth = 1800;
  const scale = image.width < targetWidth ? Math.min(3, targetWidth / image.width) : 1;
  const canvas = createCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = imageData.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const luminance = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
    const value = luminance < 190 ? 0 : 255;
    pixels[i] = value;
    pixels[i + 1] = value;
    pixels[i + 2] = value;
  }
  context.putImageData(imageData, 0, 0);

  const tempPath = path.join(os.tmpdir(), `runge-ocr-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
  fs.writeFileSync(tempPath, canvas.toBuffer('image/png'));
  return {
    tempPath,
    scale,
    width: image.width,
    height: image.height,
  };
}

function extractWords(data, scale) {
  const words = [];
  for (const block of data.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        for (const word of line.words || []) {
          words.push({
            text: word.text,
            confidence: word.confidence,
            x0: (word.bbox?.x0 || 0) / scale,
            y0: (word.bbox?.y0 || 0) / scale,
            x1: (word.bbox?.x1 || 0) / scale,
            y1: (word.bbox?.y1 || 0) / scale,
          });
        }
      }
    }
  }
  return words;
}

async function recognizeOnce(worker, imagePath, psm) {
  try {
    await worker.setParameters({ tessedit_pageseg_mode: String(psm) });
  } catch (_) {
    /* 某些核心版本不支持该参数时沿用默认模式 */
  }
  return worker.recognize(imagePath, {}, { text: true, blocks: true });
}

async function recognizeImage(imagePath) {
  const worker = await getWorker();
  const prepared = await preprocessImage(imagePath);
  try {
    const candidates = [];
    for (const psm of [6, 3]) {
      try {
        const { data } = await recognizeOnce(worker, prepared.tempPath, psm);
        candidates.push({ data, psm });
      } catch (_) {
        /* 单种版面模式失败时继续尝试另一种 */
      }
    }
    if (!candidates.length) throw new Error('OCR 引擎未返回结果');

    const scored = candidates.map((candidate) => {
      const length = (candidate.data.text || '').replace(/\s/g, '').length;
      return { ...candidate, score: length * ((candidate.data.confidence || 0) / 100) };
    });
    scored.sort((a, b) => b.score - a.score);
    const best = scored[0].data;
    return {
      text: best.text || '',
      words: extractWords(best, prepared.scale),
      confidence: best.confidence || 0,
      width: prepared.width,
      height: prepared.height,
      preprocessing: 'upscale+binarize',
      psm: scored[0].psm,
    };
  } finally {
    try {
      fs.rmSync(prepared.tempPath, { force: true });
    } catch (_) {
      /* 临时图片清理失败不影响识别结果 */
    }
  }
}

async function terminateWorker() {
  if (!workerPromise) return;
  const worker = await workerPromise;
  await worker.terminate();
  workerPromise = null;
}

module.exports = { recognizeImage, terminateWorker, ocrPaths };
