// Kiểm thử ClinicSpeak MD (BYOK-only):
// 1. Kiểm tra bundle public/apps/clinicspeak/ + hướng dẫn API Key + icon + data/app-thu-vi.json
// 2. Kiểm tra E2E HTTP cho routes/clinicspeak.js: KHÔNG dùng GEMINI_API_KEY máy chủ, bắt buộc x-gemini-api-key cá nhân, /verify-key, 6 endpoints + WAV cache
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const { loadApps } = require('../services/appThuVi');

async function run() {
  // --- Phần 1: Kiểm tra tĩnh bundle & đăng ký trong Các app thú vị ---
  const appDir = path.join(__dirname, '..', 'public', 'apps', 'clinicspeak');
  const htmlPath = path.join(appDir, 'index.html');
  const assetsDir = path.join(appDir, 'assets');
  const iconPath = path.join(__dirname, '..', 'public', 'images', 'apps', 'clinicspeak.svg');

  assert(fs.existsSync(htmlPath), 'Thiếu public/apps/clinicspeak/index.html');
  assert(fs.existsSync(assetsDir), 'Thiếu public/apps/clinicspeak/assets/');
  assert(fs.existsSync(iconPath), 'Thiếu public/images/apps/clinicspeak.svg');

  const html = fs.readFileSync(htmlPath, 'utf8');
  assert(html.includes('ClinicSpeak MD'), 'index.html phải có tiêu đề ClinicSpeak MD');
  assert(html.includes('./assets/'), 'index.html phải dùng đường dẫn tương đối ./assets/');

  const jsFiles = fs.readdirSync(assetsDir).filter(f => f.endsWith('.js'));
  const cssFiles = fs.readdirSync(assetsDir).filter(f => f.endsWith('.css'));
  assert(jsFiles.length >= 1, 'Thiếu JS bundle trong public/apps/clinicspeak/assets/');
  assert(cssFiles.length >= 1, 'Thiếu CSS bundle trong public/apps/clinicspeak/assets/');

  const jsBundle = jsFiles.map(f => fs.readFileSync(path.join(assetsDir, f), 'utf8')).join('\n');
  assert(jsBundle.includes('/api/clinicspeak/verify-key'), 'Thiếu endpoint /api/clinicspeak/verify-key trong bundle');
  assert(jsBundle.includes('/api/clinicspeak/chat'), 'Thiếu endpoint /api/clinicspeak/chat trong bundle');
  assert(jsBundle.includes('/api/clinicspeak/tts'), 'Thiếu endpoint /api/clinicspeak/tts trong bundle');
  assert(jsBundle.includes('aistudio.google.com/apikey'), 'Thiếu link hướng dẫn lấy key Google AI Studio trong bundle');
  assert(!jsBundle.includes('id:"clinicspeak-api-key",name:"clinicspeak_byok_token",type:"password"'), 'Không được dùng type="password" cho ô API Key');
  assert(jsBundle.includes('Jargon'), 'Thiếu mục Jargon trong PhrasebookView');

  const apps = loadApps();
  const csApp = apps.find(a => a.openUrl === '/apps/clinicspeak/index.html');
  assert(csApp, 'data/app-thu-vi.json phải có ClinicSpeak MD trỏ tới /apps/clinicspeak/index.html');
  assert.strictEqual(csApp.anh, '/images/apps/clinicspeak.svg');

  // --- Phần 2: Kiểm thử E2E routes/clinicspeak.js (BYOK-only) với mock Gemini server ---
  let geminiCallCount = 0;
  let lastSeenGoogKey = '';
  const mockGemini = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      geminiCallCount++;
      lastSeenGoogKey = String(req.headers['x-goog-api-key'] || '');
      const url = req.url || '';
      res.setHeader('Content-Type', 'application/json');

      if (url.includes('tts')) {
        const pcm = Buffer.alloc(480, 1);
        return res.end(JSON.stringify({
          candidates: [{
            content: {
              parts: [{
                inlineData: {
                  mimeType: 'audio/L16;codec=pcm;rate=24000',
                  data: pcm.toString('base64')
                }
              }]
            }
          }]
        }));
      }

      const body = JSON.parse(raw || '{}');
      const promptText = JSON.stringify(body);
      let payload;
      if (promptText.includes('Reply OK')) {
        payload = { ok: true };
      } else if (promptText.includes('Respond as the patient')) {
        payload = {
          reply: 'It started about a week ago and itches more at night.',
          viSummary: 'Nó bắt đầu khoảng 1 tuần trước và ngứa nhiều hơn vào ban đêm.',
          coveredStageIds: ['greeting', 'history']
        };
      } else if (promptText.includes('Remaining uncovered consultation stages')) {
        payload = {
          hints: [
            { en: 'Do you have any drug allergies?', vi: 'Bạn có dị ứng thuốc nào không?', clinicalTip: 'Sàng lọc dị ứng.' },
            { en: 'May I examine your arm?', vi: 'Tôi khám tay bạn nhé?', clinicalTip: 'Xin phép trước khi khám.' },
            { en: 'Have you applied any creams?', vi: 'Bạn đã bôi kem gì chưa?', clinicalTip: 'Hỏi thuốc tự dùng.' }
          ]
        };
      } else if (promptText.includes('Evaluate this outpatient English consultation')) {
        payload = {
          overallScore: 86,
          subScores: { clinicalStructure: 88, bedsideManner: 90, laymanClarity: 84, englishFluency: 82 },
          summaryEn: 'Clear and empathetic opening.',
          summaryVi: 'Mở đầu rõ ràng và đồng cảm.',
          strengthsEn: ['Warm greeting'],
          strengthsVi: ['Chào hỏi thân thiện'],
          lineUpgrades: [{
            whatYouSaid: 'What problem you have?',
            moreNatural: 'What brings you in today?',
            whyBetterVi: 'Tự nhiên hơn trong giao tiếp phòng khám.',
            phase: 'Opening'
          }],
          missedPoints: [{
            pointEn: 'Ask about drug allergies',
            pointVi: 'Chưa hỏi tiền sử dị ứng thuốc',
            suggestedPhraseEn: 'Do you have any known drug allergies?',
            suggestedPhraseVi: 'Bạn có tiền sử dị ứng thuốc nào không?'
          }]
        };
      } else {
        payload = {
          title: 'Custom Rash Case',
          titleVi: 'Ca phát ban tự tạo',
          difficulty: 'Intermediate',
          chiefComplaintVi: 'Phát ban đỏ ngứa',
          patientName: 'Alex Taylor',
          patientGender: 'Male',
          openingLine: 'Hi Doctor, I have an itchy rash.',
          openingLineVi: 'Chào bác sĩ, tôi bị phát ban ngứa.',
          clinicalFocus: ['History', 'Allergies', 'Safety-netting'],
          clinicalFocusVi: ['Bệnh sử', 'Dị ứng', 'Dặn dấu hiệu cảnh báo'],
          hiddenHistory: {
            duration: '3 days',
            priorSelfMedication: 'None',
            allergies: 'None',
            pregnancyOrMedications: 'None',
            triggersAndContext: 'New soap',
            redFlagsStatus: 'No fever',
            patientConcern: 'Worried it is contagious'
          }
        };
      }

      res.end(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }]
      }));
    });
  });

  await new Promise(resolve => mockGemini.listen(0, '127.0.0.1', resolve));
  const mockPort = mockGemini.address().port;

  const prevKey = process.env.GEMINI_API_KEY;
  const prevBase = process.env.GEMINI_API_BASE;
  // Đặt sẵn GEMINI_API_KEY máy chủ để chứng minh ClinicSpeak MD KHÔNG bao giờ dùng key máy chủ
  process.env.GEMINI_API_KEY = 'doctor-private-server-key-should-never-be-used';
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${mockPort}`;

  const app = express();
  app.use('/api/clinicspeak', require('../routes/clinicspeak'));
  const srv = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = srv.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/clinicspeak`;
  const visitorKey = 'AIzaSyVisitorOwnPersonalKey1234567890';

  try {
    // 1. Health luôn báo hasApiKey=false, byokOnly=true
    const hRes = await fetch(`${baseUrl}/health`);
    assert.strictEqual(hRes.status, 200);
    const hJson = await hRes.json();
    assert.strictEqual(hJson.ok, true);
    assert.strictEqual(hJson.hasApiKey, false);
    assert.strictEqual(hJson.byokOnly, true);

    const sampleScenario = {
      id: 's1',
      specialty: 'dermatology',
      specialtyLabel: 'Dermatology Clinic',
      specialtyLabelVi: 'Da liễu',
      title: 'Contact Dermatitis',
      titleVi: 'Viêm da tiếp xúc',
      difficulty: 'Intermediate',
      chiefComplaint: 'Itchy rash',
      chiefComplaintVi: 'Phát ban ngứa',
      patientName: 'Liam',
      patientAge: 30,
      patientGender: 'Male',
      patientNationality: 'UK',
      openingLine: 'Hello Doctor',
      openingLineVi: 'Chào bác sĩ',
      clinicalFocus: ['History'],
      clinicalFocusVi: ['Bệnh sử'],
      hiddenHistory: {
        duration: '1 week',
        priorSelfMedication: 'None',
        allergies: 'None',
        pregnancyOrMedications: 'None',
        triggersAndContext: 'Hiking',
        redFlagsStatus: 'None',
        patientConcern: 'Itch'
      }
    };
    const samplePersona = {
      id: 'cooperative',
      name: 'Cooperative Expat',
      nameVi: 'Hợp tác',
      description: 'Polite',
      descriptionVi: 'Lịch sự',
      speechStyle: 'Clear',
      roleplayInstruction: 'Be polite'
    };
    const sampleMessages = [
      { id: '1', role: 'patient', text: 'Hello Doctor', timestamp: '10:00' },
      { id: '2', role: 'doctor', text: 'Good morning! What brings you in today?', timestamp: '10:01' }
    ];

    // 2. Không gửi x-gemini-api-key -> bị từ chối 401 (không dùng key máy chủ)
    const noKeyChat = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages })
    });
    assert.strictEqual(noKeyChat.status, 401, 'Gọi /chat không có x-gemini-api-key phải trả 401');

    const noKeyTts = await fetch(`${baseUrl}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', voiceName: 'Kore' })
    });
    assert.strictEqual(noKeyTts.status, 401, 'Gọi /tts không có x-gemini-api-key phải trả 401');

    // 3. Verify-key với khóa cá nhân của người dùng
    const vRes = await fetch(`${baseUrl}/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gemini-api-key': visitorKey },
      body: JSON.stringify({})
    });
    assert.strictEqual(vRes.status, 200);
    const vJson = await vRes.json();
    assert.strictEqual(vJson.ok, true);
    assert.strictEqual(lastSeenGoogKey, visitorKey);

    // 4. Chat với khóa cá nhân
    const cRes = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gemini-api-key': visitorKey },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages })
    });
    assert.strictEqual(cRes.status, 200);
    const cJson = await cRes.json();
    assert(cJson.reply.length > 5);
    assert(Array.isArray(cJson.coveredStageIds));
    assert.strictEqual(lastSeenGoogKey, visitorKey);

    // 5. Hint với khóa cá nhân
    const hiRes = await fetch(`${baseUrl}/hint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gemini-api-key': visitorKey },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages, coveredStages: ['greeting'] })
    });
    assert.strictEqual(hiRes.status, 200);
    const hiJson = await hiRes.json();
    assert.strictEqual(hiJson.hints.length, 3);

    // 6. Evaluate với khóa cá nhân
    const eRes = await fetch(`${baseUrl}/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gemini-api-key': visitorKey },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages })
    });
    assert.strictEqual(eRes.status, 200);
    const eJson = await eRes.json();
    assert.strictEqual(eJson.report.overallScore, 86);

    // 7. Custom case với khóa cá nhân
    const ccRes = await fetch(`${baseUrl}/custom-case`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gemini-api-key': visitorKey },
      body: JSON.stringify({
        specialty: 'dermatology',
        chiefComplaint: 'Itchy rash',
        patientAge: '28',
        patientNationality: 'Canadian',
        communicationChallenge: 'Worried about contagion'
      })
    });
    assert.strictEqual(ccRes.status, 200);
    const ccJson = await ccRes.json();
    assert.strictEqual(ccJson.scenario.isCustom, true);

    // 8. TTS (raw PCM -> WAV header + cache check) với khóa cá nhân
    const beforeTtsCalls = geminiCallCount;
    const tRes1 = await fetch(`${baseUrl}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gemini-api-key': visitorKey },
      body: JSON.stringify({ text: 'Good morning, how can I help?', voiceName: 'Kore' })
    });
    assert.strictEqual(tRes1.status, 200);
    assert.strictEqual(tRes1.headers.get('content-type'), 'audio/wav');
    const wav1 = Buffer.from(await tRes1.arrayBuffer());
    assert.strictEqual(wav1.slice(0, 4).toString('ascii'), 'RIFF');
    assert.strictEqual(wav1.slice(8, 12).toString('ascii'), 'WAVE');
    assert.strictEqual(geminiCallCount, beforeTtsCalls + 1);

    const tRes2 = await fetch(`${baseUrl}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gemini-api-key': visitorKey },
      body: JSON.stringify({ text: 'Good morning, how can I help?', voiceName: 'Kore' })
    });
    assert.strictEqual(tRes2.status, 200);
    assert.strictEqual(geminiCallCount, beforeTtsCalls + 1, 'Yêu cầu TTS trùng lặp phải đọc từ cache');

    console.log('✓ clinicspeak: BYOK-only (khóa máy chủ tắt), /verify-key, hướng dẫn lấy key, 6 API endpoint + WAV cache đều đạt');
  } finally {
    srv.close();
    mockGemini.close();
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (prevBase === undefined) delete process.env.GEMINI_API_BASE;
    else process.env.GEMINI_API_BASE = prevBase;
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
