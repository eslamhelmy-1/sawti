/* صوتي — core: data, request builders and pure helpers.
   Works in the browser (window.SawtiCore) and in Node (module.exports) for tests. */
(function (root) {
  'use strict';

  var API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

  var TTS_MODELS = { flash: 'gemini-3.8-flash-tts', lite: 'gemini-3.8-flash-lite-tts' };
  var ASR_MODELS = { flash: 'gemini-3.8-flash', lite: 'gemini-3.5-flash-lite' };

  // 30 prebuilt studio voices; trait is the official descriptor in Arabic.
  var VOICES = [
    { id: 'Kore', trait: 'حازم' },
    { id: 'Puck', trait: 'مرح' },
    { id: 'Zephyr', trait: 'مشرق' },
    { id: 'Charon', trait: 'معلوماتي' },
    { id: 'Fenrir', trait: 'متحمّس' },
    { id: 'Leda', trait: 'شبابي' },
    { id: 'Orus', trait: 'حازم' },
    { id: 'Aoede', trait: 'خفيف' },
    { id: 'Callirrhoe', trait: 'هادي' },
    { id: 'Autonoe', trait: 'مشرق' },
    { id: 'Enceladus', trait: 'نَفَسي' },
    { id: 'Iapetus', trait: 'واضح' },
    { id: 'Umbriel', trait: 'هادي' },
    { id: 'Algieba', trait: 'ناعم' },
    { id: 'Despina', trait: 'ناعم' },
    { id: 'Erinome', trait: 'واضح' },
    { id: 'Algenib', trait: 'خشن' },
    { id: 'Rasalgethi', trait: 'معلوماتي' },
    { id: 'Laomedeia', trait: 'مرح' },
    { id: 'Achernar', trait: 'ناعم' },
    { id: 'Alnilam', trait: 'حازم' },
    { id: 'Schedar', trait: 'متوازن' },
    { id: 'Gacrux', trait: 'ناضج' },
    { id: 'Pulcherrima', trait: 'جسور' },
    { id: 'Achird', trait: 'ودود' },
    { id: 'Zubenelgenubi', trait: 'عادي' },
    { id: 'Vindemiatrix', trait: 'رقيق' },
    { id: 'Sadachbia', trait: 'حيوي' },
    { id: 'Sadaltager', trait: 'لبق' },
    { id: 'Sulafat', trait: 'دافئ' }
  ];

  var STYLES = [
    { ar: 'بدون', en: '' },
    { ar: 'محادثة', en: 'natural, conversational' },
    { ar: 'حماسي', en: 'enthusiastic and energetic' },
    { ar: 'هادي', en: 'calm and relaxed' },
    { ar: 'حزين', en: 'sad and melancholic' },
    { ar: 'راوي', en: 'warm storytelling narrator' },
    { ar: 'إعلاني', en: 'confident commercial announcer' },
    { ar: 'ودود', en: 'warm and friendly' },
    { ar: 'ساخر', en: 'sarcastic and playful' },
    { ar: 'همس', en: 'whispering' },
    { ar: 'غاضب', en: 'angry' },
    { ar: 'متشوّق', en: 'suspenseful, building tension' },
    { ar: 'إخباري', en: 'clear news anchor delivery' }
  ];

  var DIALECTS = [
    { ar: 'تلقائي', en: '' },
    { ar: 'مصري', en: 'Egyptian Arabic (Cairo) dialect' },
    { ar: 'فصحى', en: 'Modern Standard Arabic' },
    { ar: 'خليجي', en: 'Gulf Arabic dialect' },
    { ar: 'شامي', en: 'Levantine Arabic dialect' },
    { ar: 'مغربي', en: 'Moroccan Arabic dialect' }
  ];

  var SPEEDS = [
    { ar: 'عادي', en: '' },
    { ar: 'أسرع', en: 'speaking slightly faster' },
    { ar: 'أبطأ', en: 'speaking slightly slower' }
  ];

  function buildStyleString(styleEn, dialectEn, speedEn) {
    return [styleEn, dialectEn, speedEn].filter(function (s) { return !!s; }).join(', ');
  }

  function buildTtsBody(opts) {
    var text = String(opts.text || '');
    var part = { text: text };
    if (opts.style) part.speech_metadata = { style: opts.style };
    return {
      contents: [{ role: 'user', parts: [part] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { voice: opts.voice || 'Kore' } }
      }
    };
  }

  var ASR_PROMPT = [
    'فرّغ المقطع الصوتي ده حرفيًا بالعربي اللي اتكلم بيه، من غير تصحيح ولا تلخيص ولا إضافة.',
    'لو الكلام فيه لهجة عامية اكتبها زي ما اتقالت.',
    'بعدين قول: اللغة، اللهجة التقريبية، النبرة أو المشاعر، ملخص قصير، وأي ملاحظة عن جودة الصوت.',
    'لو حاجة مش واضحة اكتب "غير مؤكد" بدل التخمين.',
    'رجّع النتيجة في الحقول المطلوبة بس.'
  ].join(' ');

  function buildTranscribeBody(opts) {
    var part = { inlineData: { mimeType: opts.mimeType || 'audio/mpeg', data: opts.base64 } };
    return {
      contents: [{ role: 'user', parts: [{ text: ASR_PROMPT }, part] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            transcript: { type: 'STRING' },
            language: { type: 'STRING' },
            dialect: { type: 'STRING' },
            tone: { type: 'STRING' },
            summary: { type: 'STRING' },
            notes: { type: 'STRING' }
          },
          required: ['transcript', 'language', 'dialect', 'tone', 'summary']
        }
      }
    };
  }

  /* Split text on sentence/paragraph boundaries into <= maxLen chunks.
     Long sentences without punctuation are hard-split on spaces. */
  function chunkText(text, maxLen) {
    maxLen = maxLen || 1400;
    var clean = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!clean) return [];
    var sentences = clean.split(/(?<=[\.\!\?؟\n…])\s+/);
    var chunks = [];
    var buf = '';
    for (var i = 0; i < sentences.length; i++) {
      var s = sentences[i];
      if (!s) continue;
      if (s.length > maxLen) {
        if (buf) { chunks.push(buf); buf = ''; }
        var words = s.split(/\s+/);
        var line = '';
        for (var w = 0; w < words.length; w++) {
          var cand = line ? line + ' ' + words[w] : words[w];
          if (cand.length > maxLen) {
            if (line) chunks.push(line);
            line = words[w];
          } else line = cand;
        }
        if (line) chunks.push(line);
        continue;
      }
      var next = buf ? buf + ' ' + s : s;
      if (next.length > maxLen) { chunks.push(buf); buf = s; }
      else buf = next;
    }
    if (buf) chunks.push(buf);
    return chunks.filter(function (c) { return c.trim().length; });
  }

  function b64ToBytes(b64) {
    if (typeof atob === 'function') {
      var bin = atob(b64);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    var buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  function fourcc(bytes, p) {
    return String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
  }
  function u32(bytes, p) {
    return (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0;
  }

  function parseWav(bytes) {
    if (bytes.length < 12 || fourcc(bytes, 0) !== 'RIFF' || fourcc(bytes, 8) !== 'WAVE') {
      throw new Error('الصوت الراجع من الموديل مش ملف WAV مفهوم.');
    }
    var pos = 12, fmt = null, data = null;
    while (pos + 8 <= bytes.length) {
      var id = fourcc(bytes, pos);
      var size = u32(bytes, pos + 4);
      var body = pos + 8;
      if (id === 'fmt ') {
        fmt = {
          channels: bytes[body + 2] | (bytes[body + 3] << 8),
          sampleRate: u32(bytes, body + 4),
          bits: bytes[body + 14] | (bytes[body + 15] << 8)
        };
      } else if (id === 'data') {
        var end = Math.min(bytes.length, body + size);
        data = bytes.subarray(body, end);
      }
      pos = body + size + (size % 2);
    }
    if (!data) throw new Error('ملف الـ WAV مافيهوش بيانات صوت.');
    return {
      pcm: data,
      channels: (fmt && fmt.channels) || 1,
      sampleRate: (fmt && fmt.sampleRate) || 24000,
      bits: (fmt && fmt.bits) || 16
    };
  }

  function makeWav(pcm, channels, sampleRate, bits) {
    var blockAlign = channels * bits / 8;
    var byteRate = sampleRate * blockAlign;
    var out = new Uint8Array(44 + pcm.length);
    var dv = new DataView(out.buffer);
    function str(off, s) { for (var i = 0; i < 4; i++) out[off + i] = s.charCodeAt(i); }
    str(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length, true); str(8, 'WAVE');
    str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
    dv.setUint16(22, channels, true); dv.setUint32(24, sampleRate, true);
    dv.setUint32(28, byteRate, true); dv.setUint16(32, blockAlign, true);
    dv.setUint16(34, bits, true); str(36, 'data'); dv.setUint32(40, pcm.length, true);
    out.set(pcm, 44);
    return out;
  }

  /* Join several base64 WAV payloads into one WAV byte array (PCM concatenated). */
  function concatWavBase64(list) {
    if (!list || !list.length) throw new Error('مفيش صوت اتولد.');
    var parts = list.map(function (b64) { return parseWav(b64ToBytes(b64)); });
    var first = parts[0];
    var same = parts.every(function (p) {
      return p.channels === first.channels && p.sampleRate === first.sampleRate && p.bits === first.bits;
    });
    if (!same) throw new Error('الأجزاء اختلفت في مواصفات الصوت، مش هينفع تتجمع.');
    var total = parts.reduce(function (n, p) { return n + p.pcm.length; }, 0);
    var pcm = new Uint8Array(total);
    var off = 0;
    parts.forEach(function (p) { pcm.set(p.pcm, off); off += p.pcm.length; });
    return makeWav(pcm, first.channels, first.sampleRate, first.bits);
  }

  function apiError(status, payload) {
    var msg = (payload && payload.error && payload.error.message) || '';
    var out = { status: status, detail: msg };
    if (status === 400 && /API key not valid|API_KEY_INVALID|invalid api key/i.test(msg)) {
      out.ar = 'المفتاح مش مقبول. اتأكد إنك نسخته كامل من AI Studio.';
    } else if (status === 400) {
      out.ar = 'الطلب مرفوض من Google: ' + (msg || 'جرّب نص أقصر أو صوت تاني.');
    } else if (status === 401 || status === 403) {
      out.ar = 'المفتاح مش مسموح له بالخدمة دي. امسح المفتاح واعمل واحد جديد من AI Studio.';
    } else if (status === 404) {
      out.ar = 'الموديل مش متاح على المفتاح ده. جرّب موديل تاني من الإعدادات.';
    } else if (status === 429) {
      out.ar = 'وصلت لحد الاستخدام المجاني دلوقتي. استنى دقيقة وجرّب تاني، أو جرّب بكرة.';
    } else if (status >= 500) {
      out.ar = 'سيرفر Google بيرفض الطلب حالياً. جرّب تاني بعد شوية.';
    } else {
      out.ar = msg || ('حصل خطأ غير متوقع (' + status + ').');
    }
    return out;
  }

  function formatBytes(n) {
    if (!n) return '0 ك.ب';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' ك.ب';
    return (n / (1024 * 1024)).toFixed(1) + ' م.ب';
  }

  function formatDuration(sec) {
    if (!isFinite(sec) || sec <= 0) return '';
    var m = Math.floor(sec / 60), s = Math.round(sec % 60);
    if (s === 60) { m += 1; s = 0; }
    return m + ':' + String(s).padStart(2, '0');
  }

  var api = {
    API_BASE: API_BASE,
    TTS_MODELS: TTS_MODELS,
    ASR_MODELS: ASR_MODELS,
    VOICES: VOICES,
    STYLES: STYLES,
    DIALECTS: DIALECTS,
    SPEEDS: SPEEDS,
    ASR_PROMPT: ASR_PROMPT,
    buildStyleString: buildStyleString,
    buildTtsBody: buildTtsBody,
    buildTranscribeBody: buildTranscribeBody,
    chunkText: chunkText,
    b64ToBytes: b64ToBytes,
    parseWav: parseWav,
    makeWav: makeWav,
    concatWavBase64: concatWavBase64,
    apiError: apiError,
    formatBytes: formatBytes,
    formatDuration: formatDuration
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SawtiCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
