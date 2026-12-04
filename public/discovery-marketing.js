(() => {
  if (window.__vanndikDiscoveryReady) return;
  window.__vanndikDiscoveryReady = true;

  const style = document.createElement('style');
  style.textContent = `
    .vd-discovery-trigger{display:inline-flex;align-items:center;gap:8px;margin-left:10px;padding:9px 13px;border:1px solid rgba(120,160,220,.38);border-radius:7px;background:rgba(20,36,58,.72);color:#eaf3ff;font:600 12px Manrope,sans-serif;cursor:pointer}
    .vd-discovery-trigger:hover{border-color:#58bdf5;background:#142b48}
    .vd-discovery-backdrop{position:fixed;inset:0;z-index:99999;display:none;align-items:flex-start;justify-content:center;padding: min(12vh,90px) 18px 24px;background:rgba(2,7,15,.82);backdrop-filter:blur(10px)}
    .vd-discovery-backdrop.is-open{display:flex}
    .vd-discovery-dialog{width:min(680px,100%);max-height:78vh;overflow:hidden;border:1px solid #294361;border-radius:14px;background:#0b1422;color:#edf5ff;box-shadow:0 24px 90px #000b}
    .vd-discovery-head{display:flex;align-items:center;gap:12px;padding:18px;border-bottom:1px solid #263b55}
    .vd-discovery-head input{width:100%;min-width:0;border:0;outline:0;background:transparent;color:#fff;font:500 16px Manrope,sans-serif}
    .vd-discovery-head input::placeholder{color:#8294ad}
    .vd-discovery-close{border:1px solid #354a66;border-radius:6px;background:#132239;color:#cbd9ea;padding:6px 9px;cursor:pointer}
    .vd-discovery-hint{padding:11px 18px 4px;color:#7f96b5;font:700 9px Manrope,sans-serif;letter-spacing:1.5px;text-transform:uppercase}
    .vd-discovery-results{overflow:auto;max-height:calc(78vh - 110px);padding:8px 12px 16px}
    .vd-discovery-result{display:flex;gap:13px;align-items:center;padding:12px 8px;border-bottom:1px solid rgba(100,130,170,.16);color:inherit;text-decoration:none}
    .vd-discovery-result:hover,.vd-discovery-result:focus{background:#14243a;outline:0;border-radius:8px}
    .vd-discovery-thumb{flex:none;width:76px;height:58px;overflow:hidden;border-radius:6px;background:linear-gradient(135deg,#19375d,#101827);display:grid;place-items:center;color:#73d8f4;font:800 20px Manrope}
    .vd-discovery-thumb img{width:100%;height:100%;object-fit:cover}
    .vd-discovery-copy{min-width:0}
    .vd-discovery-meta{margin-bottom:5px;color:#61cde9;font:700 9px Manrope,sans-serif;letter-spacing:1px;text-transform:uppercase}
    .vd-discovery-copy strong{display:block;color:#f1f6ff;font:700 13px/1.45 Manrope,sans-serif}
    .vd-discovery-copy small{display:block;margin-top:4px;color:#92a3ba;font:400 11px/1.5 'DM Sans',sans-serif}
    .vd-discovery-empty{padding:24px 12px;color:#9aabc1;font-size:13px;text-align:center}
    @media(max-width:650px){.vd-discovery-trigger{padding:8px 10px;margin-left:6px}.vd-discovery-dialog{max-height:84vh}.vd-discovery-results{max-height:calc(84vh - 110px)}}
  `;
  document.head.appendChild(style);

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'vd-discovery-trigger';
  trigger.setAttribute('aria-label', 'Cari berita dan artikel VANNDIK');
  trigger.innerHTML = '<span aria-hidden="true">⌕</span> Cari';
  const header = document.querySelector('.header-actions,.header-tools');
  if (header) header.insertBefore(trigger, header.firstChild);

  const backdrop = document.createElement('div');
  backdrop.className = 'vd-discovery-backdrop';
  backdrop.innerHTML = '<section class="vd-discovery-dialog" role="dialog" aria-modal="true" aria-label="Cari berita dan artikel"><div class="vd-discovery-head"><span aria-hidden="true">⌕</span><input type="search" placeholder="Cari berita, artikel, topik..." aria-label="Kata kunci pencarian" autocomplete="off"><button class="vd-discovery-close" type="button" aria-label="Tutup pencarian">Esc</button></div><div class="vd-discovery-hint">Publikasi terbaru VANNDIK</div><div class="vd-discovery-results" aria-live="polite"><div class="vd-discovery-empty">Memuat publikasi terbaru…</div></div></section>';
  document.body.appendChild(backdrop);

  const input = backdrop.querySelector('input');
  const results = backdrop.querySelector('.vd-discovery-results');
  const closeButton = backdrop.querySelector('.vd-discovery-close');
  let items = [];
  let loaded = false;
  let loading = null;

  const plain = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const dateValue = item => new Date(item.published_at || item.updated_at || item.created_at || 0).getTime() || 0;
  const contentUrl = item => {
    const slug = String(item.slug || '').trim();
    const routes = { product: '/produk/' };
    return routes[item.type] && slug
      ? routes[item.type] + encodeURIComponent(slug) + '/'
      : '/konten/?slug=' + encodeURIComponent(slug);
  };
  const escapeAttr = value => String(value || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');

  async function loadItems() {
    if (loaded) return items;
    if (loading) return loading;
    loading = Promise.all(['article','news','product','app','game'].map(type =>
      fetch('/api/public/content?type=' + type, { headers: { Accept: 'application/json' } })
        .then(response => response.ok ? response.json() : { items: [] })
        .then(data => data.items || [])
        .catch(() => [])
    )).then(groups => {
      const seen = new Set();
      items = groups.flat().filter(item => {
        const key = item.type + ':' + item.slug;
        if (!item.slug || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).sort((a,b) => dateValue(b)-dateValue(a));
      loaded = true;
      return items;
    }).finally(() => { loading = null; });
    return loading;
  }

  function render(query = '') {
    const needle = query.toLocaleLowerCase('id-ID').trim();
    const matched = items.filter(item => {
      const haystack = [item.title,item.excerpt,item.category,item.type, ...(Array.isArray(item.tags) ? item.tags : String(item.tags || '').split(/[,;|]/))].join(' ').toLocaleLowerCase('id-ID');
      return !needle || haystack.includes(needle);
    }).slice(0, 12);
    results.replaceChildren();
    if (!matched.length) {
      const empty = document.createElement('div');
      empty.className = 'vd-discovery-empty';
      empty.textContent = needle ? 'Belum ada publikasi yang cocok. Coba kata kunci lain.' : 'Belum ada publikasi yang dapat ditampilkan.';
      results.appendChild(empty);
      return;
    }
    matched.forEach(item => {
      const link = document.createElement('a');
      link.className = 'vd-discovery-result';
      link.href = contentUrl(item);
      const thumb = document.createElement('span');
      thumb.className = 'vd-discovery-thumb';
      if (item.image_url && /^https?:\/\//i.test(item.image_url)) {
        const img = document.createElement('img');
        img.src = item.image_url;
        img.alt = '';
        img.loading = 'lazy';
        thumb.appendChild(img);
      } else thumb.textContent = ({ news: 'N.', article: 'A.', product: 'P.', app: 'A.', game: 'G.' })[item.type] || 'V.';
      const copy = document.createElement('span');
      copy.className = 'vd-discovery-copy';
      const meta = document.createElement('span');
      meta.className = 'vd-discovery-meta';
      const typeNames = { news: 'Berita', article: 'Artikel', product: 'Produk', app: 'Aplikasi', game: 'Game' };
      meta.textContent = (typeNames[item.type] || 'VANNDIK') + (item.category ? ' · ' + item.category : '');
      const title = document.createElement('strong');
      title.textContent = item.title || 'Publikasi VANNDIK';
      const excerpt = document.createElement('small');
      excerpt.textContent = plain(item.excerpt || item.body).slice(0, 125);
      copy.append(meta,title,excerpt);
      link.append(thumb,copy);
      results.appendChild(link);
    });
  }

  function open() {
    backdrop.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    input.value = '';
    results.innerHTML = '<div class="vd-discovery-empty">Memuat publikasi terbaru…</div>';
    loadItems().then(() => render()).catch(() => render());
    window.setTimeout(() => input.focus(), 30);
  }
  function close() {
    backdrop.classList.remove('is-open');
    document.body.style.overflow = '';
    trigger.focus();
  }
  trigger.addEventListener('click', open);
  closeButton.addEventListener('click', close);
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
  input.addEventListener('input', () => render(input.value));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && backdrop.classList.contains('is-open')) close();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (backdrop.classList.contains('is-open')) close(); else open();
    }
  });
})();
