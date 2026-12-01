const isResultPage = document.body.classList.contains('result-page');

if (isResultPage) initResultPage();
else initEditor();

function initEditor() {
  const fileInput = document.querySelector('#fileInput');
  const dropzone = document.querySelector('#dropzone');
  const canvas = document.querySelector('#canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const output = document.querySelector('#ascii');
  const empty = document.querySelector('#empty');
  const status = document.querySelector('#status');
  const widthInput = document.querySelector('#width');
  const contrastInput = document.querySelector('#contrast');
  const sensitivityInput = document.querySelector('#sensitivity');
  const invertInput = document.querySelector('#invert');
  const processButton = document.querySelector('#process');
  const downloadButton = document.querySelector('#download');
  const copyButton = document.querySelector('#copy');
  const viewResult = document.querySelector('#viewResult');
  const chars = 'Ñ@#W$9876543210?!abc;:+=-,._ ';
  let imageFile = null;
  let processedImage = null;
  let art = '';
  let processGeneration = 0;
  let sensitivityTimer = 0;

  function render(isolatedImage) {
    const columns = Number(widthInput.value);
    const rows = Math.max(1, Math.round(columns * isolatedImage.height / isolatedImage.width * 0.48));
    canvas.width = columns;
    canvas.height = rows;
    ctx.clearRect(0, 0, columns, rows);
    ctx.drawImage(isolatedImage, 0, 0, columns, rows);
    const pixels = ctx.getImageData(0, 0, columns, rows).data;
    const contrast = Number(contrastInput.value);
    const invert = invertInput.checked;
    const lines = [];
    for (let y = 0; y < rows; y++) {
      let line = '';
      for (let x = 0; x < columns; x++) {
        const i = (y * columns + x) * 4;
        if (pixels[i + 3] < 32) { line += ' '; continue; }
        let brightness = (pixels[i] * .299 + pixels[i + 1] * .587 + pixels[i + 2] * .114) / 255;
        brightness = Math.max(0, Math.min(1, (brightness - .5) * contrast + .5));
        if (invert) brightness = 1 - brightness;
        line += chars[Math.min(chars.length - 1, Math.floor(brightness * chars.length))];
      }
      lines.push(line);
    }
    art = lines.join('\n');
    output.textContent = art;
    output.style.display = 'block';
    empty.style.display = 'none';
    status.textContent = `${columns} × ${rows} characters · subject isolated`;
    document.querySelector('#widthValue').textContent = columns;
    document.querySelector('#contrastValue').textContent = contrast.toFixed(1);
    downloadButton.disabled = false;
    copyButton.disabled = false;
    viewResult.hidden = false;
    try { sessionStorage.setItem('mono-ascii-art', art); } catch { /* The result page receives art in its URL. */ }
  }

  function loadFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    processGeneration++;
    clearTimeout(sensitivityTimer);
    if (processedImage) processedImage.close();
    processedImage = null;
    imageFile = file;
    art = '';
    output.style.display = 'none';
    empty.style.display = 'block';
    downloadButton.disabled = true;
    copyButton.disabled = true;
    viewResult.hidden = true;
    processButton.disabled = false;
    processButton.textContent = 'Remove background & convert';
    document.querySelector('#fileName').textContent = file.name;
    status.textContent = 'Image ready to process';
  }

  function estimateBackground(data, width, height) {
    const bins = new Map();
    const sample = (x, y) => {
      const index = (y * width + x) * 4;
      const r = data[index], g = data[index + 1], b = data[index + 2];
      const key = `${r >> 5},${g >> 5},${b >> 5}`;
      let bin = bins.get(key);
      if (!bin) bins.set(key, bin = { count: 0, r: 0, g: 0, b: 0 });
      bin.count++;
      bin.r += r; bin.g += g; bin.b += b;
    };
    const step = Math.max(1, Math.floor(Math.max(width, height) / 320));
    for (let x = 0; x < width; x += step) {
      sample(x, 0);
      sample(x, height - 1);
    }
    for (let y = step; y < height - 1; y += step) {
      sample(0, y);
      sample(width - 1, y);
    }
    let dominant = { count: 0 };
    for (const bin of bins.values()) if (bin.count > dominant.count) dominant = bin;
    return [dominant.r / dominant.count, dominant.g / dominant.count, dominant.b / dominant.count];
  }

  async function makeCutout(file, threshold) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const source = document.createElement('canvas');
    source.width = width;
    source.height = height;
    const sourceContext = source.getContext('2d', { willReadFrequently: true });
    sourceContext.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const pixels = sourceContext.getImageData(0, 0, width, height);
    const data = pixels.data;
    const [bgR, bgG, bgB] = estimateBackground(data, width, height);
    const total = width * height;
    const background = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0, tail = 0;
    const isSimilar = index => {
      const i = index * 4;
      const dr = data[i] - bgR, dg = data[i + 1] - bgG, db = data[i + 2] - bgB;
      return Math.sqrt(dr * dr + dg * dg + db * db) <= threshold;
    };
    const enqueue = index => {
      if (!background[index] && isSimilar(index)) {
        background[index] = 1;
        queue[tail++] = index;
      }
    };

    for (let x = 0; x < width; x++) {
      enqueue(x);
      enqueue((height - 1) * width + x);
    }
    for (let y = 1; y < height - 1; y++) {
      enqueue(y * width);
      enqueue(y * width + width - 1);
    }
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      if (x > 0) enqueue(index - 1);
      if (x + 1 < width) enqueue(index + 1);
      if (index >= width) enqueue(index - width);
      if (index + width < total) enqueue(index + width);
    }

    const feather = 22;
    for (let index = 0; index < total; index++) {
      const i = index * 4;
      if (background[index]) {
        data[i + 3] = 0;
        continue;
      }
      const x = index % width;
      const edge = (x > 0 && background[index - 1]) ||
        (x + 1 < width && background[index + 1]) ||
        (index >= width && background[index - width]) ||
        (index + width < total && background[index + width]);
      if (edge) {
        const dr = data[i] - bgR, dg = data[i + 1] - bgG, db = data[i + 2] - bgB;
        const distance = Math.sqrt(dr * dr + dg * dg + db * db);
        if (distance < threshold + feather) {
          data[i + 3] = Math.round(255 * Math.max(0, (distance - threshold) / feather));
        }
      }
    }
    sourceContext.putImageData(pixels, 0, 0);
    return createImageBitmap(source);
  }

  async function processImage() {
    if (!imageFile) return;
    const generation = ++processGeneration;
    processButton.disabled = true;
    processButton.textContent = 'Removing background…';
    status.textContent = 'Finding the background color at the image edges…';
    try {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const isolatedImage = await makeCutout(imageFile, Number(sensitivityInput.value));
      if (generation !== processGeneration) {
        isolatedImage.close();
        return;
      }
      if (processedImage) processedImage.close();
      processedImage = isolatedImage;
      render(isolatedImage);
      processButton.disabled = false;
      processButton.textContent = 'Process image again';
    } catch (error) {
      if (generation !== processGeneration) return;
      console.error(error);
      status.textContent = 'Could not process this image in your browser.';
      processButton.disabled = false;
      processButton.textContent = 'Try again';
    }
  }

  fileInput.addEventListener('change', () => loadFile(fileInput.files[0]));
  for (const control of [widthInput, contrastInput, invertInput]) {
    control.addEventListener('input', () => { if (processedImage) render(processedImage); });
  }
  sensitivityInput.addEventListener('input', () => {
    document.querySelector('#sensitivityValue').textContent = sensitivityInput.value;
    if (processedImage) {
      status.textContent = 'Updating background removal…';
      clearTimeout(sensitivityTimer);
      sensitivityTimer = setTimeout(processImage, 180);
    }
  });
  processButton.addEventListener('click', processImage);
  viewResult.addEventListener('click', () => {
    const resultWindow = window.open(makeResultUrl(art), '_blank');
    if (resultWindow) resultWindow.focus();
    else status.textContent = 'Allow pop-ups to open the portrait in a new tab.';
  });
  dropzone.addEventListener('dragover', event => { event.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', event => {
    event.preventDefault();
    dropzone.classList.remove('dragover');
    loadFile(event.dataTransfer.files[0]);
  });
  downloadButton.addEventListener('click', () => downloadArt(art));
  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(art);
      copyButton.textContent = 'Copied!';
      setTimeout(() => copyButton.textContent = 'Copy art', 1400);
    } catch { status.textContent = 'Clipboard access unavailable'; }
  });
}

function initResultPage() {
  const canvas = document.querySelector('#portraitCanvas');
  const ctx = canvas.getContext('2d');
  const glow = document.querySelector('#portraitGlow');
  const empty = document.querySelector('#resultEmpty');
  const status = document.querySelector('#resultStatus');
  const save = document.querySelector('#saveResult');
  let text = '';
  let particles = [];
  let width = 0, height = 0, dpr = 1, fontSize = 6, cellWidth = 4, cellHeight = 7;
  let pointer = { x: -1000, y: -1000, speed: 0, previousX: -1000, previousY: -1000 };
  let lastFrame = 0;

  function showArt(value) {
    if (!value) return;
    text = value;
    empty.hidden = true;
    status.textContent = 'Move your pointer through the portrait';
    save.disabled = false;
    resize();
  }

  const hashArt = decodeArt(location.hash.slice(1));
  if (hashArt) showArt(hashArt);
  else {
    try { showArt(sessionStorage.getItem('mono-ascii-art')); } catch { /* The viewer can open without stored art. */ }
  }
  if (!text) status.textContent = 'No portrait data. Go back and convert an image first.';
  save.addEventListener('click', () => downloadArt(text));

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!text) return;
    const lines = text.split('\n');
    const columns = Math.max(...lines.map(line => line.length));
    const rows = lines.length;
    fontSize = Math.max(2, Math.min((width - 30) / Math.max(1, columns * .62), (height - 36) / Math.max(1, rows * 1.2)));
    cellWidth = fontSize * .62;
    cellHeight = fontSize * 1.2;
    const left = (width - columns * cellWidth) / 2;
    const top = (height - rows * cellHeight) / 2;
    particles = [];
    lines.forEach((line, row) => {
      for (let column = 0; column < line.length; column++) {
        const character = line[column];
        if (character !== ' ') particles.push({ character, x: left + column * cellWidth, y: top + row * cellHeight, dx: 0, dy: 0, vx: 0, vy: 0, phase: Math.random() * Math.PI * 2 });
      }
    });
  }

  function movePointer(event) {
    const distance = Math.hypot(event.clientX - pointer.previousX, event.clientY - pointer.previousY);
    pointer.speed = Math.min(5, distance / 7);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.previousX = event.clientX;
    pointer.previousY = event.clientY;
    glow.style.setProperty('--pointer-x', `${pointer.x}px`);
    glow.style.setProperty('--pointer-y', `${pointer.y}px`);
    glow.classList.add('active');
  }

  function draw(time) {
    requestAnimationFrame(draw);
    const delta = lastFrame ? Math.min(2.5, (time - lastFrame) / 16.67) : 1;
    lastFrame = time;
    pointer.speed *= .92;
    ctx.clearRect(0, 0, width, height);
    if (!particles.length) return;

    const radius = Math.min(165, Math.max(78, Math.min(width, height) * .14));
    const radiusSquared = radius * radius;
    ctx.font = `${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (const particle of particles) {
      const px = particle.x + particle.dx;
      const py = particle.y + particle.dy;
      const mx = px - pointer.x;
      const my = py - pointer.y;
      const distanceSquared = mx * mx + my * my;
      let influence = 0;
      if (distanceSquared < radiusSquared) {
        const distance = Math.sqrt(distanceSquared) || 1;
        influence = 1 - distance / radius;
        const force = influence * influence * (.9 + pointer.speed * .35) * delta;
        const nx = mx / distance, ny = my / distance;
        // A small sideways force gives the characters a fluid, orbiting drift.
        particle.vx += (nx - ny * .28) * force;
        particle.vy += (ny + nx * .28) * force;
      }
      particle.vx += -particle.dx * .032 * delta;
      particle.vy += -particle.dy * .032 * delta;
      particle.vx *= Math.pow(.84, delta);
      particle.vy *= Math.pow(.84, delta);
      particle.dx += particle.vx * delta;
      particle.dy += particle.vy * delta;
      const alpha = .76 + Math.sin(time * .001 + particle.phase) * .08;
      ctx.fillStyle = influence > .03
        ? `rgba(185, 235, 255, ${Math.min(1, alpha + influence * .22)})`
        : `rgba(239, 241, 239, ${alpha})`;
      ctx.fillText(particle.character, particle.x + particle.dx, particle.y + particle.dy);
    }
  }

  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', movePointer);
  window.addEventListener('pointerleave', () => {
    pointer.x = -1000;
    pointer.y = -1000;
    glow.classList.remove('active');
  });
  resize();
  requestAnimationFrame(draw);
}

function makeResultUrl(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return `result.html#${btoa(binary)}`;
}

function decodeArt(encoded) {
  if (!encoded) return '';
  try {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

function downloadArt(text) {
  if (!text) return;
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ascii-art.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
