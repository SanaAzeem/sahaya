(function () {
  // ---------- settings you can change later ----------
  const MEDIUM = 0.13;     // scream score that starts the countdown
  const HIGH = 0.60;       // scream score that alerts instantly
  const LOUD_GATE = 25;    // sounds quieter than this (loudness %) are ignored
  const COUNTDOWN = 4;     // seconds to cancel a false alarm
  const COOLDOWN_MS = 15000; // pause after an alert or cancel

  const MODEL_URLS = [
    ['/model/model.json', {}],   // self-hosted copy (see scripts/fetch-model.js)
    ['https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1', { fromTFHub: true }],
    ['https://www.kaggle.com/models/google/yamnet/tfJs/tfjs/1', { fromTFHub: true }]
  ];
  const CLASS_MAP_URL =
    'https://raw.githubusercontent.com/tensorflow/models/master/research/audioset/yamnet/yamnet_class_map.csv';
  const SAMPLES = 15600;

  const stage = document.getElementById('stage');
  const orb = document.getElementById('orb');
  const orbText = document.getElementById('orbText');
  const statusText = document.getElementById('statusText');
  const hint = document.querySelector('.hint');

  // ---------- live readout under the hint text ----------
  const panel = document.createElement('div');
  panel.className = 'pn';
  const mark = (p) => '<b style="left:' + p + '%"></b>';
  panel.innerHTML =
    '<div class="row"><span>Loudness</span><span id="levelNum">0%</span></div>' +
    '<div class="bar"><em id="levelBar" style="background:#4dffb8"></em>' + mark(LOUD_GATE) + '</div>' +
    '<div class="row gap"><span>Scream score (when loud)</span><span id="scoreNum">0%</span></div>' +
    '<div class="bar"><em id="scoreBar" style="background:#a97dff"></em>' + mark(MEDIUM * 100) + mark(HIGH * 100) + '</div>' +
    '<p id="heardText">Hearing: -</p>' +
    '<p id="decisionText" style="color:#4dffb8">Waiting</p>' +
    '<p id="peakText" class="s">Highest alert score: 0%</p>' +
    '<p id="modelText" class="s"></p>' +
    '<div id="logBox"></div>';
  hint.insertAdjacentElement('afterend', panel);

  const $ = (id) => panel.querySelector('#' + id);
  const levelBar = $('levelBar'), levelNum = $('levelNum');
  const scoreBar = $('scoreBar'), scoreNum = $('scoreNum');
  const heardText = $('heardText'), peakText = $('peakText'), modelText = $('modelText');
  const decisionText = $('decisionText'), logBox = $('logBox');

  // ---------- full-screen countdown and alert screen (looks are in index.html) ----------
  const overlay = document.createElement('div');
  overlay.className = 'ov';
  overlay.setAttribute('role', 'alertdialog');
  overlay.innerHTML =
    '<svg class="ovscene" viewBox="0 0 600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
    '<defs><g id="ovfig"><ellipse cx="-3" cy="-330" rx="15" ry="19"/><path d="M-2 -332C22 -338 48 -332 74 -314C50 -322 30 -318 -2 -318Z"/><path d="M-2 -322C22 -324 44 -316 64 -300C42 -308 26 -306 -2 -310Z"/><path d="M-2 -344C22 -354 46 -350 66 -340C46 -342 28 -338 -2 -332Z"/><path d="M-8 -312C-8 -304 -8 -298 -12 -293C-22 -288 -28 -280 -28 -266C-28 -250 -26 -236 -24 -222C-34 -210 -42 -196 -44 -180L-36 -178C-34 -190 -30 -198 -20 -206C-18 -190 -18 -170 -20 -150C-24 -130 -30 -100 -38 -72C-38 -50 -36 -28 -32 -12C-42 -10 -52 -6 -54 0L-22 0C-22 -24 -20 -46 -14 -66C-10 -48 -2 -28 6 -10L2 0L28 0C30 -8 28 -12 24 -16C20 -34 20 -52 24 -68C46 -72 74 -86 98 -110C80 -112 66 -118 56 -128C40 -140 34 -160 32 -190C32 -220 30 -250 24 -272C20 -282 12 -290 6 -298C6 -304 4 -310 4 -312Z"/></g><radialGradient id="ovvp"><stop offset="0" stop-color="#a97dff" stop-opacity=".4"/>' +
    '<stop offset="1" stop-color="#a97dff" stop-opacity="0"/></radialGradient></defs>' +
    '<circle cx="300" cy="380" r="300" fill="url(#ovvp)"/><path class="ovgr" d="M300 380L-900 1000M300 380L-600 1000M300 380L-300 1000M300 380L0 1000M300 380L150 1000M300 380L300 1000M300 380L450 1000M300 380L600 1000M300 380L900 1000M300 380L1200 1000M300 380L1500 1000M0 140L300 380M600 100L300 380M-200 398H800M-200 420H800M-200 448H800M-200 486H800M-200 540H800M-200 616H800M-200 720H800M-200 860H800M-200 1000H800"/>' +
    '<g transform="translate(300 543) scale(.5)"><use class="ovfg" href="#ovfig"/></g></svg>' +
    '<div class="ovvg"></div><div class="ovalarm"></div><div class="ovflash"></div>' +
    '<div id="ovTitle" class="ovtitle"></div><div id="ovNum" class="ovnum"></div>' +
    '<div class="ovbot"><div id="ovText" class="ovtext"></div><button id="ovBtn" class="ovbtn" type="button"></button></div>';
  document.body.appendChild(overlay);
  const ovTitle = overlay.querySelector('#ovTitle'), ovNum = overlay.querySelector('#ovNum');
  const ovText = overlay.querySelector('#ovText'), ovBtn = overlay.querySelector('#ovBtn');
  function setOv(m) { overlay.className = 'ov ' + m; overlay.style.setProperty('--cd', COUNTDOWN + 's'); }
  function tickNum() { ovNum.classList.remove('tk'); void ovNum.offsetWidth; ovNum.classList.add('tk'); }

  // ---------- state ----------
  let listening = false;
  let stream = null, ctx = null, analyser = null, big = null, raf = null, timer = null;
  let model = null, names = null, idx = null, busy = false, peak = 0;
  let state = 'idle';            // idle | countdown | alerted | cooldown
  let remaining = 0, cdTimer = null;
  const events = [];

    let wakeLock = null;
  async function keepScreenOn() {
    try {
      if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) { console.error('Wake lock failed', e); }
  }
  function releaseScreen() {
    if (wakeLock) { wakeLock.release(); wakeLock = null; }
  }
  document.addEventListener('visibilitychange', () => {
    if (listening && document.visibilityState === 'visible') keepScreenOn();
  });

  function setUI(on) {
    stage.classList.toggle('on', on);
    orbText.textContent = on ? 'GUARDING' : 'START';
    statusText.textContent = on ? 'Guard mode is on' : 'Guard mode is off';
  }

  function nowText() { return new Date().toLocaleTimeString(); }
  function logEvent(text) {
    events.unshift(nowText() + '  ' + text);
    logBox.innerHTML = '<div style="margin-bottom:4px;">Event log</div>' +
      events.slice(0, 5).map((e) => '<div>' + e + '</div>').join('');
  }

  // ---------- countdown and alert ----------
  function startCooldown() {
    state = 'cooldown';
    setOv('');
    overlay.style.display = 'none';
    setTimeout(() => { if (state === 'cooldown') state = 'idle'; }, COOLDOWN_MS);
  }

  function startCountdown() {
    state = 'countdown';
    remaining = COUNTDOWN;
    ovTitle.textContent = 'POSSIBLE EMERGENCY HEARD';
    ovTitle.style.color = '#ff9a3c';
    ovNum.textContent = remaining;
    ovText.textContent = 'Alert will be sent when the countdown ends. Press Cancel if this is a false alarm.';
    ovBtn.textContent = 'CANCEL';
    ovBtn.onclick = cancelCountdown;
    overlay.style.display = 'flex';
    setOv('count'); tickNum();
    logEvent('Countdown started');
    if (navigator.vibrate) navigator.vibrate(200);
    cdTimer = setInterval(() => {
      remaining -= 1;
      ovNum.textContent = remaining; tickNum();
      if (navigator.vibrate) navigator.vibrate(100);
      if (remaining <= 0) {
        clearInterval(cdTimer); cdTimer = null;
        triggerAlert('Countdown finished');
      }
    }, 1000);
  }

  function cancelCountdown() {
    if (cdTimer) { clearInterval(cdTimer); cdTimer = null; }
    logEvent('Cancelled by user (false alarm)');
    startCooldown();
  }

  function triggerAlert(reason) {
    if (cdTimer) { clearInterval(cdTimer); cdTimer = null; }
    state = 'alerted';
    logEvent('ALERT TRIGGERED: ' + reason);
    ovTitle.textContent = 'ALERT TRIGGERED';
    ovTitle.style.color = '#ff3d6e';
    ovNum.textContent = '!';
    ovText.textContent = 'Demo mode: the Telegram message will be connected in a later step. (' + reason + ')';
    ovBtn.textContent = 'BACK TO LISTENING';
    ovBtn.onclick = startCooldown;
    overlay.style.display = 'flex';
    setOv('hit');
    if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
    ovText.textContent = 'Sending alert to your contact...';
    window.sendSahayaAlert(reason).then((ev) => {
      ovText.textContent = ev.telegram === 'sent'
        ? 'Alert sent to your contact on Telegram. (' + reason + ')'
        : 'Alert was not delivered: ' + ev.telegram;
      if (ev.telegram === 'sent') setOv('sent');
      logEvent('Telegram: ' + ev.telegram);
    });  }

  // ---------- load the sound model (only once) ----------
  async function loadModel() {
    if (model && names) return;
    modelText.style.color = '#9d98c0';
    modelText.textContent = 'Loading sound model... the first time can take up to a minute.';
    let csv = '';
    for (const u of ['/yamnet_class_map.csv', CLASS_MAP_URL]) {
      try {
        const r = await fetch(u);
        if (r.ok) { csv = await r.text(); if (csv.trim()) break; }
      } catch (e) { /* try the next source */ }
    }
    if (!csv.trim()) throw new Error('Could not load the class list');
    names = csv.trim().split('\n').slice(1).map((line) => {
      const m = line.replace(/\r/g, '').match(/^(\d+),([^,]*),(.*)$/);
      return m ? m[3].replace(/^"|"$/g, '') : '';
    });
    let lastErr = null;
    for (const [url, opts] of MODEL_URLS) {
      try { model = await tf.loadGraphModel(url, opts); break; }
      catch (e) { lastErr = e; console.error('Model load failed for', url, e); }
    }
    if (!model) throw lastErr || new Error('Could not load the model');
    idx = { scream: names.indexOf('Screaming') };
    if (idx.scream < 0) throw new Error('Screaming class not found in class list');
  }

  function loudnessPct(samples) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / samples.length);
    const db = 20 * Math.log10(rms || 1e-6);
    return Math.max(0, Math.min(100, Math.round(((db + 60) / 60) * 100)));
  }

  // ---------- microphone ----------
  async function startMic() {
    listening = true;
    peak = 0;
    state = 'idle';
    setUI(true);
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
    } catch (err) {
      listening = false;
      setUI(false);
      statusText.textContent = 'Microphone blocked';
      hint.textContent = 'Please allow the microphone: click the lock icon next to the address bar, allow Microphone, then press START again.';
      return;
    }
    if (!listening) { stream.getTracks().forEach((t) => t.stop()); stream = null; return; }
    ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    await ctx.resume();
    keepScreenOn();
    const source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 32768;
    source.connect(analyser);
    big = new Float32Array(analyser.fftSize);
    hint.textContent = 'Listening. Speak, clap or play a scream sound.';
    draw();
    try {
      await loadModel();
    } catch (e) {
      modelText.style.color = '#ff3d6e';
      modelText.textContent = 'Model failed to load: ' + (e && e.message ? e.message : e);
      return;
    }
    if (!listening) return;
    modelText.textContent = 'Sound model ready.';
    timer = setInterval(analyse, 500);
  }

  function draw() {
    analyser.getFloatTimeDomainData(big);
    const pct = loudnessPct(big.subarray(big.length - 1024));
    levelBar.style.width = pct + '%';
    levelBar.style.background = pct < 50 ? '#4dffb8' : pct < 75 ? '#ff9a3c' : '#ff3d6e';
    levelNum.textContent = pct + '%';
    stage.style.setProperty('--lv', Math.min(1, pct / 80).toFixed(2));
    raf = requestAnimationFrame(draw);
  }

  // ---------- run the model and decide ----------
  async function analyse() {
    if (!listening || !model || busy) return;
    busy = true;
    try {
      const slice = big.slice(big.length - SAMPLES);
      const loud = loudnessPct(slice);
      const input = tf.tensor1d(slice);
      const res = await model.executeAsync(input);
      const outs = Array.isArray(res) ? res : [res];
      const sc = outs.find((t) => t.shape[t.shape.length - 1] === 521);
      const arr = await sc.data();
      input.dispose();
      outs.forEach((t) => t.dispose());

      const frames = arr.length / 521;
      let scream = 0, topI = 0, topV = 0;
      for (let f = 0; f < frames; f++) {
        for (let c = 0; c < 521; c++) {
          const v = arr[f * 521 + c];
          if (v > topV) { topV = v; topI = c; }
        }
        scream = Math.max(scream, arr[f * 521 + idx.scream]);
      }

      const gated = loud >= LOUD_GATE;
      const score = gated ? scream : 0;
      const pct = Math.round(score * 100);
      peak = Math.max(peak, pct);
      scoreBar.style.width = pct + '%';
      scoreNum.textContent = pct + '%';
      heardText.textContent = 'Hearing: ' + names[topI] + ' (' + Math.round(topV * 100) + '%)';
      peakText.textContent = 'Highest alert score: ' + peak + '%';

      if (state === 'idle') {
        if (!gated) {
          decisionText.textContent = 'Too quiet, ignored';
          decisionText.style.color = '#9d98c0';
        } else if (score >= HIGH) {
          decisionText.textContent = 'High score: instant alert';
          decisionText.style.color = '#ff3d6e';
          triggerAlert('High scream score ' + pct + '%');
        } else if (score >= MEDIUM) {
          decisionText.textContent = 'Medium score: countdown';
          decisionText.style.color = '#ff9a3c';
          startCountdown();
        } else {
          decisionText.textContent = 'Normal';
          decisionText.style.color = '#4dffb8';
        }
      } else {
        decisionText.textContent = 'Paused (' + state + ')';
        decisionText.style.color = '#9d98c0';
      }
    } catch (e) {
      console.error(e);
      modelText.style.color = '#ff3d6e';
      modelText.textContent = 'Listening error: ' + (e && e.message ? e.message : e);
    }
    busy = false;
  }

  function stopMic() {
  releaseScreen();
    listening = false;
    setUI(false);
    if (raf) cancelAnimationFrame(raf);
    if (timer) clearInterval(timer);
    if (cdTimer) { clearInterval(cdTimer); cdTimer = null; }
    overlay.style.display = 'none';
    state = 'idle';
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close();
    stream = ctx = analyser = raf = timer = null;
    levelBar.style.width = '0%'; levelNum.textContent = '0%'; stage.style.setProperty('--lv', '0');
    scoreBar.style.width = '0%'; scoreNum.textContent = '0%';
    heardText.textContent = 'Hearing: -';
    decisionText.textContent = 'Waiting';
    decisionText.style.color = '#9d98c0';
    hint.textContent = 'Guard mode is off.';
  }

  orb.addEventListener('click', () => {
    if (!listening) startMic(); else stopMic();
  });
})();