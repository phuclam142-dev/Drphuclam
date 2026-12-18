const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { normalizeViTtsText, splitViTtsChunks, synthesizeViTts, _clearTtsCache } = require('../services/viTts');

async function testServerService() {
  // 1. normalizeViTtsText
  assert.strictEqual(
    normalizeViTtsText('  *Xin chào*   bác sĩ! \n\n  `Khám`   nhanh nhé. '),
    'Xin chào bác sĩ! Khám nhanh nhé.'
  );
  assert.strictEqual(normalizeViTtsText('a'.repeat(1200)).length, 900);

  // 2. splitViTtsChunks
  const longText = 'Bệnh nhân nam 26 tuổi đến khám vì tiểu buốt rát dữ dội và chảy mủ vàng xanh ở đầu dương vật 3 ngày nay. Bệnh nhân có quan hệ tình dục không an toàn cách đây 5 ngày với bạn tình mới, chưa tự ý dùng kháng sinh tại nhà.';
  const chunks = splitViTtsChunks(longText, 120);
  assert(chunks.length >= 2, 'Should split long text into multiple chunks');
  for (const c of chunks) {
    assert(c.length <= 120, `Chunk exceeded maxLen: ${c.length}`);
  }
  assert.strictEqual(chunks.join(' '), longText);

  // 3. synthesizeViTts with mocked fetchImpl (fallback + multi-chunk + cache)
  _clearTtsCache();
  let calls = 0;
  const fakeFetch = async (url) => {
    calls += 1;
    if (url.includes('translate.googleapis.com')) {
      return { ok: false, status: 503 };
    }
    const mp3 = Buffer.alloc(150, 0x49); // non-'<' payload > 100 bytes
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength)
    };
  };

  const buf1 = await synthesizeViTts(longText, { fetchImpl: fakeFetch });
  const expectedChunks = splitViTtsChunks(longText, 180).length;
  assert.strictEqual(buf1.length, expectedChunks * 150);
  assert.strictEqual(calls, expectedChunks * 2, 'Should try googleapis then fallback to google.com per chunk');

  // Cache hit should not call fetchImpl again
  const callsBeforeCache = calls;
  const buf2 = await synthesizeViTts(longText, { fetchImpl: fakeFetch });
  assert.strictEqual(calls, callsBeforeCache, 'Cached TTS should not invoke fetchImpl');
  assert(buf1.equals(buf2));

  // Reject HTML payload
  _clearTtsCache();
  await assert.rejects(
    () => synthesizeViTts('Xin chào', {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => {
          const b = Buffer.from('<html><body>Error</body></html>' + ' '.repeat(120));
          return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        }
      }),
      useCache: false
    }),
    /invalid or HTML/
  );
}

async function testClientEngine() {
  const htmlPath = path.join(__dirname, '..', 'public', 'apps', 'tu-hoc', 'sti-clinic-pro', 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  assert(html.includes('window.__STI_TTS__'), 'HTML must contain window.__STI_TTS__');
  assert(html.includes('window.__STI_TTS__.stop()'), 'HTML must use __STI_TTS__.stop()');
  assert(html.includes('window.__STI_TTS__.speak(g,'), 'HTML must use __STI_TTS__.speak()');

  const anchor = '<script>window.__STI_STANDALONE__ = true;</script>';
  const startIdx = html.indexOf(anchor);
  assert(startIdx !== -1, 'Standalone anchor not found');
  const scriptStart = html.indexOf('<script>', startIdx + anchor.length);
  const scriptEnd = html.indexOf('</script>', scriptStart);
  const scriptBody = html.slice(scriptStart + '<script>'.length, scriptEnd);

  function createSandbox({ voices, fetchImpl, protocol = 'https:' }) {
    const spoken = [];
    let cancelled = 0;
    const audioEvents = [];

    class FakeUtterance {
      constructor(text) {
        this.text = text;
        this.lang = '';
        this.voice = null;
        this.rate = 1;
        this.pitch = 1;
      }
    }

    class FakeAudio {
      constructor(url) {
        this.url = url;
        audioEvents.push({ type: 'created', url });
      }
      pause() { audioEvents.push({ type: 'paused' }); }
      play() {
        audioEvents.push({ type: 'play' });
        if (this.onplay) this.onplay();
        if (this.onended) this.onended();
        return Promise.resolve();
      }
    }

    const sandbox = {
      window: {
        speechSynthesis: {
          getVoices: () => voices,
          speak: (u) => {
            spoken.push(u);
            if (u.onstart) u.onstart();
            if (u.onend) u.onend();
          },
          cancel: () => { cancelled += 1; },
          addEventListener: () => {}
        }
      },
      location: { protocol },
      SpeechSynthesisUtterance: FakeUtterance,
      Audio: FakeAudio,
      URL: {
        createObjectURL: () => 'blob:fake-vi-tts',
        revokeObjectURL: () => {}
      },
      AbortController: global.AbortController,
      fetch: fetchImpl,
      encodeURIComponent,
      Promise,
      console
    };
    sandbox.window.window = sandbox.window;
    vm.runInNewContext(scriptBody, sandbox);
    return { tts: sandbox.window.__STI_TTS__, spoken, audioEvents, getCancelled: () => cancelled };
  }

  // Case A: Windows Chrome with ONLY English voices (David & Zira) -> must NEVER speak with English voice, must call /api/tts/vi
  const fetchCalls = [];
  const envA = createSandbox({
    voices: [
      { name: 'Microsoft David Desktop - English (United States)', lang: 'en-US' },
      { name: 'Microsoft Zira Desktop - English (United States)', lang: 'en-US' }
    ],
    fetchImpl: async (url) => {
      fetchCalls.push(url);
      return {
        ok: true,
        status: 200,
        blob: async () => ({ size: 512 })
      };
    }
  });

  assert.strictEqual(envA.tts.pickBestViVoice('Nam'), null, 'Must never pick English voice');
  assert.strictEqual(envA.tts.normalizeForSpeech('BN khám BS về STI ở CTC 38°C, 50%'), 'bệnh nhân khám bác sĩ về bệnh lây truyền qua đường tình dục ở cổ tử cung 38 độ C, 50 phần trăm');

  let endedA = false;
  envA.tts.speak('BN bị tiểu buốt', { gender: 'Nam', onEnd: () => { endedA = true; } });
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(envA.spoken.length, 0, 'Must NOT call speechSynthesis.speak with English voice');
  assert.strictEqual(fetchCalls.length, 1, 'Must call /api/tts/vi');
  assert(fetchCalls[0].startsWith('/api/tts/vi?text='), 'Unexpected TTS URL: ' + fetchCalls[0]);
  assert(endedA, 'onEnd should be called after audio finishes');

  // Case B: /api/tts/vi fails offline & only English voices exist -> still NEVER call speechSynthesis.speak
  const envB = createSandbox({
    voices: [{ name: 'Microsoft Zira Desktop - English (United States)', lang: 'en-US' }],
    fetchImpl: async () => ({ ok: false, status: 502 })
  });
  let endedB = false;
  envB.tts.speak('Xin chào bác sĩ', { gender: 'Nữ', onEnd: () => { endedB = true; } });
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(envB.spoken.length, 0, 'Must NOT fall back to English voice when /api/tts/vi fails');
  assert(endedB, 'onEnd should still resolve cleanly');

  // Case C: Edge Natural Vietnamese voices -> picks NamMinh for Nam and HoaiMy for Nữ
  const envC = createSandbox({
    voices: [
      { name: 'Microsoft David Desktop - English (United States)', lang: 'en-US' },
      { name: 'Microsoft An - Vietnamese (Vietnam)', lang: 'vi-VN' },
      { name: 'Microsoft HoaiMy Online (Natural) - Vietnamese (Vietnam)', lang: 'vi-VN' },
      { name: 'Microsoft NamMinh Online (Natural) - Vietnamese (Vietnam)', lang: 'vi-VN' }
    ],
    fetchImpl: async () => { throw new Error('Should not fetch /api/tts/vi when Neural voice exists'); }
  });
  assert.strictEqual(envC.tts.pickBestViVoice('Nam').voice.name, 'Microsoft NamMinh Online (Natural) - Vietnamese (Vietnam)');
  assert.strictEqual(envC.tts.pickBestViVoice('Nữ').voice.name, 'Microsoft HoaiMy Online (Natural) - Vietnamese (Vietnam)');
  envC.tts.speak('Chào bác sĩ', { gender: 'Nam' });
  assert.strictEqual(envC.spoken.length, 1);
  assert.strictEqual(envC.spoken[0].voice.name, 'Microsoft NamMinh Online (Natural) - Vietnamese (Vietnam)');
}

(async () => {
  await testServerService();
  await testClientEngine();
  console.log('ALL_STI_TTS_TESTS_PASSED');
})().catch(err => {
  console.error('TEST_FAILED:', err);
  process.exit(1);
});
