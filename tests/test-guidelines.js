const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { loadGuidelines, findGuidelineBySlug } = require('../services/guidelines');

const lib = loadGuidelines();
assert.strictEqual(lib.specialties.length, 7, 'Must have exactly 7 specialties');
assert.strictEqual(lib.items.length, 43, 'Must have exactly 43 Vietnamese guidelines');
assert.strictEqual(lib.counts.total, 43, 'counts.total must be 43');
assert.strictEqual(lib.counts.intl, 30, 'counts.intl must be 30');
assert.strictEqual(lib.counts.byt, 13, 'counts.byt must be 13');

const seenSlugs = new Set();
const publicRoot = path.join(__dirname, '..', 'public');
const hasLocalPdfs = fs.existsSync(path.join(publicRoot, 'guidelines'));

for (const item of lib.items) {
  assert(item.slug && !seenSlugs.has(item.slug), `Duplicate or empty slug: ${item.slug}`);
  seenSlugs.add(item.slug);
  assert(item.title && item.org && item.year, `Missing metadata on ${item.slug}`);
  assert(item.pdfPath.startsWith('/guidelines/'), `Invalid pdfPath on ${item.slug}`);
  assert(!item.pdfPath.includes(' '), `pdfPath must not contain spaces: ${item.pdfPath}`);
  assert.strictEqual(findGuidelineBySlug(item.slug).slug, item.slug);
  if (hasLocalPdfs) {
    const localFile = path.join(publicRoot, item.pdfPath.replace(/^\//, ''));
    assert(fs.existsSync(localFile), `Missing local PDF file: ${localFile}`);
  }
}

console.log('TEST_GUIDELINES_PASSED:', lib.counts);
