const { app, BrowserWindow, ipcMain, dialog, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { renderPdfToPngs } = require('./pdf-render');
const { recognizeImage, terminateWorker } = require('./ocr');
const { runPowerShell } = require('./ps-runner');
const { exportFiles, chooseExportTarget } = require('./exporters');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('in-process-gpu');

const MAX_PAGE_W = 1600;
const MAX_PAGE_H = 900;
const tempDirs = new Set();
let mainWindow = null;

function newTempDir() {
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'teacher-wb-'));
  tempDirs.add(dir);
  return dir;
}

function cleanTempDirs() {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {
      /* 临时目录清理失败不影响主程序 */
    }
  }
  tempDirs.clear();
}

async function convertDocument(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const dir = newTempDir();
  let manifest;

  if (ext === '.ppt' || ext === '.pptx') {
    const output = await runPowerShell('ppt-export.ps1', [
      filePath,
      dir,
      String(MAX_PAGE_W),
      String(MAX_PAGE_H),
    ]);
    manifest = JSON.parse(output);
    manifest.slides = manifest.slides.map((name) => path.join(dir, name));
    manifest.kind = 'ppt';
  } else if (ext === '.doc' || ext === '.docx') {
    const pdfPath = await runPowerShell('word-export.ps1', [filePath, dir]);
    manifest = await renderPdfToPngs(pdfPath, dir, MAX_PAGE_W, MAX_PAGE_H);
    manifest.kind = 'word';
  } else if (ext === '.pdf') {
    manifest = await renderPdfToPngs(filePath, dir, MAX_PAGE_W, MAX_PAGE_H);
    manifest.kind = 'pdf';
  } else {
    throw new Error('不支持的文件格式：' + ext);
  }

  manifest.title = path.basename(filePath, ext);
  manifest.source = filePath;
  manifest.dir = dir;
  return manifest;
}

function sendWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('window-state', {
    maximized: mainWindow.isMaximized(),
    fullscreen: mainWindow.isFullScreen(),
    alwaysOnTop: mainWindow.isAlwaysOnTop(),
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    transparent: true,
    hasShadow: true,
    show: false,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    sendWindowState();
  });
  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);
  mainWindow.on('enter-full-screen', sendWindowState);
  mainWindow.on('leave-full-screen', sendWindowState);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });
  createWindow();
});

app.on('window-all-closed', () => {
  cleanTempDirs();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  cleanTempDirs();
  terminateWorker().catch(() => {});
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

ipcMain.handle('choose-document', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '打开课件或文档',
    filters: [
      { name: '课件与文档', extensions: ['ppt', 'pptx', 'doc', 'docx', 'pdf'] },
      { name: 'PPT 演示文稿', extensions: ['ppt', 'pptx'] },
      { name: 'Word 文档', extensions: ['doc', 'docx'] },
      { name: 'PDF 文档', extensions: ['pdf'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('choose-image', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '上传题目图片',
    filters: [
      { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('ocr-image', async (_event, filePath) => {
  return recognizeImage(filePath);
});

ipcMain.handle('open-document-path', async (_event, filePath) => {
  return convertDocument(filePath);
});

ipcMain.handle('read-image', async (_event, filePath) => {
  const buffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
  return `data:${mime};base64,${buffer.toString('base64')}`;
});

ipcMain.handle('save-board', async (_event, payload, defaultName) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '保存白板',
    defaultPath: defaultName || 'RungeAI白板.wbjson',
    filters: [
      { name: '白板文件', extensions: ['wbjson'] },
      { name: 'JSON 文件', extensions: ['json'] },
    ],
  });
  if (result.canceled || !result.filePath) return null;
  fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf8');
  return result.filePath;
});

ipcMain.handle('open-board', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '打开白板文件',
    filters: [
      { name: '白板文件', extensions: ['wbjson', 'json'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const text = fs.readFileSync(result.filePaths[0], 'utf8');
  return JSON.parse(text);
});

ipcMain.handle('export-files', async (_event, options) => {
  const target = await chooseExportTarget(options);
  if (!target) return null;
  return exportFiles({ ...options, target });
});

ipcMain.handle('export-png', async (_event, dataUrl) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '导出为图片',
    defaultPath: '白板.png',
    filters: [{ name: 'PNG 图片', extensions: ['png'] }],
  });
  if (result.canceled || !result.filePath) return null;
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'));
  return result.filePath;
});

ipcMain.handle('win-get-bounds', () => {
  if (!mainWindow) return { width: 1480, height: 940 };
  const b = mainWindow.getBounds();
  return { width: b.width, height: b.height };
});

ipcMain.on('win-minimize', () => mainWindow?.minimize());
ipcMain.on('win-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('win-close', () => mainWindow?.close());
ipcMain.on('win-always-on-top', (_event, flag) => {
  mainWindow?.setAlwaysOnTop(Boolean(flag), 'screen-saver');
  sendWindowState();
});
ipcMain.on('win-fullscreen', (_event, flag) => {
  mainWindow?.setFullScreen(Boolean(flag));
  sendWindowState();
});
ipcMain.on('win-resize', (_event, width, height) => {
  if (!mainWindow || mainWindow.isMaximized() || mainWindow.isFullScreen()) return;
  const b = mainWindow.getBounds();
  mainWindow.setBounds({
    x: b.x,
    y: b.y,
    width: Math.max(960, Math.round(width)),
    height: Math.max(620, Math.round(height)),
  });
});
