# إسلام حلمي — استوديو التعليق الصوتي (Arabic voice-over PWA)

A single-page, dependency-free web app Eslam can install on his Android phone from GitHub Pages.
Two jobs: Arabic text → speech with a chosen voice/style/dialect, and audio → transcript + light analysis.
Built from scratch; no code, assets or copy taken from any other project.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Markup, four views (تحويل نص / تفريغ صوت / الإعدادات / دليل), voice-picker sheet |
| `styles.css` | Dark RTL design system, mobile-first, safe-area aware |
| `core.js` | Data (voices/styles/dialects), request builders, text chunking, WAV parse/join, Arabic error mapping. Also loadable in Node for tests |
| `dsp.js` | Offline pitch/speed: linear resampling + WSOLA time stretch. Loadable in Node for tests |
| `vendor/lame.min.js` | LAME MP3 encoder (lamejs 1.2.1, LGPL) used locally for MP3 export |
| `fonts/`, `fonts.css` | Bundled IBM Plex Sans Arabic (OFL) so the type is identical offline |
| `app.js` | UI logic, fetch calls, local storage, install prompt, service worker registration |
| `manifest.webmanifest` | Installable metadata (RTL, standalone, 192/512/maskable icons) |
| `sw.js` | Offline shell; API traffic is never cached |
| `icons/` | App icons (192, 512, maskable, apple-touch, favicon) |
| `GUIDE-AR.md` | Plain-Arabic guide for Eslam (get a key, install, use) |

## How it talks to Google

Everything is client-side `fetch` to `https://generativelanguage.googleapis.com/v1beta`,
authenticated with the header `x-goog-api-key: <his key>`. No backend, no proxy.

**Speech (per Gemini 3.8 TTS docs):**

```
POST /models/gemini-3.8-flash-tts:generateContent      (or -flash-lite-tts)
{
  "contents": [{ "role": "user", "parts": [{
      "text": "<verbatim transcript>",
      "speech_metadata": { "style": "warm and friendly, Egyptian Arabic (Cairo) dialect" }
  }]}],
  "generationConfig": {
    "responseModalities": ["AUDIO"],
    "speechConfig": { "voiceConfig": { "voice": "Kore" } }
  }
}
→ candidates[0].content.parts[*].inlineData.data   (base64 WAV, 24 kHz mono 16-bit)
```

- Model input cap is 8,192 tokens, so the app splits text at sentence boundaries into ≤1,400-char
  chunks, requests them in order, then concatenates the PCM and rebuilds one WAV header
  (`core.js: concatWavBase64`).
- Voice names are the 30 prebuilt studio voices. Style/dialect/speed are composed into one
  English `style` string, because the model treats `text` as a verbatim transcript.
- Dialect is a hint only: the docs warn against using `style` to change accent, so the app labels
  it as a hint and recommends writing the text in the dialect.

**Transcription:**

```
POST /models/gemini-3.8-flash:generateContent          (or gemini-3.5-flash-lite)
parts: [{ text: <Arabic prompt> }, { inlineData: { mimeType, data: <base64 audio> } }]
generationConfig: { responseMimeType: "application/json", responseSchema: {...} }
→ { transcript, language, dialect, tone, summary, notes }
```

Inline audio caps a request at 20 MB, and base64 inflates by ~33%, so the file picker stops at 14 MB.

**Key test:** `GET /v1beta/models?page_size=1` for validity, then a one-word TTS request, so a green
result means speech actually works — not just that the key exists.

## Storage and privacy

- The key lives in `localStorage` (`sawti.key.v1`) on his device only. Never bundled, never sent
  anywhere except `generativelanguage.googleapis.com`.
- Preferences (voice, style, dialect, model) live in `sawti.settings.v1`.
- Generated audio stays in memory for the session; downloads go through a blob URL.
- The service worker caches only same-origin app files.

## Pitch, speed and export (all on the device)

- `dsp.js` resamples for pitch and runs WSOLA to restore duration, so speed and pitch are independent
  of whatever the TTS model does: `speed` 0.6–1.6, `pitch` ±6 semitones.
- Verified in Node against a 220 Hz tone: durations within 2%, measured pitch within 1% for
  speed 1.25/0.8 and pitch +5/-4/+3.
- Export: WAV (16-bit PCM, 24 kHz mono) or MP3 via the bundled LAME encoder. At 24 kHz the MP3 is
  MPEG-2 Layer III, whose ceiling is 160 kbps, so the app offers 96/128/160 and says why.
- Changing speed, pitch, format or bitrate after generating reprocesses from the kept raw PCM;
  no second API call.

## Known limits (deliberate, not bugs)

- **No voice cloning.** Voice replication needs a Paid Tier project (Google's docs), so it is left out
  rather than faked. No credits, no fake features.
- Free-tier TTS is rate limited; a 429 shows an Arabic message asking him to wait.
- MP3 is capped at 160 kbps by the 24 kHz source; higher numbers would be fake.
- SynthID watermark is in every generated clip.
- Long narration = several requests, so it takes longer and spends more of the free quota.

## Publish (when the token arrives)

See `PUBLISH.md`.
