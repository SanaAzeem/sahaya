(function () {
  // ---------- settings you can change later ----------
  const MEDIUM = 0.13;     // scream score that starts the countdown
  const HIGH = 0.60;       // scream score that alerts instantly
  const LOUD_GATE = 25;    // sounds quieter than this (loudness %) are ignored
  const COUNTDOWN = 10;    // seconds to cancel a false alarm
  const COOLDOWN_MS = 15000; // pause after an alert or cancel

  const MODEL_URLS = [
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

  // ---------- panel under the hint text ----------
  const panel = document.createElement('div');
  panel.style.cssText = 'margin:22px auto 0;max-width:340px;text-align:left;';
  const barBox = 'position:relative;height:14px;border-radius:999px;background:rgba(255,255,255,0.1);overflow:hidden;';
  const rowCss = 'display:flex;justify-content:space-between;font-size:0.85rem;color:#9aa4c7;margin:0 0 6px;';
  const mark = (p) => '<div style="position:absolute;top:0;bottom:0;left:' + p + '%;width:2px;background:rgba(255,255,255,0.7);"></div>';
  panel.innerHTML =
    '<div style="' + rowCss + '"><span>Loudness</span><span id="levelNum">0%</span></div>' +
    '<div style="' + barBox + '"><div id="levelBar" style="height:100%;width:0%;border-radius:999px;background:#2ee59d;transition:width 0.08s;"></div>' + mark(LOUD_GATE) + '</div>' +
    '<div style="' + rowCss + 'margin-top:18px;"><span>Alert score (scream, only when loud)</span><span id="scoreNum">0%</span></div>' +
    '<div style="' + barBox + '"><div id="scoreBar" style="height:100%;width:0%;border-radius:999px;background:#7c5cff;transition:width 0.2s;"></div>' + mark(MEDIUM * 100) + mark(HIGH * 100) + '</div>' +
    '<p id="heardText" style="margin-top:14px;font-size:0.95rem;">Hearing: -</p>' +
    '<p id="decisionText" style="margin-top:4px;font-size:0.9rem;color:#2ee59d;">Waiting</p>' +
    '<p id="peakText" style="margin-top:4px;font-size:0.85rem;color:#9aa4c7;">Highest alert score: 0%</p>' +
    '<p id="modelText" style="margin-top:10px;font-size:0.85rem;color:#9aa4c7;"></p>' +
    '<div id="logBox" style="margin-top:14px;font-size:0.82rem;color:#9aa4c7;"></div>';
  hint.insertAdjacentElement('afterend', panel);

  const $ = (id) => panel.querySelector('#' + id);
  const levelBar = $('levelBar'), levelNum = $('levelNum');
  const scoreBar = $('scoreBar'), scoreNum = $('scoreNum');
  const heardText = $('heardText'), peakText = $('peakText'), modelText = $('modelText');
  const decisionText = $('decisionText'), logBox = $('logBox');

  // ---------- full-screen overlay for countdown and alert ----------
  const overlay = document.createElement('div');
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:50;display:none;flex-direction:column;align-items:center;' +
    'justify-content:center;gap:14px;text-align:center;padding:24px;background:rgba(11,16,32,0.96);';
  overlay.innerHTML =
    '<div id="ovTitle" style="font-size:1.3rem;font-weight:800;color:#ff4d6d;"></div>' +
    '<div id="ovNum" style="font-size:6.5rem;font-weight:800;line-height:1;"></div>' +
    '<div id="ovText" style="max-width:320px;color:#9aa4c7;"></div>' +
    '<button id="ovBtn" type="button" style="margin-top:12px;padding:16px 44px;border:0;border-radius:999px;' +
    'font-size:1.1rem;font-weight:800;color:#fff;cursor:pointer;background:linear-gradient(145deg,#7c5cff,#ff4d6d);"></button>';
  document.body.appendChild(overlay);
  const ovTitle = overlay.querySelector('#ovTitle'), ovNum = overlay.querySelector('#ovNum');
  const ovText = overlay.querySelector('#ovText'), ovBtn = overlay.querySelector('#ovBtn');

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
    overlay.style.display = 'none';
    setTimeout(() => { if (state === 'cooldown') state = 'idle'; }, COOLDOWN_MS);
  }

  function startCountdown() {
    state = 'countdown';
    remaining = COUNTDOWN;
    ovTitle.textContent = 'POSSIBLE EMERGENCY HEARD';
    ovTitle.style.color = '#ffd166';
    ovNum.textContent = remaining;
    ovText.textContent = 'Alert will be sent when the countdown ends. Press Cancel if this is a false alarm.';
    ovBtn.textContent = 'CANCEL';
    ovBtn.onclick = cancelCountdown;
    overlay.style.display = 'flex';
    logEvent('Countdown started');
    if (navigator.vibrate) navigator.vibrate(200);
    cdTimer = setInterval(() => {
      remaining -= 1;
      ovNum.textContent = remaining;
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
    ovTitle.style.color = '#ff4d6d';
    ovNum.textContent = '!';
    ovText.textContent = 'Demo mode: the Telegram message will be connected in a later step. (' + reason + ')';
    ovBtn.textContent = 'BACK TO LISTENING';
    ovBtn.onclick = startCooldown;
    overlay.style.display = 'flex';
    if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
    ovText.textContent = 'Sending alert to your contact...';
    window.sendSahayaAlert(reason).then((ev) => {
      ovText.textContent = ev.telegram === 'sent'
        ? 'Alert sent to your contact on Telegram. (' + reason + ')'
        : 'Alert was not delivered: ' + ev.telegram;
      logEvent('Telegram: ' + ev.telegram);
    });  }

  // ---------- load the sound model (only once) ----------
  async function loadModel() {
    if (model && names) return;
    modelText.style.color = '#9aa4c7';
    modelText.textContent = 'Loading sound model... the first time can take up to a minute.';
    const csv = await (await fetch(CLASS_MAP_URL)).text();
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
      modelText.style.color = '#ff4d6d';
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
    levelBar.style.background = pct < 50 ? '#2ee59d' : pct < 75 ? '#ffd166' : '#ff4d6d';
    levelNum.textContent = pct + '%';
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
          decisionText.style.color = '#9aa4c7';
        } else if (score >= HIGH) {
          decisionText.textContent = 'High score: instant alert';
          decisionText.style.color = '#ff4d6d';
          triggerAlert('High scream score ' + pct + '%');
        } else if (score >= MEDIUM) {
          decisionText.textContent = 'Medium score: countdown';
          decisionText.style.color = '#ffd166';
          startCountdown();
        } else {
          decisionText.textContent = 'Normal';
          decisionText.style.color = '#2ee59d';
        }
      } else {
        decisionText.textContent = 'Paused (' + state + ')';
        decisionText.style.color = '#9aa4c7';
      }
    } catch (e) {
      console.error(e);
      modelText.style.color = '#ff4d6d';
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
    levelBar.style.width = '0%'; levelNum.textContent = '0%';
    scoreBar.style.width = '0%'; scoreNum.textContent = '0%';
    heardText.textContent = 'Hearing: -';
    decisionText.textContent = 'Waiting';
    decisionText.style.color = '#9aa4c7';
    hint.textContent = 'Guard mode is off.';
  }

  orb.addEventListener('click', () => {
    if (!listening) startMic(); else stopMic();
  });
})();