const store = new Map();
const inflight = new Map();

function get(key) {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return undefined;
  }
  return entry.value;
}

function set(key, value, ttlMs = 60000) {
  store.set(key, {
    value,
    expiresAt: Date.now() + Math.max(0, ttlMs)
  });
  return value;
}

async function getOrLoad(key, ttlMs, loaderFn) {
  const cached = get(key);
  if (cached !== undefined) return cached;

  if (inflight.has(key)) {
    return inflight.get(key);
  }

  const promise = Promise.resolve()
    .then(loaderFn)
    .then(value => {
      set(key, value, ttlMs);
      return value;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

function del(key) {
  store.delete(key);
}

function invalidatePrefix(prefix) {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}

function invalidateSettings() {
  del('settings');
}

function invalidateContent() {
  del('layout');
  del('home');
  invalidatePrefix('sitemap:');
}

function invalidateDocuments() {
  del('home');
}

function clearAll() {
  store.clear();
  inflight.clear();
}

module.exports = {
  get,
  set,
  getOrLoad,
  del,
  invalidatePrefix,
  invalidateSettings,
  invalidateContent,
  invalidateDocuments,
  clearAll
};
