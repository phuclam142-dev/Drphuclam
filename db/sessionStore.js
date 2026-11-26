const session = require('express-session');

class SqliteSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.prune();
    this._pruneTimer = setInterval(() => this.prune(), 6 * 60 * 60 * 1000);
    if (this._pruneTimer.unref) this._pruneTimer.unref();
  }

  prune() {
    if (!this.db) return;
    this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now()).catch(() => {});
  }

  get(sid, cb) {
    this.db.prepare('SELECT sess, expires FROM sessions WHERE sid = ?').get(sid)
      .then(row => {
        if (!row) return cb(null, null);
        if (row.expires && Date.now() > row.expires) {
          this.destroy(sid, () => cb(null, null));
          return;
        }
        cb(null, JSON.parse(row.sess));
      })
      .catch(err => cb(err));
  }

  set(sid, sess, cb) {
    const maxAge = sess && sess.cookie && sess.cookie.maxAge ? sess.cookie.maxAge : 24 * 60 * 60 * 1000;
    const expires = Date.now() + maxAge;
    this.db.prepare('INSERT OR REPLACE INTO sessions (sid, sess, expires) VALUES (?, ?, ?)')
      .run(sid, JSON.stringify(sess), expires)
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }

  destroy(sid, cb) {
    this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid)
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }
}

module.exports = SqliteSessionStore;
