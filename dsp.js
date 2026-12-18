/* صوتي — offline DSP: pitch and speed that do not depend on the model.
   Plain JS (Float32Array), runs in the browser and in Node for tests. */
(function (root) {
  'use strict';

  function hann(n) {
    var w = new Float32Array(n);
    for (var i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    return w;
  }

  function resampleLinear(input, ratio) {
    if (Math.abs(ratio - 1) < 1e-4) return input;
    var outLen = Math.max(1, Math.floor(input.length / ratio));
    var out = new Float32Array(outLen);
    for (var i = 0; i < outLen; i++) {
      var pos = i * ratio;
      var i0 = Math.floor(pos);
      var frac = pos - i0;
      var a = input[i0] || 0;
      var b = input[i0 + 1] != null ? input[i0 + 1] : a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  /* Best offset near a nominal position whose content continues the previous frame. */
  function bestMatch(input, nominal, target, N, tol) {
    var M = Math.min(N, 512);
    var best = 0;
    var bestScore = -Infinity;
    for (var d = -tol; d <= tol; d += 4) {
      var p = nominal + d;
      if (p < 0 || p + M > input.length || target + M > input.length) continue;
      var dot = 0, e1 = 0, e2 = 0;
      for (var i = 0; i < M; i += 2) {
        var a = input[p + i], b = input[target + i];
        dot += a * b; e1 += a * a; e2 += b * b;
      }
      var score = dot / Math.sqrt(e1 * e2 + 1e-9);
      if (score > bestScore) { bestScore = score; best = d; }
    }
    var pos = nominal + best;
    return Math.max(0, Math.min(input.length - N, pos));
  }

  /* WSOLA time stretch. k > 1 makes the audio longer without changing pitch. */
  function timeStretch(input, sampleRate, k) {
    if (Math.abs(k - 1) < 0.005 || input.length < 1024) return input;
    var N = Math.round(0.040 * sampleRate);
    N -= N % 2;
    var Hs = N >> 1;
    var Ha = Hs / k;
    var tol = Math.round(0.010 * sampleRate);
    var win = hann(N);
    var outLen = Math.max(1, Math.round(input.length * k));
    var out = new Float32Array(outLen + N);
    var prevPos = 0;
    var outPos = 0;
    var frame = 0;
    while (outPos + N <= outLen + N) {
      var nominal = Math.round(frame * Ha);
      if (nominal + N > input.length) break;
      var inPos;
      if (frame === 0) inPos = 0;
      else {
        var target = Math.min(input.length - N, prevPos + Hs);
        inPos = bestMatch(input, nominal, target, N, tol);
      }
      for (var i = 0; i < N; i++) out[outPos + i] += input[inPos + i] * win[i];
      prevPos = inPos;
      outPos += Hs;
      frame++;
      if (frame > 200000) break;
    }
    return out.subarray(0, Math.min(outLen, outPos));
  }

  /* semitones: -12..12, speed: 0.5..2 (1 = unchanged) */
  function process(input, sampleRate, opts) {
    opts = opts || {};
    var semis = Number(opts.semitones || 0);
    var speed = Number(opts.speed || 1);
    if (!isFinite(semis)) semis = 0;
    if (!isFinite(speed) || speed <= 0) speed = 1;
    var r = Math.pow(2, semis / 12);
    var x = input;
    if (Math.abs(r - 1) > 0.001) x = resampleLinear(x, r);
    var k = r / speed;
    if (Math.abs(k - 1) > 0.005) x = timeStretch(x, sampleRate, k);
    return x;
  }

  function pcm16ToFloat(pcm) {
    var out = new Float32Array(pcm.length >> 1);
    for (var i = 0; i < out.length; i++) {
      var v = (pcm[i * 2] | (pcm[i * 2 + 1] << 8));
      if (v & 0x8000) v -= 0x10000;
      out[i] = v / 32768;
    }
    return out;
  }

  function floatToPcm16(f) {
    var out = new Uint8Array(f.length * 2);
    for (var i = 0; i < f.length; i++) {
      var s = Math.max(-1, Math.min(1, f[i]));
      var v = Math.round(s * 32767);
      if (v < 0) v += 0x10000;
      out[i * 2] = v & 0xff;
      out[i * 2 + 1] = (v >> 8) & 0xff;
    }
    return out;
  }

  var api = {
    process: process,
    resampleLinear: resampleLinear,
    timeStretch: timeStretch,
    pcm16ToFloat: pcm16ToFloat,
    floatToPcm16: floatToPcm16
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SawtiDSP = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
