(() => {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const stage = byId('art-stage');
  const playButton = byId('play-button');
  const speedRange = byId('speed-range');
  const windButton = byId('wind-button');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const state = { playing: !reducedMotion.matches, speed: 18, angle: 0, wheelAngle: 0, roadOffset: 0, night: false, sound: false };
  let frame = null;
  let previousTime = null;
  let toastTimer;
  let audioContext;
  let audioGain;

  function notify(message) {
    clearTimeout(toastTimer);
    byId('toast').textContent = message;
    byId('toast').classList.add('visible');
    toastTimer = setTimeout(() => byId('toast').classList.remove('visible'), 3000);
  }

  function setPath(id, path) {
    byId(id).setAttribute('d', path);
  }

  // Two-link inverse kinematics keeps both boots connected to the rotating pedals.
  function kneePosition(hip, foot, thighLength, calfLength, side) {
    const dx = foot.x - hip.x;
    const dy = foot.y - hip.y;
    const distance = Math.hypot(dx, dy);
    const along = (thighLength ** 2 - calfLength ** 2 + distance ** 2) / (2 * distance);
    const height = Math.sqrt(Math.max(0, thighLength ** 2 - along ** 2));
    return {
      x: hip.x + along * dx / distance + side * height * dy / distance,
      y: hip.y + along * dy / distance - side * height * dx / distance,
    };
  }

  function updateLeg(prefix, hip, foot, thighLength, calfLength, side) {
    const knee = kneePosition(hip, foot, thighLength, calfLength, side);
    const hipPoint = `${hip.x.toFixed(2)} ${hip.y.toFixed(2)}`;
    const kneePoint = `${knee.x.toFixed(2)} ${knee.y.toFixed(2)}`;
    const footPoint = `${foot.x.toFixed(2)} ${foot.y.toFixed(2)}`;
    setPath(`${prefix}-leg-outline`, `M${hipPoint} ${kneePoint} ${footPoint}`);
    setPath(`${prefix}-thigh`, `M${hipPoint} ${kneePoint}`);
    setPath(`${prefix}-calf`, `M${kneePoint} ${footPoint}`);
    byId(`${prefix}-shoe`).setAttribute('transform', `translate(${footPoint})`);
    if (prefix === 'front') {
      const calfDistance = Math.hypot(foot.x - knee.x, foot.y - knee.y);
      const trimX = knee.x + (foot.x - knee.x) * 7 / calfDistance;
      const trimY = knee.y + (foot.y - knee.y) * 7 / calfDistance;
      setPath('boot-trim', `M${kneePoint} ${trimX.toFixed(2)} ${trimY.toFixed(2)}`);
    }
  }

  function draw() {
    const radius = 21;
    const x = radius * Math.cos(state.angle);
    const y = radius * Math.sin(state.angle);
    const front = { x: 598 + x, y: 324 + y };
    const back = { x: 598 - x, y: 324 - y };
    updateLeg('front', { x: 566, y: 260 }, front, 46, 51, 1);
    updateLeg('back', { x: 551, y: 258 }, back, 55, 55, -1);
    setPath('crank-arm', `M${back.x} ${back.y} ${front.x} ${front.y}`);
    setPath('front-pedal', `M${front.x - 10} ${front.y + 5}h20`);
    setPath('rear-pedal', `M${back.x - 9} ${back.y + 5}h18`);
    const degrees = state.wheelAngle * 180 / Math.PI;
    byId('rear-spokes').setAttribute('transform', `rotate(${degrees})`);
    byId('front-spokes').setAttribute('transform', `rotate(${degrees})`);
    byId('moving-road').setAttribute('transform', `translate(${-state.roadOffset} 0)`);
  }

  function tick(time) {
    frame = null;
    if (!state.playing) return;
    if (previousTime !== null) {
      const elapsed = Math.min((time - previousTime) / 1000, 0.05);
      const rotation = elapsed * (state.speed / 18) * 2.6;
      state.angle = (state.angle + rotation) % (Math.PI * 2);
      // Wrap wheel rotation independently to avoid a jump every pedal revolution.
      state.wheelAngle = (state.wheelAngle + rotation * 1.8) % (Math.PI * 2);
      state.roadOffset = (state.roadOffset + rotation * 1.8 * 78) % 670;
    }
    previousTime = time;
    draw();
    frame = requestAnimationFrame(tick);
  }

  function setPlaying(playing) {
    state.playing = playing;
    stage.classList.toggle('paused', !playing);
    playButton.setAttribute('aria-pressed', String(playing));
    playButton.setAttribute('aria-label', playing ? '暂停骑行' : '继续骑行');
    byId('play-label').textContent = playing ? '暂停骑行' : '继续骑行';
    byId('pause-icon').toggleAttribute('hidden', !playing);
    byId('play-icon').toggleAttribute('hidden', playing);
    byId('ride-status').textContent = playing ? (state.speed >= 30 ? '大圣正在追风骑行' : '大圣正在悠哉骑行') : '歇一歇，看看沿途的风景';
    previousTime = null;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = playing && !document.hidden ? requestAnimationFrame(tick) : null;
  }

  function setSpeed() {
    state.speed = Number(speedRange.value);
    byId('speed-value').textContent = String(state.speed);
    speedRange.setAttribute('aria-valuetext', `${state.speed} 公里每小时`);
    const progress = (state.speed - 8) / 32 * 100;
    speedRange.style.backgroundImage = `linear-gradient(to right, #768966 0%, #768966 ${progress}%, #d6dcc8 ${progress}%, #d6dcc8 100%)`;
    stage.style.setProperty('--ride-duration', `${(2.6 * 18 / state.speed).toFixed(2)}s`);
    if (state.playing) byId('ride-status').textContent = state.speed >= 30 ? '大圣正在追风骑行' : '大圣正在悠哉骑行';
  }

  function setNight(night) {
    state.night = night;
    stage.classList.toggle('night', night);
    byId('day-button').classList.toggle('selected', !night);
    byId('night-button').classList.toggle('selected', night);
    byId('day-button').setAttribute('aria-pressed', String(!night));
    byId('night-button').setAttribute('aria-pressed', String(night));
    byId('art-description').textContent = `戴着金箍的孙悟空穿金色铠甲、虎皮裙和红披风，背着金箍棒，骑着绿色自行车穿过${night ? '月光、星星与夜色中的远山' : '远山、云朵与草地'}。`;
  }

  function createWind() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('Audio unavailable');
    audioContext = new AudioContextClass();
    const buffer = audioContext.createBuffer(2, audioContext.sampleRate * 4, audioContext.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        last = (last + (Math.random() * 2 - 1) * 0.02) / 1.02;
        data[i] = last * 3.5 * (0.7 + 0.3 * Math.sin(i / data.length * Math.PI * 2));
      }
    }
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = audioContext.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    audioGain = audioContext.createGain();
    audioGain.gain.value = 0;
    source.connect(filter).connect(audioGain).connect(audioContext.destination);
    source.start();
  }

  async function toggleWind() {
    windButton.disabled = true;
    try {
      if (!audioContext) createWind();
      await audioContext.resume();
      state.sound = !state.sound;
      audioGain.gain.cancelScheduledValues(audioContext.currentTime);
      audioGain.gain.setTargetAtTime(state.sound ? 0.18 : 0, audioContext.currentTime, 0.25);
      windButton.setAttribute('aria-pressed', String(state.sound));
      windButton.querySelector('span').textContent = state.sound ? '风声相伴' : '听听风声';
      notify(state.sound ? '风声已开启，让心跟着风慢下来' : '风声已关闭');
    } catch {
      state.sound = false;
      windButton.setAttribute('aria-pressed', 'false');
      notify('当前浏览器暂不支持播放风声');
    } finally {
      windButton.disabled = false;
    }
  }

  function downloadArt() {
    const svg = byId('ride-art').cloneNode(true);
    svg.removeAttribute('class');
    svg.setAttribute('width', '1200');
    svg.setAttribute('height', '470');
    svg.setAttribute('aria-label', '孙悟空骑自行车 — 大圣骑行');
    const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    background.setAttribute('width', '1200');
    background.setAttribute('height', '470');
    background.setAttribute('fill', state.night ? '#222f30' : '#f1f2e8');
    svg.insertBefore(background, svg.firstChild);
    // Embed the scene rules so exported SVG remains self-contained, including night mode.
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = `.night-stars{opacity:${state.night ? 1 : 0}}.sun-halo{opacity:${state.night ? 0.15 : 1}}`;
    if (state.night) {
      style.textContent += '.sun-disc{mask:url(#moon-mask);fill:#e3c477;opacity:.85}.far-hills{fill:#3b5147}.middle-hills{fill:#47634f}.mountain-lines{stroke:#678364;opacity:.4}.ground-fill{fill:#5a7353}.ground-line{stroke:#77926a}.ground-dashes{stroke:#758565}.wind-lines{stroke:#7d9275}.clouds{opacity:.45}';
    }
    // Freeze CSS-driven details at the current pose as well as the pedals and wheels.
    for (const id of ['cape', 'tail']) {
      const transform = getComputedStyle(byId(id)).transform;
      if (transform !== 'none') svg.querySelector(`#${id}`).style.transform = transform;
      svg.querySelector(`#${id}`).style.transformOrigin = getComputedStyle(byId(id)).transformOrigin;
    }
    const cloudTransform = getComputedStyle(document.querySelector('.clouds')).transform;
    if (cloudTransform !== 'none') svg.querySelector('.clouds').style.transform = cloudTransform;
    svg.insertBefore(style, svg.firstChild);
    const data = new XMLSerializer().serializeToString(svg);
    const blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n', data], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `大圣骑行-${state.night ? '月下夜骑' : '山野日行'}.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('SVG 已下载，把这份自在带走吧');
  }

  playButton.addEventListener('click', () => setPlaying(!state.playing));
  speedRange.addEventListener('input', setSpeed);
  byId('day-button').addEventListener('click', () => setNight(false));
  byId('night-button').addEventListener('click', () => setNight(true));
  windButton.addEventListener('click', toggleWind);
  byId('download-button').addEventListener('click', downloadArt);
  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
    event.preventDefault();
    setPlaying(!state.playing);
  });
  document.addEventListener('visibilitychange', () => {
    previousTime = null;
    if (document.hidden) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    } else if (state.playing && frame === null) {
      frame = requestAnimationFrame(tick);
    }
  });
  reducedMotion.addEventListener('change', (event) => {
    if (event.matches) setPlaying(false);
  });
  document.querySelectorAll('.main-nav a').forEach((link) => {
    link.addEventListener('click', () => {
      document.querySelectorAll('.main-nav a').forEach((item) => item.classList.remove('active'));
      link.classList.add('active');
    });
  });

  draw();
  setSpeed();
  setPlaying(state.playing);
})();
