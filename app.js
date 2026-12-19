/* إسلام حلمي — استوديو التعليق الصوتي
   كل حاجة بتحصل على الجهاز: المفتاح، الطلبات، المعالجة، والتصدير. */
(function () {
  'use strict';
  var C = window.SawtiCore;
  var DSP = window.SawtiDSP;
  var LS_KEY = 'sawti.key.v2';
  var LOCK_KEY = 'sawti.lock.v1';
  /* Support card. Set enabled true with the InstaPay QR path and number when Eslam sends them. */
  var SUPPORT = {
    enabled: true,
    number: 'eslam_helmy_20@instapay',
    link: 'https://ipn.eg/S/eslam_helmy_20/instapay/8I5ryt',
    qr: 'assets/instapay-qr.png'
  };
  var LS_SET = 'sawti.settings.v2';
  var CHUNK_LIMIT = 1400;
  var MAX_AUDIO = 14 * 1024 * 1024;
  var SR = 24000;

  var state = {
    key: '',
    voice: 'Kore',
    styleIdx: 0,
    dialectIdx: 0,
    speed: 1,
    semitones: 0,
    format: 'mp3',
    quality: '128',
    ttsModel: 'flash',
    asrModel: 'flash',
    file: null,
    raw: null,           // { pcm: Float32Array, sr }
    recent: [],
    busy: false,
    unlocked: false
  };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3400);
  }

  /* ---------------- persistence ---------------- */
  function loadSettings() {
    try {
      state.key = localStorage.getItem(LS_KEY) || '';
      var raw = localStorage.getItem(LS_SET);
      if (raw) {
        var s = JSON.parse(raw);
        ['voice', 'ttsModel', 'asrModel', 'format', 'quality'].forEach(function (k) {
          if (s[k]) state[k] = s[k];
        });
        if (typeof s.styleIdx === 'number') state.styleIdx = s.styleIdx;
        if (typeof s.dialectIdx === 'number') state.dialectIdx = s.dialectIdx;
        if (typeof s.speed === 'number') state.speed = s.speed;
        if (typeof s.semitones === 'number') state.semitones = s.semitones;
      }
    } catch (e) { /* private mode */ }
  }
  function saveSettings() {
    try {
      localStorage.setItem(LS_SET, JSON.stringify({
        voice: state.voice, styleIdx: state.styleIdx, dialectIdx: state.dialectIdx,
        speed: state.speed, semitones: state.semitones, format: state.format,
        quality: state.quality, ttsModel: state.ttsModel, asrModel: state.asrModel
      }));
    } catch (e) { /* ignore */ }
  }
  function hasKey() { return !!state.key; }

  /* ---------------- api ---------------- */
  function apiPost(model, body) {
    return fetch(C.API_BASE + '/models/' + model + ':generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': state.key },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (txt) {
        var json = null;
        try { json = txt ? JSON.parse(txt) : null; } catch (e) {}
        if (!res.ok) {
          var info = C.apiError(res.status, json);
          var err = new Error(info.ar);
          err.status = res.status;
          err.detail = info.detail;
          throw err;
        }
        return json;
      });
    }, function () {
      throw new Error('مفيش اتصال بالإنترنت. اتأكد من الشبكة وجرّب تاني.');
    });
  }

  function extractAudio(json) {
    var cand = json && json.candidates && json.candidates[0];
    var parts = (cand && cand.content && cand.content.parts) || [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var data = (p.inlineData && p.inlineData.data) || (p.inline_data && p.inline_data.data);
      if (data) return data;
    }
    var blocked = json && json.promptFeedback && json.promptFeedback.blockReason;
    if (blocked) throw new Error('الطلب اترفض من فلتر المحتوى (' + blocked + '). جرّب نص تاني.');
    throw new Error('الموديل رجع من غير صوت. جرّب تاني.');
  }

  function ttsOnce(text, voice, style, model) {
    return apiPost(C.TTS_MODELS[model] || C.TTS_MODELS.flash,
      C.buildTtsBody({ text: text, voice: voice, style: style })).then(extractAudio);
  }

  /* ---------------- chips ---------------- */
  function renderChips(container, items, idx, onPick) {
    container.innerHTML = '';
    items.forEach(function (item, i) {
      var b = el('button', 'chip' + (i === idx ? ' on' : ''), esc(item.ar));
      b.type = 'button';
      b.addEventListener('click', function () {
        onPick(i);
        Array.prototype.forEach.call(container.children, function (c, j) {
          c.classList.toggle('on', j === i);
        });
      });
      container.appendChild(b);
    });
  }
  function styleString() {
    return C.buildStyleString(C.STYLES[state.styleIdx].en, C.DIALECTS[state.dialectIdx].en, '');
  }

  /* ---------------- tabs ---------------- */
  function setTab(name) {
    ['tts', 'asr', 'settings', 'guide'].forEach(function (v) {
      var view = $('view-' + v);
      if (view) view.classList.toggle('active', v === name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('on', t.dataset.tab === name);
    });
    if (name === 'settings') gateSettings();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- voices ---------------- */
  function voiceTrait(id) {
    for (var i = 0; i < C.VOICES.length; i++) if (C.VOICES[i].id === id) return C.VOICES[i].trait;
    return '';
  }
  function updateVoiceLabel() {
    $('voiceName').textContent = state.voice;
    $('voiceTrait').textContent = voiceTrait(state.voice);
  }
  function renderVoices(filter) {
    var list = $('voiceList');
    list.innerHTML = '';
    var q = (filter || '').trim().toLowerCase();
    C.VOICES.filter(function (v) {
      return !q || v.id.toLowerCase().indexOf(q) !== -1 || v.trait.indexOf(q) !== -1;
    }).forEach(function (v) {
      var row = el('div', 'vrow' + (v.id === state.voice ? ' on' : ''));
      var left = el('div');
      left.appendChild(el('div', 'vname', esc(v.id)));
      left.appendChild(el('div', 'vtrait', esc(v.trait)));
      var acts = el('div', 'acts');
      var tryBtn = el('button', 'vtry', 'جرّب');
      tryBtn.type = 'button';
      tryBtn.addEventListener('click', function (ev) { ev.stopPropagation(); previewVoice(v.id, tryBtn); });
      var pick = el('button', 'vtry', v.id === state.voice ? 'مختار' : 'اختار');
      pick.type = 'button';
      pick.addEventListener('click', function (ev) {
        ev.stopPropagation();
        state.voice = v.id;
        saveSettings();
        updateVoiceLabel();
        renderVoices($('voiceSearch').value);
        closeSheet();
        toast('الصوت اتغير لـ ' + v.id);
      });
      acts.appendChild(tryBtn);
      acts.appendChild(pick);
      row.appendChild(left);
      row.appendChild(acts);
      list.appendChild(row);
    });
  }
  function openSheet() {
    $('sheetBackdrop').hidden = false;
    $('voiceSearch').value = '';
    renderVoices('');
  }
  function closeSheet() { $('sheetBackdrop').hidden = true; }

  var previewCache = {};
  function previewVoice(voice, btn) {
    if (!hasKey()) { toast('ضيف مفتاح Gemini من الإعدادات الأول'); setTab('settings'); return; }
    var sample = 'أهلاً بيك، أنا صوت تجريبي. اختارني لو عجبك.';
    var label = btn.textContent;
    btn.textContent = '…';
    btn.disabled = true;
    var key = voice + '|' + sample;
    var done = function (url) {
      btn.textContent = label;
      btn.disabled = false;
      new Audio(url).play().catch(function () { toast('المتصفح منع التشغيل، اضغط تاني'); });
    };
    if (previewCache[key]) { done(previewCache[key]); return; }
    ttsOnce(sample, voice, 'natural, conversational', 'lite').then(function (b64) {
      var wav = C.concatWavBase64([b64]);
      var url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      previewCache[key] = url;
      done(url);
    }).catch(function (err) {
      btn.textContent = label;
      btn.disabled = false;
      toast(err.message || 'تعذر توليد العينة');
    });
  }

  /* ---------------- processing + encoding ---------------- */
  function processedPcm() {
    if (!state.raw) return null;
    var p = DSP.process(state.raw.pcm, state.raw.sr, { semitones: state.semitones, speed: state.speed });
    return p;
  }
  function wavBlob(pcm, sr) {
    var bytes = C.makeWav(DSP.floatToPcm16(pcm), 1, sr, 16);
    return new Blob([bytes], { type: 'audio/wav' });
  }
  function mp3Blob(pcm, sr, kbps) {
    if (!window.lamejs || !window.lamejs.Mp3Encoder) throw new Error('مشغّل MP3 مش محمّل. جرّب تحدّث الصفحة.');
    var pcm16 = new Int16Array(pcm.length);
    var bytes = DSP.floatToPcm16(pcm);
    for (var i = 0; i < pcm16.length; i++) {
      var v = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
      if (v & 0x8000) v -= 0x10000;
      pcm16[i] = v;
    }
    var enc = new window.lamejs.Mp3Encoder(1, sr, Number(kbps) || 128);
    var out = [];
    var step = 1152;
    for (var p = 0; p < pcm16.length; p += step) {
      var chunk = enc.encodeBuffer(pcm16.subarray(p, Math.min(p + step, pcm16.length)));
      if (chunk.length) out.push(new Uint8Array(chunk));
    }
    var fin = enc.flush();
    if (fin.length) out.push(new Uint8Array(fin));
    return new Blob(out, { type: 'audio/mpeg' });
  }
  function stamp() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function drawWave(pcm) {
    var cv = $('waveform');
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = cv.clientWidth || 600, h = 84;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var cols = Math.max(40, Math.round(w));
    var step = Math.max(1, Math.floor(pcm.length / cols));
    var mid = h / 2;
    ctx.fillStyle = '#1E5A4F';
    for (var i = 0; i < cols; i++) {
      var start = i * step;
      var peak = 0;
      for (var j = start; j < start + step && j < pcm.length; j += 2) {
        var a = Math.abs(pcm[j]);
        if (a > peak) peak = a;
      }
      var bh = Math.max(1.5, Math.min(mid - 2, peak * (mid - 3) * 1.9));
      ctx.fillRect(i, mid - bh, 0.9, bh * 2);
    }
  }

  function renderResult() {
    if (!state.raw) return;
    var pcm = processedPcm();
    var wav = wavBlob(pcm, state.raw.sr);
    var player = $('player');
    var url = URL.createObjectURL(wav);
    player.src = url;
    drawWave(pcm);
    var dur = pcm.length / state.raw.sr;
    var ext = state.format;
    var name = 'islam-helmy-voice-' + stamp() + '.' + ext;
    var dl = $('downloadBtn');
    dl.download = name;
    dl.textContent = 'نزّل ' + ext.toUpperCase();
    if (state.format === 'wav') {
      dl.href = url;
      $('resultMeta').textContent = C.formatDuration(dur) + ' · WAV';
    } else {
      dl.removeAttribute('href');
      dl.href = '#';
      $('resultMeta').textContent = C.formatDuration(dur) + ' · MP3 ' + state.quality + 'k';
      // encode lazily on click, keep UI responsive
      dl.onclick = function (ev) {
        ev.preventDefault();
        dl.textContent = 'بيتحوّل…';
        setTimeout(function () {
          try {
            var blob = mp3Blob(pcm, state.raw.sr, state.quality);
            var u = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = u;
            a.download = name;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
          } catch (err) {
            toast(err.message || 'تعذر تحويل MP3');
          }
          dl.textContent = 'نزّل ' + ext.toUpperCase();
        }, 30);
      };
    }
    $('ttsResult').hidden = false;
    return { wav: wav, url: url, dur: dur, name: name, pcm: pcm };
  }

  /* ---------------- TTS ---------------- */
  function setStatus(kind, text, pct) {
    var box = $('ttsStatus');
    box.hidden = false;
    box.classList.toggle('error', kind === 'error');
    $('ttsStatusTxt').textContent = text;
    $('ttsBar').style.width = Math.max(0, Math.min(100, pct || 0)) + '%';
  }
  function setBusy(busy, label) {
    state.busy = busy;
    var btn = $('genBtn');
    btn.disabled = busy;
    btn.innerHTML = busy
      ? '<span class="spin"></span><span>' + esc(label || 'بيتولّد…') + '</span>'
      : '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="M12 3v9m0 0a3.5 3.5 0 0 0 3.5-3.5M12 12a3.5 3.5 0 0 1-3.5-3.5M12 15v3m-4 3h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>ولّد الصوت</span>';
  }

  function generate() {
    if (state.busy) return;
    var text = $('ttsText').value.trim();
    if (!text) { toast('اكتب النص الأول'); return; }
    if (!hasKey()) { toast('ضيف مفتاح Gemini من الإعدادات الأول'); setTab('settings'); return; }
    var chunks = C.chunkText(text, CHUNK_LIMIT);
    if (!chunks.length) { toast('النص فاضي'); return; }
    var style = styleString();
    var voice = state.voice;
    var model = state.ttsModel;

    setBusy(true, chunks.length > 1 ? 'جزء 1 من ' + chunks.length : 'بيتولّد…');
    setStatus('', chunks.length > 1 ? 'بنقسّم النص ' + chunks.length + ' أجزاء…' : 'بنجهّز الصوت…', 4);

    var out = [];
    var chain = Promise.resolve();
    chunks.forEach(function (chunk, i) {
      chain = chain.then(function () {
        setStatus('', 'جزء ' + (i + 1) + ' من ' + chunks.length + '…', (i / chunks.length) * 100);
        return ttsOnce(chunk, voice, style, model).then(function (b64) { out.push(b64); });
      });
    });

    chain.then(function () {
      setStatus('', 'بنجمع الأجزاء…', 96);
      var bytes = C.concatWavBase64(out);
      var parsed = C.parseWav(bytes);
      state.raw = { pcm: DSP.pcm16ToFloat(parsed.pcm), sr: parsed.sampleRate || SR };
      var res = renderResult();
      state.recent.unshift({ url: res.url, name: res.name, text: text, voice: voice, dur: res.dur });
      state.recent = state.recent.slice(0, 6);
      renderRecent();
      $('ttsStatus').hidden = true;
      $('ttsResult').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }).catch(function (err) {
      setStatus('error', err.message || 'حصل خطأ.', 100);
    }).then(function () {
      setBusy(false);
    });
  }

  function renderRecent() {
    var wrap = $('recentWrap'), box = $('recent');
    box.innerHTML = '';
    if (!state.recent.length) { wrap.hidden = true; return; }
    wrap.hidden = false;
    state.recent.forEach(function (item) {
      var row = el('div', 'ritem');
      row.appendChild(el('div', 'txt', esc(item.text.slice(0, 54))));
      var acts = el('div', 'acts');
      acts.style.display = 'flex';
      acts.style.gap = '6px';
      var play = el('button', 'vtry', 'شغّل');
      play.type = 'button';
      play.addEventListener('click', function () {
        $('player').src = item.url;
        $('ttsResult').hidden = false;
        $('player').play().catch(function () {});
      });
      var dl = el('a', 'vtry', 'نزّل');
      dl.href = item.url;
      dl.download = item.name;
      acts.appendChild(play);
      acts.appendChild(dl);
      row.appendChild(acts);
      box.appendChild(row);
    });
  }

  /* ---------------- ASR ---------------- */
  function setAsrStatus(kind, text, pct) {
    var box = $('asrStatus');
    box.hidden = false;
    box.classList.toggle('error', kind === 'error');
    $('asrStatusTxt').textContent = text;
    $('asrBar').style.width = (pct || 0) + '%';
  }
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result || '');
        resolve(s.slice(s.indexOf(',') + 1));
      };
      r.onerror = function () { reject(new Error('مش قادر أقرا الملف.')); };
      r.readAsDataURL(file);
    });
  }
  function guessMime(file) {
    var t = (file.type || '').toLowerCase();
    if (t && t.indexOf('audio/') === 0) return t;
    var n = (file.name || '').toLowerCase();
    if (/\.wav$/.test(n)) return 'audio/wav';
    if (/\.mp3$/.test(n)) return 'audio/mpeg';
    if (/\.m4a$/.test(n)) return 'audio/mp4';
    if (/\.ogg$/.test(n) || /\.oga$/.test(n)) return 'audio/ogg';
    if (/\.aac$/.test(n)) return 'audio/aac';
    if (/\.flac$/.test(n)) return 'audio/flac';
    if (/\.webm$/.test(n)) return 'audio/webm';
    return 'audio/mpeg';
  }
  function pickFile(file) {
    if (!file) return;
    if (file.size > MAX_AUDIO) { toast('الملف أكبر من 14 ميجا. قصّه وجرّب تاني.'); return; }
    state.file = file;
    $('fileInfo').hidden = false;
    $('fileName').textContent = file.name;
    $('fileMeta').textContent = C.formatBytes(file.size) + ' · ' + guessMime(file);
    $('asrBtn').disabled = false;
    $('dropTxt').textContent = 'غيّر الملف';
    $('asrResult').hidden = true;
    $('asrStatus').hidden = true;
  }
  function transcribe() {
    if (!state.file) { toast('اختار ملف صوتي الأول'); return; }
    if (!hasKey()) { toast('ضيف مفتاح Gemini من الإعدادات الأول'); setTab('settings'); return; }
    var btn = $('asrBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span><span>بيتفهّم المقطع…</span>';
    setAsrStatus('', 'بنرفع المقطع ونفرّغه…', 30);
    fileToBase64(state.file).then(function (b64) {
      setAsrStatus('', 'بنفرّغ النص…', 65);
      return apiPost(C.ASR_MODELS[state.asrModel], C.buildTranscribeBody({
        base64: b64, mimeType: guessMime(state.file)
      }));
    }).then(function (json) {
      setAsrStatus('', 'بنرتّب النتيجة…', 92);
      var cand = json.candidates && json.candidates[0];
      var parts = (cand && cand.content && cand.content.parts) || [];
      var raw = parts.map(function (p) { return p.text || ''; }).join('').trim();
      var data = null;
      try { data = JSON.parse(raw); } catch (e) {}
      if (!data || !data.transcript) {
        data = { transcript: raw || 'مفيش نص رجع.', language: 'غير مؤكد', dialect: 'غير مؤكد', tone: 'غير مؤكد', summary: '', notes: '' };
      }
      renderAsr(data);
      $('asrStatus').hidden = true;
    }).catch(function (err) {
      setAsrStatus('error', err.message || 'تعذر التفريغ.', 100);
    }).then(function () {
      btn.disabled = false;
      btn.innerHTML = '<span>فرّغ وحلّل</span>';
    });
  }
  function renderAsr(d) {
    $('transcript').textContent = d.transcript || '';
    var box = $('analysis');
    box.innerHTML = '';
    var pairs = [['اللغة', d.language], ['اللهجة', d.dialect], ['النبرة', d.tone]].filter(function (p) { return !!p[1]; });
    var odd = pairs.length % 2 === 1;
    function kv(k, v, wide) {
      if (!v) return;
      var n = el('div', 'kv' + (wide ? ' wide' : ''));
      n.appendChild(el('div', 'k', esc(k)));
      n.appendChild(el('div', 'v', esc(v)));
      box.appendChild(n);
    }
    pairs.forEach(function (p, i) { kv(p[0], p[1], odd && i === pairs.length - 1); });
    kv('ملخص', d.summary, true);
    kv('ملاحظات', d.notes, true);
    $('asrResult').hidden = false;
    var blob = new Blob([d.transcript || ''], { type: 'text/plain;charset=utf-8' });
    var a = $('downloadTxt');
    a.href = URL.createObjectURL(blob);
    a.download = 'tafreegh-' + new Date().toISOString().slice(0, 10) + '.txt';
  }

  /* ---------------- key ---------------- */
  function updateKeyUI() {
    $('keyInput').value = state.key;
    $('keyBanner').hidden = hasKey();
    $('keyState').textContent = hasKey()
      ? 'المفتاح محفوظ على الجهاز ده (بينتهي بـ ' + state.key.slice(-4) + ').'
      : 'مفيش مفتاح محفوظ.';
  }
  function testKey() {
    var key = $('keyInput').value.trim();
    if (!key) { toast('الصق المفتاح الأول'); return; }
    var btn = $('testKey');
    btn.disabled = true;
    btn.textContent = 'بنجرّب…';
    var restore = function () { btn.disabled = false; btn.textContent = 'اختبر المفتاح'; };
    fetch(C.API_BASE + '/models?page_size=1', { headers: { 'x-goog-api-key': key } })
      .then(function (r) {
        if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error('المفتاح مش مقبول. اتأكد إنك نسخته كامل.');
        if (!r.ok) throw new Error('Google رفضت المفتاح (' + r.status + ').');
        var probe = C.buildTtsBody({ text: 'أهلاً', voice: 'Kore', style: '' });
        return fetch(C.API_BASE + '/models/' + C.TTS_MODELS.lite + ':generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(probe)
        });
      })
      .then(function (r) {
        if (!r.ok) {
          return r.text().then(function (t) {
            var j = null; try { j = JSON.parse(t); } catch (e) {}
            throw new Error(C.apiError(r.status, j).ar);
          });
        }
        return r.json();
      })
      .then(function (json) {
        extractAudio(json);
        state.key = key;
        try { localStorage.setItem(LS_KEY, key); } catch (e) {}
        updateKeyUI();
        $('keyState').textContent = 'تمام — المفتاح شغال والصوت بيتولّد.';
      })
      .catch(function (err) {
        $('keyState').textContent = err.message || 'فشل الاختبار.';
      })
      .then(restore);
  }


  /* ---------------- settings lock (local, not real security) ---------------- */
  function hexOf(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  }
  function sha256(str) {
    if (window.crypto && window.crypto.subtle && window.crypto.subtle.digest) {
      return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)).then(hexOf);
    }
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return Promise.resolve('fnv' + (h >>> 0).toString(16));
  }
  function getLock() {
    try { return JSON.parse(localStorage.getItem(LOCK_KEY) || 'null'); } catch (e) { return null; }
  }
  function setLockRecord(rec) {
    try {
      if (rec) localStorage.setItem(LOCK_KEY, JSON.stringify(rec));
      else localStorage.removeItem(LOCK_KEY);
    } catch (e) {}
  }
  function newSalt() {
    var a = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
    else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return hexOf(a.buffer);
  }
  function showLock(mode) {
    $('settingsLock').hidden = false;
    $('settingsBody').hidden = true;
    $('lockSetup').hidden = mode !== 'setup';
    $('lockEnter').hidden = mode !== 'enter';
    $('lockMsg').textContent = '';
    $('lockErr').textContent = '';
    $('lockResetBox').hidden = true;
    if (mode === 'setup') { $('lockCode').value = ''; $('lockCode2').value = ''; }
    else { $('lockInput').value = ''; }
  }
  function showSettingsBody() {
    $('settingsLock').hidden = true;
    $('settingsBody').hidden = false;
  }
  function gateSettings() {
    var rec = getLock();
    if (!rec) showLock('setup');
    else if (!state.unlocked) showLock('enter');
    else showSettingsBody();
  }
  function saveLockCode() {
    var a = $('lockCode').value.trim();
    var b = $('lockCode2').value.trim();
    if (!/^[0-9]{4,6}$/.test(a)) { $('lockMsg').textContent = 'الكود لازم يكون من ٤ لـ ٦ أرقام.'; return; }
    if (a !== b) { $('lockMsg').textContent = 'الكودين مش زي بعض.'; return; }
    var salt = newSalt();
    sha256(salt + ':' + a).then(function (h) {
      setLockRecord({ v: 1, salt: salt, hash: h });
      state.unlocked = true;
      showSettingsBody();
      toast('الإعدادات اتقفلت بالكود');
    });
  }
  function tryUnlock() {
    var rec = getLock();
    if (!rec) { showSettingsBody(); return; }
    var code = $('lockInput').value.trim();
    if (!code) { $('lockErr').textContent = 'اكتب الكود.'; return; }
    sha256(rec.salt + ':' + code).then(function (h) {
      if (h === rec.hash) { state.unlocked = true; showSettingsBody(); }
      else { $('lockErr').textContent = 'الكود غلط. جرّب تاني.'; $('lockInput').value = ''; }
    });
  }
  function showFirstRun() {
    var el = $('firstRun');
    if (!el) return;
    $('frCode').value = '';
    $('frCode2').value = '';
    $('frMsg').textContent = '';
    el.hidden = false;
  }
  function hideFirstRun() {
    var el = $('firstRun');
    if (el) el.hidden = true;
  }
  function saveFirstCode() {
    var a = $('frCode').value.trim();
    var b = $('frCode2').value.trim();
    if (!/^[0-9]{4,6}$/.test(a)) { $('frMsg').textContent = 'الكود لازم يكون من ٤ لـ ٦ أرقام.'; return; }
    if (a !== b) { $('frMsg').textContent = 'الكودين مش زي بعض.'; return; }
    var salt = newSalt();
    sha256(salt + ':' + a).then(function (h) {
      setLockRecord({ v: 1, salt: salt, hash: h });
      state.unlocked = true;
      hideFirstRun();
      showSettingsBody();
      toast('التطبيق اتقفل بالكود');
    });
  }
  function maybeFirstRun() {
    if (!getLock()) { state.unlocked = false; showFirstRun(); }
  }
  function resetLock(wipeKey) {
    setLockRecord(null);
    state.unlocked = false;
    if (wipeKey) {
      state.key = '';
      try { localStorage.removeItem(LS_KEY); } catch (e) {}
      updateKeyUI();
    }
    showLock('setup');
    showFirstRun();
    toast(wipeKey ? 'الكود والمفتاح اتمسحوا. اختار كود جديد.' : 'الكود اتمسح والمفتاح زي ما هو. اختار كود جديد.');
  }

  /* ---------------- support ---------------- */
  function openSupport() {
    if (!SUPPORT.enabled) return;
    $('supportSheet').hidden = false;
  }
  function closeSupport() {
    $('supportSheet').hidden = true;
  }
  function renderSupport() {
    var btn = $('supportBtn'), sheet = $('supportSheet');
    if (!btn || !sheet) return;
    if (!SUPPORT.enabled) { btn.hidden = true; sheet.hidden = true; return; }
    btn.hidden = false;
    var img = $('supportQr');
    if (SUPPORT.qr) img.src = SUPPORT.qr; else img.hidden = true;
    var link = $('supportLink');
    if (SUPPORT.link) link.href = SUPPORT.link; else link.hidden = true;
    $('supportNumber').textContent = SUPPORT.number || '';
    $('copySupport').addEventListener('click', function () {
      if (!SUPPORT.number) return;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(SUPPORT.number).then(function () { toast('العنوان اتنسخ'); }, function () { toast('مش قادر أنسخ'); });
      }
    });
  }

  /* ---------------- install ---------------- */
  var deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    $('installBtn').hidden = false;
  });
  function doInstall() {
    if (!deferredPrompt) { toast('من قائمة Chrome: إضافة إلى الشاشة الرئيسية'); return; }
    deferredPrompt.prompt();
    deferredPrompt.userChoice.then(function () { deferredPrompt = null; $('installBtn').hidden = true; });
  }

  /* ---------------- init ---------------- */
  function updateProc() {
    $('speedVal').textContent = '×' + Number(state.speed).toFixed(2);
    $('pitchVal').textContent = (state.semitones > 0 ? '+' : '') + state.semitones;
    $('procSummary').textContent = '×' + Number(state.speed).toFixed(2) + (state.semitones ? ' · ' + (state.semitones > 0 ? '+' : '') + state.semitones : '');
  }
  function updateCount() {
    var t = $('ttsText').value;
    var n = t.length;
    $('charCount').textContent = n.toLocaleString('ar-EG') + ' حرف';
    var chunks = C.chunkText(t, CHUNK_LIMIT);
    $('chunkInfo').textContent = n === 0 ? '' : (chunks.length > 1 ? 'هيتقسم ' + chunks.length + ' أجزاء' : 'جزء واحد');
  }

  function init() {
    loadSettings();
    updateVoiceLabel();
    updateKeyUI();
    updateProc();

    renderChips($('styleChips'), C.STYLES, state.styleIdx, function (i) { state.styleIdx = i; saveSettings(); });
    renderChips($('dialectChips'), C.DIALECTS, state.dialectIdx, function (i) { state.dialectIdx = i; saveSettings(); });

    $('speed').value = state.speed;
    $('pitch').value = state.semitones;
    $('format').value = state.format;
    $('quality').value = state.quality;
    function onSpeed(e) { state.speed = Number(e.target.value); updateProc(); }
    function onPitch(e) { state.semitones = Number(e.target.value); updateProc(); }
    $('speed').addEventListener('input', onSpeed);
    $('pitch').addEventListener('input', onPitch);
    $('speed').addEventListener('change', function (e) { onSpeed(e); saveSettings(); if (state.raw) renderResult(); });
    $('pitch').addEventListener('change', function (e) { onPitch(e); saveSettings(); if (state.raw) renderResult(); });
    $('format').addEventListener('change', function (e) { state.format = e.target.value; saveSettings(); if (state.raw) renderResult(); });
    $('quality').addEventListener('change', function (e) { state.quality = e.target.value; saveSettings(); if (state.raw) renderResult(); });

    Array.prototype.forEach.call($('ttsModelSeg').children, function (b) {
      b.classList.toggle('on', b.dataset.model === state.ttsModel);
      b.addEventListener('click', function () {
        state.ttsModel = b.dataset.model;
        Array.prototype.forEach.call($('ttsModelSeg').children, function (x) { x.classList.toggle('on', x === b); });
        Array.prototype.forEach.call($('defModelSeg').children, function (x) { x.classList.toggle('on', x.dataset.model === b.dataset.model); });
        saveSettings();
      });
    });
    Array.prototype.forEach.call($('defModelSeg').children, function (b) {
      b.classList.toggle('on', b.dataset.model === state.ttsModel);
      b.addEventListener('click', function () {
        state.ttsModel = b.dataset.model;
        Array.prototype.forEach.call($('defModelSeg').children, function (x) { x.classList.toggle('on', x === b); });
        Array.prototype.forEach.call($('ttsModelSeg').children, function (x) { x.classList.toggle('on', x.dataset.model === b.dataset.model); });
        saveSettings();
      });
    });
    Array.prototype.forEach.call($('asrModelSeg').children, function (b) {
      b.classList.toggle('on', b.dataset.model === state.asrModel);
      b.addEventListener('click', function () {
        state.asrModel = b.dataset.model;
        Array.prototype.forEach.call($('asrModelSeg').children, function (x) { x.classList.toggle('on', x === b); });
        saveSettings();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.addEventListener('click', function () { setTab(t.dataset.tab); });
    });
    $('lockSave').addEventListener('click', saveLockCode);
    $('lockOpen').addEventListener('click', tryUnlock);
    $('lockInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') tryUnlock(); });
    $('lockForgot').addEventListener('click', function () { $('lockResetBox').hidden = !$('lockResetBox').hidden; });
    $('resetKeep').addEventListener('click', function () { resetLock(false); });
    $('resetWipe').addEventListener('click', function () { resetLock(true); });
    $('lockNow').addEventListener('click', function () {
      state.unlocked = false;
      var rec = getLock();
      showLock(rec ? 'enter' : 'setup');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $('supportBtn').addEventListener('click', openSupport);
    $('supportClose').addEventListener('click', closeSupport);
    $('supportSheet').addEventListener('click', function (e) { if (e.target === $('supportSheet')) closeSupport(); });
    $('frSave').addEventListener('click', saveFirstCode);
    $('frCode2').addEventListener('keydown', function (e) { if (e.key === 'Enter') saveFirstCode(); });
    renderSupport();
    maybeFirstRun();
    Array.prototype.forEach.call(document.querySelectorAll('[data-goto]'), function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.goto); });
    });

    $('voiceBtn').addEventListener('click', openSheet);
    $('sheetClose').addEventListener('click', closeSheet);
    $('sheetBackdrop').addEventListener('click', function (e) { if (e.target === $('sheetBackdrop')) closeSheet(); });
    $('voiceSearch').addEventListener('input', function (e) { renderVoices(e.target.value); });

    $('genBtn').addEventListener('click', generate);
    $('regenBtn').addEventListener('click', generate);
    $('clearText').addEventListener('click', function () { $('ttsText').value = ''; updateCount(); });
    $('ttsText').addEventListener('input', updateCount);

    $('audioFile').addEventListener('change', function (e) { pickFile(e.target.files && e.target.files[0]); });
    var drop = $('drop');
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) pickFile(e.dataTransfer.files[0]);
    });
    $('clearFile').addEventListener('click', function () {
      state.file = null;
      $('audioFile').value = '';
      $('fileInfo').hidden = true;
      $('asrBtn').disabled = true;
      $('dropTxt').textContent = 'اختار مقطع من التليفون أو اسحبه هنا';
    });
    $('asrBtn').addEventListener('click', transcribe);
    $('copyTranscript').addEventListener('click', function () {
      var t = $('transcript').textContent || '';
      if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('النص اتنسخ'); }, function () { toast('مش قادر أنسخ'); });
    });

    $('saveKey').addEventListener('click', function () {
      var k = $('keyInput').value.trim();
      if (!k) { toast('الصق المفتاح الأول'); return; }
      state.key = k;
      try { localStorage.setItem(LS_KEY, k); } catch (e) { toast('المتصفح رافض يخزن. جرّب من غير وضع التصفح الخاص.'); }
      updateKeyUI();
      toast('المفتاح اتحفظ');
    });
    $('testKey').addEventListener('click', testKey);
    $('delKey').addEventListener('click', function () {
      state.key = '';
      try { localStorage.removeItem(LS_KEY); } catch (e) {}
      updateKeyUI();
      toast('المفتاح اتمسح');
    });
    $('eyeBtn').addEventListener('click', function () {
      var i = $('keyInput');
      i.type = i.type === 'password' ? 'text' : 'password';
    });
    $('installBtn').addEventListener('click', doInstall);

    updateCount();
    window.addEventListener('resize', function () { if (state.raw) drawWave(processedPcm()); });

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () {});
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
