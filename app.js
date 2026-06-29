(() => {
  'use strict';

  const MAX_FILES = 1000;
  const WALL_CAPACITY = 1000;
  const MAX_EXPORT_PIXELS = 80_000_000;
  const $ = (selector) => document.querySelector(selector);
  const els = {
    dropZone: $('#dropZone'), fileInput: $('#fileInput'), chooseButton: $('#chooseButton'), clearButton: $('#clearButton'),
    photoCount: $('#photoCount'), readyCount: $('#readyCount'), canvasWidth: $('#canvasWidth'),
    canvasHeight: $('#canvasHeight'), aspectRatio: $('#aspectRatio'), presetGrid: $('#presetGrid'), overlap: $('#overlap'), rotation: $('#rotation'), border: $('#border'),
    overlapValue: $('#overlapValue'), rotationValue: $('#rotationValue'), borderValue: $('#borderValue'),
    background: $('#background'), seed: $('#seed'), swapSize: $('#swapSize'), generate: $('#generateButton'),
    download: $('#downloadButton'), preview: $('#previewCanvas'), stage: $('#stage'), empty: $('#emptyState'),
    progress: $('#progress'), progressBar: $('#progressBar'), statusPill: $('#statusPill'), statusText: $('#statusText'),
    canvasMeta: $('#canvasMeta'), replay: $('#replayButton'), pause: $('#pauseButton'), record: $('#recordButton'),
    animationSpeed: $('#animationSpeed'), shuffle: $('#shuffleButton'), pin: $('#pinButton'), dedupe: $('#dedupeButton'),
    editMode: $('#editMode'), safeArea: $('#safeArea'), safeAreaGuide: $('#safeAreaGuide'),
    selectionBox: $('#selectionBox'), shadows: $('#shadows'), texture: $('#texture'), exportFormat: $('#exportFormat'),
    exportQuality: $('#exportQuality')
  };

  const state = { photos: [], keys: new Set(), layout: null, busy: false, dirty: false, paused: false, selected: null, drag: null, renderId: 0 };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitForPlayback() {
    while (state.paused) await sleep(50);
  }

  function setStatus(text, mode = '') {
    els.statusText.textContent = text;
    els.statusPill.className = `status-pill${mode ? ` is-${mode}` : ''}`;
  }

  function setProgress(value, visible = true) {
    els.progress.hidden = !visible;
    els.progressBar.style.width = `${clamp(value, 0, 1) * 100}%`;
  }

  function updateUI() {
    els.photoCount.textContent = state.photos.length.toLocaleString();
    els.readyCount.textContent = state.photos.length.toLocaleString();
    els.generate.disabled = state.photos.length === 0 || state.busy;
    els.download.disabled = !state.layout || state.busy || state.dirty;
    els.clearButton.disabled = state.photos.length === 0 || state.busy;
    els.replay.disabled = !state.layout || state.busy;
    els.record.disabled = !state.layout || state.busy || !window.MediaRecorder || !els.preview.captureStream;
    els.pause.disabled = !state.busy;
    els.pause.textContent = state.paused ? 'Resume' : 'Pause';
    els.shuffle.disabled = state.photos.length === 0 || state.busy;
    els.pin.disabled = !state.selected || state.busy;
    els.dedupe.disabled = state.photos.length < 2 || state.busy;
    const formatName = els.exportFormat.value.split('/')[1].toUpperCase();
    els.download.textContent = `Download ${formatName}`;
    els.overlapValue.value = `${els.overlap.value}%`;
    els.rotationValue.value = `${els.rotation.value}°`;
    els.borderValue.value = `${els.border.value}%`;
    els.canvasMeta.textContent = `${els.canvasWidth.value} × ${els.canvasHeight.value} px`;
  }

  function fileKey(file) { return `${file.name}:${file.size}:${file.lastModified}`; }

  function optionsChanged() {
    if (state.layout) { state.dirty = true; setStatus('Changes ready — make it again'); }
    updateUI();
  }

  function clearActivePreset() {
    els.presetGrid.querySelectorAll('button').forEach((button) => button.classList.remove('is-active'));
  }

  function ratioValue(width, height) {
    const ratio = width / height;
    const ratios = { '1:1': 1, '4:5': 4/5, '3:4': 3/4, '2:3': 2/3, '4:3': 4/3, '3:2': 3/2, '16:9': 16/9, '9:16': 9/16, '1.91:1': 1.91 };
    return Object.entries(ratios).find(([, value]) => Math.abs(value - ratio) < .005)?.[0] || 'custom';
  }

  function applySize(width, height, activeButton = null) {
    els.canvasWidth.value = width;
    els.canvasHeight.value = height;
    els.aspectRatio.value = ratioValue(width, height);
    clearActivePreset();
    activeButton?.classList.add('is-active');
    optionsChanged();
  }

  async function dimensionsFromFile(file) {
    if ('createImageBitmap' in window) {
      const bitmap = await createImageBitmap(file);
      const result = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return result;
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => { resolve({ width: image.naturalWidth, height: image.naturalHeight }); URL.revokeObjectURL(url); };
      image.onerror = () => { reject(new Error(`Unable to read ${file.name}`)); URL.revokeObjectURL(url); };
      image.src = url;
    });
  }

  async function addFiles(fileList) {
    const available = MAX_FILES - state.photos.length;
    if (available <= 0) { setStatus('1,000 photo limit reached', 'ready'); return; }
    const incoming = [...fileList].filter((file) => file.type.startsWith('image/') && !state.keys.has(fileKey(file))).slice(0, available);
    if (!incoming.length) return;

    state.busy = true;
    state.layout = null;
    setStatus(`Loading 0 / ${incoming.length}`, 'busy');
    setProgress(0);
    updateUI();

    let cursor = 0, complete = 0;
    const accepted = new Array(incoming.length);
    async function worker() {
      while (cursor < incoming.length) {
        const index = cursor++;
        try {
          const file = incoming[index];
          const size = await dimensionsFromFile(file);
          if (size.width && size.height) accepted[index] = { file, name: file.name, width: size.width, height: size.height, aspect: size.width / size.height };
        } catch (error) { console.warn(error); }
        complete++;
        setProgress(complete / incoming.length);
        setStatus(`Loading ${complete} / ${incoming.length}`, 'busy');
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, incoming.length) }, worker));
    for (const photo of accepted) if (photo) { state.photos.push(photo); state.keys.add(fileKey(photo.file)); }

    state.busy = false;
    setProgress(1, false);
    setStatus(`${state.photos.length.toLocaleString()} photos loaded`, 'ready');
    updateUI();
    await generatePreview();
  }

  function mulberry32(seed) {
    return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }

  function shuffle(items, random) {
    for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
    return items;
  }

  function readOptions() {
    const width = clamp(Number(els.canvasWidth.value) || 4800, 800, 12000);
    const height = clamp(Number(els.canvasHeight.value) || 3600, 800, 12000);
    els.canvasWidth.value = width; els.canvasHeight.value = height;
    return { width, height, overlap: Number(els.overlap.value), rotation: Number(els.rotation.value), border: Number(els.border.value), background: els.background.value, seed: Number(els.seed.value) || 1, shadows: els.shadows.checked, texture: els.texture.checked };
  }

  function createLayout(options) {
    const { width, height } = options, count = state.photos.length, random = mulberry32(options.seed);
    // Use slightly more virtual slots than photos so cards retain a believable
    // Polaroid scale, then boost their footprint enough to cover the canvas.
    // At 1,000 files this converges on the reference wall's small-card density.
    const packingCapacity = Math.min(WALL_CAPACITY, Math.max(24, Math.ceil(count * 1.08)));
    const sizeColumns = Math.ceil(Math.sqrt(packingCapacity * width / height));
    const sizeRows = Math.ceil(packingCapacity / sizeColumns);
    const slotW = width / sizeColumns, slotH = height / sizeRows;
    const nominalColumns = Math.ceil(Math.sqrt(count * width / height));
    const positionRows = Math.ceil(count / nominalColumns);
    const positionSlotH = height / positionRows;
    const requestedScale = 1.05 + options.overlap / 100 * 1.35;
    const coverageScale = Math.sqrt((packingCapacity / count) * 1.32);
    const densityScale = Math.max(requestedScale, coverageScale);
    // Balance the number of cards across every row. This avoids a short final
    // row, which previously exposed a strip of background in tall canvases.
    const positions = [];
    const basePerRow = Math.floor(count / positionRows);
    const fullerRows = count % positionRows;
    for (let row = 0; row < positionRows; row++) {
      const cardsInRow = basePerRow + (row < fullerRows ? 1 : 0);
      const rowSlotW = width / cardsInRow;
      for (let column = 0; column < cardsInRow; column++) {
        positions.push({
          row, column, cardsInRow,
          x: (column + .5) * rowSlotW + (random() - .5) * rowSlotW * .46,
          y: (row + .5) * positionSlotH + (random() - .5) * positionSlotH * .46
        });
      }
    }
    shuffle(positions, random);
    const entries = state.photos.map((photo, index) => {
      const position = positions[index];
      // Follow the source ratio closely. Only pathological panoramas are
      // constrained, and those are contained rather than cropped at draw time.
      const windowAspect = clamp(photo.aspect, 0.4, 2.5);
      const targetArea = slotW * slotH * densityScale * densityScale * (0.94 + random() * 0.14);
      let photoW = Math.sqrt(targetArea * windowAspect), photoH = photoW / windowAspect;
      const cap = Math.min(slotW * 2.35 / photoW, slotH * 2.35 / photoH, 1);
      photoW *= cap; photoH *= cap;
      const border = Math.min(photoW, photoH) * options.border / 100;
      const footer = border * (2.05 + random() * .22);
      const cardWidth = photoW + border * 2;
      const cardHeight = photoH + border + footer;
      const angle = (random() * 2 - 1) * options.rotation * Math.PI / 180;
      const halfW = Math.abs(Math.cos(angle)) * cardWidth / 2 + Math.abs(Math.sin(angle)) * cardHeight / 2;
      const halfH = Math.abs(Math.sin(angle)) * cardWidth / 2 + Math.abs(Math.cos(angle)) * cardHeight / 2;
      let x = clamp(position.x, halfW, width - halfW);
      let y = clamp(position.y, halfH, height - halfH);
      // Boundary rows touch the edge but never cross it, keeping every rotated
      // Polaroid corner visible in both preview and export.
      if (position.cardsInRow > 1 && position.column === 0) x = halfW;
      if (position.cardsInRow > 1 && position.column === position.cardsInRow - 1) x = width - halfW;
      if (positionRows > 1 && position.row === 0) y = halfH;
      if (positionRows > 1 && position.row === positionRows - 1) y = height - halfH;
      return {
        photo, photoW, photoH, border, footer,
        width: cardWidth,
        height: cardHeight,
        x, y,
        angle,
        paper: 242 + Math.floor(random() * 12),
        shadows: options.shadows,
        texture: options.texture,
        z: random()
      };
    });
    // Preserve the order supplied by the file picker and subsequent batches.
    return { options, entries };
  }

  async function loadBitmap(photo, targetSize) {
    if ('createImageBitmap' in window) {
      const max = clamp(Math.ceil(targetSize), 96, 1800);
      const settings = photo.aspect >= 1 ? { resizeWidth: max, resizeQuality: 'high' } : { resizeHeight: max, resizeQuality: 'high' };
      try { return await createImageBitmap(photo.file, settings); } catch (_) { return createImageBitmap(photo.file); }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(photo.file), image = new Image();
      image.onload = () => { image.cleanup = () => URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Unable to render ${photo.name}`)); };
      image.src = url;
    });
  }

  function drawContained(ctx, image, x, y, width, height, imageAspect) {
    let drawW = width, drawH = width / imageAspect;
    if (drawH > height) { drawH = height; drawW = height * imageAspect; }
    const drawX = x + (width - drawW) / 2;
    const drawY = y + (height - drawH) / 2;
    ctx.fillStyle = '#eceae4';
    ctx.fillRect(x, y, width, height);
    ctx.drawImage(image, drawX, drawY, drawW, drawH);
  }

  function drawCard(ctx, entry, image, motion = null) {
    const left = -entry.width / 2, top = -entry.height / 2;
    ctx.save();
    ctx.globalAlpha = motion?.alpha ?? 1;
    ctx.translate(entry.x + (motion?.x || 0), entry.y + (motion?.y || 0));
    ctx.rotate(entry.angle + (motion?.angle || 0));
    const scale = motion?.scale ?? 1;
    ctx.scale(scale, scale);
    ctx.shadowColor = entry.shadows ? '#1111114d' : 'transparent'; ctx.shadowBlur = entry.shadows ? Math.max(4, entry.border * .9) : 0; ctx.shadowOffsetY = entry.shadows ? entry.border * .35 : 0;
    ctx.fillStyle = `rgb(${entry.paper},${entry.paper},${entry.paper - 3})`; ctx.fillRect(left, top, entry.width, entry.height);
    ctx.shadowColor = 'transparent';
    if (entry.texture) {
      ctx.fillStyle = '#645f5010';
      for (let line = 0; line < 4; line++) ctx.fillRect(left, top + entry.height * (line + 1) / 5, entry.width, Math.max(1, entry.border * .035));
    }
    const photoX = left + entry.border, photoY = top + entry.border;
    drawContained(ctx, image, photoX, photoY, entry.photoW, entry.photoH, entry.photo.aspect);
    ctx.restore();
  }

  async function renderLayout(canvas, layout, pixelWidth, pixelHeight, renderId, onProgress, animate = false) {
    canvas.width = pixelWidth; canvas.height = pixelHeight;
    const ctx = canvas.getContext('2d', { alpha: false });
    const sx = pixelWidth / layout.options.width, sy = pixelHeight / layout.options.height;
    const shouldAnimate = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const settled = shouldAnimate ? document.createElement('canvas') : canvas;
    if (shouldAnimate) { settled.width = pixelWidth; settled.height = pixelHeight; }
    const settledCtx = shouldAnimate ? settled.getContext('2d', { alpha: false }) : ctx;
    settledCtx.setTransform(sx, 0, 0, sy, 0, 0);
    settledCtx.fillStyle = layout.options.background;
    settledCtx.fillRect(0, 0, layout.options.width, layout.options.height);
    if (shouldAnimate) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(settled, 0, 0); }

    // Images are decoded in small batches for performance, but animated strictly
    // one at a time so the user never sees a batch or wave appear together.
    const chunkSize = shouldAnimate ? 12 : 8;
    for (let start = 0; start < layout.entries.length; start += chunkSize) {
      if (renderId !== state.renderId) return false;
      const chunk = layout.entries.slice(start, start + chunkSize);
      const images = await Promise.all(chunk.map(async (entry) => {
        try { return await loadBitmap(entry.photo, Math.max(entry.photoW * sx, entry.photoH * sy) * 1.4); }
        catch (error) { console.warn(error); return null; }
      }));
      if (shouldAnimate) {
        for (let i = 0; i < chunk.length; i++) {
          if (renderId !== state.renderId) return false;
          await waitForPlayback();
          const image = images[i];
          const entryIndex = start + i;
          if (!image) { onProgress?.((entryIndex + 1) / layout.entries.length); continue; }
          const direction = entryIndex % 4;
          const xThrow = direction === 0 ? -layout.options.width * .055 : direction === 1 ? layout.options.width * .055 : 0;
          const yThrow = direction >= 2 ? -layout.options.height * .07 : -layout.options.height * .03;
          const spin = (entryIndex % 2 ? 1 : -1) * .13;
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.drawImage(settled, 0, 0);
          ctx.setTransform(sx, 0, 0, sy, 0, 0);
          drawCard(ctx, chunk[i], image, { x: xThrow, y: yThrow, angle: spin, scale: .78, alpha: .72 });
          await nextFrame();
          for (let hold = 1; hold < Number(els.animationSpeed.value); hold++) await nextFrame();
          drawCard(settledCtx, chunk[i], image);
          if (image.close) image.close();
          if (image.cleanup) image.cleanup();
          onProgress?.((entryIndex + 1) / layout.entries.length);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(settled, 0, 0);
      } else {
        for (let i = 0; i < chunk.length; i++) {
          if (images[i]) drawCard(settledCtx, chunk[i], images[i]);
          if (images[i]?.close) images[i].close();
          if (images[i]?.cleanup) images[i].cleanup();
        }
        onProgress?.(Math.min(1, (start + chunk.length) / layout.entries.length));
        await nextFrame();
      }
    }
    return true;
  }

  async function generatePreview(animate = true) {
    if (!state.photos.length || state.busy) return;
    state.busy = true; state.paused = false; state.renderId++;
    const renderId = state.renderId, options = readOptions();
    state.layout = createLayout(options); state.dirty = false;
    els.stage.classList.add('has-collage'); setStatus('Getting the board ready', 'busy'); setProgress(0); updateUI();
    const bounds = els.stage.getBoundingClientRect(), ratio = options.width / options.height;
    let previewW = Math.min(1800, Math.max(600, Math.floor(bounds.width * Math.min(devicePixelRatio || 1, 2))));
    let previewH = Math.round(previewW / ratio);
    if (previewH > 1400) { previewH = 1400; previewW = Math.round(previewH * ratio); }
    const complete = await renderLayout(els.preview, state.layout, previewW, previewH, renderId, (value) => {
      setProgress(value);
      setStatus(`Adding photos ${Math.round(value * 100)}%`, 'busy');
    }, animate === true);
    if (complete) { setStatus(`${state.photos.length.toLocaleString()} photos on the board`, 'ready'); setProgress(1, false); }
    state.busy = false; updateUI();
  }

  async function downloadPNG() {
    if (!state.layout || state.busy) return;
    const { width, height } = state.layout.options;
    if (width * height > MAX_EXPORT_PIXELS) { alert('This export is over 80 megapixels. Reduce the canvas width or height before exporting.'); return; }
    state.busy = true; state.renderId++;
    const renderId = state.renderId, output = document.createElement('canvas');
    setStatus('Making your download', 'busy'); setProgress(0); updateUI();
    try {
      const complete = await renderLayout(output, state.layout, width, height, renderId, (value) => { setProgress(value); setStatus(`Saving ${Math.round(value * 100)}%`, 'busy'); });
      if (!complete) return;
      const mime = els.exportFormat.value;
      const quality = Number(els.exportQuality.value);
      const blob = await new Promise((resolve) => output.toBlob(resolve, mime, quality));
      if (!blob) throw new Error('The browser could not create the image.');
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      const extension = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1];
      link.href = url; link.download = `scatterboard-${width}x${height}.${extension}`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setStatus('Download ready', 'ready');
    } catch (error) { console.error(error); alert(error.message || 'The export failed. Try a smaller canvas.'); setStatus('Export failed'); }
    finally { output.width = output.height = 1; state.busy = false; setProgress(1, false); updateUI(); }
  }

  async function recordAnimation() {
    if (!state.layout || state.busy || !window.MediaRecorder || !els.preview.captureStream) return;
    const stream = els.preview.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start(250);
    await generatePreview(true);
    await sleep(180);
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    const blob = new Blob(chunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'scatterboard-build.webm'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatus('Video downloaded', 'ready');
  }

  async function renderCurrentLayout() {
    if (!state.layout || state.busy) return;
    state.busy = true; state.renderId++;
    const renderId = state.renderId, options = state.layout.options;
    const bounds = els.stage.getBoundingClientRect(), ratio = options.width / options.height;
    let previewW = Math.min(1800, Math.max(600, Math.floor(bounds.width * Math.min(devicePixelRatio || 1, 2))));
    let previewH = Math.round(previewW / ratio);
    if (previewH > 1400) { previewH = 1400; previewW = Math.round(previewH * ratio); }
    setStatus('Updating the board', 'busy'); setProgress(0); updateUI();
    await renderLayout(els.preview, state.layout, previewW, previewH, renderId, setProgress, false);
    state.busy = false; setProgress(1, false); setStatus(`${state.photos.length.toLocaleString()} photos on the board`, 'ready'); updateSelectionBox(); updateUI();
  }

  async function fileDigest(file) {
    const bytes = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  async function removeDuplicates() {
    if (state.busy || state.photos.length < 2) return;
    state.busy = true; setStatus('Looking for duplicates', 'busy'); setProgress(0); updateUI();
    const seen = new Set(), unique = [];
    for (let index = 0; index < state.photos.length; index++) {
      const photo = state.photos[index];
      try {
        const digest = await fileDigest(photo.file);
        if (!seen.has(digest)) { seen.add(digest); unique.push(photo); }
      } catch (_) { unique.push(photo); }
      setProgress((index + 1) / state.photos.length);
      await nextFrame();
    }
    const removed = state.photos.length - unique.length;
    state.photos = unique; state.keys = new Set(unique.map((photo) => fileKey(photo.file)));
    state.layout = null; state.dirty = false; state.busy = false; setProgress(1, false); updateUI();
    setStatus(removed ? `${removed} duplicate${removed === 1 ? '' : 's'} removed` : 'No duplicates found', 'ready');
    if (removed) await generatePreview(true);
  }

  function canvasMapping() {
    if (!state.layout || !els.preview.width) return null;
    const canvasRect = els.preview.getBoundingClientRect(), stageRect = els.stage.getBoundingClientRect();
    const scale = Math.min(canvasRect.width / els.preview.width, canvasRect.height / els.preview.height);
    const displayWidth = els.preview.width * scale, displayHeight = els.preview.height * scale;
    return { left: canvasRect.left + (canvasRect.width - displayWidth) / 2, top: canvasRect.top + (canvasRect.height - displayHeight) / 2, stageLeft: stageRect.left, stageTop: stageRect.top, width: displayWidth, height: displayHeight };
  }

  function layoutPoint(event) {
    const map = canvasMapping(); if (!map) return null;
    return { x: (event.clientX - map.left) / map.width * state.layout.options.width, y: (event.clientY - map.top) / map.height * state.layout.options.height };
  }

  function findCard(point) {
    if (!point || !state.layout) return null;
    for (let index = state.layout.entries.length - 1; index >= 0; index--) {
      const entry = state.layout.entries[index], dx = point.x - entry.x, dy = point.y - entry.y;
      const c = Math.cos(-entry.angle), s = Math.sin(-entry.angle);
      const localX = dx * c - dy * s, localY = dx * s + dy * c;
      if (Math.abs(localX) <= entry.width / 2 && Math.abs(localY) <= entry.height / 2) return entry;
    }
    return null;
  }

  function updateSelectionBox() {
    if (!state.selected || !els.editMode.checked) { els.selectionBox.hidden = true; return; }
    const map = canvasMapping(); if (!map) return;
    const entry = state.selected, scaleX = map.width / state.layout.options.width, scaleY = map.height / state.layout.options.height;
    const halfW = (Math.abs(Math.cos(entry.angle)) * entry.width / 2 + Math.abs(Math.sin(entry.angle)) * entry.height / 2) * scaleX;
    const halfH = (Math.abs(Math.sin(entry.angle)) * entry.width / 2 + Math.abs(Math.cos(entry.angle)) * entry.height / 2) * scaleY;
    els.selectionBox.hidden = false;
    els.selectionBox.style.left = `${map.left - map.stageLeft + entry.x * scaleX - halfW}px`;
    els.selectionBox.style.top = `${map.top - map.stageTop + entry.y * scaleY - halfH}px`;
    els.selectionBox.style.width = `${halfW * 2}px`; els.selectionBox.style.height = `${halfH * 2}px`;
  }

  els.chooseButton.addEventListener('click', (event) => { event.stopPropagation(); els.fileInput.click(); });
  els.dropZone.addEventListener('click', () => els.fileInput.click());
  els.dropZone.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') els.fileInput.click(); });
  els.fileInput.addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
  for (const eventName of ['dragenter', 'dragover']) els.dropZone.addEventListener(eventName, (event) => { event.preventDefault(); els.dropZone.classList.add('is-dragging'); });
  for (const eventName of ['dragleave', 'drop']) els.dropZone.addEventListener(eventName, (event) => { event.preventDefault(); els.dropZone.classList.remove('is-dragging'); });
  els.dropZone.addEventListener('drop', (event) => addFiles(event.dataTransfer.files));
  els.generate.addEventListener('click', () => generatePreview(true));
  els.download.addEventListener('click', downloadPNG);
  els.replay.addEventListener('click', () => generatePreview(true));
  els.pause.addEventListener('click', () => { state.paused = !state.paused; setStatus(state.paused ? 'Animation paused' : 'Animation resumed', 'busy'); updateUI(); });
  els.record.addEventListener('click', recordAnimation);
  els.shuffle.addEventListener('click', () => { els.seed.value = Math.floor(Math.random() * 999999) + 1; generatePreview(true); });
  els.dedupe.addEventListener('click', removeDuplicates);
  els.pin.addEventListener('click', async () => {
    if (!state.selected || state.busy || !state.layout) return;
    const index = state.layout.entries.indexOf(state.selected);
    if (index >= 0) state.layout.entries.push(state.layout.entries.splice(index, 1)[0]);
    await renderCurrentLayout();
  });
  els.editMode.addEventListener('change', () => { els.stage.classList.toggle('is-editing', els.editMode.checked); updateSelectionBox(); });
  els.safeArea.addEventListener('change', () => { els.safeAreaGuide.hidden = !els.safeArea.checked; });
  els.exportFormat.addEventListener('change', updateUI);
  els.presetGrid.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-width]');
    if (button) applySize(Number(button.dataset.width), Number(button.dataset.height), button);
  });
  els.aspectRatio.addEventListener('change', () => {
    if (els.aspectRatio.value === 'custom') return;
    const [wide, tall] = els.aspectRatio.value.split(':').map(Number);
    const width = clamp(Number(els.canvasWidth.value) || 1080, 800, 12000);
    applySize(width, Math.round(width * tall / wide));
  });
  els.clearButton.addEventListener('click', () => {
    if (state.busy) return;
    state.renderId++; state.photos = []; state.keys.clear(); state.layout = null; state.selected = null; state.dirty = false; state.paused = false;
    els.preview.width = els.preview.height = 1; els.stage.classList.remove('has-collage'); setStatus('Add some photos'); updateUI();
  });
  els.swapSize.addEventListener('click', () => applySize(Number(els.canvasHeight.value), Number(els.canvasWidth.value)));
  [els.overlap, els.rotation, els.border].forEach((input) => input.addEventListener('input', optionsChanged));
  [els.canvasWidth, els.canvasHeight].forEach((input) => input.addEventListener('input', () => { els.aspectRatio.value = 'custom'; clearActivePreset(); optionsChanged(); }));
  [els.background, els.seed, els.shadows, els.texture].forEach((input) => input.addEventListener('change', optionsChanged));
  els.preview.addEventListener('pointerdown', (event) => {
    if (!els.editMode.checked || state.busy) return;
    const point = layoutPoint(event), entry = findCard(point);
    state.selected = entry; updateSelectionBox(); updateUI();
    if (!entry) return;
    state.drag = { entry, startX: point.x, startY: point.y, entryX: entry.x, entryY: entry.y };
    els.preview.setPointerCapture(event.pointerId); event.preventDefault();
  });
  els.preview.addEventListener('pointermove', (event) => {
    if (!state.drag) return;
    const point = layoutPoint(event); if (!point) return;
    const entry = state.drag.entry, width = state.layout.options.width, height = state.layout.options.height;
    const halfW = Math.abs(Math.cos(entry.angle)) * entry.width / 2 + Math.abs(Math.sin(entry.angle)) * entry.height / 2;
    const halfH = Math.abs(Math.sin(entry.angle)) * entry.width / 2 + Math.abs(Math.cos(entry.angle)) * entry.height / 2;
    entry.x = clamp(state.drag.entryX + point.x - state.drag.startX, halfW, width - halfW);
    entry.y = clamp(state.drag.entryY + point.y - state.drag.startY, halfH, height - halfH);
    updateSelectionBox();
  });
  const finishDrag = async () => { if (!state.drag) return; state.drag = null; await renderCurrentLayout(); };
  els.preview.addEventListener('pointerup', finishDrag);
  els.preview.addEventListener('pointercancel', finishDrag);
  addEventListener('resize', updateSelectionBox);
  updateUI();
})();
