// Proxy Multi-AI & TTS cho ClinicSpeak MD (/apps/clinicspeak/index.html)
// Chế độ BYOK (Bring Your Own Key): KHÔNG sử dụng GEMINI_API_KEY của máy chủ;
// người dùng tự gắn khóa cá nhân (Google Gemini, DeepSeek, Groq, OpenAI, OpenRouter) qua header.
const express = require('express');
const { createRateLimiter } = require('../middleware/security');
const { getDb } = require('../db/database');

const router = express.Router();
const limiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 60,
  message: 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.'
});

const MODEL_RE = /^[a-z0-9._\/:\-]+$/i;
const DEFAULT_TEXT_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
const DEFAULT_TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];
const ALLOWED_VOICES = new Set(['Kore', 'Zephyr', 'Charon', 'Puck', 'Fenrir']);
const VALID_STAGE_IDS = ['greeting', 'history', 'exam', 'diagnosis', 'treatment'];
const MAX_SERVER_TTS_CACHE = 80;
const ttsCache = new Map();

const PROVIDERS = {
  gemini: { type: 'gemini', label: 'Google Gemini', defaultModel: 'gemini-3.8-flash' },
  deepseek: { type: 'openai', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', defaultModel: 'deepseek-chat' },
  groq: { type: 'openai', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile' },
  openai: { type: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' },
  openrouter: { type: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'deepseek/deepseek-chat' }
};

function setNoCacheHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

function checkSameOrigin(req, res) {
  const origin = req.get('origin');
  if (!origin) return true;
  try {
    if (new URL(origin).host !== req.get('host')) {
      res.status(403).json({ error: 'Forbidden origin' });
      return false;
    }
  } catch {
    res.status(403).json({ error: 'Invalid origin' });
    return false;
  }
  return true;
}

async function checkMaintenanceMode(req, res) {
  try {
    const db = getDb();
    if (!db) return true;
    const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get('site_maintenance_mode');
    if (row && row.value === '1' && !(req.session && req.session.user)) {
      res.status(503).json({ error: 'Website đang tạm bảo trì.' });
      return false;
    }
  } catch {
    // Bỏ qua nếu chạy test cô lập chưa initDb()
  }
  return true;
}

function resolveAiAuth(req, res) {
  const provider = String(req.get('x-ai-provider') || 'gemini').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PROVIDERS, provider)) {
    res.status(400).json({ error: `Nhà cung cấp AI "${provider}" không được hỗ trợ.` });
    return null;
  }

  const rawKey = req.get('x-ai-api-key') || req.get('x-gemini-api-key') || '';
  const apiKey = String(rawKey).trim().replace(/^["']+|["']+$/g, '');
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.length < 12) {
    res.status(401).json({
      error: 'Chế độ AI Online cần gắn API Key cá nhân (Gemini, DeepSeek, Groq, OpenAI hoặc OpenRouter). Bấm nút "Gắn API Key · Hướng dẫn" để cài đặt hoặc chuyển sang Offline (0 API).'
    });
    return null;
  }

  const requestedModel = String(req.get('x-ai-model') || '').trim();
  const model = requestedModel && MODEL_RE.test(requestedModel) ? requestedModel : '';
  return { provider, apiKey, model };
}

function buildGeminiTextChain(preferredModel) {
  const envModel = String(process.env.CLINICSPEAK_MODEL || '').trim();
  const list = [];
  if (preferredModel && MODEL_RE.test(preferredModel)) list.push(preferredModel);
  if (envModel && MODEL_RE.test(envModel) && !list.includes(envModel)) list.push(envModel);
  for (const m of DEFAULT_TEXT_MODELS) {
    if (!list.includes(m)) list.push(m);
  }
  return list;
}

function buildTtsModelChain() {
  const envModel = String(process.env.CLINICSPEAK_TTS_MODEL || '').trim();
  const list = [];
  if (envModel && MODEL_RE.test(envModel)) list.push(envModel);
  for (const m of DEFAULT_TTS_MODELS) {
    if (!list.includes(m)) list.push(m);
  }
  return list;
}

async function discoverLatestGeminiFlash(baseUrl, apiKey) {
  try {
    const r = await fetch(`${baseUrl}/v1beta/models`, {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => ({}));
    const models = Array.isArray(j.models) ? j.models : [];
    const candidates = models
      .filter(m =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        /gemini/i.test(m.name || '') &&
        /flash/i.test(m.name || '') &&
        !/tts|image|audio|vision|robotics/i.test(m.name || '')
      )
      .map(m => String(m.name).replace(/^models\//, ''));
    // Ưu tiên bản mới nhất (số phiên bản lớn nhất ở cuối danh sách hoặc xếp giảm dần)
    candidates.sort().reverse();
    return candidates[0] || null;
  } catch {
    return null;
  }
}

async function callGeminiText({ apiKey, preferredModel, systemInstruction, userText, schema, temperature = 0.25 }) {
  const models = buildGeminiTextChain(preferredModel);
  const baseUrl = String(process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
  const body = {
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    generationConfig: { temperature }
  };
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }
  if (schema && typeof schema === 'object') {
    body.generationConfig.responseMimeType = 'application/json';
    body.generationConfig.responseSchema = schema;
  }

  let lastRes = null;
  let lastJson = {};
  let sawBusy = false;
  let usedModel = models[0];

  for (let round = 0; round < 2; round++) {
    for (const model of models) {
      usedModel = model;
      lastRes = await fetch(`${baseUrl}/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90000)
      });
      lastJson = await lastRes.json().catch(() => ({}));
      if (lastRes.ok) {
        const parts = lastJson?.candidates?.[0]?.content?.parts || [];
        const text = parts.filter(p => !p.thought).map(p => p.text || '').join('').trim();
        if (text) return { text, model: usedModel };
        const reason = lastJson?.candidates?.[0]?.finishReason || lastJson?.promptFeedback?.blockReason || 'không rõ';
        throw Object.assign(new Error(`Gemini không trả nội dung (${reason})`), { status: 502 });
      }
      if (lastRes.status === 503) sawBusy = true;
      if (![429, 404, 503].includes(lastRes.status)) break;
    }
    if (!sawBusy || lastRes?.status !== 503) break;
    await new Promise(ok => setTimeout(ok, 1200));
  }

  // Nếu các model cứng đều 404 (hết hạn), tự dò model Flash mới nhất còn hoạt động trên API key
  if (lastRes?.status === 404) {
    const discovered = await discoverLatestGeminiFlash(baseUrl, apiKey);
    if (discovered && !models.includes(discovered)) {
      const r2 = await fetch(`${baseUrl}/v1beta/models/${discovered}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90000)
      });
      const j2 = await r2.json().catch(() => ({}));
      if (r2.ok) {
        const parts = j2?.candidates?.[0]?.content?.parts || [];
        const text = parts.filter(p => !p.thought).map(p => p.text || '').join('').trim();
        if (text) return { text, model: discovered };
      }
    }
  }

  const msg = lastJson?.error?.message || `Gemini trả về mã HTTP ${lastRes?.status || 502}`;
  throw Object.assign(new Error(msg), { status: lastRes?.status || 502 });
}

async function callOpenAiCompat({ provider, apiKey, preferredModel, systemInstruction, userText, schemaHint, temperature = 0.25 }) {
  const cfg = PROVIDERS[provider];
  const baseUrl = String(process.env.OPENAI_COMPAT_API_BASE || cfg.baseUrl).replace(/\/+$/, '');
  const model = preferredModel || cfg.defaultModel;

  const sysPrompt = [
    systemInstruction || '',
    schemaHint ? `\nIMPORTANT: Return ONLY a valid JSON object matching this structure (no markdown code fences):\n${schemaHint}` : ''
  ].filter(Boolean).join('\n');

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://drphuclam.onrender.com';
    headers['X-Title'] = 'ClinicSpeak MD';
  }

  const payload = {
    model,
    temperature,
    messages: [
      ...(sysPrompt ? [{ role: 'system', content: sysPrompt }] : []),
      { role: 'user', content: userText }
    ],
    response_format: { type: 'json_object' }
  };

  let res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(90000)
  });

  // Một số model không hỗ trợ response_format: json_object -> thử lại bỏ trường này
  if (res.status === 400) {
    const errJson = await res.clone().json().catch(() => ({}));
    const errMsg = String(errJson?.error?.message || '');
    if (/response_format|json_object/i.test(errMsg)) {
      delete payload.response_format;
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90000)
      });
    }
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const rawMsg = json?.error?.message || json?.message || `${cfg.label} trả về mã HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403) {
      throw Object.assign(new Error(`API Key ${cfg.label} không hợp lệ hoặc đã hết hạn (${rawMsg}).`), { status: res.status });
    }
    throw Object.assign(new Error(`${cfg.label}: ${rawMsg}`), { status: res.status });
  }

  const content = json?.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text) {
    throw Object.assign(new Error(`${cfg.label} không trả về nội dung.`), { status: 502 });
  }
  return { text, model: json?.model || model };
}

async function callAiJson({ provider, apiKey, model, systemInstruction, userText, schema, schemaHint, temperature = 0.25 }) {
  if (provider === 'gemini') {
    return callGeminiText({
      apiKey,
      preferredModel: model,
      systemInstruction,
      userText,
      schema,
      temperature
    });
  }
  return callOpenAiCompat({
    provider,
    apiKey,
    preferredModel: model,
    systemInstruction,
    userText,
    schemaHint,
    temperature
  });
}

function wrapPcm16ToWav(pcmBuffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuffer]);
}

async function callGeminiTts({ apiKey, text, voiceName }) {
  const models = buildTtsModelChain();
  const baseUrl = String(process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
  const body = {
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName }
        }
      }
    }
  };

  let lastRes = null;
  let lastJson = {};

  for (const model of models) {
    lastRes = await fetch(`${baseUrl}/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000)
    });
    lastJson = await lastRes.json().catch(() => ({}));
    if (lastRes.ok) {
      const parts = lastJson?.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find(p => (p.inlineData && p.inlineData.data) || (p.inline_data && p.inline_data.data));
      const inline = audioPart ? (audioPart.inlineData || audioPart.inline_data) : null;
      if (!inline || !inline.data) {
        throw Object.assign(new Error('No audio data returned by TTS service.'), { status: 502 });
      }
      const rawBuf = Buffer.from(inline.data, 'base64');
      if (rawBuf.length >= 4 && rawBuf.slice(0, 4).toString('ascii') === 'RIFF') {
        return rawBuf;
      }
      const mimeType = String(inline.mimeType || inline.mime_type || '');
      const rateMatch = /rate=(\d+)/i.exec(mimeType);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      return wrapPcm16ToWav(rawBuf, sampleRate);
    }
    if (![429, 404, 503].includes(lastRes.status)) break;
  }

  const msg = lastJson?.error?.message || `Gemini TTS trả về mã HTTP ${lastRes?.status || 502}`;
  throw Object.assign(new Error(msg), { status: lastRes?.status || 502 });
}

function parseJsonResponse(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI trả về định dạng không phải JSON hợp lệ.');
  }
}

// 0. Healthcheck (BYOK-only: không dùng GEMINI_API_KEY máy chủ)
router.get('/health', (_req, res) => {
  setNoCacheHeaders(res);
  res.json({
    ok: true,
    hasApiKey: false,
    byokOnly: true,
    providers: Object.keys(PROVIDERS),
    model: DEFAULT_TEXT_MODELS[0],
    ttsModel: DEFAULT_TTS_MODELS[0]
  });
});

// 0b. Kiểm tra tính hợp lệ của API Key cá nhân (hỗ trợ Gemini, DeepSeek, Groq, OpenAI, OpenRouter)
router.post('/verify-key', limiter, express.json({ limit: '32kb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveAiAuth(req, res);
  if (!auth) return;

  try {
    const result = await callAiJson({
      provider: auth.provider,
      apiKey: auth.apiKey,
      model: auth.model,
      systemInstruction: 'You are a health check responder. Reply with JSON {"ok": true}.',
      userText: 'Reply with JSON {"ok": true}',
      schema: {
        type: 'OBJECT',
        properties: { ok: { type: 'BOOLEAN' } },
        required: ['ok']
      },
      schemaHint: '{"ok": true}',
      temperature: 0
    });
    res.json({ ok: true, valid: true, provider: auth.provider, model: result.model });
  } catch (err) {
    const status = err.status || 502;
    const providerLabel = PROVIDERS[auth.provider]?.label || auth.provider;
    if ([400, 401, 403].includes(status)) {
      return res.status(400).json({
        ok: false,
        error: `Khóa ${providerLabel} không hợp lệ hoặc đã bị thu hồi. (${err.message})`
      });
    }
    res.status(status).json({
      ok: false,
      error: err.message || `Không kiểm tra được khóa ${providerLabel} lúc này.`
    });
  }
});

// 1. Interactive AI Patient Roleplay Turn
router.post('/chat', limiter, express.json({ limit: '1mb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveAiAuth(req, res);
  if (!auth) return;

  try {
    const { scenario, persona, messages } = req.body || {};
    if (!scenario || !persona || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Invalid consultation payload.' });
    }

    const transcriptText = messages
      .map(m => `${m.role === 'doctor' ? 'Doctor' : 'Patient'}: ${m.text}`)
      .join('\n');

    const systemInstruction = `You are roleplaying a realistic foreign outpatient speaking with a Vietnamese doctor in an English clinic consultation.

PATIENT PROFILE:
- Name: ${scenario.patientName} (${scenario.patientAge}-year-old ${scenario.patientGender}, ${scenario.patientNationality})
- Chief Complaint: ${scenario.chiefComplaint}
- Persona Style: ${persona.name} — ${persona.roleplayInstruction}

HIDDEN CLINICAL DETAILS (Reveal ONLY when the doctor asks an appropriate question; do NOT volunteer everything unprompted):
- Duration & Onset: ${scenario.hiddenHistory.duration}
- Prior Self-Medication: ${scenario.hiddenHistory.priorSelfMedication}
- Drug Allergies: ${scenario.hiddenHistory.allergies}
- Pregnancy / Breastfeeding / Regular Meds: ${scenario.hiddenHistory.pregnancyOrMedications}
- Triggers & Daily Context: ${scenario.hiddenHistory.triggersAndContext}
- Red-Flag Status: ${scenario.hiddenHistory.redFlagsStatus}
- Core Emotional Concern: ${scenario.hiddenHistory.patientConcern}

STRICT ROLEPLAY RULES:
1. Stay 100% in character as the patient. Never break character, never act as a doctor or teacher, and never give a medical diagnosis yourself.
2. Keep each reply natural, spoken, and conversational: strictly 1 to 4 concise sentences.
3. If the doctor asks to examine you, cooperate naturally (e.g., "Sure, go ahead" or describe what they would notice/feel briefly without diagnosing).
4. If the doctor uses unexplained heavy medical jargon (like pruritus, erythema, corticosteroid, prophylaxis, syncope) and your persona is Elderly or Anxious, naturally ask what that means in plain English.
5. Also inspect the ENTIRE conversation so far and list which of these 5 clinical stages the DOCTOR has clearly addressed in their turns:
   - "greeting" (greeted/introduced self or built initial rapport)
   - "history" (asked about onset, duration, prior meds, allergies, pregnancy, or red flags)
   - "exam" (asked permission or gave instructions to examine skin/body/vitals)
   - "diagnosis" (explained likely condition/cause in patient-friendly terms)
   - "treatment" (explained prescription, dosage, skincare/lifestyle, side effects, safety-netting, or follow-up)
6. Provide a brief 1-sentence Vietnamese translation/summary of your patient reply in "viSummary" to support bilingual learners.`;

    const { text: rawText } = await callAiJson({
      provider: auth.provider,
      apiKey: auth.apiKey,
      model: auth.model,
      systemInstruction,
      userText: `Conversation transcript so far:\n${transcriptText}\n\nRespond as the patient (${scenario.patientName}) to the doctor's latest message.`,
      schema: {
        type: 'OBJECT',
        properties: {
          reply: { type: 'STRING', description: 'Natural in-character patient reply (1-4 sentences).' },
          viSummary: { type: 'STRING', description: 'Concise Vietnamese translation of the patient reply.' },
          coveredStageIds: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Subset of ["greeting","history","exam","diagnosis","treatment"] covered by the doctor so far.'
          }
        },
        required: ['reply', 'viSummary', 'coveredStageIds']
      },
      schemaHint: '{"reply": "string (1-4 sentences)", "viSummary": "string (Vietnamese)", "coveredStageIds": ["greeting"|"history"|"exam"|"diagnosis"|"treatment"]}'
    });

    const parsed = parseJsonResponse(rawText);
    const safeStages = (parsed.coveredStageIds || []).filter(id => VALID_STAGE_IDS.includes(id));

    res.json({
      reply: parsed.reply,
      viSummary: parsed.viSummary || '',
      coveredStageIds: safeStages
    });
  } catch (err) {
    res.status(err.status || 502).json({
      error: err.message || 'Unable to reach the clinical AI service.'
    });
  }
});

// 2. "Stuck? Get a Hint" — 3 Natural Bilingual Doctor Phrasing Suggestions
router.post('/hint', limiter, express.json({ limit: '1mb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveAiAuth(req, res);
  if (!auth) return;

  try {
    const { scenario, persona, messages, coveredStages } = req.body || {};
    if (!scenario || !persona || !Array.isArray(messages)) {
      return res.status(400).json({ error: 'Invalid hint request payload.' });
    }

    const transcriptText = messages
      .slice(-8)
      .map(m => `${m.role === 'doctor' ? 'Doctor' : 'Patient'}: ${m.text}`)
      .join('\n');

    const missingStages = VALID_STAGE_IDS.filter(id => !(coveredStages || []).includes(id));

    const { text: rawText } = await callAiJson({
      provider: auth.provider,
      apiKey: auth.apiKey,
      model: auth.model,
      systemInstruction: 'You are a clinical English communication coach for Vietnamese doctors. Return exactly 3 practical, empathetic, natural spoken doctor phrases with accurate Vietnamese meanings and a brief Vietnamese coaching tip.',
      userText: `Case: ${scenario.title} (${scenario.specialtyLabel})
Patient Persona: ${persona.name}
Clinical focus points: ${(scenario.clinicalFocus || []).join('; ')}
Remaining uncovered consultation stages: ${missingStages.join(', ') || 'closing / safety-netting'}

Recent dialogue:
${transcriptText}

Provide exactly 3 natural, patient-friendly English sentences the Vietnamese doctor could say right now to move the consultation forward smoothly. Avoid heavy medical jargon and match the patient's emotional tone.`,
      schema: {
        type: 'OBJECT',
        properties: {
          hints: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                en: { type: 'STRING' },
                vi: { type: 'STRING' },
                clinicalTip: { type: 'STRING' }
              },
              required: ['en', 'vi', 'clinicalTip']
            }
          }
        },
        required: ['hints']
      },
      schemaHint: '{"hints": [{"en": "string", "vi": "string", "clinicalTip": "string"}]}'
    });

    const parsed = parseJsonResponse(rawText);
    res.json({ hints: (parsed.hints || []).slice(0, 3) });
  } catch (err) {
    res.status(err.status || 502).json({
      error: err.message || 'Unable to generate hints right now.'
    });
  }
});

// 3. Post-Consultation AI Coaching & Structured JSON Evaluation Report
router.post('/evaluate', limiter, express.json({ limit: '1mb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveAiAuth(req, res);
  if (!auth) return;

  try {
    const { scenario, persona, messages } = req.body || {};
    if (!scenario || !persona || !Array.isArray(messages)) {
      return res.status(400).json({ error: 'Invalid evaluation payload.' });
    }

    const doctorTurns = messages.filter(m => m.role === 'doctor');
    if (doctorTurns.length === 0) {
      return res.status(400).json({
        error: 'Please send at least one doctor response before generating a coaching report.'
      });
    }

    const transcriptText = messages
      .map((m, idx) => `[Turn ${idx + 1}] ${m.role === 'doctor' ? 'Doctor' : 'Patient'}: ${m.text}`)
      .join('\n');

    const { text: rawText } = await callAiJson({
      provider: auth.provider,
      apiKey: auth.apiKey,
      model: auth.model,
      systemInstruction: 'You are a senior UK/US clinical communication examiner coaching Vietnamese doctors in spoken clinic English. Be warm, concrete, clinically rigorous, and write all Vietnamese explanations in natural, professional Vietnamese medical prose.',
      userText: `Evaluate this outpatient English consultation performed by a Vietnamese doctor.

SCENARIO: ${scenario.title} (${scenario.specialtyLabel}, ${scenario.difficulty})
PATIENT PERSONA: ${persona.name} (${persona.description})
KEY CLINICAL FOCUS POINTS:
${(scenario.clinicalFocus || []).map((f, i) => `${i + 1}. ${f}`).join('\n')}
HIDDEN PATIENT DETAILS:
- Allergies: ${scenario.hiddenHistory.allergies}
- Pregnancy/Meds: ${scenario.hiddenHistory.pregnancyOrMedications}
- Prior Self-Medication: ${scenario.hiddenHistory.priorSelfMedication}
- Red Flags: ${scenario.hiddenHistory.redFlagsStatus}

CONSULTATION TRANSCRIPT:
${transcriptText}

Produce an honest, constructive coaching report:
- Score honestly from 0 to 100 based on what the doctor actually covered (do not inflate scores if the consultation was very short or skipped key safety checks).
- Pick 3 to 5 specific sentences from the doctor's actual turns (or all doctor turns if fewer than 3) for the Line-by-Line Upgrade Table. Quote the doctor's exact wording in "whatYouSaid", give a more natural native-level clinical phrasing in "moreNatural", and explain clearly in Vietnamese in "whyBetterVi".
- Identify any missed clinical or communication points (e.g., drug allergies, pregnancy/breastfeeding check, prior OTC meds, explaining diagnosis without jargon, safety-netting red flags, follow-up) with actionable English + Vietnamese suggested phrases.`,
      schema: {
        type: 'OBJECT',
        properties: {
          overallScore: { type: 'INTEGER' },
          subScores: {
            type: 'OBJECT',
            properties: {
              clinicalStructure: { type: 'INTEGER' },
              bedsideManner: { type: 'INTEGER' },
              laymanClarity: { type: 'INTEGER' },
              englishFluency: { type: 'INTEGER' }
            },
            required: ['clinicalStructure', 'bedsideManner', 'laymanClarity', 'englishFluency']
          },
          summaryEn: { type: 'STRING' },
          summaryVi: { type: 'STRING' },
          strengthsEn: { type: 'ARRAY', items: { type: 'STRING' } },
          strengthsVi: { type: 'ARRAY', items: { type: 'STRING' } },
          lineUpgrades: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                whatYouSaid: { type: 'STRING' },
                moreNatural: { type: 'STRING' },
                whyBetterVi: { type: 'STRING' },
                phase: { type: 'STRING' }
              },
              required: ['whatYouSaid', 'moreNatural', 'whyBetterVi', 'phase']
            }
          },
          missedPoints: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                pointEn: { type: 'STRING' },
                pointVi: { type: 'STRING' },
                suggestedPhraseEn: { type: 'STRING' },
                suggestedPhraseVi: { type: 'STRING' }
              },
              required: ['pointEn', 'pointVi', 'suggestedPhraseEn', 'suggestedPhraseVi']
            }
          }
        },
        required: ['overallScore', 'subScores', 'summaryEn', 'summaryVi', 'strengthsEn', 'strengthsVi', 'lineUpgrades', 'missedPoints']
      },
      schemaHint: '{"overallScore": 0-100, "subScores": {"clinicalStructure": 0-100, "bedsideManner": 0-100, "laymanClarity": 0-100, "englishFluency": 0-100}, "summaryEn": "string", "summaryVi": "string", "strengthsEn": ["string"], "strengthsVi": ["string"], "lineUpgrades": [{"whatYouSaid": "string", "moreNatural": "string", "whyBetterVi": "string", "phase": "Opening|Symptoms & History|Physical Exam|Prescriptions & Skincare|Safety-Netting & Closing"}], "missedPoints": [{"pointEn": "string", "pointVi": "string", "suggestedPhraseEn": "string", "suggestedPhraseVi": "string"}]}'
    });

    const report = parseJsonResponse(rawText);
    res.json({ report });
  } catch (err) {
    res.status(err.status || 502).json({
      error: err.message || 'Unable to generate coaching report right now.'
    });
  }
});

// 4. Custom Case Builder Generator
router.post('/custom-case', limiter, express.json({ limit: '1mb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveAiAuth(req, res);
  if (!auth) return;

  try {
    const input = req.body || {};
    if (
      !String(input.chiefComplaint || '').trim() ||
      !String(input.patientAge || '').trim() ||
      !String(input.patientNationality || '').trim() ||
      !String(input.communicationChallenge || '').trim()
    ) {
      return res.status(400).json({ error: 'All custom case fields are required.' });
    }

    const age = Number(input.patientAge);
    if (!Number.isInteger(age) || age < 1 || age > 110) {
      return res.status(400).json({ error: 'Patient age must be a whole number between 1 and 110.' });
    }

    const specialtyMap = {
      dermatology: { en: 'Dermatology Clinic', vi: 'Phòng khám Da liễu' },
      outpatient: { en: 'General Outpatient', vi: 'Khám Nội tổng quát' },
      urgent: { en: 'Urgent / Red-Flag Triage', vi: 'Phân loại Cấp cứu & Dấu hiệu báo động' }
    };
    const spec = specialtyMap[input.specialty] || specialtyMap.outpatient;

    const { text: rawText } = await callAiJson({
      provider: auth.provider,
      apiKey: auth.apiKey,
      model: auth.model,
      systemInstruction: 'You design realistic, clinically accurate outpatient OSCE roleplay cases for Vietnamese physicians practicing English communication.',
      userText: `Build a realistic outpatient clinic roleplay case for a Vietnamese doctor practicing English with a foreign patient:
- Specialty: ${spec.en}
- Chief Complaint: ${String(input.chiefComplaint).trim()}
- Patient Age: ${age}
- Patient Nationality: ${String(input.patientNationality).trim()}
- Specific Communication Challenge: ${String(input.communicationChallenge).trim()}

Create a realistic patient name matching the nationality, an authentic opening line (2-3 sentences), 3 clinical communication focus items (EN + VI), and hidden history details that the doctor will need to uncover by asking good questions.`,
      schema: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          titleVi: { type: 'STRING' },
          difficulty: { type: 'STRING' },
          chiefComplaintVi: { type: 'STRING' },
          patientName: { type: 'STRING' },
          patientGender: { type: 'STRING' },
          openingLine: { type: 'STRING' },
          openingLineVi: { type: 'STRING' },
          clinicalFocus: { type: 'ARRAY', items: { type: 'STRING' } },
          clinicalFocusVi: { type: 'ARRAY', items: { type: 'STRING' } },
          hiddenHistory: {
            type: 'OBJECT',
            properties: {
              duration: { type: 'STRING' },
              priorSelfMedication: { type: 'STRING' },
              allergies: { type: 'STRING' },
              pregnancyOrMedications: { type: 'STRING' },
              triggersAndContext: { type: 'STRING' },
              redFlagsStatus: { type: 'STRING' },
              patientConcern: { type: 'STRING' }
            },
            required: ['duration', 'priorSelfMedication', 'allergies', 'pregnancyOrMedications', 'triggersAndContext', 'redFlagsStatus', 'patientConcern']
          }
        },
        required: ['title', 'titleVi', 'difficulty', 'chiefComplaintVi', 'patientName', 'patientGender', 'openingLine', 'openingLineVi', 'clinicalFocus', 'clinicalFocusVi', 'hiddenHistory']
      },
      schemaHint: '{"title": "string", "titleVi": "string", "difficulty": "Intermediate|Advanced|Challenging", "chiefComplaintVi": "string", "patientName": "string", "patientGender": "Male|Female", "openingLine": "string", "openingLineVi": "string", "clinicalFocus": ["3 strings"], "clinicalFocusVi": ["3 strings"], "hiddenHistory": {"duration": "string", "priorSelfMedication": "string", "allergies": "string", "pregnancyOrMedications": "string", "triggersAndContext": "string", "redFlagsStatus": "string", "patientConcern": "string"}}'
    });

    const generated = parseJsonResponse(rawText);
    const difficulty = generated.difficulty === 'Advanced' || generated.difficulty === 'Challenging' ? generated.difficulty : 'Intermediate';

    res.json({
      scenario: {
        id: `custom_${Date.now()}`,
        specialty: input.specialty || 'outpatient',
        specialtyLabel: spec.en,
        specialtyLabelVi: spec.vi,
        title: generated.title,
        titleVi: generated.titleVi,
        difficulty,
        chiefComplaint: String(input.chiefComplaint).trim(),
        chiefComplaintVi: generated.chiefComplaintVi,
        patientName: generated.patientName,
        patientAge: age,
        patientGender: generated.patientGender === 'Male' ? 'Male' : 'Female',
        patientNationality: String(input.patientNationality).trim(),
        openingLine: generated.openingLine,
        openingLineVi: generated.openingLineVi,
        clinicalFocus: (generated.clinicalFocus || []).slice(0, 3),
        clinicalFocusVi: (generated.clinicalFocusVi || []).slice(0, 3),
        hiddenHistory: generated.hiddenHistory,
        isCustom: true
      }
    });
  } catch (err) {
    res.status(err.status || 502).json({
      error: err.message || 'Unable to generate custom case right now.'
    });
  }
});

// 5. Natural Neural English TTS -> audio/wav (chỉ hỗ trợ Google Gemini; provider khác dùng giọng trình duyệt)
router.post('/tts', limiter, express.json({ limit: '256kb' }), async (req, res) => {
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveAiAuth(req, res);
  if (!auth) return;

  if (auth.provider !== 'gemini') {
    return res.status(400).json({
      error: 'Giọng đọc AI Neural chỉ hỗ trợ với Google Gemini; các nhà cung cấp khác dùng giọng đọc trình duyệt cục bộ.'
    });
  }

  try {
    const { text, voiceName, genderHint } = req.body || {};
    const cleaned = typeof text === 'string' ? text.trim() : '';
    if (!cleaned) {
      return res.status(400).json({ error: 'Text is required for speech synthesis.' });
    }
    if (cleaned.length > 1500) {
      return res.status(400).json({ error: 'Text exceeds maximum length for speech synthesis.' });
    }

    const resolvedVoice = voiceName && ALLOWED_VOICES.has(voiceName)
      ? voiceName
      : (genderHint === 'Male' ? 'Charon' : 'Kore');

    const cacheKey = `${resolvedVoice}::${cleaned}`;
    const cachedWav = ttsCache.get(cacheKey);
    if (cachedWav) {
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.send(cachedWav);
    }

    const wavBuffer = await callGeminiTts({
      apiKey: auth.apiKey,
      text: cleaned,
      voiceName: resolvedVoice
    });

    if (ttsCache.size >= MAX_SERVER_TTS_CACHE) {
      const oldestKey = ttsCache.keys().next().value;
      if (oldestKey) ttsCache.delete(oldestKey);
    }
    ttsCache.set(cacheKey, wavBuffer);

    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(wavBuffer);
  } catch (err) {
    res.status(err.status || 502).json({
      error: err.message || 'Unable to generate neural TTS right now.'
    });
  }
});

module.exports = router;
