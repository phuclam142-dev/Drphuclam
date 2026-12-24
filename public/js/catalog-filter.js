/* Bộ lọc tức thì không dấu cho các trang Catalog Tự học & Các app thú vị */
(function () {
  function norm(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function initCatalog(root) {
    var searchInput = root.querySelector('[data-catalog-search]');
    var topicBtns = Array.prototype.slice.call(root.querySelectorAll('[data-filter-topic]'));
    var levelBtns = Array.prototype.slice.call(root.querySelectorAll('[data-filter-level]'));
    var items = Array.prototype.slice.call(root.querySelectorAll('[data-catalog-item]'));
    var sections = Array.prototype.slice.call(root.querySelectorAll('[data-catalog-section]'));
    var countEl = root.querySelector('[data-catalog-count]');
    var emptyEl = root.querySelector('[data-catalog-empty]');
    var resetBtn = root.querySelector('[data-catalog-reset]');

    if (!items.length) return;

    var activeTopic = 'all';
    var activeLevel = 'all';

    // Cache searchable text once for instant filtering
    var cache = items.map(function (el) {
      var topics = String(el.getAttribute('data-topics') || '')
        .split(/[\s,]+/)
        .map(function (t) { return t.trim().toLowerCase(); })
        .filter(Boolean);
      var level = String(el.getAttribute('data-level') || '').trim().toLowerCase();
      var hay = norm((el.getAttribute('data-search') || '') + ' ' + (el.textContent || ''));
      return { el: el, topics: topics, level: level, hay: hay };
    });

    function setActive(btns, attr, val) {
      btns.forEach(function (b) {
        var on = b.getAttribute(attr) === val;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    function applyFilter() {
      var q = searchInput ? norm(searchInput.value) : '';
      var terms = q ? q.split(' ').filter(Boolean) : [];
      var visibleCount = 0;

      cache.forEach(function (item) {
        var matchTopic = activeTopic === 'all' || item.topics.indexOf(activeTopic) !== -1;
        var matchLevel = activeLevel === 'all' || item.level === activeLevel;
        var matchText = terms.every(function (t) { return item.hay.indexOf(t) !== -1; });
        var show = matchTopic && matchLevel && matchText;
        item.el.hidden = !show;
        if (show) visibleCount += 1;
      });

      sections.forEach(function (sec) {
        var secItems = sec.querySelectorAll('[data-catalog-item]');
        var hasVisible = false;
        for (var i = 0; i < secItems.length; i++) {
          if (!secItems[i].hidden) {
            hasVisible = true;
            break;
          }
        }
        sec.hidden = !hasVisible;
        var headingId = sec.getAttribute('data-section-heading');
        if (headingId) {
          var h = root.querySelector('#' + headingId);
          if (h) h.hidden = !hasVisible;
        }
      });

      if (countEl) {
        countEl.textContent = visibleCount + '/' + items.length + ' mục';
      }
      if (emptyEl) {
        emptyEl.hidden = visibleCount > 0;
      }
    }

    if (searchInput) {
      searchInput.addEventListener('input', applyFilter);
    }

    topicBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeTopic = btn.getAttribute('data-filter-topic') || 'all';
        setActive(topicBtns, 'data-filter-topic', activeTopic);
        applyFilter();
      });
    });

    levelBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeLevel = btn.getAttribute('data-filter-level') || 'all';
        setActive(levelBtns, 'data-filter-level', activeLevel);
        applyFilter();
      });
    });

    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        activeTopic = 'all';
        activeLevel = 'all';
        if (searchInput) searchInput.value = '';
        setActive(topicBtns, 'data-filter-topic', 'all');
        setActive(levelBtns, 'data-filter-level', 'all');
        applyFilter();
        if (searchInput) searchInput.focus();
      });
    }

    applyFilter();
  }

  function boot() {
    var roots = document.querySelectorAll('[data-catalog-root]');
    for (var i = 0; i < roots.length; i++) {
      initCatalog(roots[i]);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
