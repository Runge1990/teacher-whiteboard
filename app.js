(() => {
  'use strict';

  const CANVAS_SIZES = {
    a4p: { w: 1240, h: 1754, label: 'A4 竖版' },
    a4l: { w: 1754, h: 1240, label: 'A4 横版' },
    wide: { w: 1600, h: 900, label: '宽屏 16:9' },
  };
  let CANVAS_W = CANVAS_SIZES.a4p.w;
  let CANVAS_H = CANVAS_SIZES.a4p.h;
  const $ = (id) => document.getElementById(id);

  const THEMES = {
    white: { name: '白板', bg: '#ffffff', grid: 'rgba(0,0,0,0.07)', ink: '#1d1d1f' },
    black: { name: '黑板', bg: '#1e2421', grid: 'rgba(255,255,255,0.07)', ink: '#f5f5f7' },
    teal: { name: '蓝绿板', bg: '#0c3b39', grid: 'rgba(255,255,255,0.08)', ink: '#ecfff9' },
    cream: { name: '米黄板', bg: '#f6f0dc', grid: 'rgba(120,100,60,0.14)', ink: '#3a3226' },
    gray: { name: '灰板', bg: '#d8dce2', grid: 'rgba(0,0,0,0.08)', ink: '#1d1d1f' },
  };

  const COLORS = ['#1d1d1f', '#ff3b30', '#0a84ff', '#30d158', '#ff9f0a', '#bf5af2', '#ffffff', '#ffd60a'];

  const els = {
    app: $('app'),
    titlebar: $('titlebar'),
    toolbar: $('toolbar'),
    sidebar: $('sidebar'),
    sidebarTitle: $('sidebarTitle'),
    thumbList: $('thumbList'),
    canvasArea: $('canvasArea'),
    canvasWrap: $('canvasWrap'),
    canvasHint: $('canvasHint'),
    bg: $('bgCanvas'),
    ink: $('inkCanvas'),
    laser: $('laserDot'),
    textInput: $('textInput'),
    textStyleBar: $('textStyleBar'),
    textFont: $('textFont'),
    textSize: $('textSize'),
    toast: $('toast'),
    pageIndicator: $('pageIndicator'),
    immersiveBar: $('immersiveBar'),
    cameraWindow: $('cameraWindow'),
    cameraBar: $('cameraBar'),
    camVideo: $('camVideo'),
    camDevice: $('camDevice'),
    camSettings: $('camSettings'),
    camSettingsPanel: $('camSettingsPanel'),
    camSettingsClose: $('camSettingsClose'),
    camShapeRow: $('camShapeRow'),
    camSize: $('camSize'),
    camSizeValue: $('camSizeValue'),
    camMirror: $('camMirror'),
    camMirrorState: $('camMirrorState'),
    camDeviceHint: $('camDeviceHint'),
    camClose: $('camClose'),
    camResize: $('camResize'),
  };

  const bgCtx = els.bg.getContext('2d');
  const inkCtx = els.ink.getContext('2d');
  const measureCtx = document.createElement('canvas').getContext('2d');

  const newPage = (theme = 'white') => ({ theme, grid: false, backgroundImage: null, elements: [] });

  const state = {
    mode: 'board',
    canvasSize: 'a4p',
    board: { pages: [newPage()], current: 0 },
    doc: null,
    tool: 'pen',
    color: THEMES.white.ink,
    size: 5,
    immersive: false,
    alwaysOnTop: false,
    fullscreen: false,
    selectedImage: null,
    cameraOn: false,
    cameraShape: 'square',
    cameraSize: 240,
    cameraDeviceId: '',
    cameraMirrored: false,
    cameraSettingsOpen: false,
    textFont: '"Microsoft YaHei", sans-serif',
    textFontSize: 40,
    darkMode: false,
  };

  const histories = {};
  let drawing = null;
  let docImageEls = [];
  let toastTimer = null;
  let laserTimer = null;
  let resizeStart = null;
  const imageCache = new Map();
  let cameraStream = null;
  let camDrag = null;
  let camResizeDrag = null;
  let curvePoints = [];
  let curveCursor = null;
  let pendingOcr = null;

  /* ---------- 基础工具 ---------- */

  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function contextKey() {
    return state.mode === 'board' ? `b:${state.board.current}` : `d:${state.doc ? state.doc.current : 0}`;
  }

  function currentPage() {
    return state.mode === 'board' ? state.board.pages[state.board.current] : null;
  }

  function currentElements() {
    if (state.mode === 'board') return currentPage().elements;
    if (!state.doc) return [];
    const key = String(state.doc.current);
    if (!state.doc.annotations[key]) state.doc.annotations[key] = [];
    return state.doc.annotations[key];
  }

  function capture() {
    if (state.mode === 'board') {
      const page = currentPage();
      return { elements: clone(page.elements), theme: page.theme, grid: page.grid, backgroundImage: clone(page.backgroundImage || null) };
    }
    return { elements: clone(currentElements()) };
  }

  function restore(snapshot) {
    if (state.mode === 'board') {
      const page = currentPage();
      page.elements = clone(snapshot.elements || []);
      page.theme = snapshot.theme || page.theme;
      page.grid = Boolean(snapshot.grid);
      page.backgroundImage = clone(snapshot.backgroundImage || null);
    } else if (state.doc) {
      state.doc.annotations[String(state.doc.current)] = clone(snapshot.elements || []);
    }
    drawAll();
    updateUI();
  }

  function pushHistory() {
    const key = contextKey();
    if (!histories[key]) histories[key] = { undo: [], redo: [] };
    histories[key].undo.push(JSON.stringify(capture()));
    if (histories[key].undo.length > 60) histories[key].undo.shift();
    histories[key].redo.length = 0;
  }

  function undo() {
    const h = histories[contextKey()];
    if (!h || !h.undo.length) {
      toast('没有可撤销的操作');
      return;
    }
    h.redo.push(JSON.stringify(capture()));
    restore(JSON.parse(h.undo.pop()));
  }

  function redo() {
    const h = histories[contextKey()];
    if (!h || !h.redo.length) {
      toast('没有可重做的操作');
      return;
    }
    h.undo.push(JSON.stringify(capture()));
    restore(JSON.parse(h.redo.pop()));
  }

  function clearHistory() {
    Object.keys(histories).forEach((key) => delete histories[key]);
  }

  function scaleElementList(list, scale, offsetX, offsetY) {
    list.forEach((element) => {
      if (element.type === 'image') {
        element.x = element.x * scale + offsetX;
        element.y = element.y * scale + offsetY;
        element.w *= scale;
        element.h *= scale;
      } else if (element.type === 'text') {
        element.x = element.x * scale + offsetX;
        element.y = element.y * scale + offsetY;
        element.size *= scale;
      } else if (element.points) {
        element.points = element.points.map((point) => ({
          x: point.x * scale + offsetX,
          y: point.y * scale + offsetY,
        }));
        element.width *= scale;
      }
    });
  }

  function applyCanvasSizeRaw(key) {
    const size = CANVAS_SIZES[key] || CANVAS_SIZES.a4p;
    CANVAS_W = size.w;
    CANVAS_H = size.h;
    els.bg.width = CANVAS_W;
    els.bg.height = CANVAS_H;
    els.ink.width = CANVAS_W;
    els.ink.height = CANVAS_H;
    state.canvasSize = CANVAS_SIZES[key] ? key : 'a4p';
  }

  function applyDocumentCanvasSize(w, h) {
    if (!w || !h) return;
    CANVAS_W = Math.round(w);
    CANVAS_H = Math.round(h);
    els.bg.width = CANVAS_W;
    els.bg.height = CANVAS_H;
    els.ink.width = CANVAS_W;
    els.ink.height = CANVAS_H;
  }

  function syncCanvasToMode() {
    if (state.mode === 'doc' && state.doc && state.doc.width && state.doc.height) {
      applyDocumentCanvasSize(state.doc.width, state.doc.height);
    } else {
      applyCanvasSizeRaw(state.canvasSize);
    }
    fitCanvas();
  }

  function setCanvasSize(key) {
    const size = CANVAS_SIZES[key];
    if (!size) return;
    if (state.mode === 'doc') {
      toast('文档模式按页面原尺寸显示，切到白板可调整画布');
      return;
    }
    if (state.canvasSize === key && CANVAS_W === size.w && CANVAS_H === size.h) {
      updateUI();
      return;
    }
    const oldW = CANVAS_W;
    const oldH = CANVAS_H;
    const scale = Math.min(size.w / oldW, size.h / oldH);
    const offsetX = (size.w - oldW * scale) / 2;
    const offsetY = (size.h - oldH * scale) / 2;
    CANVAS_W = size.w;
    CANVAS_H = size.h;
    els.bg.width = CANVAS_W;
    els.bg.height = CANVAS_H;
    els.ink.width = CANVAS_W;
    els.ink.height = CANVAS_H;
    state.board.pages.forEach((page) => {
      scaleElementList(page.elements, scale, offsetX, offsetY);
      if (page.backgroundImage) {
        page.backgroundImage.x = page.backgroundImage.x * scale + offsetX;
        page.backgroundImage.y = page.backgroundImage.y * scale + offsetY;
        page.backgroundImage.w *= scale;
        page.backgroundImage.h *= scale;
      }
    });
    if (state.doc) {
      Object.values(state.doc.annotations || {}).forEach((list) => scaleElementList(list, scale, offsetX, offsetY));
    }
    state.canvasSize = key;
    state.selectedImage = null;
    clearHistory();
    drawAll();
    updateUI();
    renderThumbnails();
    fitCanvas();
    toast(`画布已切换为 ${size.label}`);
  }

  /* ---------- 画布渲染 ---------- */

  function fitCanvas() {
    const rect = els.canvasArea.getBoundingClientRect();
    const pad = 24;
    const availableW = Math.max(320, rect.width - pad * 2);
    const availableH = Math.max(200, rect.height - pad * 2);
    const scale = Math.min(availableW / CANVAS_W, availableH / CANVAS_H);
    els.canvasWrap.style.width = `${Math.floor(CANVAS_W * scale)}px`;
    els.canvasWrap.style.height = `${Math.floor(CANVAS_H * scale)}px`;
    drawAll();
  }

  function pointerToCanvas(event) {
    const rect = els.ink.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * CANVAS_W,
      y: ((event.clientY - rect.top) / rect.height) * CANVAS_H,
    };
  }

  function drawGrid(ctx, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    for (let x = 40; x < CANVAS_W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_H);
      ctx.stroke();
    }
    for (let y = 40; y < CANVAS_H; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CANVAS_W, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function getImage(src) {
    if (imageCache.has(src)) return imageCache.get(src);
    const image = new Image();
    image.onload = () => drawAll();
    image.src = src;
    imageCache.set(src, image);
    return image;
  }

  function drawBackground() {
    bgCtx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    if (state.mode === 'doc' && state.doc) {
      bgCtx.fillStyle = '#ffffff';
      bgCtx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      const image = docImageEls[state.doc.current];
      if (image && image.complete) {
        const scale = Math.min(CANVAS_W / image.width, CANVAS_H / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        bgCtx.drawImage(image, (CANVAS_W - w) / 2, (CANVAS_H - h) / 2, w, h);
      }
      return;
    }
    const page = currentPage();
    const theme = THEMES[page.theme] || THEMES.white;
    bgCtx.fillStyle = theme.bg;
    bgCtx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    if (page.backgroundImage && page.backgroundImage.src) {
      const image = getImage(page.backgroundImage.src);
      if (image.complete && image.naturalWidth) {
        bgCtx.globalAlpha = 0.92;
        bgCtx.drawImage(image, page.backgroundImage.x, page.backgroundImage.y, page.backgroundImage.w, page.backgroundImage.h);
        bgCtx.globalAlpha = 1;
      }
    }
    if (page.grid) drawGrid(bgCtx, theme.grid);
  }

  function drawArrowHead(ctx, points, color, width) {
    if (points.length < 2) return;
    const end = points[points.length - 1];
    const prev = points[points.length - 2];
    const angle = Math.atan2(end.y - prev.y, end.x - prev.x);
    const length = Math.max(12, width * 2.4);
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - length * Math.cos(angle - Math.PI / 7), end.y - length * Math.sin(angle - Math.PI / 7));
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - length * Math.cos(angle + Math.PI / 7), end.y - length * Math.sin(angle + Math.PI / 7));
    ctx.stroke();
  }

  function drawElement(ctx, element) {
    if (!element) return;
    ctx.save();
    ctx.globalAlpha = element.tool === 'marker' ? 0.36 : 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = element.width;
    ctx.strokeStyle = element.color;
    ctx.fillStyle = element.color;

    if (element.type === 'text') {
      ctx.font = `600 ${element.size}px ${element.font || '"Microsoft YaHei", sans-serif'}`;
      ctx.textBaseline = 'top';
      const lines = String(element.text).split('\n');
      lines.forEach((line, index) => {
        ctx.fillText(line, element.x, element.y + index * element.size * 1.35);
      });
      ctx.restore();
      return;
    }

    if (element.type === 'curve') {
      const points = element.points || [];
      if (points.length === 1) {
        ctx.beginPath();
        ctx.arc(points[0].x, points[0].y, Math.max(1, element.width / 2), 0, Math.PI * 2);
        ctx.fill();
      } else if (points.length === 2) {
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        ctx.lineTo(points[1].x, points[1].y);
        ctx.stroke();
      } else if (points.length > 2) {
        // Catmull-Rom 转三次贝塞尔：曲线经过每个采样点，手绘抛物线自然平滑
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 0; i < points.length - 1; i += 1) {
          const p0 = points[i - 1] || points[i];
          const p1 = points[i];
          const p2 = points[i + 1];
          const p3 = points[i + 2] || p2;
          ctx.bezierCurveTo(
            p1.x + (p2.x - p0.x) / 6,
            p1.y + (p2.y - p0.y) / 6,
            p2.x - (p3.x - p1.x) / 6,
            p2.y - (p3.y - p1.y) / 6,
            p2.x, p2.y
          );
        }
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (element.type === 'image') {
      const image = getImage(element.src);
      if (image.complete && image.naturalWidth) {
        ctx.drawImage(image, element.x, element.y, element.w, element.h);
      } else {
        ctx.strokeStyle = '#9ca3af';
        ctx.setLineDash([6, 6]);
        ctx.strokeRect(element.x, element.y, element.w, element.h);
        ctx.setLineDash([]);
      }
      ctx.restore();
      return;
    }

    const points = element.points || [];
    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x, points[0].y, Math.max(1, element.width / 2), 0, Math.PI * 2);
      ctx.fill();
    } else if (points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
      ctx.stroke();
      if (element.type === 'arrow') drawArrowHead(ctx, points, element.color, element.width);
    }
    ctx.restore();
  }

  function drawInk() {
    inkCtx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    currentElements().forEach((element) => drawElement(inkCtx, element));
    if (state.selectedImage !== null) {
      const selected = currentElements()[state.selectedImage];
      const box = selected ? elementBox(selected) : null;
      if (box) {
        inkCtx.save();
        inkCtx.strokeStyle = '#7a4df0';
        inkCtx.lineWidth = 3;
        inkCtx.setLineDash([8, 5]);
        inkCtx.strokeRect(box.x, box.y, box.w, box.h);
        inkCtx.setLineDash([]);
        inkCtx.restore();
      }
    }
    if (state.tool === 'curve' && curvePoints.length) {
      const previewPoints = curveCursor ? [...curvePoints, curveCursor] : curvePoints;
      drawElement(inkCtx, {
        type: 'curve', tool: 'curve', color: state.color, width: state.size, points: previewPoints,
      });
    }
    if (drawing && drawing.tool === 'curve' && drawing.points.length) {
      drawElement(inkCtx, {
        type: 'curve', tool: 'curve', color: state.color, width: state.size, points: drawing.points,
      });
    }
    if (drawing && drawing.preview) drawElement(inkCtx, drawing.preview);
  }

  function drawAll() {
    drawBackground();
    drawInk();
  }

  /* ---------- 图形与命中检测 ---------- */

  function effectiveWidth(tool) {
    return tool === 'marker' ? state.size * 3 : state.size;
  }

  function makePreview(point) {
    const common = {
      tool: state.tool,
      color: state.color,
      width: effectiveWidth(state.tool),
    };
    if (state.tool === 'pen' || state.tool === 'marker') {
      return { ...common, type: 'path', points: [point, point] };
    }
    if (state.tool === 'rect' || state.tool === 'ellipse' || state.tool === 'line' || state.tool === 'arrow') {
      return { ...common, type: state.tool, points: [point, point] };
    }
    return null;
  }

  function shapePoints(tool, start, end) {
    if (tool === 'line' || tool === 'arrow') return [start, end];
    if (tool === 'rect') {
      return [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }, start];
    }
    if (tool === 'ellipse') {
      const cx = (start.x + end.x) / 2;
      const cy = (start.y + end.y) / 2;
      const rx = Math.abs(end.x - start.x) / 2;
      const ry = Math.abs(end.y - start.y) / 2;
      const points = [];
      for (let i = 0; i <= 48; i += 1) {
        const angle = (i / 48) * Math.PI * 2;
        points.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
      }
      return points;
    }
    return [start, end];
  }

  function distanceToSegment(point, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq === 0) return Math.hypot(point.x - a.x, point.y - a.y);
    let t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
  }

  function elementBox(element) {
    if (element.type === 'image') {
      return { x: element.x, y: element.y, w: element.w, h: element.h };
    }
    if (element.type === 'text') {
      const lines = String(element.text || '').split('\n');
      const font = element.font || '"Microsoft YaHei", sans-serif';
      measureCtx.font = `600 ${element.size}px ${font}`;
      const width = Math.max(element.size, ...lines.map((line) => measureCtx.measureText(line).width));
      return {
        x: element.x,
        y: element.y,
        w: width,
        h: Math.max(element.size, lines.length * element.size * 1.35),
      };
    }
    return null;
  }

  function hitElement(element, point, radius) {
    const box = elementBox(element);
    if (box) {
      return (
        point.x >= box.x - radius &&
        point.x <= box.x + box.w + radius &&
        point.y >= box.y - radius &&
        point.y <= box.y + box.h + radius
      );
    }
    const points = element.points || [];
    if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y) < radius;
    for (let i = 1; i < points.length; i += 1) {
      if (distanceToSegment(point, points[i - 1], points[i]) < radius + element.width / 2) return true;
    }
    return false;
  }

  /* ---------- 交互绘制 ---------- */

  function showLaser(point) {
    const wrapRect = els.canvasWrap.getBoundingClientRect();
    const inkRect = els.ink.getBoundingClientRect();
    els.laser.style.left = `${inkRect.left - wrapRect.left + (point.x / CANVAS_W) * inkRect.width}px`;
    els.laser.style.top = `${inkRect.top - wrapRect.top + (point.y / CANVAS_H) * inkRect.height}px`;
    els.laser.classList.add('show');
    clearTimeout(laserTimer);
    laserTimer = setTimeout(() => els.laser.classList.remove('show'), 1400);
  }

  function openTextInput(point) {
    const rect = els.ink.getBoundingClientRect();
    const input = els.textInput;
    input.style.left = `${((point.x / CANVAS_W) * rect.width)}px`;
    input.style.top = `${((point.y / CANVAS_H) * rect.height)}px`;
    input.style.color = state.color;
    input.style.width = `${Math.max(180, rect.width * 0.36)}px`;
    input.style.display = 'block';
    applyTextStyle();
    input.value = '';
    input.dataset.x = point.x;
    input.dataset.y = point.y;
    els.textFont.value = state.textFont;
    els.textSize.value = String(state.textFontSize);
    els.textStyleBar.style.left = `${Math.max(0, Math.min(parseFloat(input.style.left), els.canvasWrap.clientWidth - 250))}px`;
    els.textStyleBar.style.top = `${Math.max(0, parseFloat(input.style.top) - 34)}px`;
    els.textStyleBar.classList.add('show');
    requestAnimationFrame(() => input.focus());
  }

  function commitText() {
    const input = els.textInput;
    if (input.style.display === 'none') return;
    const value = input.value.trim();
    if (value) {
      pushHistory();
      currentElements().push({
        type: 'text',
        tool: 'text',
        text: value,
        x: Number(input.dataset.x),
        y: Number(input.dataset.y),
        size: state.textFontSize,
        font: state.textFont,
        color: state.color,
      });
      drawInk();
      renderThumbnails();
    }
    inputHidden();
  }

  function finishCurve() {
    if (curvePoints.length >= 2) {
      pushHistory();
      currentElements().push({
        type: 'curve',
        tool: 'curve',
        color: state.color,
        width: state.size,
        points: clone(curvePoints),
      });
      drawInk();
      renderThumbnails();
    }
    curvePoints = [];
    curveCursor = null;
    drawInk();
  }

  function cancelCurve() {
    curvePoints = [];
    curveCursor = null;
    drawInk();
  }

  function deleteSelected() {
    if (state.selectedImage === null) return;
    const elements = currentElements();
    if (!elements[state.selectedImage]) {
      state.selectedImage = null;
      updateUI();
      return;
    }
    pushHistory();
    elements.splice(state.selectedImage, 1);
    state.selectedImage = null;
    drawInk();
    renderThumbnails();
    updateUI();
    toast('已删除选中的素材，可用 Ctrl+Z 撤销');
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    if (els.textInput.style.display === 'block') {
      commitText();
      return;
    }
    const point = pointerToCanvas(event);

    if (state.tool === 'laser') {
      showLaser(point);
      drawing = { tool: 'laser' };
      return;
    }
    if (state.tool === 'text') {
      openTextInput(point);
      return;
    }

    if (state.tool === 'curve') {
      if (event.detail >= 2 && curvePoints.length) {
        finishCurve();
        return;
      }
      if (curvePoints.length) {
        // 逐点加点模式：继续落点
        curvePoints.push(point);
        curveCursor = point;
        drawInk();
        return;
      }
      // 按住拖动直接手绘平滑曲线；短点击则进入逐点加点模式
      els.ink.setPointerCapture(event.pointerId);
      drawing = { tool: 'curve', points: [point], moved: false };
      drawInk();
      return;
    }

    els.ink.setPointerCapture(event.pointerId);

    if (state.tool === 'select') {
      const elements = currentElements();
      let found = -1;
      for (let i = elements.length - 1; i >= 0; i -= 1) {
        const element = elements[i];
        if ((element.type === 'image' || element.type === 'text') && hitElement(element, point, 4)) {
          found = i;
          break;
        }
      }
      if (found < 0) {
        state.selectedImage = null;
        drawing = null;
        drawInk();
        updateUI();
        return;
      }
      const element = elements[found];
      const box = elementBox(element);
      const nearHandle = element.type === 'image' &&
        Math.abs(point.x - (box.x + box.w)) < 28 &&
        Math.abs(point.y - (box.y + box.h)) < 28;
      pushHistory();
      state.selectedImage = found;
      drawing = {
        tool: 'select',
        index: found,
        mode: nearHandle ? 'resize' : 'move',
        start: point,
        original: { x: element.x, y: element.y, w: box.w, h: box.h },
      };
      drawInk();
      updateUI();
      return;
    }

    pushHistory();
    if (state.tool === 'eraser') {
      drawing = { tool: 'eraser' };
      eraseAt(point);
      drawInk();
      return;
    }

    drawing = { tool: state.tool, start: point, end: point, preview: makePreview(point) };
    if (!drawing.preview) {
      drawing = null;
      return;
    }
    drawInk();
  }

  function eraseAt(point) {
    const elements = currentElements();
    const radius = Math.max(8, state.size * 1.8);
    const kept = elements.filter((element) => !hitElement(element, point, radius));
    if (kept.length !== elements.length) {
      if (state.mode === 'board') currentPage().elements = kept;
      else state.doc.annotations[String(state.doc.current)] = kept;
    }
  }

  function onPointerMove(event) {
    const point = pointerToCanvas(event);
    if (!drawing) {
      if (state.tool === 'laser' && event.buttons === 0) showLaser(point);
      if (state.tool === 'curve' && curvePoints.length) {
        curveCursor = point;
        drawInk();
      }
      return;
    }
    if (drawing.tool === 'laser') {
      showLaser(point);
      return;
    }
    if (drawing.tool === 'curve') {
      const points = drawing.points;
      const last = points[points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) >= 3) {
        points.push(point);
        drawing.moved = true;
        drawInk();
      }
      return;
    }
    if (drawing.tool === 'eraser') {
      eraseAt(point);
      drawInk();
      return;
    }
    if (drawing.tool === 'select') {
      const element = currentElements()[drawing.index];
      if (!element) return;
      if (drawing.mode === 'move') {
        element.x = drawing.original.x + (point.x - drawing.start.x);
        element.y = drawing.original.y + (point.y - drawing.start.y);
      } else {
        const newWidth = Math.max(60, drawing.original.w + (point.x - drawing.start.x));
        const ratio = newWidth / drawing.original.w;
        element.w = newWidth;
        element.h = drawing.original.h * ratio;
      }
      drawInk();
      return;
    }
    drawing.end = point;
    if (state.tool === 'pen' || state.tool === 'marker') {
      drawing.preview.points.push(point);
    } else {
      drawing.preview.points = shapePoints(drawing.tool, drawing.start, point);
    }
    drawInk();
  }

  function onPointerUp(event) {
    if (!drawing) return;
    try {
      els.ink.releasePointerCapture(event.pointerId);
    } catch (_) {
      /* 指针捕获可能已释放 */
    }
    if (drawing.tool === 'eraser') {
      drawing = null;
      renderThumbnails();
      return;
    }
    if (drawing.tool === 'laser') {
      drawing = null;
      return;
    }
    if (drawing.tool === 'curve') {
      const points = drawing.points;
      drawing = null;
      if (points.length >= 2) {
        pushHistory();
        currentElements().push({
          type: 'curve', tool: 'curve', color: state.color, width: state.size, points: clone(points),
        });
      } else {
        // 单击未拖动：保留逐点加点模式，双击或回车结束
        curvePoints = [points[0]];
        curveCursor = points[0];
      }
      drawInk();
      renderThumbnails();
      return;
    }
    if (drawing.tool === 'select') {
      drawing = null;
      renderThumbnails();
      return;
    }
    if (drawing.preview) {
      currentElements().push(drawing.preview);
    }
    drawing = null;
    drawInk();
    renderThumbnails();
  }

  /* ---------- 缩略图与界面状态 ---------- */

  function thumbnailSize() {
    // 以侧栏实际可用宽度为基准，缩略图 1:1 显示、不被放大模糊，整页按比例完整可见
    const listWidth = els.thumbList.clientWidth || 190;
    const maxW = Math.max(150, Math.min(260, Math.round(listWidth - 18)));
    const scale = Math.min(maxW / CANVAS_W, 260 / CANVAS_H);
    return {
      w: Math.max(60, Math.round(CANVAS_W * scale)),
      h: Math.max(60, Math.round(CANVAS_H * scale)),
      scale,
    };
  }

  function renderThumbnailCanvas(elements, backgroundImage, themeName) {
    const size = thumbnailSize();
    const canvas = document.createElement('canvas');
    canvas.width = size.w;
    canvas.height = size.h;
    const context = canvas.getContext('2d');
    const theme = THEMES[themeName] || THEMES.white;
    context.fillStyle = theme.bg;
    context.fillRect(0, 0, size.w, size.h);
    context.save();
    context.scale(size.scale, size.scale);
    if (backgroundImage && backgroundImage.src) {
      const image = getImage(backgroundImage.src);
      if (image.complete && image.naturalWidth) {
        context.drawImage(image, backgroundImage.x, backgroundImage.y, backgroundImage.w, backgroundImage.h);
      }
    }
    elements.forEach((element) => drawElement(context, element));
    context.restore();
    return canvas;
  }

  function renderThumbnails() {
    els.thumbList.innerHTML = '';
    if (state.mode === 'board') {
      state.board.pages.forEach((page, index) => {
        const button = document.createElement('button');
        button.className = 'thumb' + (index === state.board.current ? ' active' : '');
        const canvas = renderThumbnailCanvas(page.elements, page.backgroundImage, page.theme);
        const number = document.createElement('span');
        number.className = 'thumb-number';
        number.textContent = index + 1;
        button.append(canvas, number);
        button.addEventListener('click', () => {
          state.board.current = index;
          state.selectedImage = null;
          clearHistory();
          drawAll();
          updateUI();
          renderThumbnails();
        });
        els.thumbList.appendChild(button);
      });
      return;
    }
    if (!state.doc) return;
    const size = thumbnailSize();
    state.doc.images.forEach((src, index) => {
      const button = document.createElement('button');
      button.className = 'thumb' + (index === state.doc.current ? ' active' : '');
      const canvas = document.createElement('canvas');
      canvas.width = size.w;
      canvas.height = size.h;
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size.w, size.h);
      const image = getImage(src);
      if (image.complete && image.naturalWidth) {
        const imageScale = Math.min(size.w / image.naturalWidth, size.h / image.naturalHeight);
        const w = image.naturalWidth * imageScale;
        const h = image.naturalHeight * imageScale;
        context.drawImage(image, (size.w - w) / 2, (size.h - h) / 2, w, h);
      }
      const annotations = state.doc.annotations[String(index)] || [];
      context.save();
      context.scale(size.scale, size.scale);
      annotations.forEach((element) => drawElement(context, element));
      context.restore();
      const number = document.createElement('span');
      number.className = 'thumb-number';
      number.textContent = index + 1;
      button.append(canvas, number);
      button.addEventListener('click', () => {
        state.doc.current = index;
        clearHistory();
        drawAll();
        updateUI();
        renderThumbnails();
      });
      els.thumbList.appendChild(button);
    });
  }

  function updateUI() {
    document.querySelectorAll('[data-tool]').forEach((button) => {
      button.classList.toggle('active', button.dataset.tool === state.tool);
    });
    document.querySelectorAll('#modeTabs button').forEach((button) => {
      button.classList.toggle('active', button.dataset.mode === state.mode);
    });
    document.querySelectorAll('#sizeRow button').forEach((button) => {
      button.classList.toggle('active', Number(button.dataset.size) === state.size);
    });
    document.querySelectorAll('#colorRow .color-sw').forEach((button) => {
      button.classList.toggle('active', button.dataset.color === state.color);
    });
    document.querySelectorAll('#themeRow button').forEach((button) => {
      const active = state.mode === 'board' && currentPage().theme === button.dataset.theme;
      button.classList.toggle('active', active);
    });
    document.querySelectorAll('#canvasSizeRow button').forEach((button) => {
      button.classList.toggle('active', button.dataset.size === state.canvasSize);
    });
    $('btnCamera').classList.toggle('on', state.cameraOn);
    syncCameraSettingsUI();
    $('btnDeleteSelected').disabled = state.selectedImage === null;
    const page = state.mode === 'board' ? currentPage() : null;
    $('btnGrid').classList.toggle('on', Boolean(page && page.grid));
    $('btnSetBg').classList.toggle('on', Boolean(page && page.backgroundImage));

    const total = state.mode === 'board'
      ? state.board.pages.length
      : state.doc ? state.doc.images.length : 0;
    const current = state.mode === 'board'
      ? state.board.current + 1
      : state.doc ? state.doc.current + 1 : 1;
    els.pageIndicator.textContent = `${current} / ${Math.max(1, total)}`;
    els.sidebarTitle.textContent = state.mode === 'board' ? '页面' : '文档页';

    document.body.classList.toggle('doc-mode', state.mode === 'doc');
    els.app.classList.toggle('immersive', state.immersive);
    $('btnTop').classList.toggle('on', state.alwaysOnTop);
    $('btnFull').classList.toggle('on', state.fullscreen);

    els.ink.classList.toggle('eraser-cursor', state.tool === 'eraser');
    els.ink.classList.toggle('laser-cursor', state.tool === 'laser');

    const hint = state.mode === 'doc' && state.doc
      ? `${state.doc.title} · 可在页面上直接书写标注`
      : '选择工具，开始书写';
    els.canvasHint.textContent = hint;
  }

  function setTool(tool) {
    state.tool = tool;
    drawInk();
    updateUI();
  }

  function setColor(color) {
    state.color = color;
    updateUI();
  }

  function setTheme(themeName) {
    if (state.mode !== 'board') {
      toast('文档模式下背景由原文决定');
      return;
    }
    const previous = THEMES[currentPage().theme];
    if (state.color === previous.ink) state.color = THEMES[themeName].ink;
    currentPage().theme = themeName;
    drawAll();
    renderThumbnails();
    updateUI();
  }

  function goPage(delta) {
    if (state.mode === 'board') {
      const next = state.board.current + delta;
      if (next < 0 || next >= state.board.pages.length) return;
      state.board.current = next;
    } else {
      if (!state.doc) return;
      const next = state.doc.current + delta;
      if (next < 0 || next >= state.doc.images.length) return;
      state.doc.current = next;
    }
    clearHistory();
    drawAll();
    updateUI();
    renderThumbnails();
  }

  /* ---------- 文档打开 ---------- */

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
  }

  function wrapText(text, fontSize, maxWidth) {
    const context = document.createElement('canvas').getContext('2d');
    context.font = `600 ${fontSize}px "Microsoft YaHei", sans-serif`;
    const result = [];
    String(text).split('\n').forEach((paragraph) => {
      let line = '';
      for (const char of paragraph) {
        if (context.measureText(line + char).width > maxWidth && line) {
          result.push(line);
          line = char;
        } else {
          line += char;
        }
      }
      result.push(line);
    });
    return result.join('\n');
  }

  function cleanOcrText(text) {
    let result = String(text || '')
      .replace(/\r/g, '')
      .replace(/(?<=[\u4e00-\u9fa5])[ \t]+(?=[\u4e00-\u9fa5])/g, '')
      .replace(/(^|[^A-Za-z0-9])4(?=[A-Za-z])/g, '$1A')
      .replace(/万(?=是)/g, 'D')
      .replace(/荆(?=是)/g, 'F')
      .replace(/[ \t]*\n[ \t]*/g, '\n');
    return result.trim();
  }

  function makeFigureCanvas(image, words) {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth || image.width;
    canvas.height = image.naturalHeight || image.height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffffff';
    (words || []).forEach((word) => {
      const padding = 8;
      const x0 = Math.max(0, word.x0 - padding);
      const y0 = Math.max(0, word.y0 - padding);
      const x1 = Math.min(canvas.width, word.x1 + padding);
      const y1 = Math.min(canvas.height, word.y1 + padding);
      context.fillRect(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
    });
    return canvas;
  }

  async function addImageFromFile(filePath) {
    try {
      const src = await window.wb.readImage(filePath);
      const image = await loadImage(src);
      const maxW = CANVAS_W * 0.78;
      const maxH = CANVAS_H * 0.6;
      const scale = Math.min(maxW / image.naturalWidth, maxH / image.naturalHeight, 1);
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      pushHistory();
      currentElements().push({
        type: 'image',
        tool: 'image',
        src,
        x: (CANVAS_W - width) / 2,
        y: Math.max(20, (CANVAS_H - height) / 3),
        w: width,
        h: height,
        naturalW: image.naturalWidth,
        naturalH: image.naturalHeight,
      });
      state.tool = 'select';
      state.selectedImage = currentElements().length - 1;
      drawInk();
      updateUI();
      renderThumbnails();
      toast('图片已上传，用「选择」工具可拖动或缩放');
    } catch (error) {
      toast('图片打开失败：' + (error.message || error));
    }
  }

  function closeOcrModal() {
    $('ocrModal').classList.remove('show');
    pendingOcr = null;
  }

  function insertOcrResult(editedText) {
    if (!pendingOcr) return;
    const text = cleanOcrText(editedText || '');
    const fontSize = Math.max(24, Math.round(Math.min(CANVAS_W, CANVAS_H) * 0.026));
    const stem = '【题干】\n' + wrapText(text, fontSize, CANVAS_W - 96);
    const lineCount = stem.split('\n').length;
    const figureTop = 48 + lineCount * fontSize * 1.35 + 24;
    const figureScale = Math.min(
      (CANVAS_W - 96) / pendingOcr.width,
      Math.max(120, CANVAS_H - figureTop - 48) / pendingOcr.height,
      1
    );
    const inkColor = state.mode === 'board'
      ? (THEMES[currentPage().theme] || THEMES.white).ink
      : '#1d1d1f';
    pushHistory();
    currentElements().push({
      type: 'text', tool: 'text', text: stem,
      x: 48, y: 48, size: fontSize, color: inkColor,
    });
    currentElements().push({
      type: 'image', tool: 'image', label: '题图',
      src: pendingOcr.src,
      x: 48, y: figureTop,
      w: pendingOcr.width * figureScale,
      h: pendingOcr.height * figureScale,
      naturalW: pendingOcr.width, naturalH: pendingOcr.height,
    });
    state.selectedImage = null;
    drawInk();
    renderThumbnails();
    closeOcrModal();
    toast(`题干 ${text.length} 字，题图已分离`);
  }

  async function runOcr(filePath) {
    toast('AI 正在识别题目，请稍候…');
    try {
      const result = await window.wb.ocrImage(filePath);
      if (!result || !result.text.trim()) {
        toast('未识别到文字，可尝试更清晰的图片');
        return;
      }
      const src = await window.wb.readImage(filePath);
      const image = await loadImage(src);
      const figure = makeFigureCanvas(image, result.words);
      pendingOcr = {
        src: figure.toDataURL('image/png'),
        width: figure.width,
        height: figure.height,
      };
      $('ocrTextArea').value = cleanOcrText(result.text);
      $('ocrModal').classList.add('show');
      requestAnimationFrame(() => $('ocrTextArea').focus());
    } catch (error) {
      toast('OCR 失败：' + (error.message || error));
    }
  }

  async function openDocument(filePath) {
    toast('正在解析文档，请稍候…');
    try {
      const manifest = await window.wb.openDocumentPath(filePath);
      if (!manifest) return;
      const images = [];
      for (const slidePath of manifest.slides) {
        images.push(await window.wb.readImage(slidePath));
      }
      docImageEls = await Promise.all(images.map(loadImage));
      state.doc = {
        kind: manifest.kind,
        title: manifest.title,
        source: manifest.source,
        width: manifest.width,
        height: manifest.height,
        slides: manifest.slides,
        images,
        annotations: {},
        current: 0,
      };
      state.mode = 'doc';
      clearHistory();
      syncCanvasToMode();
      updateUI();
      renderThumbnails();
      toast(`已打开 ${manifest.title}，共 ${manifest.count} 页`);
    } catch (error) {
      toast('打开失败：' + (error.message || error));
    }
  }

  /* ---------- 保存与导出 ---------- */

  async function saveBoard() {
    const payload = clone({
      version: 2,
      canvasSize: state.canvasSize,
      mode: state.mode,
      board: state.board,
      doc: state.doc,
      color: state.color,
      size: state.size,
    });
    const defaultName = state.mode === 'doc' && state.doc ? `${state.doc.title}-标注.wbjson` : 'RungeAI白板.wbjson';
    const result = await window.wb.saveBoard(payload, defaultName);
    if (result) toast('已保存：' + result);
  }

  async function openBoardFile() {
    try {
      const data = await window.wb.openBoard();
      if (!data) return;
      applyCanvasSizeRaw(data.canvasSize || (data.version === 1 ? 'wide' : 'a4p'));
      state.board = data.board || { pages: [newPage()], current: 0 };
      state.doc = data.doc || null;
      state.mode = data.mode === 'doc' && state.doc ? 'doc' : 'board';
      state.color = data.color || THEMES.white.ink;
      state.size = data.size || 5;
      if (state.doc && state.doc.images && state.doc.images.length) {
        docImageEls = await Promise.all(state.doc.images.map(loadImage));
      } else if (state.doc && state.doc.source) {
        await openDocument(state.doc.source);
        return;
      }
      clearHistory();
      syncCanvasToMode();
      updateUI();
      renderThumbnails();
      toast('白板文件已打开');
    } catch (error) {
      toast('打开失败：' + (error.message || error));
    }
  }

  /* ---------- 多格式导出 ---------- */

  let exportFormat = 'wbjson';
  let exportScope = 'current';

  function pageCount() {
    return state.mode === 'board'
      ? state.board.pages.length
      : (state.doc ? state.doc.images.length : 1);
  }

  function currentPageIndex() {
    return state.mode === 'board' ? state.board.current : (state.doc ? state.doc.current : 0);
  }

  function setPageIndex(index) {
    if (state.mode === 'board') state.board.current = index;
    else if (state.doc) state.doc.current = index;
  }

  // 把指定页面合成为 dataURL；临时切换当前页后恢复，避免改动用户现场
  function composePages(scope, mime) {
    const count = pageCount();
    const indices = scope === 'all'
      ? Array.from({ length: count }, (_, i) => i)
      : [currentPageIndex()];
    const savedIndex = currentPageIndex();
    const savedSelected = state.selectedImage;
    state.selectedImage = null;
    const pages = [];
    try {
      indices.forEach((index) => {
        setPageIndex(index);
        drawAll();
        const canvas = document.createElement('canvas');
        canvas.width = CANVAS_W;
        canvas.height = CANVAS_H;
        const ctx = canvas.getContext('2d');
        if (mime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
        }
        ctx.drawImage(els.bg, 0, 0);
        ctx.drawImage(els.ink, 0, 0);
        pages.push({
          dataUrl: canvas.toDataURL(mime, 0.92),
          width: CANVAS_W,
          height: CANVAS_H,
        });
      });
    } finally {
      setPageIndex(savedIndex);
      state.selectedImage = savedSelected;
      drawAll();
    }
    return pages;
  }

  function originalFormatLabel(kind) {
    if (kind === 'word') return 'Word 文档 (.docx/.doc)';
    if (kind === 'ppt') return 'PPT 演示文稿 (.pptx/.ppt)';
    if (kind === 'pdf') return 'PDF 文档（保留原文字层）';
    return '需先打开文档';
  }

  function updateExportTip() {
    const tips = {
      wbjson: '工程文件包含全部页面，可在白板里再次打开继续编辑。',
      png: exportScope === 'all' ? '全部页逐张导出，需选择一个文件夹。' : '导出当前页为无损 PNG。',
      jpg: exportScope === 'all' ? '全部页逐张导出，需选择一个文件夹。' : '导出当前页为 JPG，体积更小。',
      pdf: '总是导出全部页；源文件是 PDF 时会在原 PDF 上叠加标注，保留文字可搜索。',
      original: state.mode === 'doc' && state.doc
        ? (state.doc.kind === 'pdf'
          ? '直接生成带标注的 PDF，保留原文字层。'
          : 'Word / PPT 原格式导出为逐页合成图片，标注会保留，但原文字不再可编辑。')
        : '请先打开一个文档，才能按原格式保存。',
    };
    $('exportTip').textContent = tips[exportFormat] || '';
  }

  function openExportModal() {
    const kind = state.mode === 'doc' && state.doc ? state.doc.kind : '';
    $('exportOriginal').disabled = !kind;
    $('exportOriginalHint').textContent = originalFormatLabel(kind);
    document.querySelectorAll('#exportFormats button').forEach((button) => {
      button.classList.toggle('active', button.dataset.format === exportFormat);
    });
    document.querySelectorAll('#exportScope button').forEach((button) => {
      button.classList.toggle('active', button.dataset.scope === exportScope);
    });
    $('exportModal').classList.add('show');
    updateExportTip();
  }

  function closeExportModal() {
    $('exportModal').classList.remove('show');
  }

  async function runExport() {
    const chosen = exportFormat;
    if (chosen === 'wbjson') {
      closeExportModal();
      await saveBoard();
      return;
    }
    const kind = state.mode === 'doc' && state.doc ? state.doc.kind : '';
    let format = chosen;
    if (chosen === 'original') {
      if (!kind) {
        toast('请先打开文档再导出原格式');
        return;
      }
      format = kind === 'pdf' ? 'pdf' : kind;
    }
    const scope = ['pdf', 'word', 'ppt'].includes(format) ? 'all' : exportScope;
    const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
    closeExportModal();
    toast('正在生成导出文件…');
    try {
      const pages = composePages(scope, mime);
      const defaultName = state.mode === 'doc' && state.doc ? state.doc.title : 'RungeAI白板';
      const result = await window.wb.exportFiles({
        format,
        pages,
        defaultName,
        sourcePath: state.doc ? state.doc.source : '',
        sourceKind: kind,
      });
      if (result) toast(`已导出 ${result.count} 页：${result.path}`);
    } catch (error) {
      toast('导出失败：' + (error.message || error));
    }
  }

  /* ---------- 窗口控制 ---------- */

  function toggleAlwaysOnTop() {
    state.alwaysOnTop = !state.alwaysOnTop;
    window.wb.win.setAlwaysOnTop(state.alwaysOnTop);
    updateUI();
    toast(state.alwaysOnTop ? '窗口已置顶' : '已取消置顶');
  }

  function toggleFullscreen() {
    state.fullscreen = !state.fullscreen;
    window.wb.win.setFullscreen(state.fullscreen);
    updateUI();
  }

  function toggleDarkMode() {
    state.darkMode = !state.darkMode;
    els.app.classList.toggle('dark', state.darkMode);
    $('btnDark').textContent = state.darkMode ? '白天' : '夜间';
    try {
      localStorage.setItem('runge-wb-dark', state.darkMode ? '1' : '0');
    } catch (_) {
      /* 本地存储不可用时忽略 */
    }
  }

  function toggleImmersive() {
    state.immersive = !state.immersive;
    updateUI();
    setTimeout(fitCanvas, 230);
  }

  /* ---------- 直播摄像头 ---------- */

  async function refreshCameraDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter((device) => device.kind === 'videoinput');
      const current = state.cameraDeviceId || els.camDevice.value;
      els.camDevice.innerHTML = '';
      cameras.forEach((camera, index) => {
        const option = document.createElement('option');
        option.value = camera.deviceId;
        option.textContent = camera.label || `摄像头 ${index + 1}`;
        els.camDevice.appendChild(option);
      });
      if (current && cameras.some((camera) => camera.deviceId === current)) {
        els.camDevice.value = current;
      }
      state.cameraDeviceId = els.camDevice.value || '';
      els.camDeviceHint.textContent = cameras.length
        ? `检测到 ${cameras.length} 个摄像头，选定后自动切换画面`
        : '未检测到摄像头设备';
    } catch (error) {
      els.camDeviceHint.textContent = '设备列表读取失败：' + (error.message || error);
    }
  }

  async function startCamera(deviceId) {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        toast('当前环境不支持摄像头');
        return;
      }
      if (cameraStream) {
        cameraStream.getTracks().forEach((track) => track.stop());
      }
      const videoConstraints = deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } };
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
      els.camVideo.srcObject = cameraStream;
      await els.camVideo.play();
      const track = cameraStream.getVideoTracks()[0];
      const actualId = track?.getSettings?.().deviceId;
      if (actualId) state.cameraDeviceId = actualId;
      else if (deviceId) state.cameraDeviceId = deviceId;
      state.cameraOn = true;
      els.cameraWindow.classList.add('visible');
      await refreshCameraDevices();
      updateUI();
      toast('摄像头已打开，点齿轮可换设备、形状、尺寸与镜像');
    } catch (error) {
      toast('摄像头打开失败：' + (error.message || error));
    }
  }

  function stopCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
    }
    els.camVideo.srcObject = null;
    state.cameraOn = false;
    els.cameraWindow.classList.remove('visible');
    closeCameraSettings();
    updateUI();
  }

  function toggleCamera() {
    if (state.cameraOn) stopCamera();
    else startCamera(state.cameraDeviceId || undefined);
  }

  function applyCameraSize(width) {
    const w = Math.min(460, Math.max(140, Math.round(width)));
    state.cameraSize = w;
    const h = state.cameraShape === 'circle' ? w : Math.round(w * 0.75);
    els.cameraWindow.style.width = `${w}px`;
    els.cameraWindow.style.height = `${h}px`;
    els.camSize.value = String(w);
    els.camSizeValue.textContent = `${w} px`;
  }

  function setCameraShape(shape) {
    state.cameraShape = shape === 'circle' ? 'circle' : 'square';
    els.cameraWindow.classList.toggle('circle', state.cameraShape === 'circle');
    els.camShapeRow.querySelectorAll('button').forEach((button) => {
      button.classList.toggle('active', button.dataset.shape === state.cameraShape);
    });
    applyCameraSize(state.cameraSize);
  }

  function setCameraMirror(on) {
    state.cameraMirrored = Boolean(on);
    els.camVideo.classList.toggle('mirrored', state.cameraMirrored);
    els.camMirror.classList.toggle('active', state.cameraMirrored);
    els.camMirrorState.textContent = state.cameraMirrored ? '开' : '关';
  }

  function closeCameraSettings() {
    state.cameraSettingsOpen = false;
    els.camSettingsPanel.classList.remove('open', 'flip-up');
    els.camSettings.classList.remove('active');
  }

  async function toggleCameraSettings() {
    if (state.cameraSettingsOpen) {
      closeCameraSettings();
      return;
    }
    state.cameraSettingsOpen = true;
    els.camSettingsPanel.classList.add('open');
    els.camSettings.classList.add('active');
    await refreshCameraDevices();
    // 面板超出应用底部时改为向上弹出，保证完整可见
    const panelRect = els.camSettingsPanel.getBoundingClientRect();
    const appRect = els.app.getBoundingClientRect();
    els.camSettingsPanel.classList.toggle('flip-up', panelRect.bottom > appRect.bottom - 8);
  }

  function syncCameraSettingsUI() {
    els.camShapeRow.querySelectorAll('button').forEach((button) => {
      button.classList.toggle('active', button.dataset.shape === state.cameraShape);
    });
    els.camSize.value = String(state.cameraSize);
    els.camSizeValue.textContent = `${state.cameraSize} px`;
    els.camMirror.classList.toggle('active', state.cameraMirrored);
    els.camMirrorState.textContent = state.cameraMirrored ? '开' : '关';
    els.camSettings.classList.toggle('active', state.cameraSettingsOpen);
  }

  /* ---------- 事件绑定 ---------- */

  function buildColorRow() {
    COLORS.forEach((color) => {
      const button = document.createElement('button');
      button.className = 'color-sw';
      button.dataset.color = color;
      button.style.background = color;
      button.title = color;
      button.addEventListener('click', () => setColor(color));
      $('colorRow').appendChild(button);
    });
  }

  function bindEvents() {
    $('winClose').addEventListener('click', () => window.wb.win.close());
    $('winMin').addEventListener('click', () => window.wb.win.minimize());
    $('winMax').addEventListener('click', () => window.wb.win.maximize());
    els.titlebar.addEventListener('dblclick', () => window.wb.win.maximize());
    $('btnDark').addEventListener('click', toggleDarkMode);
    $('btnTop').addEventListener('click', toggleAlwaysOnTop);
    $('btnFull').addEventListener('click', toggleFullscreen);

    $('btnOpenDoc').addEventListener('click', async () => {
      const filePath = await window.wb.chooseDocument();
      if (filePath) await openDocument(filePath);
    });

    $('btnOpenImage').addEventListener('click', async () => {
      const filePath = await window.wb.chooseImage();
      if (filePath) await addImageFromFile(filePath);
    });

    $('btnOcr').addEventListener('click', async () => {
      const filePath = await window.wb.chooseImage();
      if (filePath) await runOcr(filePath);
    });

    $('ocrConfirm').addEventListener('click', () => insertOcrResult($('ocrTextArea').value));
    $('ocrCancel').addEventListener('click', closeOcrModal);
    $('ocrCancel2').addEventListener('click', closeOcrModal);
    $('ocrModal').addEventListener('click', (event) => {
      if (event.target === $('ocrModal')) closeOcrModal();
    });

    $('btnDeleteSelected').addEventListener('click', deleteSelected);

    $('btnCamera').addEventListener('click', toggleCamera);
    els.camClose.addEventListener('click', stopCamera);
    els.camSettings.addEventListener('click', toggleCameraSettings);
    els.camSettingsClose.addEventListener('click', closeCameraSettings);
    els.camDevice.addEventListener('change', (event) => startCamera(event.target.value));
    els.camShapeRow.querySelectorAll('button').forEach((button) => {
      button.addEventListener('click', () => setCameraShape(button.dataset.shape));
    });
    els.camSize.addEventListener('input', (event) => applyCameraSize(Number(event.target.value)));
    els.camMirror.addEventListener('click', () => setCameraMirror(!state.cameraMirrored));
    document.addEventListener('pointerdown', (event) => {
      if (!state.cameraSettingsOpen) return;
      if (els.camSettingsPanel.contains(event.target) || els.camSettings.contains(event.target)) return;
      closeCameraSettings();
    });

    els.cameraBar.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button, select, input')) return;
      const rect = els.cameraWindow.getBoundingClientRect();
      camDrag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      els.cameraBar.setPointerCapture(event.pointerId);
    });
    els.cameraBar.addEventListener('pointermove', (event) => {
      if (!camDrag) return;
      const appRect = els.app.getBoundingClientRect();
      const width = els.cameraWindow.offsetWidth;
      const height = els.cameraWindow.offsetHeight;
      const left = Math.min(Math.max(0, event.clientX - appRect.left - camDrag.dx), appRect.width - width);
      const top = Math.min(Math.max(0, event.clientY - appRect.top - camDrag.dy), appRect.height - height);
      els.cameraWindow.style.left = `${left}px`;
      els.cameraWindow.style.top = `${top}px`;
      els.cameraWindow.style.right = 'auto';
    });
    els.cameraBar.addEventListener('pointerup', () => { camDrag = null; });

    els.camResize.addEventListener('pointerdown', (event) => {
      camResizeDrag = { x: event.clientX, width: els.cameraWindow.offsetWidth };
      els.camResize.setPointerCapture(event.pointerId);
    });
    els.camResize.addEventListener('pointermove', (event) => {
      if (!camResizeDrag) return;
      applyCameraSize(camResizeDrag.width + event.clientX - camResizeDrag.x);
    });
    els.camResize.addEventListener('pointerup', () => { camResizeDrag = null; });

    document.querySelectorAll('#canvasSizeRow button').forEach((button) => {
      button.addEventListener('click', () => setCanvasSize(button.dataset.size));
    });

    $('btnSetBg').addEventListener('click', () => {
      if (state.mode !== 'board') {
        toast('请在白板模式下设置底图');
        return;
      }
      const element = currentElements()[state.selectedImage];
      if (!element || element.type !== 'image') {
        toast('请先用「选择」工具选中一张图片');
        return;
      }
      pushHistory();
      currentPage().backgroundImage = {
        src: element.src,
        x: element.x,
        y: element.y,
        w: element.w,
        h: element.h,
      };
      currentElements().splice(state.selectedImage, 1);
      state.selectedImage = null;
      drawAll();
      renderThumbnails();
      updateUI();
      toast('已设为页面底图');
    });

    $('btnPrev').addEventListener('click', () => goPage(-1));
    $('btnNext').addEventListener('click', () => goPage(1));
    $('immPrev').addEventListener('click', () => goPage(-1));
    $('immNext').addEventListener('click', () => goPage(1));
    $('immExit').addEventListener('click', toggleImmersive);

    document.querySelectorAll('#modeTabs button').forEach((button) => {
      button.addEventListener('click', () => {
        state.mode = button.dataset.mode;
        if (state.mode === 'doc' && !state.doc) {
          toast('请先打开 PPT、Word 或 PDF');
          state.mode = 'board';
        }
        clearHistory();
        syncCanvasToMode();
        updateUI();
        renderThumbnails();
      });
    });

    document.querySelectorAll('#toolButtons .tool').forEach((button) => {
      button.addEventListener('click', () => setTool(button.dataset.tool));
    });
    els.immersiveBar.querySelectorAll('[data-tool]').forEach((button) => {
      button.addEventListener('click', () => setTool(button.dataset.tool));
    });
    document.querySelectorAll('#sizeRow button').forEach((button) => {
      button.addEventListener('click', () => {
        state.size = Number(button.dataset.size);
        updateUI();
      });
    });
    document.querySelectorAll('#themeRow button').forEach((button) => {
      button.addEventListener('click', () => setTheme(button.dataset.theme));
    });

    $('btnGrid').addEventListener('click', () => {
      if (state.mode !== 'board') return;
      currentPage().grid = !currentPage().grid;
      drawAll();
      updateUI();
    });

    $('btnUndo').addEventListener('click', undo);
    $('btnRedo').addEventListener('click', redo);
    $('btnClear').addEventListener('click', () => {
      pushHistory();
      if (state.mode === 'board') currentPage().elements = [];
      else if (state.doc) state.doc.annotations[String(state.doc.current)] = [];
      drawInk();
      renderThumbnails();
    });
    $('btnAddPage').addEventListener('click', () => {
      state.board.pages.splice(state.board.current + 1, 0, newPage(currentPage().theme));
      state.board.current += 1;
      state.mode = 'board';
      clearHistory();
      drawAll();
      updateUI();
      renderThumbnails();
    });
    $('btnDelPage').addEventListener('click', () => {
      if (state.mode !== 'board') {
        toast('文档页不能删除，请切换至白板');
        return;
      }
      if (state.board.pages.length === 1) {
        toast('至少保留一页');
        return;
      }
      state.board.pages.splice(state.board.current, 1);
      state.board.current = Math.max(0, state.board.current - 1);
      clearHistory();
      drawAll();
      updateUI();
      renderThumbnails();
    });
    $('btnOpenBoard').addEventListener('click', openBoardFile);
    $('btnExport').addEventListener('click', openExportModal);
    document.querySelectorAll('#exportFormats button').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.disabled) return;
        exportFormat = button.dataset.format;
        document.querySelectorAll('#exportFormats button').forEach((b) => {
          b.classList.toggle('active', b === button);
        });
        updateExportTip();
      });
    });
    document.querySelectorAll('#exportScope button').forEach((button) => {
      button.addEventListener('click', () => {
        exportScope = button.dataset.scope;
        document.querySelectorAll('#exportScope button').forEach((b) => {
          b.classList.toggle('active', b === button);
        });
        updateExportTip();
      });
    });
    $('exportConfirm').addEventListener('click', runExport);
    $('exportCancel').addEventListener('click', closeExportModal);
    $('exportCancel2').addEventListener('click', closeExportModal);
    $('exportModal').addEventListener('click', (event) => {
      if (event.target === $('exportModal')) closeExportModal();
    });
    $('btnImmersive').addEventListener('click', toggleImmersive);

    $('btnToggleSidebar').addEventListener('click', () => {
      els.sidebar.classList.toggle('collapsed');
      setTimeout(fitCanvas, 240);
    });

    els.ink.addEventListener('pointerdown', onPointerDown);
    els.ink.addEventListener('pointermove', onPointerMove);
    els.ink.addEventListener('pointerup', onPointerUp);
    els.ink.addEventListener('pointercancel', onPointerUp);
    els.ink.addEventListener('dblclick', () => {
      if (state.tool === 'curve') finishCurve();
    });
    els.textInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitText();
      }
      if (event.key === 'Escape') {
        inputHidden();
      }
    });
    els.textInput.addEventListener('blur', (event) => {
      // 点击字号/字体下拉时不提交，选完再回到输入框继续打字
      if (event.relatedTarget && els.textStyleBar.contains(event.relatedTarget)) return;
      setTimeout(() => {
        if (els.textStyleBar.contains(document.activeElement)) return;
        commitText();
      }, 0);
    });
    els.textFont.addEventListener('change', (event) => {
      state.textFont = event.target.value;
      applyTextStyle();
      els.textInput.focus();
    });
    els.textSize.addEventListener('change', (event) => {
      state.textFontSize = Number(event.target.value) || 40;
      applyTextStyle();
      els.textInput.focus();
    });

    ['dragenter', 'dragover'].forEach((name) => {
      els.canvasArea.addEventListener(name, (event) => event.preventDefault());
    });
    els.canvasArea.addEventListener('drop', async (event) => {
      event.preventDefault();
      const file = event.dataTransfer.files[0];
      if (!file) return;
      const extension = file.path ? file.path.split('.').pop().toLowerCase() : '';
      if (['ppt', 'pptx', 'doc', 'docx', 'pdf'].includes(extension)) {
        await openDocument(file.path);
      } else if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'].includes(extension)) {
        await addImageFromFile(file.path);
      } else {
        toast('请拖入 PPT、Word、PDF 或图片文件');
      }
    });

    document.addEventListener('keydown', (event) => {
      const target = event.target;
      if (target === els.textInput) return;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      const meta = event.ctrlKey || event.metaKey;
      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        event.shiftKey ? redo() : undo();
        return;
      }
      if (meta && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if (meta && event.key.toLowerCase() === 's') {
        event.preventDefault();
        openExportModal();
        return;
      }
      if (meta && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        $('btnOpenDoc').click();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        toggleImmersive();
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (state.selectedImage !== null) {
          event.preventDefault();
          deleteSelected();
          return;
        }
      }
      if (event.key === 'Enter' && state.tool === 'curve' && curvePoints.length) {
        event.preventDefault();
        finishCurve();
        return;
      }
      if (event.key === 'Escape') {
        if ($('exportModal').classList.contains('show')) {
          closeExportModal();
          return;
        }
        if (pendingOcr) {
          closeOcrModal();
          return;
        }
        if (state.cameraSettingsOpen) {
          closeCameraSettings();
          return;
        }
        if (curvePoints.length) {
          cancelCurve();
          return;
        }
        if (state.immersive) toggleImmersive();
        return;
      }
      if (event.key === 'ArrowLeft') {
        goPage(-1);
        return;
      }
      if (event.key === 'ArrowRight') {
        goPage(1);
        return;
      }
      const keyMap = {
        v: 'select', b: 'pen', c: 'curve', h: 'marker', e: 'eraser', l: 'line', r: 'rect',
        o: 'ellipse', a: 'arrow', t: 'text', p: 'laser',
      };
      const tool = keyMap[event.key.toLowerCase()];
      if (tool && !meta) setTool(tool);
    });

    window.wb.win.onState((windowState) => {
      state.alwaysOnTop = Boolean(windowState.alwaysOnTop);
      state.fullscreen = Boolean(windowState.fullscreen);
      updateUI();
    });

    window.addEventListener('resize', fitCanvas);

    const handle = $('resizeHandle');
    handle.addEventListener('pointerdown', async (event) => {
      const bounds = await window.wb.win.getBounds();
      resizeStart = { x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', (event) => {
      if (!resizeStart) return;
      window.wb.win.resize(
        resizeStart.width + event.clientX - resizeStart.x,
        resizeStart.height + event.clientY - resizeStart.y
      );
    });
    handle.addEventListener('pointerup', () => {
      resizeStart = null;
      fitCanvas();
    });
  }

  function inputHidden() {
    els.textInput.style.display = 'none';
    els.textInput.value = '';
    els.textStyleBar.classList.remove('show');
  }

  function applyTextStyle() {
    const rect = els.ink.getBoundingClientRect();
    const scale = rect.width / CANVAS_W;
    els.textInput.style.fontSize = `${Math.max(12, state.textFontSize * scale)}px`;
    els.textInput.style.fontFamily = state.textFont;
    els.textInput.style.height = `${Math.max(28, state.textFontSize * scale * 1.6)}px`;
  }

  try {
    state.darkMode = localStorage.getItem('runge-wb-dark') === '1';
  } catch (_) {
    /* 本地存储不可用时保持默认白天模式 */
  }
  if (state.darkMode) {
    els.app.classList.add('dark');
    $('btnDark').textContent = '白天';
  }
  buildColorRow();
  applyCanvasSizeRaw(state.canvasSize);
  applyCameraSize(state.cameraSize);
  bindEvents();
  refreshCameraDevices();
  updateUI();
  renderThumbnails();
  requestAnimationFrame(fitCanvas);
})();
