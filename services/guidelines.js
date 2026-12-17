const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '..', 'data', 'guidelines.json');

function loadGuidelines(file = DATA_FILE) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error('[guidelines] Không đọc được', file, e.message);
    return { specialties: [], items: [], counts: { total: 0, intl: 0, byt: 0, bySpecialty: {} } };
  }

  const specialties = Array.isArray(raw.specialties) ? raw.specialties : [];
  const items = Array.isArray(raw.items) ? raw.items : [];
  const bySpecialty = {};
  for (const sp of specialties) bySpecialty[sp.id] = 0;

  let intl = 0;
  let byt = 0;
  for (const item of items) {
    if (item.sourceType === 'byt') byt += 1;
    else intl += 1;
    if (item.specialty) {
      bySpecialty[item.specialty] = (bySpecialty[item.specialty] || 0) + 1;
    }
  }

  return {
    updatedAt: raw.updatedAt || '',
    specialties: specialties.map(sp => ({
      ...sp,
      count: bySpecialty[sp.id] || 0
    })),
    items,
    counts: {
      total: items.length,
      intl,
      byt,
      bySpecialty
    }
  };
}

function findGuidelineBySlug(slug, file = DATA_FILE) {
  const { items } = loadGuidelines(file);
  return items.find(item => item.slug === slug) || null;
}

module.exports = { loadGuidelines, findGuidelineBySlug, DATA_FILE };
