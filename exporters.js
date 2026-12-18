const fs = require('fs');
const os = require('os');
const path = require('path');
const { PDFDocument } = require('pdf-lib');
const { runPowerShell } = require('./ps-runner');

const FILTERS = {
  png: [{ name: 'PNG 图片', extensions: ['png'] }],
  jpg: [{ name: 'JPG 图片', extensions: ['jpg', 'jpeg'] }],
  pdf: [{ name: 'PDF 文档', extensions: ['pdf'] }],
  word: [{ name: 'Word 文档', extensions: ['docx', 'doc'] }],
  ppt: [{ name: 'PPT 演示文稿', extensions: ['pptx', 'ppt'] }],
};

function extensionOf(format) {
  return { png: 'png', jpg: 'jpg', pdf: 'pdf', word: 'docx', ppt: 'pptx' }[format] || 'png';
}

function mimeExt(dataUrl) {
  return dataUrl.startsWith('data:image/jpeg') ? 'jpg' : 'png';
}

async function chooseExportTarget(options) {
  const { dialog } = require('electron');
  const { format, pages, defaultName = 'RungeAI白板' } = options;
  const isImage = format === 'png' || format === 'jpg';
  if (isImage && pages.length > 1) {
    const result = await dialog.showOpenDialog({
      title: '选择图片导出目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
  }
  const result = await dialog.showSaveDialog({
    title: '导出文件',
    defaultPath: `${defaultName}.${extensionOf(format)}`,
    filters: FILTERS[format] || FILTERS.png,
  });
  return result.canceled || !result.filePath ? null : result.filePath;
}

function writePages(pages, dir) {
  const files = [];
  pages.forEach((page, index) => {
    const ext = mimeExt(page.dataUrl);
    const target = path.join(dir, `page-${String(index + 1).padStart(3, '0')}.${ext}`);
    const base64 = page.dataUrl.replace(/^data:image\/(png|jpeg);base64,/, '');
    fs.writeFileSync(target, Buffer.from(base64, 'base64'));
    files.push({ file: target, ext, width: page.width, height: page.height });
  });
  return files;
}

async function buildPdf(pageFiles, outPath, sourcePath, sourceKind) {
  const images = await Promise.all(pageFiles.map(async (item) => {
    const bytes = fs.readFileSync(item.file);
    return item.ext === 'jpg' ? { bytes, embed: 'jpg' } : { bytes, embed: 'png' };
  }));

  // 源文档本身就是 PDF 时，在原 PDF 上叠加标注图层，保留原有文字层
  if (sourceKind === 'pdf' && sourcePath && fs.existsSync(sourcePath)) {
    try {
      const doc = await PDFDocument.load(fs.readFileSync(sourcePath));
      const pdfPages = doc.getPages();
      for (let i = 0; i < images.length; i += 1) {
        const item = images[i];
        const image = item.embed === 'jpg'
          ? await doc.embedJpg(item.bytes)
          : await doc.embedPng(item.bytes);
        // 标注页多于原 PDF 页数时追加新页，少于时保留原 PDF 剩余页面
        const page = pdfPages[i] || doc.addPage([pageFiles[i].width, pageFiles[i].height]);
        page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
      }
      fs.writeFileSync(outPath, await doc.save());
      return;
    } catch (_) {
      // 加密或特殊 PDF 无法加载时回退为按图片页重建
    }
  }

  const doc = await PDFDocument.create();
  for (let i = 0; i < images.length; i += 1) {
    const item = images[i];
    const image = item.embed === 'jpg'
      ? await doc.embedJpg(item.bytes)
      : await doc.embedPng(item.bytes);
    const page = doc.addPage([pageFiles[i].width, pageFiles[i].height]);
    page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
  }
  fs.writeFileSync(outPath, await doc.save());
}

async function buildOffice(pageFiles, outPath, format, tempDir) {
  const manifestPath = path.join(tempDir, 'compose-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    images: pageFiles.map((item) => item.file),
    output: outPath,
  }), 'utf8');
  const script = format === 'word' ? 'word-compose.ps1' : 'ppt-compose.ps1';
  return runPowerShell(script, [manifestPath]);
}

async function exportFiles(options) {
  const {
    format, pages, defaultName = 'RungeAI白板', sourcePath = '', sourceKind = '',
    target = null,
  } = options;
  if (!Array.isArray(pages) || !pages.length) throw new Error('没有可导出的页面');
  if (!target) throw new Error('未指定导出位置');

  const isImage = format === 'png' || format === 'jpg';
  const isMultiImage = isImage && pages.length > 1;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runge-export-'));
  try {
    const pageFiles = writePages(pages, tempDir);

    if (isImage) {
      if (isMultiImage) {
        pageFiles.forEach((item, index) => {
          fs.copyFileSync(item.file, path.join(target, `${defaultName}-${String(index + 1).padStart(3, '0')}.${item.ext}`));
        });
      } else {
        fs.copyFileSync(pageFiles[0].file, target);
      }
      return { path: target, count: pages.length };
    }

    if (format === 'pdf') {
      await buildPdf(pageFiles, target, sourcePath, sourceKind);
      return { path: target, count: pages.length };
    }

    if (format === 'word' || format === 'ppt') {
      await buildOffice(pageFiles, target, format, tempDir);
      return { path: target, count: pages.length };
    }

    throw new Error('不支持的导出格式：' + format);
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {
      /* 临时目录清理失败不影响导出结果 */
    }
  }
}

module.exports = { exportFiles, chooseExportTarget, extensionOf };
