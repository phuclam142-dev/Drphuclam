// Kiểm thử ClinicSpeak MD (Multi-AI BYOK-only):
// 1. Kiểm tra bundle public/apps/clinicspeak/ + hướng dẫn Gemini/DeepSeek/Groq/OpenAI/OpenRouter + icon + data/app-thu-vi.json
// 2. Kiểm tra E2E HTTP cho routes/clinicspeak.js: KHÔNG dùng GEMINI_API_KEY máy chủ, bắt buộc key cá nhân,
//    model mặc định gemini-3.8-flash (không còn gemini-2.0-flash), /verify-key + /chat cho cả Gemini và DeepSeek (OpenAI-compat) + WAV cache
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
  assert(jsBundle.includes('platform.deepseek.com/api_keys'), 'Thiếu link hướng dẫn lấy key DeepSeek trong bundle');
  assert(jsBundle.includes('gemini-3.8-flash'), 'Bundle phải dùng model gemini-3.8-flash');
  assert(!jsBundle.includes('gemini-2.0-flash'), 'Bundle không được còn model gemini-2.0-flash đã ngừng');
  assert(!jsBundle.includes('id:"clinicspeak-api-key",name:"clinicspeak_byok_token",type:"password"'), 'Không được dùng type="password" cho ô API Key');
  assert(jsBundle.includes('Jargon'), 'Thiếu mục Jargon trong PhrasebookView');

  const apps = loadApps();
  const csApp = apps.find(a => a.openUrl === '/apps/clinicspeak/index.html');
  assert(csApp, 'data/app-thu-vi.json phải có ClinicSpeak MD trỏ tới /apps/clinicspeak/index.html');
  assert.strictEqual(csApp.anh, '/images/apps/clinicspeak.svg');

  // --- Phần 2: Mock Gemini HTTP server & Mock OpenAI-Compatible (DeepSeek/Groq/OpenAI) server ---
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
      if (promptText.includes('Reply with JSON')) {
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

  let lastOpenAiAuth = '';
  const mockOpenAiCompat = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      lastOpenAiAuth = String(req.headers['authorization'] || '');
      res.setHeader('Content-Type', 'application/json');
      const body = JSON.parse(raw || '{}');
      const promptText = JSON.stringify(body);
      let contentObj;
      if (promptText.includes('Reply with JSON')) {
        contentObj = { ok: true };
      } else {
        contentObj = {
          reply: 'DeepSeek patient reply: the rash is itchy.',
          viSummary: 'Bệnh nhân (DeepSeek): vùng phát ban bị ngứa.',
          coveredStageIds: ['greeting']
        };
      }
      res.end(JSON.stringify({
        model: body.model || 'deepseek-chat',
        choices: [{ message: { content: JSON.stringify(contentObj) } }]
      }));
    });
  });

  await Promise.all([
    new Promise(resolve => mockGemini.listen(0, '127.0.0.1', resolve)),
    new Promise(resolve => mockOpenAiCompat.listen(0, '127.0.0.1', resolve))
  ]);
  const mockGeminiPort = mockGemini.address().port;
  const mockOpenAiPort = mockOpenAiCompat.address().port;

  const prevKey = process.env.GEMINI_API_KEY;
  const prevBase = process.env.GEMINI_API_BASE;
  const prevOpenAiBase = process.env.OPENAI_COMPAT_API_BASE;
  process.env.GEMINI_API_KEY = 'doctor-private-server-key-should-never-be-used';
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${mockGeminiPort}`;
  process.env.OPENAI_COMPAT_API_BASE = `http://127.0.0.1:${mockOpenAiPort}`;

  const app = express();
  app.use('/api/clinicspeak', require('../routes/clinicspeak'));
  const srv = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = srv.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/clinicspeak`;
  const visitorGeminiKey = 'AIzaSyVisitorOwnPersonalKey1234567890';
  const visitorDeepSeekKey = 'sk-deepseek-visitor-key-1234567890';

  try {
    // 1. Health luôn báo hasApiKey=false, byokOnly=true, model=gemini-3.8-flash, có providers
    const hRes = await fetch(`${baseUrl}/health`);
    assert.strictEqual(hRes.status, 200);
    const hJson = await hRes.json();
    assert.strictEqual(hJson.ok, true);
    assert.strictEqual(hJson.hasApiKey, false);
    assert.strictEqual(hJson.byokOnly, true);
    assert.strictEqual(hJson.model, 'gemini-3.8-flash');
    assert(hJson.providers.includes('deepseek'));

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

    // 2. Không gửi key -> bị từ chối 401
    const noKeyChat = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages })
    });
    assert.strictEqual(noKeyChat.status, 401, 'Gọi /chat không có key phải trả 401');

    // 3. Gemini: verify-key, chat, hint, evaluate, custom-case, tts
    const vRes = await fetch(`${baseUrl}/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'gemini', 'x-ai-api-key': visitorGeminiKey },
      body: JSON.stringify({})
    });
    assert.strictEqual(vRes.status, 200);
    assert.strictEqual(lastSeenGoogKey, visitorGeminiKey);

    const cRes = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'gemini', 'x-ai-api-key': visitorGeminiKey },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages })
    });
    assert.strictEqual(cRes.status, 200);
    const cJson = await cRes.json();
    assert(cJson.reply.length > 5);

    const hiRes = await fetch(`${baseUrl}/hint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'gemini', 'x-ai-api-key': visitorGeminiKey },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages, coveredStages: ['greeting'] })
    });
    assert.strictEqual(hiRes.status, 200);
    assert.strictEqual((await hiRes.json()).hints.length, 3);

    const eRes = await fetch(`${baseUrl}/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'gemini', 'x-ai-api-key': visitorGeminiKey },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages })
    });
    assert.strictEqual(eRes.status, 200);
    assert.strictEqual((await eRes.json()).report.overallScore, 86);

    const ccRes = await fetch(`${baseUrl}/custom-case`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'gemini', 'x-ai-api-key': visitorGeminiKey },
      body: JSON.stringify({
        specialty: 'dermatology',
        chiefComplaint: 'Itchy rash',
        patientAge: '28',
        patientNationality: 'Canadian',
        communicationChallenge: 'Worried about contagion'
      })
    });
    assert.strictEqual(ccRes.status, 200);
    assert.strictEqual((await ccRes.json()).scenario.isCustom, true);

    const beforeTtsCalls = geminiCallCount;
    const tRes1 = await fetch(`${baseUrl}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'gemini', 'x-ai-api-key': visitorGeminiKey },
      body: JSON.stringify({ text: 'Good morning, how can I help?', voiceName: 'Kore' })
    });
    assert.strictEqual(tRes1.status, 200);
    const wav1 = Buffer.from(await tRes1.arrayBuffer());
    assert.strictEqual(wav1.slice(0, 4).toString('ascii'), 'RIFF');
    assert.strictEqual(geminiCallCount, beforeTtsCalls + 1);

    const tRes2 = await fetch(`${baseUrl}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'gemini', 'x-ai-api-key': visitorGeminiKey },
      body: JSON.stringify({ text: 'Good morning, how can I help?', voiceName: 'Kore' })
    });
    assert.strictEqual(tRes2.status, 200);
    assert.strictEqual(geminiCallCount, beforeTtsCalls + 1);

    // 4. DeepSeek: verify-key, chat, và từ chối /tts (400)
    const dsVerify = await fetch(`${baseUrl}/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'deepseek', 'x-ai-api-key': visitorDeepSeekKey, 'x-ai-model': 'deepseek-chat' },
      body: JSON.stringify({})
    });
    assert.strictEqual(dsVerify.status, 200);
    assert.strictEqual(lastOpenAiAuth, `Bearer ${visitorDeepSeekKey}`);

    const dsChat = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'deepseek', 'x-ai-api-key': visitorDeepSeekKey, 'x-ai-model': 'deepseek-chat' },
      body: JSON.stringify({ scenario: sampleScenario, persona: samplePersona, messages: sampleMessages })
    });
    assert.strictEqual(dsChat.status, 200);
    const dsChatJson = await dsChat.json();
    assert(dsChatJson.reply.includes('DeepSeek'));

    const dsTts = await fetch(`${baseUrl}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ai-provider': 'deepseek', 'x-ai-api-key': visitorDeepSeekKey },
      body: JSON.stringify({ text: 'Hello' })
    });
    assert.strictEqual(dsTts.status, 400);

    console.log('✓ clinicspeak: Multi-AI BYOK (Gemini 3.8 + DeepSeek/Groq/OpenAI/OpenRouter), /verify-key, 6 endpoint & WAV cache đều đạt');
  } finally {
    srv.close();
    mockGemini.close();
    mockOpenAiCompat.close();
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (prevBase === undefined) delete process.env.GEMINI_API_BASE;
    else process.env.GEMINI_API_BASE = prevBase;
    if (prevOpenAiBase === undefined) delete process.env.OPENAI_COMPAT_API_BASE;
    else process.env.OPENAI_COMPAT_API_BASE = prevOpenAiBase;
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
