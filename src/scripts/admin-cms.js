import { startRegistration, startAuthentication } from '@simplewebauthn/browser';

    // GitHub Pages hanya menyajikan file statis dan tidak menjalankan Pages Functions/D1.
    // Arahkan halaman admin ke host Cloudflare yang memiliki API CMS dan sesi same-origin.
    if (location.hostname.endsWith('.github.io') && /\/admin(?:\/|$)/.test(location.pathname)) {
      location.replace('https://vanndik.pages.dev/admin/' + location.search + location.hash);
    }

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
    document.addEventListener('click', event => {
      const button = event.target.closest('[data-toggle-visibility]');
      if (!button) return;
      const input = button.parentElement.querySelector('input');
      if (!input) return;
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(reveal));
      button.setAttribute('aria-label', (reveal ? 'Sembunyikan ' : 'Tampilkan ') + (input.name === 'setupToken' ? 'kode aktivasi' : input.name === 'password' ? 'password' : 'teks'));
      button.innerHTML = reveal
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a16 16 0 0 1-3.1 3.8M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10 10 0 0 0 4-.8"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
    });
    const authScreen = $('#authScreen'), appShell = $('#appShell'), authMessage = $('#authMessage');
    const view = $('#view'), modalRoot = $('#modalRoot'), toastEl = $('#toast');
    const labels = {overview:'Ringkasan',article:'Artikel',news:'Berita',product:'Produk Affiliate',game:'Game',app:'Aplikasi & Tools',themes:'Tema & Tampilan',pages:'Halaman & Navigasi',media:'Media Library',backup:'Backup & Restore',security:'Keamanan Admin',airoom:'AI Publishing Assistant'};
    let currentAdmin = null, currentType = 'article', settingsCache = {}, installPrompt = null, toastTimer;

    async function api(path, options = {}) {
      const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
      const response = await fetch('/api/cms/' + path, { credentials:'same-origin', ...options, headers:{ ...(options.body && !isForm ? {'content-type':'application/json'} : {}), ...(options.headers || {}) } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Permintaan gagal.');
      return data;
    }
    function notify(message, isError = false) {
      toastEl.textContent = message; toastEl.style.borderColor = isError ? '#9b4646' : '#34547b';
      toastEl.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
    }
    function authNotice(message, success = false) { authMessage.textContent = message || ''; authMessage.classList.toggle('success',success); }
    function showAuth(setup = false) {
      authScreen.hidden = false; appShell.hidden = true;
      $('#loginForm').hidden = setup; $('#setupForm').hidden = !setup;
      $('#authTitle').textContent = setup ? 'Create your access.' : 'Welcome back.';
      $('#authDescription').textContent = setup ? 'Aktivasi pertama untuk mengunci ruang admin.' : 'Masuk ke ruang kendali website VANNDIK.';
      $('#passkeyLogin').hidden = setup; authNotice('');
    }
    function showApp(admin) {
      currentAdmin = admin; authScreen.hidden = true; appShell.hidden = false;
      $('#adminName').textContent = admin.display_name || 'Administrator'; $('#adminEmail').textContent = admin.email;
      $('#profileButton').title = 'Keluar dari CMS'; openView('overview');
      loadStats();
    }
    async function boot() {
      if ('serviceWorker' in navigator) {
        try {
          const registration = await navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin/' });
          watchServiceWorker(registration);
          registration.update().catch(() => {});
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') registration.update().catch(() => {});
          });
        } catch (error) {
          console.warn('CMS offline/update worker unavailable:', error);
        }
      }
      try {
        const setup = await fetch('/api/cms/setup').then(r=>r.json());
        if (setup.setupRequired) return showAuth(true);
        try { const me = await api('me'); if (me.authenticated) return showApp(me.admin); } catch {}
        showAuth(false);
      } catch { showAuth(false); authNotice('Tidak dapat menghubungi server CMS. Coba muat ulang.'); }
    }

    $('#setupForm').addEventListener('submit', async event => {
      event.preventDefault(); const form = new FormData(event.currentTarget);
      try {
        const data = await api('setup',{method:'POST',body:JSON.stringify(Object.fromEntries(form))});
        showApp(data.admin); notify('Akun owner berhasil dibuat.');
      } catch(error) { authNotice(error.message); }
    });
    $('#loginForm').addEventListener('submit', async event => {
      event.preventDefault(); const form = new FormData(event.currentTarget);
      try { const data = await api('login',{method:'POST',body:JSON.stringify(Object.fromEntries(form))}); showApp(data.admin); }
      catch(error) { authNotice(error.message); }
    });
    $('#passkeyLogin').addEventListener('click', async () => {
      const email = $('#loginForm [name=email]').value.trim();
      if (!email) return authNotice('Isi email admin terlebih dahulu.');
      try {
        const options = await api('passkey/login/options',{method:'POST',body:JSON.stringify({email})});
        const response = await startAuthentication({optionsJSON:options});
        const result = await api('passkey/login/verify',{method:'POST',body:JSON.stringify({email,response})});
        showApp(result.admin);
      } catch(error) { authNotice(error.message || 'Login passkey dibatalkan.'); }
    });
    $('#profileButton').addEventListener('click', async () => {
      if (!confirm('Keluar dari VANNDIK CMS?')) return;
      try { await api('logout',{method:'POST',body:'{}'}); } catch {}
      currentAdmin = null; showAuth(false);
    });

    function openView(name) {
      if (name !== 'overview') {
        if (window.__vanndikExecRefresh) { clearInterval(window.__vanndikExecRefresh); window.__vanndikExecRefresh = null; }
        if (window.__vanndikExecClock) { clearInterval(window.__vanndikExecClock); window.__vanndikExecClock = null; }
      }
      $$('.nav-item').forEach(button => button.classList.toggle('active',button.dataset.view===name));
      $('#topTitle').textContent = labels[name] || 'VANNDIK CMS';
      $('#sidebar').classList.remove('open');
      if (name === 'overview') renderOverview();
      else if (['article','news','product','game','app'].includes(name)) { currentType=name; renderContent(name); }
      else if (name === 'themes') renderThemes();
      else if (name === 'pages') renderPages();
      else if (name === 'media') renderMedia();
      else if (name === 'backup') renderBackup();
      else if (name === 'security') renderSecurity();
      else if (name === 'airoom') renderAiRoom();
    }
    const sidebar = $('#sidebar');
    const sidebarScrim = $('#sidebarScrim');
    const mobileMenu = $('#mobileMenu');
    function closeMobileSidebar() {
      sidebar.classList.remove('open');
      sidebarScrim.classList.remove('visible');
      sidebarScrim.hidden = true;
      mobileMenu.setAttribute('aria-expanded', 'false');
      mobileMenu.setAttribute('aria-label', 'Buka menu navigasi');
      if (window.innerWidth <= 760) mobileMenu.focus();
    }
    function toggleMobileSidebar() {
      const opening = !sidebar.classList.contains('open');
      sidebar.classList.toggle('open', opening);
      sidebarScrim.hidden = !opening;
      sidebarScrim.classList.toggle('visible', opening);
      mobileMenu.setAttribute('aria-expanded', String(opening));
      mobileMenu.setAttribute('aria-label', opening ? 'Tutup menu navigasi' : 'Buka menu navigasi');
      if (opening) sidebar.querySelector('button.nav-item')?.focus();
    }
    $$('#mainNav [data-view]').forEach(button => button.addEventListener('click',()=>{openView(button.dataset.view);closeMobileSidebar();}));
    $$('#mainNav a.nav-item').forEach(link => link.addEventListener('click',closeMobileSidebar));
    $('#sidebarCreate').addEventListener('click',()=>{openView('article');openEditor('article');closeMobileSidebar();});
    mobileMenu.setAttribute('aria-expanded', 'false');
    mobileMenu.setAttribute('aria-controls', 'sidebar');
    mobileMenu.addEventListener('click',toggleMobileSidebar);
    sidebarScrim.addEventListener('click',closeMobileSidebar);
    document.addEventListener('keydown',event=>{if(event.key==='Escape')closeMobileSidebar();});
    window.addEventListener('resize',()=>{if(window.innerWidth>760)closeMobileSidebar();});
    const installButton = $('#installButton');
    const updateButton = $('#updateButton');
    let waitingWorker = null, reloadAfterUpdate = false;
    const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    function syncInstallButton() {
      installButton.hidden = isStandalone();
    }
    syncInstallButton();
    window.addEventListener('appinstalled', () => {
      installPrompt = null;
      installButton.hidden = true;
      notify('VANNDIK CMS berhasil dipasang sebagai aplikasi.');
    });
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      installPrompt = event;
      installButton.hidden = false;
    });
    installButton.addEventListener('click', async () => {
      if (installPrompt) {
        installPrompt.prompt();
        const choice = await installPrompt.userChoice;
        installPrompt = null;
        if (choice?.outcome === 'accepted') installButton.hidden = true;
        return;
      }
      const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const instructions = isIOS
        ? 'Untuk memasang di iPhone/iPad: ketuk tombol Bagikan di Safari, lalu pilih “Add to Home Screen” / “Tambahkan ke Layar Utama”.'
        : 'Jika tombol instalasi belum muncul, buka menu browser (⋮ atau ⋯), lalu pilih “Install app” atau “Install VANNDIK CMS”. Pastikan browser mendukung instalasi PWA.';
      notify(instructions);
    });
    function watchServiceWorker(registration) {
      const revealUpdate = worker => {
        waitingWorker = worker;
        updateButton.hidden = !worker;
      };
      if (registration.waiting && navigator.serviceWorker.controller) revealUpdate(registration.waiting);
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) revealUpdate(registration.waiting || worker);
        });
      });
      updateButton.addEventListener('click', () => {
        if (!waitingWorker) return;
        reloadAfterUpdate = true;
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        updateButton.disabled = true;
        updateButton.textContent = 'Memperbarui…';
      }, { once: true });
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloadAfterUpdate) window.location.reload();
      });
    }

    async function loadStats() {
      try {
        const data=await api('stats');
        Object.keys(data.stats).filter(k=>['article','news','product','game','app'].includes(k)).forEach(k=>{const el=$('#nav-'+k);if(el)el.textContent=data.stats[k]||0;});
      } catch {}
    }
    async function renderOverview() {
      const overviewView = view;
      view.innerHTML = `
        <div class="dash-welcome">
          <div><div class="eyebrow">VANNDIK / CONTROL CENTER</div><h1>Selamat datang, ${escapeHTML(currentAdmin?.display_name || 'Admin')}.</h1><p>Pusat kendali konten, katalog, media, dan performa website Anda.</p></div>
          <div class="dash-welcome-actions"><span class="dash-date" id="dashDate"></span><button class="action-btn" id="quickArticle">＋ Buat konten</button></div>
        </div>
        <div class="dash-toolbar"><div class="dash-tabs"><span class="dash-tab active">Overview</span><span class="dash-tab">Content</span><span class="dash-tab">System</span></div><span class="dash-live"><i></i> LIVE WORKSPACE</span></div>
        <div class="dash-stat-grid" id="statsGrid">
          <article class="dash-stat dash-stat-total"><div class="dash-stat-top"><span>Total konten</span><b>◈</b></div><strong>—</strong><small>Seluruh konten CMS</small><div class="dash-spark"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></article>
          <article class="dash-stat"><div class="dash-stat-top"><span>Artikel</span><b>▤</b></div><strong>—</strong><small>Postingan editorial</small><div class="dash-stat-foot"><span class="dash-dot blue"></span> Konten tulisan</div></article>
          <article class="dash-stat"><div class="dash-stat-top"><span>Berita</span><b>◷</b></div><strong>—</strong><small>Informasi terbaru</small><div class="dash-stat-foot"><span class="dash-dot cyan"></span> Update informasi</div></article>
          <article class="dash-stat"><div class="dash-stat-top"><span>Katalog</span><b>◇</b></div><strong>—</strong><small>Produk, game & aplikasi</small><div class="dash-stat-foot"><span class="dash-dot violet"></span> Direktori digital</div></article>
        </div>
        <section class="exec-monitor">
          <div class="exec-monitor-head"><div><span class="dash-overline">EXECUTIVE MONITOR</span><h2>Performa bisnis & kanal digital</h2><p>Data aktual dari sumber yang sudah terhubung ke VANNDIK</p></div><div class="exec-clock"><small>WAKTU INDONESIA BARAT</small><strong id="execClock">—</strong><span id="execDate">Memuat waktu…</span></div></div>
          <div class="exec-kpis">
            <article><small>Pengunjung</small><strong id="execUsers">—</strong><span id="execUsersNote">GA4 · belum tersedia</span></article>
            <article><small>Sesi website</small><strong id="execSessions">—</strong><span id="execSessionsNote">GA4 · belum tersedia</span></article>
            <article><small>Page views</small><strong id="execViews">—</strong><span id="execViewsNote">GA4 · belum tersedia</span></article>
            <article><small>Klik affiliate</small><strong id="execAffiliate">—</strong><span id="execAffiliateNote">Pelacakan internal · 30 hari</span></article>
            <article><small>Google Search clicks</small><strong id="execSearchClicks">—</strong><span id="execSearchNote">Search Console · belum tersedia</span></article>
            <article><small>Search impressions</small><strong id="execImpressions">—</strong><span id="execImpressionsNote">Search Console · belum tersedia</span></article>
            <article><small>YouTube Shorts views</small><strong id="execShortsViews">—</strong><span id="execShortsViewsNote">YouTube Analytics · belum terhubung</span></article>
            <article><small>Waktu tonton Shorts</small><strong id="execShortsWatch">—</strong><span id="execShortsWatchNote">Menit · belum terhubung</span></article>
            <article><small>Subscriber baru</small><strong id="execShortsSubs">—</strong><span id="execShortsSubsNote">YouTube Analytics · belum terhubung</span></article>
            <article><small>Estimasi pendapatan AdSense</small><strong id="execAdSenseRevenue">—</strong><span id="execAdSenseRevenueNote">AdSense · belum terhubung</span></article>
            <article><small>Klik iklan AdSense</small><strong id="execAdSenseClicks">—</strong><span id="execAdSenseClicksNote">AdSense · belum tersedia</span></article>
            <article><small>Impresi iklan AdSense</small><strong id="execAdSenseImpressions">—</strong><span id="execAdSenseImpressionsNote">AdSense · belum tersedia</span></article>
          </div>
          <div class="exec-lower">
            <section class="exec-subpanel"><div class="exec-subhead"><div><b>Tren klik affiliate</b><small>Aktivitas klik yang tercatat di website</small></div><span>30 HARI</span></div><div id="execClickChart" class="exec-chart"><div class="empty-state">Memuat data klik…</div></div><div class="exec-footnote" id="execClickFreshness">Sumber: D1 · affiliate_click_events</div></section>
            <section class="exec-subpanel"><div class="exec-subhead"><div><b>Koneksi platform</b><small>Status akses dan sinkronisasi sumber data</small></div><button class="exec-refresh" id="execRefresh">↻ Perbarui</button></div><div class="exec-integrations" id="execIntegrations"><div class="empty-state">Memeriksa koneksi…</div></div></section>
          </div>
          <section class="exec-social-section"><div class="exec-subhead"><div><b>Statistik media sosial · data impor</b><small>Ringkasan CSV platform yang diunggah melalui Google Growth settings</small></div><a class="exec-refresh" href="/admin/growth-settings/">Impor / kelola ↗</a></div><div id="execSocialMetrics" class="exec-social-grid"><div class="empty-state">Memeriksa data impor…</div></div></section>
          <section class="exec-ai-section"><div class="exec-subhead"><div><b>AI Agent Room · antrean pekerjaan</b><small>Status berdasarkan job dan pesan yang tersimpan di D1, bukan animasi simulasi</small></div><button class="exec-refresh" id="execOpenAi">Buka ruang AI ↗</button></div><div id="execAiJobs" class="exec-ai-grid"><div class="empty-state">Memeriksa antrean pekerjaan AI…</div></div><div class="exec-agent-roster" id="execAgentRoster"><div class="empty-state">Memuat daftar agen…</div></div></section>
          <div class="exec-note" id="execDataNote">Angka hanya ditampilkan jika tersedia dari sumber data yang sah. Komisi dan konversi marketplace tidak dapat disimpulkan dari jumlah klik.</div>
        </section>
        <div class="dash-grid-main">
          <section class="dash-panel dash-performance">
            <div class="dash-panel-head"><div><span class="dash-overline">CONTENT ANALYTICS</span><h2>Komposisi konten</h2><p>Ringkasan jumlah konten di setiap kategori</p></div><span class="dash-period">SEMUA WAKTU</span></div>
            <div class="dash-chart-layout"><div class="dash-donut" id="contentDonut"><div><strong id="contentTotal">0</strong><small>konten</small></div></div><div class="dash-legend" id="contentBreakdown"><div class="empty-state">Memuat distribusi...</div></div></div>
            <div class="dash-bar-chart" id="contentBars"></div>
          </section>
          <section class="dash-panel dash-activity-panel">
            <div class="dash-panel-head"><div><span class="dash-overline">RECENT EVENTS</span><h2>Aktivitas terbaru</h2><p>Jejak aktivitas pada ruang admin</p></div><span class="dash-head-icon">⌁</span></div>
            <div class="dash-activity-list" id="activityList"><div class="empty-state">Memuat aktivitas...</div></div>
          </section>
        </div>
        <div class="dash-grid-bottom">
          <section class="dash-panel">
            <div class="dash-panel-head"><div><span class="dash-overline">WORKSPACE</span><h2>Akses cepat</h2><p>Mulai pekerjaan dari modul utama</p></div><span class="dash-head-icon">↗</span></div>
            <div class="dash-shortcuts">
              <button class="dash-shortcut" data-create="article"><span class="shortcut-icon blue">▤</span><span><b>Tulis artikel</b><small>Buat konten editorial</small></span><em>↗</em></button>
              <button class="dash-shortcut" data-create="news"><span class="shortcut-icon cyan">◷</span><span><b>Terbitkan berita</b><small>Tambahkan informasi baru</small></span><em>↗</em></button>
              <button class="dash-shortcut" data-create="product"><span class="shortcut-icon violet">◇</span><span><b>Tambah affiliate</b><small>Kelola produk & komisi</small></span><em>↗</em></button>
              <button class="dash-shortcut" data-create="game"><span class="shortcut-icon orange">▣</span><span><b>Tambah game</b><small>Kelola katalog game</small></span><em>↗</em></button>
              <button class="dash-shortcut" data-create="app"><span class="shortcut-icon green">▦</span><span><b>Tambah aplikasi</b><small>Direktori aplikasi & tools</small></span><em>↗</em></button>
            </div>
          </section>
          <section class="dash-panel dash-system-panel">
            <div class="dash-panel-head"><div><span class="dash-overline">INFRASTRUCTURE</span><h2>Status sistem</h2><p>Komponen utama VANNDIK CMS</p></div><span class="dash-head-icon">⌘</span></div>
            <div class="dash-system-list"><div><span class="system-symbol">☁</span><span><b>Cloudflare Pages</b><small>Hosting & delivery website</small></span><em class="system-ok"><i></i> ONLINE</em></div><div><span class="system-symbol">▤</span><span><b>D1 Database</b><small>Penyimpanan data CMS</small></span><em class="system-ok"><i></i> READY</em></div><div><span class="system-symbol">▧</span><span><b>Google Drive</b><small>Media & aset website</small></span><em class="system-neutral">CEK DI MEDIA</em></div></div>
            <div class="dash-ai-note"><span class="ai-orbit">✳</span><div><b>AI WORKSPACE</b><small>Ruang kerja AI aktif untuk diskusi, koordinasi spesialis, dan pemantauan pekerjaan melalui data cloud.</small></div><span class="dash-coming">ACTIVE</span></div>
          </section>
        </div>`;
      const dashDate = $('#dashDate', overviewView);
      if (dashDate) dashDate.textContent = new Intl.DateTimeFormat('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());
      const refreshExecutive = async () => {
        if (!$('#execClock')) return;
        const setHtml = (id, value) => { const el=$('#'+id); if(el) el.innerHTML=value; };
        const setText = (id, value) => { const el=$('#'+id); if(el) el.textContent=value; };
        const fmt = value => Number(value||0).toLocaleString('id-ID');
        const setMetric = (id,value,note) => { const el=$('#'+id); if(el)el.textContent=value; const sub=$('#'+id+'Note'); if(sub&&note)sub.textContent=note; };
        const clock = () => { if (!$('#execClock')?.isConnected) return; const now=new Date(); setText('execClock',new Intl.DateTimeFormat('id-ID',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,timeZone:'Asia/Jakarta'}).format(now)+' WIB'); setText('execDate',new Intl.DateTimeFormat('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Jakarta'}).format(now)); };
        clock(); if(window.__vanndikExecClock)clearInterval(window.__vanndikExecClock); window.__vanndikExecClock=setInterval(clock,1000);
        const integrationRows=[];
        try {
          const clicks=await api('growth/stats?days=30');
          setMetric('execAffiliate',fmt(clicks.totalClicks),'D1 · '+fmt(clicks.totalClicks)+' klik dalam 30 hari');
          const points=Array.isArray(clicks.days)?clicks.days:[];
          const max=Math.max(1,...points.map(x=>Number(x.clicks||0)));
          setHtml('execClickChart',points.length?'<div class="exec-bars">'+points.map(x=>'<div class="exec-bar-col" title="'+escapeHTML(x.day)+': '+fmt(x.clicks)+' klik"><i style="height:'+Math.max(3,Number(x.clicks||0)/max*100)+'%"></i><small>'+escapeHTML(String(x.day||'').slice(5))+'</small></div>').join('')+'</div>':'<div class="empty-state">Belum ada klik affiliate yang tercatat pada periode ini.</div>');
          setText('execClickFreshness','Diperbarui '+new Date().toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB · data klik internal');
        } catch(e) { setMetric('execAffiliate','—','Pelacakan internal belum dapat dibaca'); setHtml('execClickChart','<div class="empty-state">'+escapeHTML(e.message)+'</div>'); }
        try {
          const status=await api('google-growth/status');
          integrationRows.push({name:'Google Analytics 4',detail:status.connected?(status.ga4PropertyId?'Akun '+status.email+' · properti '+status.ga4PropertyId:'Akun terhubung · ID properti belum diatur'):'Belum terhubung',state:status.connected?'connected':'disconnected',action:status.configured&&!status.connected?'Hubungkan Google':'Atur koneksi'});
          integrationRows.push({name:'Google Search Console',detail:status.connected?(status.searchConsoleSite||'Properti belum diatur'):'Menunggu koneksi Google',state:status.connected?'connected':'disconnected',action:status.configured&&!status.connected?'Hubungkan Google':'Atur properti'});
          let report=null;
          if(status.connected){
            try { report=await api('google-growth/report?days=30'); }
            catch(e) { integrationRows.push({name:'Google reporting',detail:e.message,state:'pending',action:'Periksa setup'}); }
          }
          const metric=key=>Number(report?.analytics?.totals?.find(x=>x.metric===key)?.value||0);
          const hasGA=!!report?.analytics;
          setMetric('execUsers',hasGA?fmt(metric('users')):'—',hasGA?'GA4 · 30 hari · sampai kemarin':'GA4 · belum tersedia');
          setMetric('execSessions',hasGA?fmt(metric('sessions')):'—',hasGA?'GA4 · 30 hari · sampai kemarin':'GA4 · belum tersedia');
          setMetric('execViews',hasGA?fmt(metric('pageViews')):'—',hasGA?'GA4 · 30 hari · sampai kemarin':'GA4 · belum tersedia');
          const sc=report?.searchConsole;
          setMetric('execSearchClicks',sc?fmt(sc.clicks):'—',sc?'Search Console · data tertunda':'Search Console · belum tersedia');
          setMetric('execImpressions',sc?fmt(sc.impressions):'—',sc?'Search Console · data tertunda':'Search Console · belum tersedia');
          const yt=report?.youtube;
          setMetric('execShortsViews',yt?fmt(yt.shortsViews):'—',yt?'YouTube Analytics · Shorts · '+yt.startDate+'—'+yt.endDate:'YouTube · '+(status.connected?'API belum tersedia / perlu izin ulang':'belum terhubung'));
          setMetric('execShortsWatch',yt?fmt(Math.round(yt.watchMinutes)):'—',yt?'Menit ditonton · Shorts':'YouTube Analytics · belum tersedia');
          setMetric('execShortsSubs',yt?fmt(yt.subscribersGained):'—',yt?'Subscriber bertambah · Shorts':'YouTube Analytics · belum tersedia');
          integrationRows.push({name:'YouTube Analytics',detail:yt?'Akun '+status.email+' · data Shorts berhasil dibaca':'Google OAuth '+(status.connected?'aktif · cek izin YouTube Analytics API':'belum terhubung'),state:yt?'connected':status.connected?'pending':'disconnected',action:status.connected?'Atur koneksi':'Hubungkan Google'});
          try {
            const adsStatus=await api('adsense/status');
            if(adsStatus.connected){
              try {
                const ads=await api('adsense/report?days=30');
                const totals=ads.total||{}, revenue=totals.ESTIMATED_EARNINGS;
                const currency=ads.currency;
                const revenueLabel=revenue===null||revenue===undefined?'—':currency?new Intl.NumberFormat('id-ID',{style:'currency',currency,maximumFractionDigits:2}).format(Number(revenue)):fmt(revenue);
                setMetric('execAdSenseRevenue',revenueLabel,'Google AdSense · 30 hari · '+(ads.period?.startDate||'')+'—'+(ads.period?.endDate||''));
                setMetric('execAdSenseClicks',totals.CLICKS==null?'—':fmt(totals.CLICKS),'Google AdSense · laporan aktual');
                setMetric('execAdSenseImpressions',totals.IMPRESSIONS==null?'—':fmt(totals.IMPRESSIONS),'Google AdSense · laporan aktual');
                integrationRows.push({name:'Google AdSense',detail:'Laporan berhasil dibaca · '+(ads.account?.displayName||adsStatus.email),state:'connected',action:'Lihat laporan'});
              } catch(adsError) {
                ['execAdSenseRevenue','execAdSenseClicks','execAdSenseImpressions'].forEach(id=>setMetric(id,'—','AdSense · '+adsError.message));
                integrationRows.push({name:'Google AdSense',detail:adsError.message,state:'pending',action:'Periksa AdSense'});
              }
            } else {
              ['execAdSenseRevenue','execAdSenseClicks','execAdSenseImpressions'].forEach(id=>setMetric(id,'—','AdSense · belum terhubung'));
              integrationRows.push({name:'Google AdSense',detail:adsStatus.configured?'Akun Google belum terhubung':'OAuth belum dikonfigurasi',state:'disconnected',action:'Hubungkan AdSense'});
            }
          } catch(adsStatusError) {
            ['execAdSenseRevenue','execAdSenseClicks','execAdSenseImpressions'].forEach(id=>setMetric(id,'—','AdSense · '+adsStatusError.message));
            integrationRows.push({name:'Google AdSense',detail:adsStatusError.message,state:'pending',action:'Buka Monetisasi'});
          }
          let socialData={items:[],lastImports:[]};
          try { socialData=await api('growth/social?days=30'); } catch {}
          const importedPlatforms=new Set((socialData.lastImports||[]).map(x=>x.platform));
          const platformNames={instagram:'Instagram',facebook:'Facebook',tiktok:'TikTok',pinterest:'Pinterest',linkedin:'LinkedIn'};
          setHtml('execIntegrations',integrationRows.map(x=>'<div class="exec-integration"><span class="exec-state '+x.state+'"></span><div><b>'+escapeHTML(x.name)+'</b><small>'+escapeHTML(x.detail)+'</small></div><button '+(x.name==='Google AdSense'?'data-adsense-open':'data-google-connect')+'>'+escapeHTML(x.action)+'</button></div>').join('')+
            Object.entries(platformNames).map(([id,name])=>{const imported=(socialData.lastImports||[]).find(x=>x.platform===id);return '<div class="exec-integration"><span class="exec-state '+(imported?'imported':'pending')+'"></span><div><b>'+name+'</b><small>'+(imported?'CSV terakhir diimpor '+escapeHTML(new Date(imported.last_import).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})):'Belum ada koneksi API atau impor CSV')+'</small></div><span class="exec-pending-label">'+(imported?'DATA DIIMPOR':'BELUM TERHUBUNG')+'</span></div>';}).join('')); 
          const socialItems=socialData.items||[];
          setHtml('execSocialMetrics',socialItems.length?socialItems.map(x=>'<article class="exec-social-card"><small>'+escapeHTML((platformNames[x.platform]||x.platform).toUpperCase())+' · '+escapeHTML(x.metric.replaceAll('_',' '))+'</small><b>'+fmt(x.value)+'</b><span>'+escapeHTML(x.days)+' hari data · terakhir '+escapeHTML(x.latest_date)+'</span></article>').join(''):'<div class="empty-state">Belum ada statistik media sosial yang diimpor. Gunakan template CSV di halaman integrasi. Data impor akan diberi label terpisah dari API resmi.</div>');
          document.querySelectorAll('[data-google-connect]').forEach(btn=>btn.addEventListener('click',()=>{window.location.href='/admin/growth-settings/';}));
          document.querySelectorAll('[data-adsense-open]').forEach(btn=>btn.addEventListener('click',()=>{window.location.href='/admin/monetization/';}));
        } catch(e) {
          setHtml('execIntegrations','<div class="empty-state">Status integrasi belum dapat dibaca: '+escapeHTML(e.message)+'</div>');
          ['execUsers','execSessions','execViews','execSearchClicks','execImpressions','execShortsViews','execShortsWatch','execShortsSubs','execAdSenseRevenue','execAdSenseClicks','execAdSenseImpressions'].forEach(id=>setMetric(id,'—','Sumber belum tersedia'));
        }
        try {
          const [queue,room]=await Promise.all([api('ai-room/jobs'),api('ai-room/messages')]);
          const agents=room.agents||{};
          const jobs=queue.jobs||[];
          const messages=room.messages||[];
          const agentName=id=>agents[id]?.name||agents[id]?.display_name||id||'Tim';
          const latest=jobs.slice(0,8);
          setHtml('execAiJobs',latest.length?latest.map(job=>'<article class="exec-ai-job"><span class="exec-ai-status '+escapeHTML(job.status)+'"></span><div><b>'+escapeHTML(agentName(job.agent_id))+'</b><small>'+escapeHTML(job.message||'Tugas AI')+'</small></div><em>'+escapeHTML(({queued:'ANTREAN',waiting:'MENUNGGU SPESIALIS',completed:'SELESAI',paused:'TERHENTI',failed:'GAGAL',processing:'DIPROSES'})[job.status]||String(job.status||'—').toUpperCase())+'</em></article>').join(''):'<div class="empty-state">Belum ada pekerjaan AI di antrean. Instruksi baru dapat diberikan melalui AI Agent Room.</div>');
          const roster=Object.entries(agents);
          setHtml('execAgentRoster',roster.length?roster.map(([id,agent])=>{const pending=jobs.find(job=>job.agent_id===id&&['queued','processing','waiting','paused'].includes(job.status));const last=messages.slice().reverse().find(message=>message.agent_id===id&&message.role==='assistant');const state=pending?(pending.status==='paused'?'PAUSED':pending.status==='waiting'?'MENUNGGU SPESIALIS':'ANTREAN'):last?'TERAKHIR AKTIF':'SIAP';const detail=pending?(pending.message||'Menunggu proses cloud'):last?String(last.content||'').slice(0,100):String(agent.role||'Belum ada aktivitas');return '<article class="exec-agent-card"><span class="exec-agent-dot '+(pending?'busy':last?'recent':'idle')+'"></span><div><b>'+escapeHTML(agent.name||id)+'</b><small>'+escapeHTML(agent.role||'Spesialis VANNDIK')+'</small><p>'+escapeHTML(detail)+'</p></div><em>'+state+'</em></article>';}).join(''):'<div class="empty-state">Daftar agen belum tersedia.</div>');
          const openAiButton=$('#execOpenAi'); if(openAiButton) openAiButton.onclick=()=>openView('airoom');
        } catch(e) { setHtml('execAiJobs','<div class="empty-state">Status AI belum dapat dibaca: '+escapeHTML(e.message)+'</div>'); }
      };
      $('#execRefresh').addEventListener('click',async()=>{ $('#execRefresh').disabled=true; $('#execRefresh').textContent='Memuat…'; await refreshExecutive(); $('#execRefresh').disabled=false; $('#execRefresh').textContent='↻ Perbarui'; });
      await refreshExecutive();
      // Navigasi CMS dapat mengganti isi view saat request dashboard masih berjalan.
      // Hentikan renderer lama sebelum menyentuh elemen yang sudah dilepas dari DOM.
      if (!overviewView.isConnected || !overviewView.contains($('#statsGrid', overviewView))) return;
      if(window.__vanndikExecRefresh)clearInterval(window.__vanndikExecRefresh);
      window.__vanndikExecRefresh=setInterval(()=>{if(!document.hidden)refreshExecutive()},300000);
      $('#quickArticle').addEventListener('click',()=>openEditor('article'));
      $$('[data-create]').forEach(button=>button.addEventListener('click',()=>openEditor(button.dataset.create)));
      try {
        const data = await api('stats');
        if (!overviewView.isConnected || !overviewView.contains($('#statsGrid', overviewView))) return;
        const categories = [
          {label:'Artikel',key:'article',color:'#438bff',icon:'▤'},
          {label:'Berita',key:'news',color:'#35c8f4',icon:'◷'},
          {label:'Affiliate',key:'product',color:'#9b7bff',icon:'◇'},
          {label:'Game',key:'game',color:'#ffad62',icon:'▣'},
          {label:'Aplikasi & Tools',key:'app',color:'#38d6a3',icon:'▦'}
        ].map(item=>({...item,value:Number(data.stats?.[item.key]||0)}));
        const total = categories.reduce((sum,item)=>sum+item.value,0);
        const catalogue = categories.slice(2).reduce((sum,item)=>sum+item.value,0);
        const cards = [
          {label:'Total konten',value:total,sub:'Seluruh konten CMS',icon:'◈',className:'dash-stat-total'},
          {label:'Artikel',value:categories[0].value,sub:'Postingan editorial',icon:'▤'},
          {label:'Berita',value:categories[1].value,sub:'Informasi terbaru',icon:'◷'},
          {label:'Katalog',value:catalogue,sub:'Produk, game & aplikasi',icon:'◇'}
        ];
        const statsGrid = $('#statsGrid', overviewView);
        if (statsGrid) statsGrid.innerHTML = cards.map((item,index)=>'<article class="dash-stat '+(item.className||'')+'"><div class="dash-stat-top"><span>'+item.label+'</span><b>'+item.icon+'</b></div><strong>'+item.value.toLocaleString('id-ID')+'</strong><small>'+item.sub+'</small><div class="dash-stat-foot"><span class="dash-dot '+['blue','blue','cyan','violet'][index]+'"></span> '+(index===0?'INVENTARIS WEBSITE':'DATA TERSIMPAN')+'</div></article>').join('');
        let cursor = 0;
        const stops = categories.map(item=>{const from=total?cursor/total*100:0;cursor+=item.value;const to=total?cursor/total*100:0;return item.color+' '+from+'% '+to+'%';});
        const contentTotal = $('#contentTotal', overviewView); if(contentTotal) contentTotal.textContent=total.toLocaleString('id-ID');
        const contentDonut = $('#contentDonut', overviewView); if(contentDonut) contentDonut.style.background=total?'conic-gradient('+stops.join(',')+')':'conic-gradient(#26364b 0% 100%)';
        const contentBreakdown = $('#contentBreakdown', overviewView); if(contentBreakdown) contentBreakdown.innerHTML=categories.map(item=>'<div class="dash-legend-row"><span><i style="background:'+item.color+'"></i>'+item.label+'</span><b>'+item.value.toLocaleString('id-ID')+'</b></div>').join('');
        const max=Math.max(1,...categories.map(item=>item.value));
        const contentBars = $('#contentBars', overviewView); if(contentBars) contentBars.innerHTML=categories.map(item=>'<div class="dash-bar-row"><span>'+item.label+'</span><div><i style="width:'+Math.max(item.value?3:0,item.value/max*100)+'%;background:'+item.color+'"></i></div><b>'+item.value+'</b></div>').join('');
        const events=Array.isArray(data.activity)?data.activity:[];
        const activityList = $('#activityList', overviewView); if(activityList) activityList.innerHTML=events.length?events.slice(0,7).map((a,index)=>'<div class="dash-activity-item"><span class="dash-event-icon">'+(['↗','✎','◈','⌁'][index%4])+'</span><span><b>'+escapeHTML(String(a.action||'Aktivitas').replaceAll('.',' '))+'</b><small>'+escapeHTML(new Date(a.created_at+'Z').toLocaleString('id-ID'))+'</small></span></div>').join(''):'<div class="empty-state">Belum ada aktivitas. Aktivitas admin akan tampil di sini.</div>';
      } catch(error) { notify(error.message,true); }
    }
    function escapeHTML(value) { return String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
    const typeNames={article:'Artikel',news:'Berita',product:'Produk Affiliate',game:'Game',app:'Aplikasi & Tools'};
    async function renderContent(type,query='') {
      if(type==='product') return renderAffiliateProducts(query);
      if(type==='game'||type==='app') return renderDigitalCatalog(type,query);
      const labels={article:'Postingan',news:'Berita',product:'Produk',game:'Game',app:'Aplikasi & Tools'};
      const singular=labels[type]||'Konten';
      view.innerHTML='<div class="blogger-head"><div><div class="eyebrow">VANNDIK CONTENT STUDIO</div><h1>'+typeNames[type]+'</h1><p>Kelola '+singular.toLowerCase()+', gambar, kategori, status, dan publikasi dalam satu ruang kerja.</p></div><button class="blogger-create" id="addContent">＋ '+(type==='article'||type==='news'?'Postingan baru':'Tambah '+singular)+'</button></div><div class="editorial-stats"><div class="editorial-stat"><span>Total konten</span><b id="editorialTotal">—</b><small>Dalam modul ini</small></div><div class="editorial-stat"><span>Dipublikasikan</span><b id="editorialPublished">—</b><small>Sudah tayang</small></div><div class="editorial-stat"><span>Draft</span><b id="editorialDraft">—</b><small>Belum diterbitkan</small></div><div class="editorial-stat"><span>Terjadwal</span><b id="editorialScheduled">—</b><small>Siap tayang</small></div></div><div class="blogger-tabs" role="tablist"><button class="blogger-tab active" data-blog-filter="">Semua</button><button class="blogger-tab" data-blog-filter="published">Dipublikasikan</button><button class="blogger-tab" data-blog-filter="draft">Draft</button><button class="blogger-tab" data-blog-filter="scheduled">Terjadwal</button><button class="blogger-tab" data-blog-filter="archived">Arsip</button></div><div class="blogger-toolbar"><label class="blogger-search"><span>⌕</span><input id="contentSearch" type="search" placeholder="Cari '+singular.toLowerCase()+'..." value="'+escapeHTML(query)+'" /></label><span class="blogger-count" id="bloggerCount">Memuat data...</span></div><div class="blogger-list panel"><div class="blogger-list-head"><span>KONTEN</span><span>KATEGORI / LABEL</span><span>TERAKHIR DIUBAH</span><span>STATUS</span><span>AKSI</span></div><div id="contentRows"><div class="empty-state">Memuat data...</div></div></div>';
      $('#addContent').addEventListener('click',()=>openEditor(type));
      let all=[],activeStatus='';
      const draw=()=>{
        const q=$('#contentSearch').value.toLowerCase(),status=activeStatus;
        const rows=all.filter(item=>(item.title+' '+item.category+' '+(item.excerpt||'')).toLowerCase().includes(q)&&(!status||item.status===status));
        $('#editorialTotal').textContent=all.length;$('#editorialPublished').textContent=all.filter(x=>x.status==='published').length;$('#editorialDraft').textContent=all.filter(x=>x.status==='draft').length;$('#editorialScheduled').textContent=all.filter(x=>x.status==='scheduled').length;
        $('#bloggerCount').textContent=rows.length+' '+(type==='article'||type==='news'?'postingan':'item');
        $('#contentRows').innerHTML=rows.length?rows.map(item=>'<article class="blogger-post-row"><div class="blogger-post-main">'+(item.image_url?'<img class="blogger-thumb" src="'+escapeHTML(item.image_url)+'" alt="" loading="lazy">':'<span class="blogger-post-mark">▤</span>')+'<div><button class="blogger-post-title" data-edit="'+item.id+'">'+escapeHTML(item.title||'(Tanpa judul)')+'</button><p>'+escapeHTML(item.excerpt||item.body||'Belum ada ringkasan.').slice(0,145)+'</p><div class="blogger-post-actions"><button data-edit="'+item.id+'">Edit</button><button data-delete="'+item.id+'" class="is-danger">Hapus</button><span>/'+escapeHTML(item.slug||'')+'</span></div></div></div><span class="blogger-label">'+escapeHTML(item.category||'Tanpa kategori')+'</span><span class="blogger-date">'+escapeHTML(item.updated_at||item.published_at||'—')+'</span><span class="blogger-status '+escapeHTML(item.status)+'">'+escapeHTML(({published:'Dipublikasikan',draft:'Draft',scheduled:'Terjadwal',archived:'Arsip'})[item.status]||item.status||'Draft')+'</span><span class="blogger-row-edit">'+(item.status==='draft'?'<button class="tiny-btn" data-approve="'+item.id+'">✓ Setujui & tayangkan</button>':'')+'<button class="tiny-btn" data-edit="'+item.id+'">Edit</button></span></article>').join(''):'<div class="empty-state">Belum ada '+singular.toLowerCase()+' pada filter ini. Klik tombol tambah untuk mulai membuat konten.</div>';
        $$('[data-approve]').forEach(btn=>btn.addEventListener('click',async()=>{
          const item=all.find(x=>String(x.id)===btn.dataset.approve);if(!item)return;
          if(!confirm('Setujui dan publikasikan "'+item.title+'"? Konten akan langsung tampil di website.'))return;
          btn.disabled=true;btn.textContent='Memublikasikan…';
          try{const result=await api('content/'+item.id+'/approve',{method:'POST',body:'{}'});notify('Konten disetujui dan dipublikasikan. '+(result.url||''));await renderContent(type);loadStats();}
          catch(error){notify(error.message,true);btn.disabled=false;btn.textContent='✓ Setujui & tayangkan';}
        }));
        $$('[data-edit]').forEach(btn=>btn.addEventListener('click',()=>openEditor(type,all.find(x=>String(x.id)===btn.dataset.edit))));
        $$('[data-delete]').forEach(btn=>btn.addEventListener('click',async()=>{const item=all.find(x=>String(x.id)===btn.dataset.delete);if(!item||!confirm('Hapus "'+item.title+'"?'))return;try{await api('content/'+item.id,{method:'DELETE',body:'{}'});notify('Konten dihapus.');await renderContent(type);loadStats();}catch(e){notify(e.message,true);}}));
      };
      $('#contentSearch').addEventListener('input',draw);
      $$('[data-blog-filter]').forEach(tab=>tab.addEventListener('click',()=>{activeStatus=tab.dataset.blogFilter;$$('[data-blog-filter]').forEach(x=>x.classList.toggle('active',x===tab));draw();}));
      try{const data=await api('content?type='+type);all=data.items||[];draw();}catch(e){$('#contentRows').innerHTML='<div class="empty-state">'+escapeHTML(e.message)+'</div>';}
    }

    async function renderDigitalCatalog(type,query='') {
      const isGame=type==='game',name=isGame?'Game':'Aplikasi',accentClass=isGame?'game-workspace':'app-workspace';
      const icon=isGame?'▣':'▦',kicker=isGame?'VANNDIK / GAME STUDIO':'VANNDIK / APP STUDIO';
      view.innerHTML='<section class="digital-workspace '+accentClass+'"><header class="digital-hero"><div class="digital-hero-head"><div><div class="digital-kicker">'+kicker+'</div><h1>'+name+' Studio</h1><p>Kelola produk milik VANNDIK, game dan aplikasi affiliate, serta tautan eksternal dalam satu workspace. Tambahkan produk melalui panel di bagian paling atas workspace.</p></div><span class="digital-zero">RP0 · FREE-FIRST</span></div><div class="digital-import-panel"><label for="digitalGithubImport"><b>Link GitHub Repository</b><small>Tempel satu link. AI akan meneliti isi proyek, menyusun nama, deskripsi, kategori, SEO, peluang monetisasi, dan konfigurasi deployment.</small></label><div class="digital-import-row"><input id="digitalGithubImport" type="url" placeholder="https://github.com/owner/repository" autocomplete="url"><button class="digital-add-card primary" id="digitalAiImport"><span class="digital-add-icon">✧</span><span class="digital-add-copy"><b>Analisis dengan AI</b><small>Impor otomatis</small></span></button></div><div class="digital-import-hint">Berlaku untuk Game dan Aplikasi · Hasil masuk Draft dan menunggu persetujuan Anda.</div></div><div class="digital-note">Tidak perlu mengunggah ZIP atau file game ke CMS. Untuk file distribusi seperti APK/EXE, gunakan GitHub Releases atau halaman download resmi. Upload gambar cover dapat memakai Media Library yang sudah tersedia.</div></header><div class="digital-stats"><article class="digital-stat"><span>Total '+name+'</span><b id="digitalTotal">—</b><small>Item dalam katalog</small></article><article class="digital-stat"><span>Dipublikasikan</span><b id="digitalPublished">—</b><small>Sudah tampil di website</small></article><article class="digital-stat"><span>Repository GitHub</span><b id="digitalGithub">—</b><small>URL repository tersimpan</small></article><article class="digital-stat"><span>Affiliate</span><b id="digitalAffiliate">—</b><small>Memiliki tracking URL</small></article></div><div class="digital-toolbar"><div class="digital-filters"><button class="digital-filter active" data-digital-filter="">Semua</button><button class="digital-filter" data-digital-filter="published">Dipublikasikan</button><button class="digital-filter" data-digital-filter="draft">Draft</button><button class="digital-filter" data-digital-filter="affiliate">Affiliate</button><button class="digital-filter" data-digital-filter="own">GitHub</button><button class="digital-filter" data-digital-filter="external">Eksternal</button></div><input class="digital-search" id="digitalSearch" type="search" placeholder="Cari '+name.toLowerCase()+'..." value="'+escapeHTML(query)+'"></div><div class="digital-list-head"><b>DAFTAR '+(isGame?'GAME':'APLIKASI')+'</b><span id="digitalCount">Memuat katalog…</span></div><div class="digital-card-grid" id="digitalRows"><div class="digital-empty">Memuat katalog '+name.toLowerCase()+'…</div></div></section>';
      $('#digitalAiImport').addEventListener('click',()=>openDigitalImport(type));
      let all=[],activeFilter='';
      const draw=()=>{
        const q=$('#digitalSearch').value.trim().toLowerCase();
        const rows=all.filter(item=>{
          const mode=item.source_mode||(item.affiliate_url?'affiliate':item.github_repo_url?'own':'external');
          const matchesText=[item.title,item.category,item.excerpt,item.developer_name].join(' ').toLowerCase().includes(q);
          const matchesFilter=!activeFilter||(activeFilter==='published'||activeFilter==='draft'?item.status===activeFilter:mode===activeFilter);
          return matchesText&&matchesFilter;
        });
        $('#digitalTotal').textContent=all.length.toLocaleString('id-ID');
        $('#digitalPublished').textContent=all.filter(x=>x.status==='published').length.toLocaleString('id-ID');
        $('#digitalGithub').textContent=all.filter(x=>!!x.github_repo_url).length.toLocaleString('id-ID');
        $('#digitalAffiliate').textContent=all.filter(x=>!!x.affiliate_url).length.toLocaleString('id-ID');
        $('#digitalCount').textContent=rows.length+' dari '+all.length+' item';
        $('#digitalRows').innerHTML=rows.length?rows.map(item=>{
          const mode=item.source_mode||(item.affiliate_url?'affiliate':item.github_repo_url?'own':'external');
          const modeLabel=mode==='affiliate'?'AFFILIATE':mode==='own'?'GITHUB':'EKSTERNAL';
          const statusLabel=item.status==='published'?'TAYANG':item.status==='archived'?'ARSIP':'DRAFT';
          const image=item.image_url?'<img src="'+escapeHTML(item.image_url)+'" alt="'+escapeHTML(item.title||name)+'" loading="lazy">':'<div class="digital-card-placeholder">'+icon+'</div>';
          const destination=item.deployment_url||item.target_url||'';
          const links=(item.github_repo_url?'<a href="'+escapeHTML(item.github_repo_url)+'" target="_blank" rel="noopener noreferrer">Repository ↗</a>':'')+(destination?'<a href="'+escapeHTML(destination)+'" target="_blank" rel="noopener noreferrer">'+(mode==='affiliate'?'Link tujuan ↗':'Live URL ↗')+'</a>':'');
          const commission=mode==='affiliate'&&item.commission_model?'<span class="digital-category">Komisi: '+escapeHTML(({cpi:'Instalasi (CPI)',cpa:'Aksi (CPA)',cps:'Penjualan (CPS)',cpc:'Klik (CPC)',engagement:'Aktivitas'}[item.commission_model]||item.commission_model))+'</span>':'';
          return '<article class="digital-card"><div class="digital-card-visual">'+image+'<span class="digital-card-status '+escapeHTML(item.status||'draft')+'">'+statusLabel+'</span></div><div class="digital-card-main"><div class="digital-card-top"><span class="digital-source">'+modeLabel+'</span><span class="digital-category">'+escapeHTML(item.category||'Tanpa kategori')+'</span></div><h3>'+escapeHTML(item.title||'(Tanpa nama)')+'</h3><p>'+escapeHTML(item.excerpt||item.body||'Belum ada deskripsi.')+'</p><div class="digital-card-links">'+links+'</div>'+commission+'<div class="digital-card-actions">'+(item.status==='draft'?'<button class="approve" data-digital-approve="'+escapeHTML(item.id)+'">✓ Tampilkan</button>':item.status==='published'?'<button data-digital-unpublish="'+escapeHTML(item.id)+'">Jadikan Draft</button>':'')+'<button data-digital-edit="'+escapeHTML(item.id)+'">Edit</button><button class="danger" data-digital-delete="'+escapeHTML(item.id)+'">Hapus</button></div></div></article>';
        }).join(''):'<div class="digital-empty"><b>Belum ada '+name.toLowerCase()+' di katalog ini</b>Gunakan panel di bagian paling atas untuk menautkan GitHub, menambahkan link affiliate, atau mendaftarkan link eksternal.</div>';
        $$('[data-digital-edit]').forEach(button=>button.addEventListener('click',()=>{const item=all.find(x=>String(x.id)===button.dataset.digitalEdit);if(item)openDigitalEditor(type,item);}));
        $$('[data-digital-delete]').forEach(button=>button.addEventListener('click',async()=>{const item=all.find(x=>String(x.id)===button.dataset.digitalDelete);if(!item||!confirm('Hapus '+name.toLowerCase()+' "'+item.title+'"?'))return;try{await api('content/'+item.id,{method:'DELETE',body:'{}'});notify(name+' dihapus.');await renderDigitalCatalog(type);loadStats();}catch(error){notify(error.message,true);}}));
        $$('[data-digital-unpublish]').forEach(button=>button.addEventListener('click',async()=>{
          const item=all.find(x=>String(x.id)===button.dataset.digitalUnpublish);if(!item||!confirm('Jadikan "'+item.title+'" sebagai Draft? Produk akan disembunyikan dari website.'))return;
          button.disabled=true;
          try{await api('content/'+item.id+'/unpublish',{method:'POST',body:'{}'});notify(name+' dipindahkan ke Draft.');await renderDigitalCatalog(type);loadStats();}
          catch(error){notify(error.message,true);button.disabled=false;}
        }));
        $$('[data-digital-approve]').forEach(button=>button.addEventListener('click',async()=>{const item=all.find(x=>String(x.id)===button.dataset.digitalApprove);if(!item)return;if(!confirm('Tampilkan "'+item.title+'" di website VANNDIK?'))return;button.disabled=true;try{const result=await api('content/'+item.id+'/approve',{method:'POST',body:'{}'});notify(name+' berhasil dipublikasikan. '+(result.url||''));await renderDigitalCatalog(type);loadStats();}catch(error){notify(error.message,true);button.disabled=false;}}));
      };
      $('#digitalSearch').addEventListener('input',draw);
      $$('[data-digital-filter]').forEach(button=>button.addEventListener('click',()=>{activeFilter=button.dataset.digitalFilter;$$('[data-digital-filter]').forEach(x=>x.classList.toggle('active',x===button));draw();}));
      try{const data=await api('content?type='+type);all=data.items||[];draw();}catch(error){$('#digitalRows').innerHTML='<div class="digital-empty"><b>Katalog gagal dimuat</b>'+escapeHTML(error.message)+'</div>';}
    }

    async function renderAffiliateProducts(query='') {
      const type='product';
      const statusLabels={draft:'Menunggu persetujuan',published:'Sudah tayang',scheduled:'Terjadwal',archived:'Diarsipkan'};
      let all=[],failedAttempts=[],activeStatus='all',retryingAttemptId='';
      const isVerified=item=>{
        let tags=[];try{tags=Array.isArray(item.tags)?item.tags:JSON.parse(item.tags||'[]')}catch{}
        try{
          const affiliate=new URL(item.affiliate_url),target=new URL(item.target_url);
          return tags.includes('metadata-extracted')&&tags.includes('marketplace-page-read')&&!!item.title&&String(item.excerpt||'').trim().length>=25&&!!item.image_url&&affiliate.protocol.startsWith('http')&&target.protocol.startsWith('http');
        }catch{return false;}
      };
      const draw=()=>{
        const q=$('#productSearch')?.value?.trim().toLowerCase()||'';
        const rows=all.filter(item=>{
          const text=[item.title,item.category,item.excerpt,item.price,item.affiliate_url,item.slug].join(' ').toLowerCase();
          return (!q||text.includes(q))&&(activeStatus==='all'||(activeStatus==='pending'?item.status==='draft':item.status===activeStatus));
        });
        const pending=all.filter(x=>x.status==='draft'&&isVerified(x)).length;
        $('#affiliateTotal').textContent=all.length.toLocaleString('id-ID');
        $('#affiliatePending').textContent=pending.toLocaleString('id-ID');
        $('#affiliateLive').textContent=all.filter(x=>x.status==='published').length.toLocaleString('id-ID');
        $('#affiliateArchived').textContent=all.filter(x=>x.status==='archived').length.toLocaleString('id-ID');
        $('#affiliateCount').textContent=rows.length+' produk';
        const failureCards=failedAttempts.map(attempt=>'<article class="affiliate-product-card affiliate-failed-card"><div class="affiliate-product-visual"><div class="affiliate-product-placeholder">⚠<small>NOT VERIFIED</small></div></div><div class="affiliate-product-info"><div class="affiliate-product-top"><span class="affiliate-state">Gagal diverifikasi</span><span class="affiliate-updated">'+escapeHTML(attempt.created_at||'')+'</span></div><h3>Link produk belum terverifikasi</h3><p class="affiliate-excerpt">'+escapeHTML(attempt.reason||'Halaman tujuan tidak dapat diverifikasi.')+'</p><div class="affiliate-link-row">'+(/^https?:\/\//i.test(attempt.sourceUrl||'')?'<a class="affiliate-link" href="'+escapeHTML(attempt.sourceUrl)+'" target="_blank" rel="noopener noreferrer">Buka link sumber ↗</a>':'<span class="affiliate-link-missing">Link sumber tidak valid</span>')+'</div><small class="affiliate-updated">Tidak dimasukkan ke publikasi.</small><div class="affiliate-card-actions"><button class="affiliate-btn ai" data-attempt-retry="'+escapeHTML(attempt.id)+'">↻ Coba impor ulang</button><button class="affiliate-btn reject" data-attempt-delete="'+escapeHTML(attempt.id)+'">Hapus permanen</button></div></div></article>').join('');
        $('#affiliateRows').innerHTML=(failureCards)+(rows.length?rows.map(item=>{
          const status=item.status||'draft',verified=isVerified(item);
          const image=item.image_url?'<img class="affiliate-product-image" src="'+escapeHTML(item.image_url)+'" alt="'+escapeHTML(item.title||'Produk')+'" loading="lazy">':'<div class="affiliate-product-placeholder">◇<small>NO IMAGE</small></div>';
          const price=item.price?'<span class="affiliate-price">'+escapeHTML(item.price)+'</span>':'<span class="affiliate-no-price">Harga tidak tersedia</span>';
          const link=item.affiliate_url&&/^https?:\/\//i.test(item.affiliate_url)?'<a class="affiliate-link" href="'+escapeHTML(item.affiliate_url)+'" target="_blank" rel="noopener noreferrer">Link affiliate ↗</a>':'<span class="affiliate-link-missing">Link affiliate tidak valid</span>';
          const targetLink=item.target_url&&/^https?:\/\//i.test(item.target_url)?'<a class="affiliate-link" href="'+escapeHTML(item.target_url)+'" target="_blank" rel="noopener noreferrer">Halaman sumber ↗</a>':'';
          const brandMatch=String(item.body||'').match(/(?:^|\n\n)Merek:\s*([^\n]+)/i);
          const brand=brandMatch?'<span class="affiliate-brand">Merek: '+escapeHTML(brandMatch[1])+'</span>':'';
          const actions=(verified&&status==='draft'?'<button class="affiliate-btn approve" data-product-approve="'+item.id+'">✓ Tampilkan</button>':'')+'<button class="affiliate-btn reject" data-product-delete="'+item.id+'">Hapus permanen</button>';
          let aiResult={};try{aiResult=JSON.parse(item.ai_result_json||'{}')}catch{}
          const aiComplete=item.ai_status==='completed';
          const aiFailed=item.ai_status==='failed';
          const agentState=aiComplete?'<em class="done">✓ Selesai</em>':aiFailed?'<em class="failed">Gagal · dapat dicoba ulang</em>':'<em class="pending-agent">Menunggu eksekusi</em>';
          const agentStatus=verified?'<div class="affiliate-agent-activity"><b>AKTIVITAS PEMERIKSAAN & AI</b><div><span>Link Validator</span><em class="done">✓ Terverifikasi</em></div><div><span>Product Reader</span><em class="done">✓ Metadata sumber terbaca</em></div><div><span>Product Analyst</span>'+agentState+'</div><div><span>Affiliate Strategist</span>'+agentState+'</div><div><span>Copywriter</span>'+agentState+'</div><div><span>SEO Specialist</span>'+agentState+'</div><div><span>Quality Control</span>'+agentState+'</div><div><span>Market Research</span><em class="pending-agent">Belum ada data pasar eksternal</em></div><small class="affiliate-ai-note">Lima peran AI dijalankan dalam satu eksekusi model untuk menghemat kuota. Riset pasar eksternal belum dilakukan.</small></div>':'<div class="affiliate-agent-activity"><b>AKTIVITAS PEMERIKSAAN</b><div><span>Link Validator</span><em class="failed">Belum terverifikasi</em></div><div><span>Product Reader</span><em class="failed">Data sumber tidak lengkap</em></div></div>';
          const aiSummary=aiComplete?'<div class="affiliate-ai-result"><b>HASIL PERSIAPAN KONTEN AI</b><p>'+escapeHTML(aiResult.short_copy||item.excerpt||'')+'</p><small>Positioning: '+escapeHTML(aiResult.product_positioning||'—')+'</small><small>Validasi pasar: '+escapeHTML(aiResult.market_validation||'Belum dilakukan')+'</small></div>':'';
          const aiAction=verified&&item.status==='draft'&&!aiComplete?'<button class="affiliate-btn ai" data-product-ai="'+item.id+'">'+(aiFailed?'↻ Coba ulang AI':'✧ Jalankan Agen AI')+'</button>':'';
          return '<article class="affiliate-product-card" data-product-id="'+escapeHTML(item.id)+'"><div class="affiliate-product-visual">'+image+'<span class="affiliate-state '+escapeHTML(status)+'">'+escapeHTML(verified?(statusLabels[status]||status):'Perlu pemeriksaan')+'</span></div><div class="affiliate-product-info"><div class="affiliate-product-top"><span class="affiliate-category">'+escapeHTML(item.category||'Kategori tidak tersedia')+'</span><span class="affiliate-updated">'+escapeHTML(item.updated_at||item.created_at||'—')+'</span></div><h3>'+escapeHTML(item.title||'Produk tidak teridentifikasi')+'</h3><p class="affiliate-excerpt">'+escapeHTML(item.excerpt||'Deskripsi tidak tersedia dari halaman sumber.')+'</p><div class="affiliate-product-data">'+price+brand+'</div><div class="affiliate-link-row">'+link+targetLink+'</div>'+aiSummary+agentStatus+'<div class="affiliate-card-actions">'+aiAction+actions+'</div></div></article>';
        }).join(''):'')||'<div class="affiliate-empty"><span>◇</span><b>Belum ada produk</b><p>Masukkan link affiliate untuk memulai pemeriksaan sumber.</p></div>';
        $('#affiliateRows').querySelectorAll('[data-product-ai]').forEach(btn=>btn.addEventListener('click',async()=>{
          const item=all.find(x=>String(x.id)===btn.dataset.productAi);if(!item||!isVerified(item))return;
          btn.disabled=true;btn.textContent='AI sedang bekerja...';
          try{await api('product/ai-process',{method:'POST',body:JSON.stringify({id:item.id})});notify('Persiapan konten AI selesai. Periksa hasil sebelum menampilkan produk.');await renderAffiliateProducts($('#productSearch')?.value||'');}
          catch(e){notify(e.message,true);await renderAffiliateProducts($('#productSearch')?.value||'');}
        }));
        $('#affiliateRows').querySelectorAll('[data-product-approve]').forEach(btn=>btn.addEventListener('click',async()=>{
          const item=all.find(x=>String(x.id)===btn.dataset.productApprove);if(!item||!isVerified(item))return;
          if(!confirm('Setujui dan tampilkan produk "'+item.title+'" di website VANNDIK?'))return;
          btn.disabled=true;btn.textContent='Memproses...';
          try{await api('content/'+item.id+'/approve',{method:'POST',body:'{}'});notify('Produk disetujui dan ditampilkan.');await renderAffiliateProducts($('#productSearch')?.value||'');loadStats();}
          catch(e){notify(e.message,true);btn.disabled=false;btn.textContent='✓ Tampilkan';}
        }));
        $('#affiliateRows').querySelectorAll('[data-product-delete]').forEach(btn=>btn.addEventListener('click',async()=>{
          const item=all.find(x=>String(x.id)===btn.dataset.productDelete);if(!item)return;
          if(!confirm('Hapus permanen produk "'+(item.title||'tanpa judul')+'" dari CMS? Tindakan ini tidak dapat dibatalkan.'))return;
          btn.disabled=true;
          try{await api('content/'+item.id,{method:'DELETE',body:'{}'});notify('Produk dihapus permanen.');await renderAffiliateProducts($('#productSearch')?.value||'');loadStats();}
          catch(e){notify(e.message,true);btn.disabled=false;}
        }));
        $('#affiliateRows').querySelectorAll('[data-attempt-retry]').forEach(btn=>btn.addEventListener('click',()=>{
          const attempt=failedAttempts.find(x=>String(x.id)===btn.dataset.attemptRetry);if(!attempt?.sourceUrl)return;
          retryingAttemptId=String(attempt.id);$('#affiliateLinkInput').value=attempt.sourceUrl;$('#affiliateIntakeForm').requestSubmit();
        }));
        $('#affiliateRows').querySelectorAll('[data-attempt-delete]').forEach(btn=>btn.addEventListener('click',async()=>{
          const attempt=failedAttempts.find(x=>String(x.id)===btn.dataset.attemptDelete);if(!attempt)return;
          if(!confirm('Hapus permanen catatan impor gagal ini? Tindakan ini tidak dapat dibatalkan.'))return;
          btn.disabled=true;
          try{await api('product/attempts/'+encodeURIComponent(attempt.id),{method:'DELETE',body:'{}'});notify('Catatan gagal dihapus permanen.');failedAttempts=failedAttempts.filter(x=>String(x.id)!==String(attempt.id));draw();}
          catch(e){notify(e.message,true);btn.disabled=false;}
        }));
      };
      view.innerHTML='<div class="affiliate-head"><div><div class="eyebrow">VANNDIK / AFFILIATE AI WORKSPACE</div><h1>Produk Affiliate</h1><p>Unggah foto produk dan tempel link Shopee. Tim AI menyiapkan nama, deskripsi, kategori, dan SEO untuk pemeriksaanmu.</p></div></div><section class="affiliate-summary"><article><span>Total produk</span><b id="affiliateTotal">—</b><small>Semua produk di CMS</small></article><article class="pending"><span>Antrean persetujuan</span><b id="affiliatePending">—</b><small>Produk terverifikasi</small></article><article class="live"><span>Sudah ditampilkan</span><b id="affiliateLive">—</b><small>Tayang di website</small></article><article><span>Arsip</span><b id="affiliateArchived">—</b><small>Tidak ditampilkan</small></article></section><section class="affiliate-review-note"><span>✓</span><div><b>Persetujuan tetap di tanganmu</b><p>Tombol Tampilkan dan Hapus permanen hanya tersedia jika link affiliate berhasil diverifikasi dan halaman sumber terbaca.</p></div></section><section class="affiliate-intake panel"><div class="affiliate-intake-copy"><span class="affiliate-intake-icon">✧</span><div><b>Impor produk dengan dua input</b><p>Foto produk dan link affiliate wajib. Nama, deskripsi, kategori, harga terverifikasi, dan SEO tidak perlu diisi manual.</p></div></div><form id="affiliateIntakeForm" class="affiliate-intake-form"><label for="affiliateLinkInput">LINK AFFILIATE SHOPEE</label><div class="affiliate-intake-controls"><input id="affiliateLinkInput" type="url" inputmode="url" placeholder="Tempel link Shopee, TikTok Shop, Tokopedia, Amazon..." autocomplete="url" required maxlength="2000" /><button class="affiliate-analyze-btn" id="affiliateAnalyzeButton" type="submit">✧ Impor Produk Otomatis</button></div><label class="affiliate-material-label" for="affiliateMaterialFile">FOTO PRODUK <span aria-hidden="true">*</span></label><input id="affiliateMaterialFile" class="affiliate-material-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" required /><small class="affiliate-material-help">Wajib unggah foto produk yang benar · JPG, PNG, WEBP, GIF, AVIF · maksimal 8 MB. Foto ini menjadi foto utama katalog dan disimpan ke Google Drive VANNDIK.</small><div class="affiliate-intake-feedback" id="affiliateAnalysisStatus" role="status">Pemeriksaan sumber dilakukan sebelum produk masuk antrean.</div></form></section><div class="affiliate-toolbar"><div class="affiliate-tabs"><button class="affiliate-tab active" data-product-filter="all">Semua</button><button class="affiliate-tab" data-product-filter="pending">Antrean persetujuan</button><button class="affiliate-tab" data-product-filter="published">Sudah tayang</button><button class="affiliate-tab" data-product-filter="archived">Arsip</button></div><label class="blogger-search"><span>⌕</span><input id="productSearch" type="search" placeholder="Cari produk atau marketplace..." /></label></div><div class="affiliate-list-head"><b>HASIL PEMERIKSAAN PRODUK</b><span id="affiliateCount">Memuat produk...</span></div><div class="affiliate-product-grid" id="affiliateRows"><div class="empty-state">Memuat produk affiliate...</div></div>';
      $('#affiliateIntakeForm').addEventListener('submit',async event=>{
        event.preventDefault();
        const input=$('#affiliateLinkInput'),button=$('#affiliateAnalyzeButton'),feedback=$('#affiliateAnalysisStatus'),link=input.value.trim(),material=$('#affiliateMaterialFile').files?.[0];
        if(!link)return;if(!material){feedback.textContent="Unggah foto produk terlebih dahulu.";feedback.classList.add("error");return;}
        button.disabled=true;button.textContent='◌ Mengimpor produk...';feedback.textContent='Membaca halaman produk, foto, deskripsi, dan kategori marketplace...';feedback.classList.remove('error','success');
        try{
          const result=await api('product/analyze',{method:'POST',body:JSON.stringify({url:link})});
          const form=new FormData();form.append('file',material,material.name);
          const media=await api('drive/upload',{method:'POST',body:form});
          await api('product/image',{method:'POST',body:JSON.stringify({id:result.item.id,imageUrl:media.item.imageUrl})});
          result.item.image_url=media.item.imageUrl;
          const mediaMessage=' Foto utama Anda berhasil disimpan ke Google Drive VANNDIK.';
          $('#affiliateMaterialFile').value='';
          const aiMessage=' Draft tersimpan. Nama dan deskripsi menunggu riset serta verifikasi AI; produk belum dapat dipublikasikan.';
          input.value='';if(retryingAttemptId){const oldAttemptId=retryingAttemptId;retryingAttemptId='';try{await api('product/attempts/'+encodeURIComponent(oldAttemptId),{method:'DELETE',body:'{}'});}catch{}failedAttempts=failedAttempts.filter(x=>String(x.id)!==oldAttemptId);}feedback.textContent='Link dan foto berhasil disimpan: '+(result.item.title||'Produk baru')+'.'+mediaMessage+aiMessage;feedback.classList.add('success');
          notify('Foto dan link produk tersimpan sebagai draft untuk pemeriksaan AI.');await renderAffiliateProducts($('#productSearch')?.value||'');loadStats();
          requestAnimationFrame(()=>{const card=$('[data-product-id="'+result.item.id+'"]');if(card)card.scrollIntoView({behavior:'smooth',block:'center'});});
        }catch(error){
          retryingAttemptId='';
          feedback.textContent='Gagal diverifikasi: '+(error.message||'Pemeriksaan sumber belum berhasil.')+'. Catatan pemeriksaan disimpan di bagian hasil pemeriksaan dan produk tidak dimasukkan ke antrean publikasi.';feedback.classList.add('error');notify(error.message||'Verifikasi produk gagal.',true);
          try{const attempts=await api('product/attempts');failedAttempts=attempts.items||[];}catch{}draw();
        }finally{button.disabled=false;button.textContent='✧ Impor Produk Otomatis';}
      });
      $('#productSearch').addEventListener('input',draw);
      $$('.affiliate-tab').forEach(tab=>tab.addEventListener('click',()=>{activeStatus=tab.dataset.productFilter;$$('.affiliate-tab').forEach(x=>x.classList.toggle('active',x===tab));draw();}));
      try{const [data,attempts]=await Promise.all([api('content?type=product'),api('product/attempts')]);all=data.items||[];failedAttempts=attempts.items||[];draw();}
      catch(e){$('#affiliateRows').innerHTML='<div class="affiliate-empty"><b>Produk gagal dimuat</b><p>'+escapeHTML(e.message)+'</p><button class="action-btn secondary" id="affiliateRetry">Coba lagi</button></div>';$('#affiliateRetry').addEventListener('click',()=>renderAffiliateProducts(query));}
    }


    async function openDigitalImport(type) {
      const isGame=type==='game',name=isGame?'Game':'Aplikasi';
      modalRoot.innerHTML='<div class="modal-backdrop"><section class="digital-modal '+(isGame?'game-workspace':'app-workspace')+'" style="max-width:680px"><div class="modal-head"><div><small class="composer-kicker">VANNDIK AI RESEARCH</small><h3>Impor '+name+' Otomatis</h3></div><button class="close-btn" id="digitalAiClose" aria-label="Tutup">×</button></div><div class="digital-form" style="display:block"><section class="digital-form-panel"><label class="field">Tempel link GitHub Repository<input id="digitalAiRepoUrl" type="url" required placeholder="https://github.com/owner/repository"><small class="digital-help">AI membaca README, kode, struktur folder, package, konfigurasi, dan aset repository publik. Anda tidak perlu mengisi nama atau deskripsi.</small></label><button type="button" class="action-btn" id="digitalAiRun">✧ Analisis, SEO & Monetisasi</button><div class="digital-repo-result" id="digitalAiStatus" role="status">Siap menganalisis repository. Semua hasil akan disimpan sebagai Draft.</div></section></div></section></div>';
      const close=()=>{modalRoot.innerHTML='';};
      $('#digitalAiClose',modalRoot).addEventListener('click',close);
      const input=$('#digitalAiRepoUrl',modalRoot),button=$('#digitalAiRun',modalRoot),status=$('#digitalAiStatus',modalRoot);
      const run=async()=>{
        const repository=input.value.trim();
        if(!repository){status.textContent='Tempel link GitHub Repository terlebih dahulu.';input.focus();return;}
        button.disabled=true;button.textContent='AI sedang meneliti repository…';status.classList.remove('error');status.innerHTML='Membaca struktur proyek dan file penting…<br>Meneliti produk, SEO, monetisasi, dan konfigurasi deployment. Proses dapat memerlukan waktu.';
        try{
          const result=await api('digital-repo/analyze',{method:'POST',body:JSON.stringify({type,github_repo_url:repository})});
          const report=result.report||{},list=(items)=>Array.isArray(items)&&items.length?'<ul>'+items.map(x=>'<li>'+escapeHTML(typeof x==='string'?x:(x.path?x.path+': ':'')+(x.fact||x.description||x.rationale||x.channel||JSON.stringify(x)))+'</li>').join('')+'</ul>':'<p>Belum ada rekomendasi tambahan.</p>';
          const money=Array.isArray(report.monetization)?report.monetization.map(x=>'<li><b>'+escapeHTML(x.channel||'Peluang monetisasi')+'</b> — '+escapeHTML(x.rationale||'')+'<br><small>Prasyarat: '+escapeHTML(x.prerequisites||'Perlu diverifikasi')+'</small></li>').join(''):'';
          await renderDigitalCatalog(type);loadStats();
          status.innerHTML='<b>✓ Analisis selesai — Draft berhasil dibuat</b><h4>'+escapeHTML(result.title||'Produk baru')+'</h4><p>SEO score awal: <b>'+escapeHTML(String(result.seo_score||0))+'/100</b> · Kategori: '+escapeHTML(result.category||'—')+'</p><p><b>SEO title:</b> '+escapeHTML(result.seo_title||'—')+'<br><b>Meta description:</b> '+escapeHTML(result.seo_description||'—')+'</p><p><b>Framework:</b> '+escapeHTML(report.framework||'—')+' · <b>Platform:</b> '+escapeHTML(report.platform||'—')+'</p><b>Fitur yang terdeteksi</b>'+list(report.features)+'<b>Peluang monetisasi yang perlu diverifikasi</b><ul>'+money+'</ul><b>Peluang SEO</b>'+list(report.seo_opportunities)+(result.deployment_url?'<p><b>Cloudflare Pages:</b> <a href="'+escapeHTML(result.deployment_url)+'" target="_blank" rel="noopener noreferrer">'+escapeHTML(result.deployment_url)+'</a></p>':'<p><b>Deployment:</b> '+escapeHTML(result.cloudflare_warning||'Perlu konfigurasi deployment.')+'</p>')+'<p><b>Catatan:</b> '+escapeHTML(report.market_validation||'Data pasar eksternal belum diverifikasi.')+'</p><button type="button" class="action-btn" id="digitalAiDone">Selesai — lihat Draft</button>';
          $('#digitalAiDone',modalRoot).addEventListener('click',close);
          notify(name+' berhasil dianalisis dan disimpan sebagai Draft.');
        }catch(error){status.textContent='Analisis belum berhasil: '+(error.message||'Coba lagi nanti.');status.classList.add('error');}
        finally{button.disabled=false;button.textContent='✧ Analisis, SEO & Monetisasi';}
      };
      button.addEventListener('click',run);
      input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();run();}});
    }

    function openDigitalEditor(type,item={},initialMode='') {
      const isGame=type==='game',name=isGame?'Game':'Aplikasi',editing=!!item.id;
      const inferred=item.source_mode||(item.affiliate_url?'affiliate':item.github_repo_url?'own':'external');
      const mode=initialMode||inferred;
      const val=key=>escapeHTML(item[key]||'');
      const imagePreview=item.image_url?'<img src="'+val('image_url')+'" alt="Preview cover">':'<span>Pratinjau gambar cover akan tampil di sini</span>';
      modalRoot.innerHTML='<div class="modal-backdrop"><section class="digital-modal '+(isGame?'game-workspace':'app-workspace')+'"><div class="modal-head"><div><small class="composer-kicker">'+(isGame?'GAME STUDIO':'APP STUDIO')+' · CATALOG SETUP</small><h3>'+(editing?'Edit ':'Tambah ')+name+'</h3></div><button class="close-btn" id="digitalClose" aria-label="Tutup">×</button></div><form class="digital-form" id="digitalForm"><div class="digital-form-main"><section class="digital-form-panel"><h4>INFORMASI PRODUK</h4><label class="field">Nama '+name+'<input name="title" required maxlength="180" value="'+val('title')+'" placeholder="Masukkan nama '+name.toLowerCase()+'"></label><label class="field">Slug URL<input name="slug" value="'+val('slug')+'" placeholder="dibuat-otomatis-dari-nama"></label><label class="field">Deskripsi singkat<textarea name="excerpt" maxlength="600" placeholder="Jelaskan fungsi, fitur, atau gameplay...">'+val('excerpt')+'</textarea></label><label class="field">Deskripsi lengkap<textarea name="body" placeholder="Informasi lengkap produk...">'+val('body')+'</textarea></label><label class="field">Kategori<input name="category" value="'+val('category')+'" placeholder="'+(isGame?'Puzzle, Adventure, Arcade':'Produktivitas, Desain, Utilitas')+'"></label><label class="field">Nama developer / penerbit<input name="developer_name" value="'+val('developer_name')+'" placeholder="Nama pembuat atau penerbit"></label></section><section class="digital-form-panel"><h4>SUMBER & MODEL PENAYANGAN</h4><label class="field">Jenis produk<select name="source_mode" id="digitalSourceMode"><option value="own">Produk VANNDIK · GitHub</option><option value="affiliate">Affiliate game / aplikasi</option><option value="external">Link eksternal tanpa affiliate</option></select></label><div class="digital-field-group" id="digitalOwnFields"><label class="field">GitHub Repository URL<input name="github_repo_url" type="url" value="'+val('github_repo_url')+'" placeholder="https://github.com/owner/repository"><small class="digital-help">Satu game/aplikasi = satu repository. Tekan verifikasi untuk memastikan repository publik dapat dibaca dan struktur folder game sesuai aturan level VANNDIK.</small></label><button type="button" class="tiny-btn" id="digitalVerifyRepo">Verifikasi Repository GitHub</button><div class="digital-repo-result" id="digitalRepoResult" role="status">Repository belum diverifikasi.</div><label class="field">Live Deployment URL<input name="deployment_url" type="url" value="'+val('deployment_url')+'" placeholder="https://nama-project.pages.dev"><small class="digital-help">Gunakan URL hasil deploy atau GitHub Releases untuk file APK/EXE. URL repository bukan alamat untuk memainkan atau mengunduh produk.</small></label><label class="field">Build command<input name="build_command" value="npm run build" placeholder="npm run build"><small class="digital-help">Untuk game HTML statis tanpa proses build, kosongkan perintah ini.</small></label><label class="field">Output directory<input name="output_directory" value="dist" placeholder="dist"><small class="digital-help">Folder hasil build, misalnya dist, build, atau . untuk file statis di root repository.</small></label><button type="button" class="tiny-btn" id="digitalConnectPages">Hubungkan & buat Cloudflare Pages</button><small class="digital-help">Koneksi otomatis memerlukan secret CLOUDFLARE_API_TOKEN (izin Pages Write) dan variable CLOUDFLARE_ACCOUNT_ID di Cloudflare Pages project VANNDIK. Repository juga harus dapat diakses integrasi GitHub Cloudflare.</small><div class="digital-repo-result" id="digitalPagesResult" role="status">Hubungkan repository ke Cloudflare agar setiap push ke production branch dapat memicu deployment otomatis.</div></div><div class="digital-field-group" id="digitalAffiliateFields"><label class="field">Affiliate Tracking URL<input name="affiliate_url" type="url" value="'+val('affiliate_url')+'" placeholder="https://affiliate-network.example/track/..."><small class="digital-help">Gunakan link resmi dari program affiliate. Link ini untuk atribusi komisi.</small></label><label class="field">Link tujuan asli<input name="affiliate_target_url" type="url" value="'+val('target_url')+'" placeholder="https://website-pemilik.com/game"><small class="digital-help">Alamat game atau halaman download yang dituju pengunjung.</small></label><label class="field">Model komisi<select name="commission_model"><option value="cpi">Per instalasi (CPI)</option><option value="cpa">Per tindakan (CPA)</option><option value="cps">Per penjualan (CPS)</option><option value="cpc">Per klik (CPC)</option><option value="engagement">Aktivitas bermain yang memenuhi syarat</option></select></label><label class="field">Status program / izin<select name="permission_status"><option value="affiliate_program">Terdaftar di program affiliate</option><option value="pending">Menunggu persetujuan</option><option value="approved">Izin penayangan disetujui</option></select></label><label class="field">URL ketentuan / izin (opsional)<input name="permission_url" type="url" value="'+val('permission_url')+'" placeholder="https://..."></label></div><div class="digital-field-group" id="digitalExternalFields"><label class="field">URL game / aplikasi<input name="external_target_url" type="url" value="'+val('target_url')+'" placeholder="https://..."></label><label class="field">Cara membuka<select name="display_mode"><option value="external">Buka website asli</option></select></label><label class="field">Status izin penayangan<select name="external_permission"><option value="not_required">Tidak memerlukan izin tambahan</option><option value="approved">Izin sudah disetujui</option><option value="pending">Menunggu konfirmasi</option></select></label></div></section><div class="digital-consent">Pastikan kamu memiliki hak penggunaan atau mengikuti program affiliate resmi. Game eksternal hanya boleh di-embed jika pemilik dan server mengizinkannya. Komisi belum terkonfirmasi sampai jaringan affiliate melaporkannya.</div></div><aside class="digital-form-side"><section class="digital-form-panel"><h4>GAMBAR & PUBLIKASI</h4><div class="cover-preview" id="digitalCoverPreview">'+imagePreview+'</div><label class="field">URL gambar cover<input name="image_url" type="url" value="'+val('image_url')+'" placeholder="https://..."></label><label class="field">Label tombol pengunjung<select name="cta_label"><option value="Mainkan">Mainkan</option><option value="Download">Download</option><option value="Install">Install</option><option value="Lihat detail">Lihat detail</option></select></label><label class="field">Urutan tampil<input name="sort_order" type="number" min="0" value="'+(item.sort_order||0)+'"></label><small class="digital-help">Konten baru otomatis disimpan sebagai Draft dan perlu disetujui sebelum tampil di website.</small></section><div class="digital-form-actions"><button type="button" id="digitalCancel">Batal</button><button type="submit" class="save">'+(editing?'Simpan perubahan':'Simpan sebagai Draft')+'</button></div></aside></form></section></div>';
      const form=$('#digitalForm',modalRoot),close=()=>modalRoot.innerHTML='';
      const modeSelect=$('#digitalSourceMode',form);
      modeSelect.value=mode;
      $('select[name=commission_model]',form).value=item.commission_model||'cpi';
      $('select[name=permission_status]',form).value=item.permission_status||'affiliate_program';
      $('select[name=display_mode]',form).value=item.display_mode||'external';
      $('select[name=external_permission]',form).value=item.permission_status||'not_required';
      $('select[name=cta_label]',form).value=item.cta_label||(isGame?'Mainkan':'Download');
      const toggleFields=()=>{const selected=modeSelect.value;$('#digitalOwnFields',form).hidden=selected!=='own';$('#digitalAffiliateFields',form).hidden=selected!=='affiliate';$('#digitalExternalFields',form).hidden=selected!=='external';};
      modeSelect.addEventListener('change',toggleFields);toggleFields();
      $('#digitalClose',modalRoot).addEventListener('click',close);$('#digitalCancel',modalRoot).addEventListener('click',close);
      const verifyButton=$('#digitalVerifyRepo',form);
      verifyButton.addEventListener('click',async()=>{
        const repository=String($('input[name=github_repo_url]',form).value||'').trim(),resultBox=$('#digitalRepoResult',form);
        if(!repository){resultBox.textContent='Masukkan URL repository terlebih dahulu.';return;}
        verifyButton.disabled=true;verifyButton.textContent='Memeriksa GitHub…';resultBox.classList.remove('error');resultBox.textContent='Memeriksa repository publik dan struktur folder…';
        try{
          const result=await api('digital-repo/verify',{method:'POST',body:JSON.stringify({type,github_repo_url:repository,content_id:item.id||''})});
          const data=result.repository||{};
          resultBox.innerHTML='<b>✓ Repository terverifikasi</b><br>'+escapeHTML(data.repository||repository)+'<br>Default branch: '+escapeHTML(data.default_branch||'—')+(type==='game'?'<br>Folder level: '+escapeHTML((data.levels||[]).join(', ')):'')+'<br>Update terakhir: '+escapeHTML(data.pushed_at?new Date(data.pushed_at).toLocaleString('id-ID'):'—');
        }catch(error){resultBox.textContent=error.message;resultBox.classList.add('error');}
        finally{verifyButton.disabled=false;verifyButton.textContent='Verifikasi Repository GitHub';}
      });
      const connectButton=$('#digitalConnectPages',form);
      connectButton.addEventListener('click',async()=>{
        const repository=String($('input[name=github_repo_url]',form).value||'').trim(),resultBox=$('#digitalPagesResult',form);
        if(!repository){resultBox.textContent='Masukkan URL repository GitHub terlebih dahulu.';return;}
        connectButton.disabled=true;connectButton.textContent='Menghubungkan Cloudflare…';resultBox.classList.remove('error');resultBox.textContent='Memverifikasi repository dan membuat Pages project…';
        try{
          const result=await api('digital-repo/connect-pages',{method:'POST',body:JSON.stringify({type,slug:String($('input[name=slug]',form).value||''),github_repo_url:repository,content_id:item.id||'',build_command:String($('input[name=build_command]',form).value||''),output_directory:String($('input[name=output_directory]',form).value||'dist')})});
          $('input[name=deployment_url]',form).value=result.deployment_url||'';
          resultBox.innerHTML='<b>✓ Cloudflare Pages terhubung</b><br>'+escapeHTML(result.project_name||'')+'<br><a href="'+escapeHTML(result.deployment_url||'')+'" target="_blank" rel="noopener noreferrer">'+escapeHTML(result.deployment_url||'')+'</a><br>Branch: '+escapeHTML(result.production_branch||'')+' · Auto deploy aktif setelah push ke branch production.';
        }catch(error){resultBox.textContent=error.message;resultBox.classList.add('error');}
        finally{connectButton.disabled=false;connectButton.textContent='Hubungkan & buat Cloudflare Pages';}
      });
      const titleInput=$('input[name=title]',form),slugInput=$('input[name=slug]',form);
      titleInput.addEventListener('input',()=>{if(!editing)slugInput.value=titleInput.value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');});
      form.addEventListener('submit',async event=>{
        event.preventDefault();
        const fd=new FormData(form),selected=modeSelect.value;
        const payload={type,title:String(fd.get('title')||''),slug:String(fd.get('slug')||''),excerpt:String(fd.get('excerpt')||''),body:String(fd.get('body')||fd.get('excerpt')||''),category:String(fd.get('category')||''),developer_name:String(fd.get('developer_name')||''),image_url:String(fd.get('image_url')||''),status:item.status||'draft',sort_order:Number(fd.get('sort_order')||0),featured:!!item.featured,source_mode:selected,github_repo_url:'',deployment_url:'',affiliate_url:'',target_url:'',commission_model:'none',permission_status:'not_required',permission_url:'',display_mode:'external',cta_label:String(fd.get('cta_label')||'Mainkan')};
        if(selected==='own'){payload.github_repo_url=String(fd.get('github_repo_url')||'').trim();payload.deployment_url=String(fd.get('deployment_url')||'').trim();payload.target_url=payload.deployment_url;payload.permission_status='owned';}
        if(selected==='affiliate'){payload.affiliate_url=String(fd.get('affiliate_url')||'').trim();payload.target_url=String(fd.get('affiliate_target_url')||'').trim();payload.commission_model=String(fd.get('commission_model')||'cpi');payload.permission_status=String(fd.get('permission_status')||'affiliate_program');payload.permission_url=String(fd.get('permission_url')||'').trim();payload.cta_label=String(fd.get('cta_label')||'Download');}
        if(selected==='external'){payload.target_url=String(fd.get('external_target_url')||'').trim();payload.display_mode=String(fd.get('display_mode')||'external');payload.permission_status=String(fd.get('external_permission')||'not_required');}
        const button=$('button[type=submit]',form);button.disabled=true;button.textContent='Menyimpan…';
        try{await api(editing?'content/'+item.id:'content',{method:editing?'PUT':'POST',body:JSON.stringify(payload)});close();notify(name+' berhasil disimpan sebagai Draft.');await renderDigitalCatalog(type);loadStats();}
        catch(error){notify(error.message,true);button.disabled=false;button.textContent=editing?'Simpan perubahan':'Simpan sebagai Draft';}
      });
    }

    function openEditor(type,item={}) {
      if(type==='game'||type==='app') return openDigitalEditor(type,item);
      const editing=!!item.id;
      const editorial=type==='article'||type==='news';
      const title=escapeHTML(item.title||''),slug=escapeHTML(item.slug||''),category=escapeHTML(item.category||''),tags=escapeHTML((()=>{try{return (Array.isArray(item.tags)?item.tags:JSON.parse(item.tags||'[]')).join(', ')}catch{return ''}})()),excerpt=escapeHTML(item.excerpt||''),body=escapeHTML(item.body||''),image=escapeHTML(item.image_url||'');
      const imagePreview=image?'<img src="'+image+'" alt="Preview cover" />':'<span>Pratinjau gambar cover akan tampil di sini</span>';
      modalRoot.innerHTML='<div class="modal-backdrop"><section class="modal cms-composer '+(editorial?'editorial-modal':'catalog-modal')+'"><div class="modal-head"><div><small class="composer-kicker">'+(editorial?'BLOGGER-STYLE EDITOR':'CONTENT EDITOR')+'</small><h3>'+(editing?'Edit ':'Buat ')+typeNames[type]+'</h3></div><button class="close-btn" id="closeModal" aria-label="Tutup">×</button></div><form class="modal-form composer-form" id="contentForm"><div class="composer-main"><label class="field title-field">Judul<input name="title" required maxlength="180" value="'+title+'" placeholder="Masukkan judul konten..." /></label><label class="field">Slug URL<input name="slug" value="'+slug+'" placeholder="dibuat-otomatis-dari-judul" /></label><label class="field">Ringkasan<textarea name="excerpt" maxlength="600" placeholder="Tulis ringkasan singkat...">'+excerpt+'</textarea></label><div class="body-editor-wrap"><div class="body-editor-head"><b>'+(editorial?'Isi postingan':'Deskripsi konten')+'</b><span>EDITOR</span></div><div class="format-toolbar rich-toolbar" role="toolbar" aria-label="Pemformatan tulisan"><div class="toolbar-row"><button type="button" data-format="bold" title="Tebal"><b>B</b></button><button type="button" data-format="italic" title="Miring"><i>I</i></button><button type="button" data-format="underline" title="Garis bawah"><u>U</u></button><button type="button" data-format="strikeThrough" title="Coret"><s>S</s></button><button type="button" data-format="subscript" title="Subscript">X₂</button><button type="button" data-format="superscript" title="Superscript">X²</button><span class="toolbar-separator"></span><select data-editor-block title="Gaya paragraf"><option value="p">Paragraf</option><option value="h1">Judul 1</option><option value="h2">Judul 2</option><option value="h3">Judul 3</option><option value="h4">Judul 4</option><option value="h5">Judul 5</option><option value="h6">Judul 6</option><option value="pre">Kode / Monospace</option><option value="blockquote">Kutipan</option></select><select data-editor-font title="Jenis font"><option value="Arial">Arial</option><option value="Arial Black">Arial Black</option><option value="Arial Narrow">Arial Narrow</option><option value="Calibri">Calibri</option><option value="Cambria">Cambria</option><option value="Comic Sans MS">Comic Sans MS</option><option value="Courier New">Courier New</option><option value="DM Sans">DM Sans</option><option value="Georgia">Georgia</option><option value="Helvetica">Helvetica</option><option value="Impact">Impact</option><option value="Manrope">Manrope</option><option value="Merriweather">Merriweather</option><option value="Montserrat">Montserrat</option><option value="Nunito">Nunito</option><option value="Open Sans">Open Sans</option><option value="Palatino Linotype">Palatino Linotype</option><option value="Roboto">Roboto</option><option value="Tahoma">Tahoma</option><option value="Times New Roman">Times New Roman</option><option value="Trebuchet MS">Trebuchet MS</option><option value="Verdana">Verdana</option></select><select data-editor-size title="Ukuran font"><option value="10" >10 px</option><option value="11" >11 px</option><option value="12" >12 px</option><option value="13" >13 px</option><option value="14" >14 px</option><option value="15" >15 px</option><option value="16" selected>16 px</option><option value="18" >18 px</option><option value="20" >20 px</option><option value="22" >22 px</option><option value="24" >24 px</option><option value="28" >28 px</option><option value="32" >32 px</option><option value="36" >36 px</option><option value="40" >40 px</option><option value="48" >48 px</option><option value="56" >56 px</option><option value="64" >64 px</option></select><span class="toolbar-separator"></span><button type="button" data-format="justifyLeft" title="Rata kiri">≡</button><button type="button" data-format="justifyCenter" title="Rata tengah">☰</button><button type="button" data-format="justifyRight" title="Rata kanan">≣</button><button type="button" data-format="justifyFull" title="Rata kiri-kanan">▤</button><button type="button" data-format="insertUnorderedList" title="Bullet">•</button><button type="button" data-format="insertOrderedList" title="Nomor">1.</button><button type="button" data-format="outdent" title="Kurangi indent">⇤</button><button type="button" data-format="indent" title="Tambah indent">⇥</button><button type="button" data-format="undo" title="Undo">↶</button><button type="button" data-format="redo" title="Redo">↷</button><button type="button" data-format="removeFormat" title="Hapus format">Tx</button></div><div class="toolbar-row toolbar-extra"><label title="Warna teks">A <input type="color" data-editor-color value="#243b59"></label><label title="Sorot teks">▰ <input type="color" data-editor-highlight value="#fff2a8"></label><button type="button" data-format="createLink" title="Tambah tautan">↗ Link</button><button type="button" data-format="insertHorizontalRule" title="Garis pemisah">― Garis</button><button type="button" data-format="insertImage" title="Sisipkan gambar">▧ Gambar</button><button type="button" data-format="unlink" title="Hapus tautan">Hapus link</button><button type="button" data-format="insertTable" title="Sisipkan tabel">▦ Tabel</button><button type="button" data-format="insertSpecial" title="Karakter khusus">Ω Simbol</button><label title="Jarak baris">Spasi <select data-editor-lineheight><option value="1.2">1.2</option><option value="1.5" selected>1.5</option><option value="1.75">1.75</option><option value="2">2.0</option></select></label><label title="Jarak antar paragraf">Paragraf <select data-editor-paragraphspace><option value="0.5em">Rapat</option><option value="1em" selected>Normal</option><option value="1.5em">Lebar</option><option value="2em">Ekstra</option></select></label><span>Pilih teks lalu gunakan alat format</span></div></div><div class="body-editor rich-body-editor" id="bodyEditor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Isi postingan" data-placeholder="Mulai menulis konten di sini...">'+body+'</div></div><div class="composer-actions">'+(editorial?'<button class="action-btn secondary" type="button" id="previewContent">Pratinjau</button>':'')+(editing&&item.status==='draft'?'<button class="action-btn secondary" type="button" id="aiEnhance">✧ Optimalkan dengan AI</button>':'')+'<button class="action-btn secondary" type="button" id="cancelModal">Batal</button><button class="action-btn" type="submit">'+(editing?'Simpan perubahan':'Simpan draft')+'</button></div></div><aside class="composer-side"><section class="composer-card"><h4>Publikasi</h4><label class="field">Status<select name="status"><option value="draft">Draft</option>'+(item.status==='published'?'<option value="published">Published</option>':'')+(item.status==='scheduled'?'<option value="scheduled">Terjadwal</option>':'')+'<option value="archived">Arsip</option></select></label><label class="field">Tanggal publikasi<input name="published_at" type="datetime-local" value="'+(item.published_at?String(item.published_at).replace(' ','T').slice(0,16):'')+'" /></label><label class="field">Kategori / Label<input name="category" value="'+category+'" placeholder="Contoh: Teknologi" /></label>'+(editorial?'<label class="field">Tag / Kata kunci<input name="tags" value="'+tags+'" placeholder="Contoh: sepak bola, Kevin Diks, Asian football" /><small class="field-help">Otomatis dibuat dari judul, kategori, ringkasan, dan isi. Tambahkan atau hapus tag manual sesuai kebutuhan. Maksimal 20 tag.</small></label>':'')+'<label class="field">Urutan tampil<input name="sort_order" type="number" min="0" value="'+(item.sort_order||0)+'" /></label><label class="check-field"><input name="featured" type="checkbox" '+(item.featured?'checked':'')+' /> Tampilkan sebagai unggulan</label></section><section class="composer-card seo-card '+(editorial?'':'is-hidden')+'"><h4>SEO & mesin pencari</h4><label class="field">SEO Title<input name="seo_title" maxlength="70" value="'+escapeHTML(item.seo_title||item.title||'')+'" placeholder="Judul untuk Google (maks. 70 karakter)" /><small class="field-help">Target ideal sekitar 30–60 karakter.</small></label><label class="field">Meta Description<textarea name="seo_description" maxlength="160" placeholder="Ringkasan untuk hasil pencarian (maks. 160 karakter)">'+escapeHTML(item.seo_description||item.excerpt||'')+'</textarea><small class="field-help">Target ideal 70–160 karakter.</small></label><label class="field">Focus keyword & kata kunci terkait<input name="seo_keywords" maxlength="500" value="'+escapeHTML(item.seo_keywords||'')+'" placeholder="Kevin Diks Asian Golden Player 2026, Asian football" /></label><label class="field">Canonical URL<input name="canonical_url" type="url" value="'+escapeHTML(item.canonical_url||'')+'" placeholder="Otomatis dibuat dari URL konten saat disimpan" /></label></section><section class="composer-card cover-card"><h4>Gambar cover</h4><div class="cover-preview" id="coverPreview">'+imagePreview+'</div><label class="upload-drop" for="coverFile"><span>＋</span><b>Pilih gambar dari perangkat</b><small>Otomatis diupload · JPG, PNG, WEBP, GIF · Maks. 8 MB</small><input id="coverFile" name="cover_file" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" /></label><div class="cover-upload-actions"><button class="action-btn secondary upload-cover-btn" type="button" id="uploadCover">Upload ulang dari perangkat</button><button class="action-btn secondary" type="button" id="chooseGalleryImage">Pilih dari Galeri</button></div><small class="upload-feedback" id="coverFeedback">Upload gambar baru atau pilih gambar yang sudah ada di Media Library.</small><label class="field">URL gambar<input name="image_url" id="coverUrl" type="url" value="'+image+'" placeholder="URL akan terisi setelah upload" /></label>'+(editorial?'<label class="field">Kredit / pemilik gambar<input name="image_credit" maxlength="300" value="'+escapeHTML(item.image_credit||'')+'" placeholder="Contoh: Karya sendiri — VANNDIK atau Nama fotografer" /><small class="field-help">Untuk karya sendiri, tulis “Karya sendiri — VANNDIK”. Untuk gambar pihak ketiga, tulis nama kreator/pemilik sesuai lisensinya.</small></label><label class="field">URL lisensi / sumber gambar<input name="image_license_url" type="url" value="'+escapeHTML(item.image_license_url||'')+'" placeholder="https://... (wajib bila lisensi menyediakan halaman sumber)" /></label><label class="check-field"><input name="image_rights_confirmed" type="checkbox" value="1" '+(Number(item.image_rights_confirmed)===1?'checked':'')+' /> Saya memiliki hak, lisensi, atau izin penggunaan gambar ini.</label><label class="check-field"><input name="policy_review_confirmed" type="checkbox" value="1" '+(Number(item.policy_review_confirmed)===1?'checked':'')+' /> Redaksi sudah meninjau kebijakan konten, akurasi, orisinalitas, sumber, dan hak cipta.</label><small class="field-help">Publikasi dan pemuatan iklan ditahan sampai kedua pemeriksaan ini selesai.</small>':'')+'</section><section class="composer-card '+(type==='product'?'':'is-hidden')+' product-fields"><h4>Affiliate</h4><label class="field">Harga / label harga<input name="price" value="'+escapeHTML(item.price||'')+'" placeholder="Contoh: Rp 99.000" /></label><label class="field">Link affiliate<input name="affiliate_url" type="url" value="'+escapeHTML(item.affiliate_url||'')+'" placeholder="https://..." /></label></section><section class="composer-card '+(['game','app'].includes(type)?'':'is-hidden')+' target-fields"><h4>Link tujuan</h4><label class="field">URL demo / download<input name="target_url" type="url" value="'+escapeHTML(item.target_url||'')+'" placeholder="https://..." /></label></section></aside></form></section></div>';
      const modal=$('.modal-backdrop',modalRoot),form=$('#contentForm',modalRoot);
      $('select[name=status]',form).value=item.status||'draft';
      const titleInput=$('input[name=title]',form),slugInput=$('input[name=slug]',form);
      titleInput.addEventListener('input',()=>{if(!editing)slugInput.value=titleInput.value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');});
      const close=()=>modalRoot.innerHTML='';
      const previewButton=$('#previewContent',form);
      if(previewButton)previewButton.addEventListener('click',()=>{
        const values=new FormData(form),preview=document.createElement('div');preview.className='modal-backdrop';
        preview.innerHTML='<section class="modal" style="max-width:860px;max-height:88vh;overflow:auto"><div class="modal-head"><div><small class="composer-kicker">VANNDIK NEWS · PREVIEW</small><h3>Pratinjau berita</h3></div><button class="close-btn" type="button" aria-label="Tutup pratinjau">×</button></div><article style="padding:24px;display:grid;gap:16px"><div class="eyebrow" data-preview-category></div><h1 data-preview-title style="font:800 clamp(24px,4vw,38px)/1.2 Manrope;margin:0"></h1><p data-preview-excerpt style="color:var(--muted);font-size:14px;line-height:1.7;margin:0"></p><img data-preview-image alt="" style="width:100%;max-height:360px;object-fit:cover;border-radius:8px" hidden><div data-preview-body style="white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.85;color:#dce5f4"></div><small data-preview-tags style="color:var(--muted)"></small></article></section>';
        const set=(selector,value)=>{preview.querySelector(selector).textContent=String(value||'').trim()};
        set('[data-preview-category]',values.get('category')||'VANNDIK NEWS');set('[data-preview-title]',values.get('title'));set('[data-preview-excerpt]',values.get('excerpt'));preview.querySelector('[data-preview-body]').innerHTML=bodyEditor.innerHTML;
                set('[data-preview-tags]',String(values.get('tags')||'').split(',').map(x=>x.trim()).filter(Boolean).map(x=>'#'+x.replace(/\s+/g,'')).join('  '));
        const previewImage=preview.querySelector('[data-preview-image]'),imageValue=String(values.get('image_url')||'').trim();if(imageValue.startsWith('https://')||imageValue.startsWith('http://')){previewImage.src=imageValue;previewImage.alt=String(values.get('title')||'Cover berita');previewImage.hidden=false;}
        
        preview.querySelector('.close-btn').addEventListener('click',()=>preview.remove());preview.addEventListener('click',event=>{if(event.target===preview)preview.remove()});modalRoot.append(preview);
      });
      $('#closeModal',modalRoot).addEventListener('click',close);$('#cancelModal',modalRoot).addEventListener('click',close);
      const aiEnhanceButton=$('#aiEnhance',form);
      if(aiEnhanceButton)aiEnhanceButton.addEventListener('click',async()=>{
        if((item.status||'draft')!=='draft'){notify('AI hanya dapat menyempurnakan draft.',true);return;}
        if(!confirm('AI akan menyunting ejaan sesuai EYD V/PUEBI, pilihan kata, kapitalisasi, tanda baca, kalimat, paragraf, heading, keterbacaan, judul, ringkasan, dan SEO berdasarkan materi yang Anda masukkan. Fakta, angka, nama, kutipan, dan tautan harus dipertahankan. Hasil tetap Draft dan tidak dipublikasikan. Lanjutkan?'))return;
        aiEnhanceButton.disabled=true;aiEnhanceButton.textContent='AI sedang menyempurnakan…';
        try{
          const draftInput={
            title:$('input[name=title]',form).value,
            excerpt:$('textarea[name=excerpt]',form).value,
            body:$('#bodyEditor',form).innerHTML,
            category:$('input[name=category]',form).value,
            tags:$('input[name=tags]',form)?.value||''
          };
          const result=await api('content/'+item.id+'/enhance',{method:'POST',body:JSON.stringify(draftInput)});
          const updated=result.item||{};
          $('input[name=title]',form).value=updated.title||$('input[name=title]',form).value;
          $('input[name=slug]',form).value=updated.slug||$('input[name=slug]',form).value;
          $('textarea[name=excerpt]',form).value=updated.excerpt||'';
          $('#bodyEditor',form).innerHTML=updated.body||'';
          $('input[name=category]',form).value=updated.category||'';
          $('select[name=status]',form).value='draft';
          Object.assign(item,updated);
          notify('AI selesai menyempurnakan draft. Provider: '+(result.provider||'AI')+'. Periksa kembali sebelum menyetujui.');
        }catch(error){notify(error.message,true);}
        finally{aiEnhanceButton.disabled=false;aiEnhanceButton.textContent='✧ Optimalkan dengan AI';}
      });
      const bodyEditor=$('#bodyEditor',form);
      let savedEditorRange=null;
      const rememberEditorSelection=()=>{const selection=window.getSelection();if(selection?.rangeCount&&bodyEditor.contains(selection.anchorNode))savedEditorRange=selection.getRangeAt(0).cloneRange();};
      const restoreEditorSelection=()=>{bodyEditor.focus();if(savedEditorRange){const selection=window.getSelection();selection.removeAllRanges();selection.addRange(savedEditorRange);}};
      document.addEventListener('selectionchange',rememberEditorSelection);
      $$('[data-format]',form).forEach(button=>button.addEventListener('mousedown',event=>event.preventDefault()));
      const runFormat=command=>{restoreEditorSelection();if(command==='createLink'){const url=prompt('Masukkan URL tautan (https://...)');if(url&&/^https?:\/\//i.test(url))document.execCommand('createLink',false,url);else if(url)notify('URL harus diawali http:// atau https://',true);return;}if(command==='insertImage'){const url=prompt('Masukkan URL gambar');if(url&&/^https?:\/\//i.test(url))document.execCommand('insertImage',false,url);else if(url)notify('URL gambar tidak valid.',true);return;}if(command==='insertTable'){const rows=Math.min(12,Math.max(1,Number(prompt('Jumlah baris tabel (1–12)','3'))||0));const cols=Math.min(8,Math.max(1,Number(prompt('Jumlah kolom tabel (1–8)','3'))||0));if(!rows||!cols)return;let html='<table><tbody>';for(let r=0;r<rows;r++){html+='<tr>';for(let c=0;c<cols;c++)html+=r===0?'<th>Judul</th>':'<td>Isi</td>';html+='</tr>';}html+='</tbody></table><p><br></p>';document.execCommand('insertHTML',false,html);return;}if(command==='insertSpecial'){const symbol=prompt('Masukkan atau pilih simbol: © ® ™ € £ ¥ • … — “ ” ✓ ★ →','©');if(symbol)document.execCommand('insertText',false,symbol);return;}document.execCommand(command,false,null);};
      $$('[data-format]',form).forEach(button=>button.addEventListener('click',()=>runFormat(button.dataset.format)));
      $('[data-editor-block]',form).addEventListener('change',event=>{restoreEditorSelection();document.execCommand('formatBlock',false,event.target.value);});
      $('[data-editor-font]',form).addEventListener('change',event=>{restoreEditorSelection();document.execCommand('fontName',false,event.target.value);});
      $('[data-editor-size]',form).addEventListener('change',event=>{restoreEditorSelection();const px=Number(event.target.value);document.execCommand('fontSize',false,'7');bodyEditor.querySelectorAll('font[size="7"]').forEach(node=>{node.removeAttribute('size');node.style.fontSize=px+'px';});});
      $('[data-editor-lineheight]',form).addEventListener('change',event=>{const selection=window.getSelection();const node=selection?.anchorNode?.nodeType===1?selection.anchorNode:selection?.anchorNode?.parentElement;const block=node?.closest('p,h1,h2,h3,h4,h5,h6,blockquote,li,pre');if(block&&bodyEditor.contains(block))block.style.lineHeight=event.target.value;else bodyEditor.style.lineHeight=event.target.value;});
      $('[data-editor-paragraphspace]',form).addEventListener('change',event=>{const selection=window.getSelection();const node=selection?.anchorNode?.nodeType===1?selection.anchorNode:selection?.anchorNode?.parentElement;const block=node?.closest('p,h1,h2,h3,h4,h5,h6,blockquote,li');if(block&&bodyEditor.contains(block))block.style.marginBottom=event.target.value;else bodyEditor.querySelectorAll('p').forEach(p=>p.style.marginBottom=event.target.value);});
      $('[data-editor-color]',form).addEventListener('input',event=>{restoreEditorSelection();document.execCommand('foreColor',false,event.target.value);});
      $('[data-editor-highlight]',form).addEventListener('input',event=>{restoreEditorSelection();document.execCommand('hiliteColor',false,event.target.value);});
      const coverFile=$('#coverFile',form),coverUrl=$('#coverUrl',form),coverPreview=$('#coverPreview',form),coverFeedback=$('#coverFeedback',form);
      let coverUploadInProgress=false,coverLocalPreviewUrl='';
      async function uploadCoverFile(){
        const file=coverFile.files?.[0];
        if(!file){notify('Pilih gambar cover terlebih dahulu.',true);return;}
        if(coverUploadInProgress)return;
        if(file.size<1||file.size>8*1024*1024){coverFeedback.textContent='Ukuran gambar harus lebih dari 0 dan maksimal 8 MB.';notify(coverFeedback.textContent,true);coverFile.value='';return;}
        const button=$('#uploadCover',form);coverUploadInProgress=true;button.disabled=true;coverFeedback.textContent='Mengupload '+file.name+' ke Google Drive VANNDIK...';
        const payload=new FormData();payload.append('file',file,file.name);
        try{
          const uploaded=await api('drive/upload',{method:'POST',body:payload});
          const imageUrl=uploaded?.item?.imageUrl;
          if(!imageUrl||!/^https:\/\//i.test(imageUrl))throw new Error('Upload selesai tetapi server tidak mengembalikan URL gambar yang valid. Buka Media Library untuk memeriksa hasil upload.');
          coverUrl.value=imageUrl;coverUrl.dispatchEvent(new Event('input',{bubbles:true}));
          coverPreview.innerHTML='<img src="'+escapeHTML(imageUrl)+'" alt="Preview gambar cover" />';
          coverFeedback.textContent='✓ '+file.name+' berhasil disimpan. URL gambar sudah terisi otomatis.';
          coverFile.value='';
          if(coverLocalPreviewUrl){URL.revokeObjectURL(coverLocalPreviewUrl);coverLocalPreviewUrl='';}
          notify('Gambar berhasil diupload. URL cover terisi otomatis.');
        }catch(error){
          coverFeedback.textContent='Upload gagal: '+(error.message||'Periksa koneksi Google Drive di Media Library.');
          notify(error.message||'Upload gambar gagal.',true);
        }finally{coverUploadInProgress=false;button.disabled=false;}
      }
      coverFile.addEventListener('change',()=>{
        const file=coverFile.files?.[0];if(!file)return;
        if(file.size>8*1024*1024){coverFeedback.textContent='Ukuran gambar maksimal 8 MB.';coverFile.value='';notify(coverFeedback.textContent,true);return;}
        if(coverLocalPreviewUrl)URL.revokeObjectURL(coverLocalPreviewUrl);
        coverLocalPreviewUrl=URL.createObjectURL(file);
        coverPreview.innerHTML='<img src="'+coverLocalPreviewUrl+'" alt="Pratinjau gambar sebelum diupload" />';
        coverFeedback.textContent=file.name+' dipilih. Upload otomatis dimulai...';
        uploadCoverFile();
      });
      $('#uploadCover',form).addEventListener('click',uploadCoverFile);
      $('#chooseGalleryImage',form).addEventListener('click',async()=>{
        const picker=document.createElement('div');picker.className='modal-backdrop';picker.style.zIndex='70';
        picker.innerHTML='<section class="modal" style="max-width:900px;max-height:88vh"><div class="modal-head"><div><small class="composer-kicker">VANNDIK MEDIA LIBRARY</small><h3>Pilih gambar cover</h3></div><button class="close-btn" type="button" aria-label="Tutup galeri">×</button></div><div style="padding:18px"><p style="margin:0 0 14px;color:#91a3bc;font-size:11px">Pilih gambar yang sudah tersimpan di Google Drive. URL akan otomatis diisi ke kolom gambar cover.</p><div class="media-grid" data-gallery-picker-grid><div class="empty-state">Memuat galeri media...</div></div></div></section>';
        const closePicker=()=>picker.remove();
        picker.querySelector('.close-btn').addEventListener('click',closePicker);
        picker.addEventListener('click',event=>{if(event.target===picker)closePicker();});
        modalRoot.append(picker);
        const grid=picker.querySelector('[data-gallery-picker-grid]');
        try{
          const result=await api('drive/files'),items=Array.isArray(result.items)?result.items:[];
          grid.innerHTML=items.length?items.map(media=>'<button type="button" data-pick-gallery-image="'+escapeHTML(media.imageUrl||'')+'" data-gallery-name="'+escapeHTML(media.name||'Gambar')+'" style="display:block;min-width:0;padding:0;overflow:hidden;border:1px solid #30415a;border-radius:8px;background:#101827;color:#eaf2ff;text-align:left;cursor:pointer"><img src="'+escapeHTML(media.imageUrl||'')+'" alt="'+escapeHTML(media.name||'')+'" loading="lazy" style="display:block;width:100%;height:135px;object-fit:cover;background:#080e19"><span style="display:block;padding:9px;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+escapeHTML(media.name||'Gambar tanpa nama')+'</span></button>').join(''):'<div class="empty-state">Belum ada gambar di galeri. Upload gambar terlebih dahulu melalui Media Library.</div>';
          grid.querySelectorAll('[data-pick-gallery-image]').forEach(card=>card.addEventListener('click',()=>{
            const imageUrl=card.dataset.pickGalleryImage;
            if(!imageUrl||!/^https:\/\//i.test(imageUrl)){notify('URL gambar dari galeri tidak valid.',true);return;}
            coverUrl.value=imageUrl;
            coverPreview.innerHTML='<img src="'+escapeHTML(imageUrl)+'" alt="Preview gambar cover" />';
            coverFeedback.textContent='Menggunakan gambar dari Media Library: '+card.dataset.galleryName;
            coverFile.value='';
            closePicker();
            notify('Gambar galeri dipilih. URL cover otomatis terisi.');
          }));
        }catch(error){grid.innerHTML='<div class="media-warning">'+escapeHTML(error.message||'Galeri tidak dapat dimuat.')+'</div>';}
      });
      coverUrl.addEventListener('input',()=>{
        const imageUrl=coverUrl.value.trim();
        if(/^https?:\/\//i.test(imageUrl))coverPreview.innerHTML='<img src="'+escapeHTML(imageUrl)+'" alt="Preview gambar cover" />';
        else coverPreview.innerHTML='<span>Pratinjau gambar cover akan tampil di sini</span>';
      });
      form.addEventListener('submit',async event=>{
        event.preventDefault();const data=Object.fromEntries(new FormData(form));delete data.cover_file;data.body=bodyEditor.innerHTML;data.type=type;data.featured=$('input[name=featured]',form).checked;data.sort_order=Number(data.sort_order||0);if(type==='news'||type==='article')data.tags=String(data.tags||'').split(',').map(tag=>tag.trim()).filter(Boolean).slice(0,20);
        const submitButton=$('button[type=submit]',form);submitButton.disabled=true;submitButton.textContent='Menyimpan draft…';
        try{
          const saved=await api(editing?'content/'+item.id:'content',{method:editing?'PUT':'POST',body:JSON.stringify(data)});
          const contentId=editing?item.id:saved.id;
          const shouldEnhance=editorial&&data.status==='draft'&&(!editing||data.body!==item.body||data.title!==item.title||data.excerpt!==item.excerpt);
          let enhanced=false,enhanceError='';
          if(shouldEnhance){
            submitButton.textContent='Draft tersimpan · AI mengoptimalkan SEO…';
            try{await api('content/'+contentId+'/enhance',{method:'POST',body:'{}'});enhanced=true;}
            catch(error){enhanceError=error.message;}
          }
          close();
          notify(enhanced?'Draft disimpan dan berhasil dioptimalkan AI. Periksa kembali sebelum persetujuan.':enhanceError?'Draft tetap tersimpan. Optimasi AI belum berhasil: '+enhanceError:'Konten berhasil disimpan.');
          await renderContent(type);loadStats();
        }catch(error){notify(error.message,true);}
        finally{if(submitButton.isConnected){submitButton.disabled=false;submitButton.textContent=editing?'Simpan perubahan':'Simpan draft';}}
      });
    }

    function parseSetting(key,fallback={}) { try{return JSON.parse(settingsCache[key]||'');}catch{return fallback;} }
    async function loadSettings(){const data=await api('settings');settingsCache=data.settings||{};return settingsCache;}
    async function saveSettings(settings){await api('settings',{method:'PUT',body:JSON.stringify({settings})});Object.assign(settingsCache,Object.fromEntries(Object.entries(settings).map(([k,v])=>[k,typeof v==='string'?v:JSON.stringify(v)])));notify('Pengaturan berhasil disimpan.');}

    let aiRoomPollTimer=null;
    async function renderAiRoom(){
      if(aiRoomPollTimer)clearInterval(aiRoomPollTimer);
      const agents=[
        {id:'team',name:'Tim VANNDIK',role:'Chief of Staff · Koordinator semua divisi',icon:'✦'},
        {id:'sysadmin',name:'Arka',role:'System Administrator · Infrastruktur & keamanan',icon:'⌘'},
        {id:'researcher',name:'Ethan',role:'Research & Affiliate · Riset dan verifikasi',icon:'R'},
        {id:'writer',name:'Sophia',role:'Editorial & Content · Artikel dan berita',icon:'W'},
        {id:'seo',name:'Daniel',role:'SEO & Growth · Optimasi dan indexing',icon:'S'},
        {id:'analyst',name:'Isabella',role:'Data & Analytics · Statistik dan laporan',icon:'A'},
        {id:'editor',name:'Lucas',role:'Quality Assurance · Pemeriksaan hasil',icon:'Q'},
        {id:'media',name:'Maya',role:'Media & Asset Manager · Google Drive',icon:'M'},
        {id:'catalog',name:'Rafi',role:'Product & Catalog · Produk, game, aplikasi',icon:'P'},
        {id:'web',name:'Nadia',role:'Web Experience · Tema, halaman, bahasa',icon:'N'}
      ];
      const featureOwners=[
        ['System, Cloudflare, API & database','sysadmin','Arka'],
        ['Backup, keamanan & pemulihan','sysadmin','Arka'],
        ['Produk affiliate & antrean verifikasi','researcher','Ethan'],
        ['Katalog produk, game & aplikasi','catalog','Rafi'],
        ['Artikel, berita & copywriting','writer','Sophia'],
        ['SEO, sitemap & indexing','seo','Daniel'],
        ['Statistik & laporan performa','analyst','Isabella'],
        ['Media Library & Google Drive','media','Maya'],
        ['Tema, halaman, navigasi & bahasa','web','Nadia'],
        ['Quality check & persetujuan publikasi','editor','Lucas'],
        ['Koordinasi lintas divisi & perintah Direktur','team','Tim VANNDIK']
      ];
      let activeAgent='team',busy=false,aiRoutingState=null,chatMode='work';
      view.innerHTML='<div class="page-head"><div><div class="eyebrow">CMS WORKFLOW · PUBLISHING ASSISTANT</div><h1>VANNDIK AI Assistant</h1><p>Ruang diskusi dan bantuan umum VANNDIK melalui Ollama lokal. Tanyakan ide, pemrograman, analisis, strategi, atau tempel materi untuk dibahas.</p></div></div><div class="ai-office-ownership"><div class="ai-office-title"><div><b>STRUKTUR PUBLISHING ASSISTANT</b><small>Setiap modul memiliki pemilik pekerjaan yang jelas</small></div><span>10 KARYAWAN AI + KOORDINATOR</span></div><div class="ai-owner-grid" id="aiOwnerGrid"></div></div><section class="panel ai-trend-radar" style="margin:14px 0;padding:16px"><div class="ai-live-head"><div><b>RADAR TREN DIGITAL</b><small id="aiTrendRadarStatus">Memuat tren pencarian terbaru…</small></div><button type="button" id="aiTrendRefresh">↻ Perbarui tren</button></div><div id="aiTrendRadarRows" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:9px;margin-top:12px"><div class="empty-state">Mengambil feed Google Trends resmi…</div></div><p style="margin:10px 0 0;color:#8194ad;font-size:10px;line-height:1.6">Data tren menunjukkan minat pencarian, bukan bukti kebenaran berita. Perkiraan traffic ditampilkan sesuai bucket feed, bukan volume pasti. Periksa sumber berita sebelum membuat konten.</p></section><section class="panel ai-daily-target-panel" style="margin:14px 0;padding:16px"><div class="ai-live-head"><div><b>TARGET PRODUKSI OTOMATIS</b><small id="aiDailyTargetDate">Memuat jadwal harian…</small></div><span id="aiDailyTargetSummary">10 agen</span></div><div style="display:grid;grid-template-columns:minmax(180px,1fr) minmax(240px,2fr);gap:12px;align-items:end"><label class="field">Agen<select id="aiDailyTargetAgent" class="filter-select"></select></label><label class="field">Instruksi target harian<textarea id="aiDailyTargetTask" rows="3" maxlength="1500" style="width:100%;min-height:86px"></textarea></label></div><div style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:10px"><label style="display:flex;gap:8px;align-items:center;color:#9fb0c7;font-size:11px"><input id="aiDailyTargetEnabled" type="checkbox" checked /> Aktifkan target otomatis setiap hari</label><button type="button" class="action-btn" id="aiDailyTargetSave">Simpan target agen</button></div><p id="aiDailyTargetFeedback" style="margin:10px 0 0;color:#8fa1ba;font-size:10px">Scheduler cloud membuat hingga tiga alur produksi sepak bola (maksimal 2 berita + 1 artikel analisis) melalui Researcher → SEO/Media → Writer → Editor, ditambah target operasional tiap agen. Berita kedua hanya dibuat bila ada topik lain yang layak. Semua hasil tetap Draft dan menunggu persetujuan Direktur.</p></section><section class="ai-live-monitor"><div class="ai-live-head"><div><b>LIVE AGENT MONITOR</b><small id="aiLiveUpdated">Menunggu telemetri dari database cloud…</small></div><button type="button" id="aiLiveRefresh">↻ Perbarui</button></div><div class="ai-live-kpis" id="aiLiveKpis"><div class="ai-live-kpi"><b>—</b><small>Memuat status</small></div></div><div id="aiLiveCharts" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:12px;margin:14px 0"><div class="ai-live-log"><div class="ai-live-log-title">TREN PEKERJAAN · 14 HARI</div><div class="empty-state">Memuat analitik D1…</div></div><div class="ai-live-log"><div class="ai-live-log-title">RESPONS NYATA PER AGEN</div><div class="empty-state">Memuat analitik D1…</div></div></div><div class="ai-live-grid" id="aiLiveAgents"><div class="empty-state">Membaca status agen dari D1…</div></div><div class="ai-live-log"><div class="ai-live-log-title">LOG AKTIVITAS TERVERIFIKASI</div><div id="aiLiveActivity"><div class="empty-state">Belum ada event yang dibaca.</div></div></div><div class="ai-live-note">Status dan tahapan diambil dari catatan job/activity D1. Persentase hanya berubah saat milestone terkonfirmasi; pemanggilan model tunggal tidak dapat melaporkan token-level progress. Agen yang tidak memiliki job aktif ditampilkan Siaga, bukan berpura-pura sedang bekerja.</div></section><section class="panel" id="aiPasteImport" style="margin:0 0 16px;padding:18px;border:1px solid #31527a;background:linear-gradient(145deg,#101d30,#0b121e)"> <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap"><div><div class="eyebrow">CHATGPT → VANNDIK CMS</div><h2 style="margin:7px 0;font:800 19px Manrope">Paste materi konten dari AI / sumber Anda</h2><p style="margin:0;color:#91a3bc;font-size:11px;line-height:1.6">Tempel naskah atau deskripsi produk/aplikasi/game beserta metadata SEO dan sumbernya. VANNDIK akan membuat draft sesuai jenis konten, lalu membuka editor untuk pemeriksaan.</p></div><span style="padding:7px 10px;border:1px solid #2e7958;border-radius:20px;color:#7be2ac;font-size:9px">AUTO-FILL · DRAFT ONLY</span></div> <div style="display:grid;grid-template-columns:1fr;gap:10px;margin-top:14px"> <label class="field">Tempel naskah / deskripsi + metadata konten<textarea id="aiPasteArticle" rows="12" maxlength="100000" placeholder="# Judul konten&#10;&#10;**Ringkasan / deskripsi singkat**&#10;&#10;Isi artikel / berita / deskripsi produk / aplikasi / game...&#10;&#10;## Pengaturan SEO&#10;SEO Title: ...&#10;Slug: ...&#10;Meta Description: ...&#10;Focus Keyword: ...&#10;Category: ...&#10;Tags: ...&#10;Image URL: https://..." style="width:100%;min-height:220px;resize:vertical;background:#080f1b;border:1px solid #30435d;border-radius:8px;padding:13px;color:#e8f1ff;line-height:1.65"></textarea></label> <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px"> <label class="field">Jenis konten<select id="aiPasteType" style="width:100%;background:#080f1b;border:1px solid #30435d;border-radius:6px;padding:11px;color:#e8f1ff"><option value="news">Berita</option><option value="article">Artikel</option><option value="product">Produk Affiliate</option><option value="app">Aplikasi & Tools</option><option value="game">Game</option></select></label> <label class="field">URL foto cover (opsional jika ada di naskah)<input id="aiPasteImage" type="url" placeholder="https://..." style="width:100%;background:#080f1b;border:1px solid #30435d;border-radius:6px;padding:11px;color:#e8f1ff"></label> </div> <div style="display:flex;gap:9px;align-items:center;flex-wrap:wrap"><button type="button" class="action-btn" id="aiPasteCreate">✦ Isi otomatis & buat draft</button><button type="button" class="action-btn secondary" id="aiPasteClear">Bersihkan</button><small id="aiPasteStatus" style="color:#8da1bc">Draft tidak akan tayang sebelum Anda menyetujuinya.</small></div> </div> </section> <div class="ai-room"><aside class="ai-room-side"><h3 id="aiRoomRosterTitle">GRUP KANTOR VANNDIK</h3><p class="ai-room-side-note" id="aiRoomRosterNote">Satu rekan bicara pada satu giliran. Agen lain menyimak sampai relevan atau dipanggil.</p><div id="aiAgentList"></div><div class="ai-room-status" id="aiProviderStatus">Memeriksa koneksi LLM...</div></aside><section class="ai-room-chat"><div class="ai-mode-switch" role="group" aria-label="Mode percakapan"><button type="button" class="ai-mode-btn active" data-chat-mode="work">⚙ Mode Kerja</button><button type="button" class="ai-mode-btn" data-chat-mode="casual">☕ Mode Santai</button></div><header class="ai-room-head"><div><h2 id="aiRoomTitle">VANNDIK AI</h2><p id="aiRoomSubtitle">Asisten pengolahan konten · publikasi wajib persetujuan Direktur</p><div class="ai-provider-line" id="aiProviderPills"></div></div><button class="ai-room-clear" id="aiRoomClear" type="button">Hapus riwayat</button></header><div class="ai-room-messages" id="aiRoomMessages"><div class="ai-room-empty"><b>AI Publishing Assistant siap membantu materi konten Anda</b>Masukkan naskah melalui workspace Berita atau Artikel, lalu gunakan optimasi AI. Semua hasil tetap draft sampai Anda menyetujuinya.</div></div><section class="panel" id="localNodePanel" style="margin:0 0 12px;padding:13px 15px;border:1px solid #31527a;background:#0c1727"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><b style="font-size:11px;letter-spacing:1px;color:#8bcaff">HUB VANNDIK AI LOKAL</b><div id="localNodeStatus" style="margin-top:5px;color:#9eacc0;font-size:10px">Memeriksa perangkat Ollama…</div></div><button type="button" class="action-btn" id="localNodeEnroll">＋ Hubungkan komputer ini</button></div><div id="localNodeDevices" style="display:grid;gap:6px;margin-top:8px"></div><div id="localNodeCode" style="margin-top:10px;color:#9eacc0;font-size:10px;line-height:1.7"></div></section><div class="ai-room-compose" id="aiRoomForm"><textarea id="aiRoomInput" maxlength="3000" placeholder="Tanyakan apa saja, diskusikan ide, atau tempel materi yang ingin Anda bahas dengan VANNDIK AI lokal."></textarea><button id="aiRoomSend" type="button">Kirim pesan ↗</button></div></section></div>';
      // Present a single Publishing Assistant, not the retired virtual-company workspace.
      view.querySelectorAll('.ai-office-ownership,.ai-trend-radar,.ai-daily-target-panel,.ai-live-monitor,.ai-room-side,.ai-mode-switch').forEach(el=>el.style.display='none');
      const publishingChat=view.querySelector('.ai-room');if(publishingChat)publishingChat.style.gridTemplateColumns='minmax(0,1fr)';
      const publishingSubtitle=$('#aiRoomSubtitle');if(publishingSubtitle)publishingSubtitle.textContent='Diskusi, analisis, dan bantuan kerja melalui Ollama lokal · tindakan CMS tetap melalui persetujuan Direktur';
      const agentList=$('#aiAgentList'),messagesEl=$('#aiRoomMessages'),input=$('#aiRoomInput'),composer=$('#aiRoomForm'),send=$('#aiRoomSend');
      // Bind immediately after rendering the chat controls. The composer is a DIV,
      // not a FORM, so clicking Send can never trigger native form navigation.
      send.addEventListener('click',event=>{event.preventDefault();if(!busy)void sendMessage();});
      input.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();if(!busy)void sendMessage();}});
      async function refreshLocalNodeStatus(){
        const status=$('#localNodeStatus');
        try{
          const data=await api('local-node/status');
          const devices=data.devices||[];
          const online=devices.filter(item=>item.online);
          const deviceList=$('#localNodeDevices');
          if(deviceList){
            deviceList.innerHTML=devices.map(item=>'<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;background:#091321;border:1px solid #24364d;border-radius:6px"><span style="color:#b9c7d9;font-size:10px">'+esc(item.label)+' · '+(item.online?'ONLINE':item.status==='active'?'OFFLINE':'DICABUT')+'</span>'+(item.status==='active'?'<button type="button" class="action-btn" data-revoke-node="'+esc(item.id)+'" style="padding:4px 8px">Cabut</button>':'')+'</div>').join('');
            deviceList.querySelectorAll('[data-revoke-node]').forEach(button=>button.addEventListener('click',async()=>{
              if(!confirm('Cabut akses perangkat AI lokal ini? Perangkat tersebut tidak dapat mengambil pekerjaan lagi.'))return;
              button.disabled=true;
              try{await api('local-node/revoke',{method:'POST',body:JSON.stringify({device_id:button.dataset.revokeNode})});notify('Akses perangkat dicabut.');await refreshLocalNodeStatus();}
              catch(error){notify('Gagal mencabut perangkat: '+error.message);}
              finally{button.disabled=false;}
            }));
          }
          status.textContent=online.length?'TERHUBUNG · '+online.map(item=>item.label).join(', '):'BELUM TERHUBUNG · Chat akan menunggu komputer lokal menjalankan Ollama.';
          status.style.color=online.length?'#7be2ac':'#f0c27a';
          const pills=$('#aiProviderPills');if(pills)pills.innerHTML='<span class="ai-provider-pill '+(online.length?'ready':'')+'">'+(online.length?'● ':'○ ')+'VANNDIK Local AI · Ollama</span>';
          const providerStatus=$('#aiProviderStatus');if(providerStatus)providerStatus.textContent=online.length?'Ollama lokal terhubung.':'Ollama lokal belum terhubung; pesan akan menunggu antrean.';
        }catch(error){status.textContent='Status node belum dapat dibaca: '+error.message;status.style.color='#f0a0a0';}
      }
      $('#localNodeEnroll').addEventListener('click',async()=>{
        const button=$('#localNodeEnroll'),output=$('#localNodeCode');
        button.disabled=true;button.textContent='Membuat kode…';output.textContent='';
        try{
          const data=await api('local-node/enrollment-codes',{method:'POST',body:JSON.stringify({label:'VANNDIK Windows Local AI'})});
          output.innerHTML='<div style="margin-bottom:6px;color:#7be2ac">Kode sekali pakai dibuat. Berlaku 10 menit.</div><code style="display:block;overflow-wrap:anywhere;padding:10px;background:#070d16;border:1px solid #2a3b54;border-radius:6px;color:#dceaff">vanndik-node enroll --hub-url https://vanndik.pages.dev --code '+esc(data.code)+'</code><div style="margin-top:6px">Jalankan perintah ini di PowerShell dari folder <b>tools\\local-ai-node</b> dengan virtual environment aktif. Jangan bagikan kode ini.</div>';
        }catch(error){output.textContent='Gagal membuat kode enrollment: '+error.message;}
        finally{button.disabled=false;button.textContent='＋ Hubungkan komputer ini';void refreshLocalNodeStatus();}
      });
      void refreshLocalNodeStatus();

      function parsePublishingPaste(raw){
        const source=String(raw||'').replace(/\r/g,'').trim();
        if(source.length<120)throw new Error('Materi terlalu pendek. Tempel naskah atau deskripsi lengkap beserta informasi yang tersedia.');
        const lines=source.split('\n');
        const meta={};
        const metadataLabels={
          'seo title':'seo_title','judul seo':'seo_title','url slug':'slug','slug':'slug',
          'meta description':'seo_description','deskripsi meta':'seo_description',
          'focus keyword':'focus_keyword','kata kunci utama':'focus_keyword',
          'additional keywords':'seo_keywords','seo keywords':'seo_keywords','keywords':'seo_keywords','canonical url':'canonical_url','url canonical':'canonical_url',
          'category':'category','kategori':'category','tags':'tags','tag':'tags',
          'image url':'image_url','cover image url':'image_url','cover url':'image_url','photo url':'image_url','url foto':'image_url','foto cover':'image_url',
          'photo credit':'photo_credit','image credit':'photo_credit','kredit foto':'photo_credit',
          'photo license':'photo_license','image license':'photo_license','lisensi foto':'photo_license',
          'affiliate url':'affiliate_url','affiliate link':'affiliate_url','link affiliate':'affiliate_url','product url':'target_url','target url':'target_url','url tujuan':'target_url','harga':'price','price':'price','developer':'developer_name','pengembang':'developer_name'
        };
        const cleanValue=value=>String(value||'').trim().replace(/^\*\*(.*?)\*\*$/,'$1').replace(/^["']|["']$/g,'').trim();
        let firstHeading=-1, title='';
        for(let i=0;i<lines.length;i++){const m=lines[i].match(/^#\s+(.+?)\s*#*$/);if(m){firstHeading=i;title=cleanValue(m[1]);break;}}
        if(!title){const first=lines.find(x=>x.trim());title=cleanValue(first||'').replace(/^#+\s*/,'');firstHeading=lines.findIndex(x=>x.trim()===first);}
        if(!title)throw new Error('Judul konten tidak ditemukan.');
        let excerpt='',bodyStart=Math.max(0,firstHeading+1);
        while(bodyStart<lines.length&&!lines[bodyStart].trim())bodyStart++;
        if(bodyStart<lines.length&&/^\*\*.+\*\*$/.test(lines[bodyStart].trim())){excerpt=cleanValue(lines[bodyStart].trim());bodyStart++;}
        else if(bodyStart<lines.length&&!/^#{1,6}\s/.test(lines[bodyStart].trim())&&lines[bodyStart].trim().length<500){excerpt=cleanValue(lines[bodyStart].trim());bodyStart++;}
        let metadataMode=false;
        const bodyLines=[];
        for(let i=bodyStart;i<lines.length;i++){
          const line=lines[i],trim=line.trim();
          if(/^#{1,3}\s*(pengaturan seo|seo metadata|seo settings|metadata seo)\b.*$/i.test(trim)){metadataMode=true;continue;}
          let matched=false;
          const normalized=trim.replace(/^\*\*/,'').replace(/\*\*:/,':').replace(/\*\*$/,'');
          let m=normalized.match(/^\|?\s*(SEO Title|Judul SEO|URL Slug|Slug|Meta Description|Deskripsi Meta|Focus Keyword|Kata Kunci Utama|Additional Keywords|SEO Keywords|Keywords|Canonical URL|URL Canonical|Category|Kategori|Tags|Tag|Image URL|Cover Image URL|Cover URL|Photo URL|URL Foto|Foto Cover|Photo Credit|Image Credit|Kredit Foto|Photo License|Image License|Lisensi Foto)\s*\|?\s*:?\s*(.*?)\s*\|?$/i);
          if(m){const key=metadataLabels[m[1].toLowerCase()];if(key&&m[2])meta[key]=cleanValue(m[2]);matched=true;}
          if(!matched&&!metadataMode)bodyLines.push(line);
        }
        let body=bodyLines.join('\n').trim();
        if(!body||body.length<100)throw new Error('Isi atau deskripsi konten belum terbaca atau kurang dari 100 karakter.');
        const suppliedImage=String($('#aiPasteImage')?.value||'').trim();
        if(suppliedImage)meta.image_url=suppliedImage;
        if(meta.photo_credit||meta.photo_license){
          body+='\n\n---\n';
          if(meta.photo_credit)body+='**Photo credit:** '+meta.photo_credit+'\n';
          if(meta.photo_license)body+='**Photo license:** '+meta.photo_license;
        }
        let imageUrl=String(meta.image_url||'').trim();
        if(imageUrl){
          try{
            const parsed=new URL(imageUrl);
            if(parsed.hostname==='commons.wikimedia.org'&&parsed.pathname.startsWith('/wiki/File:')){
              const filename=decodeURIComponent(parsed.pathname.slice('/wiki/File:'.length));
              imageUrl='https://commons.wikimedia.org/wiki/Special:FilePath/'+encodeURIComponent(filename);
            }
            if(!/^https?:$/.test(new URL(imageUrl).protocol))imageUrl='';
          }catch{imageUrl='';}
        }
        const slug=String(meta.slug||title).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,90);
        const tags=String(meta.tags||meta.seo_keywords||'').split(/[,;|]/).map(x=>x.trim()).filter(Boolean).slice(0,20);
        const seoTitle=String(meta.seo_title||title).slice(0,70);
        const seoDescription=String(meta.seo_description||excerpt||body.replace(/[#*_>]/g,' ').replace(/\s+/g,' ').trim()).slice(0,160);
        return {type:$('#aiPasteType').value||'news',title,slug,excerpt:excerpt.slice(0,600),body,image_url:imageUrl,category:meta.category||'',tags,seo_title:seoTitle,seo_description:seoDescription,seo_keywords:meta.focus_keyword?(meta.focus_keyword+(meta.seo_keywords?', '+meta.seo_keywords:'')):(meta.seo_keywords||tags.join(', ')),canonical_url:meta.canonical_url||'',affiliate_url:meta.affiliate_url||'',target_url:meta.target_url||'',price:meta.price||'',developer_name:meta.developer_name||'',status:'draft',featured:false,sort_order:0};
      }
      $('#aiPasteCreate').addEventListener('click',async()=>{
        const button=$('#aiPasteCreate'),status=$('#aiPasteStatus');
        let payload;
        try{payload=parsePublishingPaste($('#aiPasteArticle').value);}catch(error){status.textContent=error.message;status.style.color='#ffaaaa';notify(error.message,true);return;}
        button.disabled=true;button.textContent='Membuat draft…';status.style.color='#9db3d0';status.textContent='Membaca naskah dan menyimpan ke database VANNDIK…';
        try{
          const saved=await api('content',{method:'POST',body:JSON.stringify(payload)});
          const listing=await api('content?type='+encodeURIComponent(payload.type));
          const item=(listing.items||[]).find(row=>String(row.id)===String(saved.id));
          if(!item)throw new Error('Draft berhasil disimpan, tetapi editor tidak dapat memuatnya. Buka menu '+(payload.type==='news'?'Berita':'Artikel')+' untuk memeriksa draft.');
          status.style.color='#7be2ac';status.textContent='Draft tersimpan. Editor dibuka untuk pemeriksaan akhir.';
          notify('Berita berhasil diimpor sebagai Draft. Periksa isi dan foto sebelum publikasi.');
          openView(payload.type);openEditor(payload.type,item);
          loadStats();
        }catch(error){status.style.color='#ffaaaa';status.textContent=error.message;notify(error.message,true);}
        finally{button.disabled=false;button.textContent='✦ Isi otomatis & buat draft';}
      });
      $('#aiPasteClear').addEventListener('click',()=>{$('#aiPasteArticle').value='';$('#aiPasteImage').value='';$('#aiPasteStatus').textContent='Kolom paste sudah dibersihkan.';$('#aiPasteStatus').style.color='#8da1bc';});
      
      const dailyAgentSelect=$('#aiDailyTargetAgent'),dailyTaskInput=$('#aiDailyTargetTask'),dailyEnabledInput=$('#aiDailyTargetEnabled'),dailyTargetFeedback=$('#aiDailyTargetFeedback');
      let dailyTargetRows=[];
      const esc=escapeHTML;
      async function loadTrendRadar(){
        const status=$('#aiTrendRadarStatus'),rows=$('#aiTrendRadarRows'),button=$('#aiTrendRefresh');
        if(!status||!rows)return;
        if(button){button.disabled=true;button.textContent='Memperbarui…';}
        status.textContent='Mengambil feed Google Trends Indonesia…';
        try{
          const data=await api('ai-room/trends');
          const trends=Array.isArray(data.trends)?data.trends:[];
          const checked=data.checked_at?new Date(data.checked_at).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'medium',timeStyle:'short'}):'waktu tidak tersedia';
          status.textContent=(data.provider||'Google Trends')+' · diperiksa '+checked+' WIB · '+trends.length+' topik';
          rows.innerHTML=trends.length?trends.map(item=>{
            const news=(Array.isArray(item.news)?item.news:[]).filter(x=>x.url&&String(x.url).startsWith('https://')).slice(0,2);
            const links=news.length?'<div style="display:flex;flex-wrap:wrap;gap:7px;margin-top:8px">'+news.map(n=>'<a href="'+esc(n.url)+'" target="_blank" rel="noopener noreferrer" style="font-size:10px;color:#8dcfff;text-decoration:underline">'+esc(n.source||n.title||'Sumber berita')+' ↗</a>').join('')+'</div>':'';
            return '<article style="padding:12px;border:1px solid rgba(102,145,197,.22);border-radius:10px;background:rgba(9,18,31,.62);min-width:0"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><small style="color:#72caff">#'+Number(item.rank||0)+'</small><small style="color:#b9c9dd">'+esc(item.approx_traffic||'Traffic tidak tersedia')+'</small></div><b style="display:block;color:#f0f6ff;font-size:12px;line-height:1.5;margin-top:7px">'+esc(item.title||'Topik tanpa judul')+'</b><small style="display:block;color:#8095b1;margin-top:6px">'+esc(item.published_at||'Waktu feed tidak tersedia')+'</small>'+links+'</article>';
          }).join(''):'<div class="empty-state">'+esc(data.error||'Feed belum mengembalikan topik yang dapat dibaca.')+'</div>';
          if(!data.ok&&data.error)status.textContent+=' · Feed bermasalah: '+data.error;
        }catch(error){
          status.textContent='Tren belum dapat dimuat: '+error.message;
          rows.innerHTML='<div class="empty-state">Feed Google Trends tidak berhasil diakses. Coba perbarui lagi nanti; tidak ada tren yang diasumsikan.</div>';
        }finally{if(button){button.disabled=false;button.textContent='↻ Perbarui tren';}}
      }
      $('#aiTrendRefresh').addEventListener('click',loadTrendRadar);
      async function loadDailyTargets(){
        try{
          const data=await api('ai-room/daily-targets');
          dailyTargetRows=data.targets||[];
          dailyAgentSelect.innerHTML=dailyTargetRows.map(row=>{const agent=agents.find(item=>item.id===row.agent_id);return '<option value="'+esc(row.agent_id)+'">'+esc(agent?.name||row.agent_id)+'</option>';}).join('');
          const drawTarget=()=>{const row=dailyTargetRows.find(item=>item.agent_id===dailyAgentSelect.value);if(!row)return;dailyTaskInput.value=row.task||'';dailyEnabledInput.checked=Number(row.enabled)===1;dailyTargetFeedback.textContent='Terakhir diubah: '+(row.updated_at||'belum tercatat')+'. Perubahan berlaku untuk target harian berikutnya.';};
          dailyAgentSelect.onchange=drawTarget;
          drawTarget();
          const jobs=data.jobs||[],done=jobs.filter(job=>job.status==='completed').length;
          $('#aiDailyTargetDate').textContent='Tanggal '+(data.date||'—')+' WIB · progres target hari ini '+done+'/'+jobs.length;
          $('#aiDailyTargetSummary').textContent=dailyTargetRows.filter(row=>Number(row.enabled)===1).length+' target aktif dari '+dailyTargetRows.length;
        }catch(error){dailyTargetFeedback.textContent='Target harian belum dapat dimuat: '+error.message;}
      }
      $('#aiDailyTargetSave').addEventListener('click',async()=>{
        const agentId=dailyAgentSelect.value,task=dailyTaskInput.value.trim();
        if(!agentId||task.length<10){notify('Pilih agen dan isi instruksi minimal 10 karakter.',true);return;}
        const button=$('#aiDailyTargetSave');button.disabled=true;button.textContent='Menyimpan…';
        try{await api('ai-room/daily-targets',{method:'PUT',body:JSON.stringify({agentId,task,enabled:dailyEnabledInput.checked})});notify('Target harian agen berhasil disimpan.');await loadDailyTargets();}
        catch(error){notify(error.message,true);}
        finally{button.disabled=false;button.textContent='Simpan target agen';}
      });
      $('#aiOwnerGrid').innerHTML=featureOwners.map(([feature,id,name])=>'<button type="button" class="ai-owner-card" data-owner="'+id+'"><span>'+esc(name)+'</span><b>'+esc(feature)+'</b><small>Penanggung jawab ↗</small></button>').join('');
      $$('[data-owner]',$('#aiOwnerGrid')).forEach(button=>button.addEventListener('click',()=>{activeAgent=button.dataset.owner;const a=agents.find(x=>x.id===activeAgent);drawAgents();$('#aiRoomTitle').textContent=a.name;$('#aiRoomSubtitle').textContent=a.role;input.placeholder='Tulis instruksi untuk '+a.name+'...';input.focus();}));
      function drawAgents(){agentList.innerHTML=agents.filter(a=>chatMode!=='casual'||a.id!=='team').map(a=>{const profile=aiRoutingState?.agent_models?.[a.id];const chat=profile?.chat?.model||profile?.chat||'otomatis';const work=profile?.work?.model||profile?.work||'otomatis';return '<button type="button" class="ai-agent '+(a.id===activeAgent?'active':'')+'" data-agent="'+a.id+'"><span class="ai-avatar">'+a.icon+'</span><span><b>'+esc(a.name)+'</b><small>'+esc(chatMode==='casual'?'Teman ngobrol':a.role)+'</small>'+(chatMode==='work'?'<small title="Model pilihan awal; fallback mengikuti provider gratis yang tersedia">LLM chat: '+esc(chat)+' · kerja: '+esc(work)+'</small>':'')+'</span></button>';}).join('');$$('[data-agent]',agentList).forEach(btn=>btn.addEventListener('click',()=>{activeAgent=btn.dataset.agent;const a=agents.find(x=>x.id===activeAgent);drawAgents();$('#aiRoomTitle').textContent=a.name;$('#aiRoomSubtitle').textContent=a.role;input.placeholder='Tulis pesan untuk '+a.name+'...';}));}
      function drawMessages(items){if(!items.length){messagesEl.innerHTML='<div class="ai-room-empty"><b>Belum ada percakapan</b>Mulai dengan menyapa tim atau berikan tugas pertama Anda.</div>';return;}messagesEl.innerHTML=items.map(m=>{const agent=agents.find(a=>a.id===m.agent_id)||agents[0];const who=m.role==='user'?(chatMode==='work'?'Direktur VANNDIK':'Kamu'):m.role==='system'?'Status sistem':agent.name;const provider=m.provider&&m.provider!=='queue'?(' · '+m.provider.toUpperCase()):'';const model=m.model?(' · '+m.model):'';const tier=m.task_tier?(' · '+(m.task_tier==='work'?'TUGAS KERJA':'OBROLAN')):'';const time=m.created_at?new Date(m.created_at).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'}):'';const kind=m.role==='user'?'user':m.role==='system'?'system':'assistant';return '<article class="ai-room-msg '+kind+'"><div class="msg-meta">'+esc(who)+esc(provider)+esc(model)+esc(tier)+(time?' · '+esc(time):'')+'</div><p>'+esc(m.content)+'</p></article>';}).join('');messagesEl.scrollTop=messagesEl.scrollHeight;}
      function renderLiveMonitor(data,analytics){
        const jobs=data.jobs||[],activity=data.activity||[],now=Date.now(),stats=analytics?.by_status||{};
        const active=Number(stats.processing??jobs.filter(j=>j.status==='processing').length),queued=Number(stats.queued??jobs.filter(j=>j.status==='queued').length),completed=Number(stats.completed??jobs.filter(j=>j.status==='completed').length),blocked=Number(stats.failed||0)+Number(stats.paused||0),total=Number(analytics?.totals?.total||0);
        const dailyTargets=jobs.filter(j=>String(j.message||'').includes('[TARGET HARIAN '));
        const dailyDone=dailyTargets.filter(j=>j.status==='completed').length;
        const fmt=n=>Number(n||0).toLocaleString('id-ID');
        const rate=total?Math.round(completed/total*100):0;
        $('#aiLiveKpis').innerHTML=[[''+fmt(active),'SEDANG DIPROSES'],[''+fmt(queued),'ANTREAN'],[''+fmt(completed),'SELESAI'],[''+fmt(blocked),'GAGAL / DIJEDA'],[fmt(dailyDone)+' / '+fmt(dailyTargets.length),'TARGET HARIAN'],[''+fmt(total),'TOTAL · 30 HARI']].map(x=>'<div class="ai-live-kpi"><b>'+x[0]+'</b><small>'+x[1]+'</small></div>').join('');
        const daily=(analytics?.daily||[]).slice(-14),maxDaily=Math.max(1,...daily.map(x=>Number(x.total||0)));
        const agentRows=(analytics?.agent_responses||[]).slice(0,9),maxAgent=Math.max(1,...agentRows.map(x=>Number(x.responses||0)));
        const dailyHtml=daily.some(x=>x.total)?'<div style="display:flex;align-items:flex-end;gap:5px;height:130px;padding:12px 4px 2px">'+daily.map(x=>'<div title="'+esc(x.day)+': '+fmt(x.total)+' job · '+fmt(x.completed)+' selesai" style="flex:1;min-width:0;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:5px"><b style="font-size:9px;color:#d9e7f8">'+(x.total?fmt(x.total):'')+'</b><i style="display:block;width:100%;max-width:22px;height:'+Math.max(x.total?5:0,Number(x.total||0)/maxDaily*82)+'px;background:linear-gradient(180deg,#54c7ff,#4778ef);border-radius:4px 4px 1px 1px"></i><small style="font-size:8px;color:#8396af;white-space:nowrap">'+esc(String(x.day||'').slice(5))+'</small></div>').join('')+'</div><div style="font-size:9px;color:#8fa1ba;padding:0 4px 8px">Total job per hari · '+esc(String(analytics?.period_days||30))+' hari · '+esc(analytics?.source||'D1')+'</div>':'<div class="empty-state">Belum ada pekerjaan pada periode ini. Grafik akan terisi dari job nyata.</div>';
        const agentsHtml=agentRows.length?'<div style="display:grid;gap:10px;padding:12px 4px">'+agentRows.map(x=>'<div><div style="display:flex;justify-content:space-between;gap:8px;font-size:10px;color:#dce8f8"><b>'+esc(data.agents?.[x.agent_id]?.name||x.agent_id||'Tim')+'</b><span>'+fmt(x.responses)+' respons tersimpan</span></div><div style="height:7px;border-radius:8px;background:#26364d;overflow:hidden;margin-top:5px"><i style="display:block;height:100%;width:'+Math.max(0,Math.min(100,Number(x.responses||0)/maxAgent*100))+'%;background:linear-gradient(90deg,#4778ef,#54c7ff);border-radius:8px"></i></div><small style="font-size:9px;color:#8295ad">Respons assistant di D1 · terakhir '+esc(x.last_response||'—')+'</small></div>').join('')+'</div><div style="font-size:9px;color:#8fa1ba;padding:0 4px 8px">Dihitung dari pesan balasan assistant yang benar-benar tersimpan di D1.</div>':'<div class="empty-state">Belum ada respons agen pada periode ini. Tidak ada produktivitas yang diasumsikan.</div>';
        $('#aiLiveCharts').innerHTML='<section class="ai-live-log"><div class="ai-live-log-title">TREN PEKERJAAN · 14 HARI</div>'+dailyHtml+'</section><section class="ai-live-log"><div class="ai-live-log-title">PRODUKTIVITAS AGEN</div>'+agentsHtml+'</section>';
        const statusNames={processing:'SEDANG DIPROSES',queued:'ANTREAN',completed:'SELESAI',paused:'DIJEDA',failed:'GAGAL'};
        const roster=Object.entries(data.agents||{});
        $('#aiLiveAgents').innerHTML=roster.map(([id,agent])=>{const job=jobs.find(j=>j.agent_id===id);let state=job?.status||'idle';if(state==='processing'&&job.heartbeat_at&&now-Date.parse(job.heartbeat_at.replace(' ','T')+'Z')>600000)state='stale';const pct=Number(job?.progress||0);const stage=job?.stage||(job?'Status tugas belum tersedia':'Belum ada tugas aktif');const detail=job?(job.message||job.result_summary||stage):'Belum ada pekerjaan yang tercatat';const stamp=job?.updated_at||job?.created_at;const time=stamp?new Date(stamp.replace(' ','T')+'Z').toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Belum ada aktivitas';return '<article class="ai-live-agent"><div class="ai-live-agent-top"><b>'+esc(agent.name||id)+'</b><span class="ai-live-state '+esc(state)+'">'+(state==='idle'?'SIAGA':state==='stale'?'PERLU CEK':(statusNames[state]||state.toUpperCase()))+'</span></div><p><strong>'+esc(stage)+'</strong><br>'+esc(detail).slice(0,170)+'</p><div class="ai-live-track"><i style="width:'+Math.max(0,Math.min(100,pct))+'%"></i></div><div class="ai-live-foot"><span>'+pct+'% · milestone</span><span>'+esc(time)+'</span></div></article>';}).join('');
        $('#aiLiveActivity').innerHTML=activity.length?activity.slice(0,10).map(ev=>'<div class="ai-live-event"><time>'+esc(new Date((ev.created_at||'').replace(' ','T')+'Z').toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit',second:'2-digit'}))+'</time><span><b>'+esc((data.agents?.[ev.agent_id]?.name)||ev.agent_id)+'</b> · '+esc(ev.stage)+' — '+esc(ev.detail||ev.event_type)+'</span></div>').join(''):'<div class="empty-state">Belum ada aktivitas tercatat. Agen tidak dianggap bekerja sebelum ada job nyata.</div>';
        $('#aiLiveUpdated').textContent='Data D1 diperbarui '+new Date(data.server_time||Date.now()).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit',second:'2-digit'})+' WIB · '+fmt(total)+' job / 30 hari · tingkat selesai '+rate+'%';
      }
      async function loadRoom(){
        let data;
        try{
          data=await api('ai-room/messages?mode='+chatMode);
          aiRoutingState=data.routing||null;drawAgents();drawMessages(data.messages||[]);
        }catch(e){$('#aiProviderStatus').textContent='Pesan gagal dimuat: '+e.message;return;}
        const names={local_node:'VANNDIK Local AI · Ollama',gemini:'Google Gemini',cloudflare_ai:'Cloudflare Workers AI · Gemma',gemma_hosted:'Gemma · hosted endpoint',groq:'Groq',openrouter_free:'OpenRouter Free'};
        const order=data.provider_order||Object.keys(data.providers||{});
        $('#aiProviderPills').innerHTML=order.map(key=>{const ready=!!data.providers?.[key];return '<span class="ai-provider-pill '+(ready?'ready':'')+'">'+(ready?'● ':'○ ')+(names[key]||key)+'</span>';}).join('');
        const readyCount=order.filter(key=>!!data.providers?.[key]).length;
        let monitorNote='';
        if(chatMode==='work'){
          try{const [monitor,analytics]=await Promise.all([api('ai-room/monitor'),api('ai-room/analytics?days=30')]);renderLiveMonitor(monitor,analytics);}
          catch(e){monitorNote=' · Monitor/analitik sementara gagal dimuat: '+e.message;}
        }
        let pending='—';
        try{const queue=await api('ai-room/jobs');pending=(queue.jobs||[]).filter(job=>job.status==='queued').length;}
        catch(e){monitorNote+=' · Antrean tidak tersedia.';}
        $('#aiProviderStatus').textContent=(data.providers?.local_node?'Ollama lokal terhubung.':'Ollama lokal belum terhubung; pesan akan menunggu antrean.')+' Memori pusat: '+(data.memory||[]).length+' bagian · antrean tertunda: '+pending+'.'+monitorNote;
      }
      drawAgents();
      function setChatMode(nextMode){
        chatMode=nextMode==='casual'?'casual':'work';
        activeAgent='team';
        $$('[data-chat-mode]').forEach(btn=>{const active=btn.dataset.chatMode===chatMode;btn.classList.toggle('active',active);btn.setAttribute('aria-pressed',active?'true':'false');});
        $('#aiRoomTitle').textContent=chatMode==='work'?'Grup Kerja VANNDIK':'Grup Teman VANNDIK';
        $('#aiRoomSubtitle').textContent=chatMode==='work'?'Mode Kerja · tugas, riset, CMS, dan koordinasi spesialis':'Mode Santai · semua setara, ngobrol bebas, tanpa urusan pekerjaan';
        $('#aiRoomRosterTitle').textContent=chatMode==='work'?'GRUP KANTOR VANNDIK':'GRUP TEMAN VANNDIK';
        $('#aiRoomRosterNote').textContent=chatMode==='work'?'Master Director mengoordinasikan pekerjaan; spesialis dapat dipanggil langsung.':'Semua teman setara. Pilih nama untuk melihat profil; siapa pun bisa nimbrung saat relevan.';
        drawAgents();
        input.placeholder=chatMode==='work'?'Tulis instruksi atau diskusikan pekerjaan dengan tim...':'Lagi pengin ngobrol apa? Cerita saja, santai...';
        view.querySelectorAll('.ai-office-ownership,.ai-trend-radar,.ai-daily-target-panel,.ai-live-monitor,.ai-room-side,.ai-mode-switch').forEach(el=>el.style.display='none');
        $('#aiProviderStatus').style.display=chatMode==='work'?'':'none';
        loadRoom();
      }
      $$('[data-chat-mode]').forEach(btn=>btn.addEventListener('click',()=>{if(!busy)setChatMode(btn.dataset.chatMode);}));
      setChatMode('work');
      async function sendMessage(){const message=input.value.trim();if(busy)return;if(!message){notify('Tulis pesan terlebih dahulu sebelum mengirim.',true);input.focus();return;}busy=true;send.disabled=true;send.textContent='Sedang membalas…';input.disabled=true;const optimistic=messagesEl.innerHTML;messagesEl.innerHTML=optimistic+(optimistic.includes('ai-room-empty')?'':'')+'<article class="ai-room-msg user"><div class="msg-meta">Direktur VANNDIK</div><p>'+esc(message)+'</p></article><article class="ai-room-msg assistant"><div class="msg-meta">VANNDIK · Sedang membaca pesan</div><p>Sebentar, AI sedang menyiapkan bantuan...</p></article>';messagesEl.scrollTop=messagesEl.scrollHeight;try{const result=await api('ai-room/messages',{method:'POST',body:JSON.stringify({message,agentId:activeAgent,mode:chatMode})});input.value='';await loadRoom();if(result?.queued)notify('Pesan masuk antrean VANNDIK AI lokal. Jawaban muncul saat komputer dan node aktif.');}catch(e){await loadRoom();messagesEl.insertAdjacentHTML('beforeend','<article class="ai-room-msg assistant" style="border:1px solid #a94b55;background:#351d27"><div class="msg-meta">GAGAL MENGIRIM · DETAIL TEKNIS</div><p>'+esc(e?.message||'Terjadi kesalahan yang belum diketahui.')+'</p></article>');messagesEl.scrollTop=messagesEl.scrollHeight;notify('Pesan belum terkirim. Detail error ditampilkan di ruang percakapan.',true);}finally{busy=false;send.disabled=false;send.textContent='Kirim pesan ↗';input.disabled=false;input.focus();}}
      $('#aiRoomClear').addEventListener('click',async()=>{if(!confirm('Hapus riwayat AI Publishing Assistant?'))return;try{await api('ai-room/messages',{method:'DELETE',body:'{}'});drawMessages([]);notify('Riwayat percakapan dihapus.');}catch(e){notify(e.message,true);}});
      let lastLocalNodeStatusRefresh=0;
      async function refreshMessagesOnly(){
        try{const data=await api('ai-room/messages?mode='+chatMode);drawMessages(data.messages||[]);}catch{}
        if(Date.now()-lastLocalNodeStatusRefresh>30000){lastLocalNodeStatusRefresh=Date.now();void refreshLocalNodeStatus();}
      }
      loadRoom();
      // Refresh only the conversation while waiting for the local Ollama node.
      $('#aiLiveRefresh').addEventListener('click',()=>{loadRoom();loadDailyTargets();loadTrendRadar();});
      // Refresh live monitor from D1 every five seconds; no simulated activity is generated.
      aiRoomPollTimer=setInterval(()=>{
        if(!document.getElementById('aiRoomMessages')){clearInterval(aiRoomPollTimer);aiRoomPollTimer=null;return;}
        if(!busy&&!document.hidden)void refreshMessagesOnly();
      },5000);
    }

    async function renderThemes(){
      try{await loadSettings();}catch(e){notify(e.message,true);}
      const global=parseSetting('theme.global',{mode:'dark',primary:'#1769FF',accent:'#42D9FF',background:'#05060A'});
      view.innerHTML='<div class="page-head"><div><div class="eyebrow">DESIGN SYSTEM</div><h1>Tema & Tampilan</h1><p>Atur identitas visual global atau buat penyesuaian untuk setiap halaman.</p></div><button class="action-btn" id="saveTheme">Simpan tema</button></div><div class="theme-layout"><div class="theme-preview" id="themePreview"><div class="preview-nav"><span class="preview-logo">VANNDIK<span> .</span><b> DIGITAL</b></span><span>Beranda　Tentang　Artikel　Game</span></div><div class="preview-hero"><small>PREMIUM DIGITAL EXPERIENCE</small><h2>Membangun ide menjadi pengalaman digital.</h2><p>Jelajahi dunia digital dalam satu ekosistem yang terhubung.</p><span class="preview-cta">Jelajahi sekarang ↗</span></div><div class="preview-nav"><span>VANNDIK © 2026</span><span>BLACK / BLUE / CYAN</span></div></div><div class="panel theme-controls"><h3>Global design tokens</h3><label class="color-field">Warna utama <input id="themePrimary" type="color" value="'+escapeHTML(global.primary||'#1769FF')+'" /></label><label class="color-field">Warna aksen <input id="themeAccent" type="color" value="'+escapeHTML(global.accent||'#42D9FF')+'" /></label><label class="color-field">Warna latar <input id="themeBackground" type="color" value="'+escapeHTML(global.background||'#05060A')+'" /></label><label class="color-field">Mode tampilan <select id="themeMode" class="filter-select"><option value="dark">Dark premium</option><option value="light">Light minimal</option></select></label><div style="margin-top:18px;color:#8292a9;font-size:9px;line-height:1.7">Warna global menjadi dasar tema website. Tema per halaman dapat menyimpan override khusus.</div></div></div><div class="panel theme-controls" style="margin-top:14px"><h3>Penyesuaian per halaman</h3><select id="themePage" class="page-select"><option value="home">Beranda</option><option value="tentang">Tentang</option><option value="berita">Berita</option><option value="artikel">Artikel</option><option value="produk">Produk</option><option value="game">Game</option><option value="aplikasi">Aplikasi</option></select><div class="color-field">Warna utama halaman <input id="pagePrimary" type="color" value="#1769FF" /></div><div class="color-field">Warna aksen halaman <input id="pageAccent" type="color" value="#42D9FF" /></div><p style="color:#7d8da5;font-size:9px">Override disimpan terpisah untuk setiap halaman dan siap diterapkan ke tampilan publik pada integrasi tema.</p></div>';
      $('#themeMode').value=global.mode||'dark';
      const updatePreview=()=>{$('#themePreview').style.background=$('#themeBackground').value;$('.preview-cta').style.background=$('#themePrimary').value;$('.preview-hero small').style.color=$('#themeAccent').value;};
      ['themePrimary','themeAccent','themeBackground'].forEach(id=>$('#'+id).addEventListener('input',updatePreview));
      $('#themePage').addEventListener('change',()=>{const page=parseSetting('theme.'+$('#themePage').value,{});$('#pagePrimary').value=page.primary||global.primary||'#1769FF';$('#pageAccent').value=page.accent||global.accent||'#42D9FF';});
      $('#themePage').dispatchEvent(new Event('change'));
      $('#saveTheme').addEventListener('click',async()=>{const next={mode:$('#themeMode').value,primary:$('#themePrimary').value,accent:$('#themeAccent').value,background:$('#themeBackground').value};const key='theme.'+$('#themePage').value;const page={primary:$('#pagePrimary').value,accent:$('#pageAccent').value};try{await saveSettings({'theme.global':next,[key]:page});}catch(e){notify(e.message,true);}});
    }
    async function renderPages(){
      try{await loadSettings();}catch(e){}
      const nav=parseSetting('site.navigation',[]),footer=parseSetting('site.footer',{description:'Premium Digital Experience',copyright:'© 2026 VANNDIK'});
      view.innerHTML='<div class="page-head"><div><div class="eyebrow">SITE CONFIGURATION</div><h1>Halaman & Navigasi</h1><p>Kelola menu utama, footer, informasi website, dan bahasa yang tersedia.</p></div><button class="action-btn" id="savePages">Simpan pengaturan</button></div><div class="settings-grid"><div class="panel settings-card"><h3>Navigasi utama</h3><p>Satu baris satu menu, format: Label | URL. Contoh: Beranda | /</p><label class="field">Daftar menu<textarea id="navText">'+escapeHTML((nav.length?nav:[['Beranda','/'],['Tentang','/tentang/'],['Berita','/berita/'],['Artikel','/artikel/'],['Produk','/produk/'],['Aplikasi','/aplikasi/'],['Game','/game/']]).map(x=>Array.isArray(x)?x.join(' | '):x).join('\n'))+'</textarea></label></div><div class="panel settings-card"><h3>Footer & identitas</h3><p>Atur deskripsi singkat dan copyright website.</p><label class="field">Deskripsi footer<textarea id="footerDesc">'+escapeHTML(footer.description||'')+'</textarea></label><label class="field">Copyright<input id="footerCopyright" value="'+escapeHTML(footer.copyright||'')+'" /></label></div><div class="panel settings-card"><h3>Bahasa website</h3><p>Bahasa yang tersedia untuk pengunjung.</p><label class="field">Kode bahasa dipisahkan koma<input id="languageList" value="'+escapeHTML(parseSetting('site.languages',['id','en','jv','su','ms','ja','ko','zh','ar']).join(', '))+'" /></label><small style="color:#7f8ea5;font-size:9px">id, en, jv, su, ms, ja, ko, zh, ar</small></div><div class="panel settings-card"><h3>Kontrol halaman</h3><p>Pengaturan konten dan desain per halaman dapat diakses melalui modul masing-masing.</p><div class="security-row"><span><b>7 halaman utama</b><small>Beranda, Tentang, Berita, Artikel, Produk, Aplikasi, Game</small></span><span class="status published">ACTIVE</span></div><div class="security-row"><span><b>Bahasa default</b><small>Bahasa Indonesia</small></span><span class="status">ID</span></div></div></div>';
      $('#savePages').addEventListener('click',async()=>{const nav=$('#navText').value.split('\n').map(line=>line.split('|').map(x=>x.trim())).filter(x=>x[0]&&x[1]);const languages=$('#languageList').value.split(',').map(x=>x.trim()).filter(Boolean);try{await saveSettings({'site.navigation':nav,'site.footer':{description:$('#footerDesc').value,copyright:$('#footerCopyright').value},'site.languages':languages});}catch(e){notify(e.message,true);}});
    }
    async function renderMedia(){
      view.innerHTML='<div class="page-head"><div><div class="eyebrow">ASSET MANAGEMENT</div><h1>Media Library</h1><p>Penyimpanan media website melalui Google Drive akun dickv940@gmail.com.</p></div><button class="action-btn secondary" id="refreshMedia">↻ Refresh</button></div><div id="driveStatus" class="panel media-status"><div class="empty-state">Memeriksa koneksi Google Drive...</div></div><div id="driveUpload" class="panel media-upload" hidden><div><h3>Upload gambar</h3><p>JPG, PNG, WEBP, GIF, AVIF · maksimal 8 MB per file. File akan disimpan di folder VANNDIK Media.</p></div><div class="media-upload-controls"><input id="mediaFile" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" /><button class="action-btn" id="uploadMedia">Upload ke Drive</button></div><div id="uploadMessage" class="media-help"></div></div><div class="media-library-head"><h3>Galeri media</h3><span id="mediaCount">—</span></div><div id="mediaGallery" class="media-grid"><div class="empty-state">Galeri akan tampil setelah Google Drive terhubung.</div></div>';
      const statusEl=$('#driveStatus'),uploadPanel=$('#driveUpload'),gallery=$('#mediaGallery');
      const loadGallery=async()=>{
        gallery.innerHTML='<div class="empty-state">Memuat galeri...</div>';
        try{
          const data=await api('drive/files');const items=data.items||[];
          $('#mediaCount').textContent=items.length+' gambar';
          gallery.innerHTML=items.length?items.map(item=>'<article class="media-card"><img src="'+escapeHTML(item.imageUrl)+'" alt="'+escapeHTML(item.name)+'" loading="lazy" /><div class="media-card-info"><b title="'+escapeHTML(item.name)+'">'+escapeHTML(item.name)+'</b><small>'+escapeHTML(item.size?Math.max(1,Math.round(Number(item.size)/1024))+' KB':'Google Drive')+'</small><div class="media-card-actions"><button class="tiny-btn" data-copy-media="'+escapeHTML(item.imageUrl)+'">Salin URL</button><button class="tiny-btn danger" data-delete-media="'+escapeHTML(item.id)+'">Hapus</button></div></div></article>').join(''):'<div class="empty-state">Belum ada gambar. Upload gambar pertama Anda.</div>';
          $$( '[data-copy-media]' ).forEach(btn=>btn.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(btn.dataset.copyMedia);notify('URL gambar disalin. Tempelkan ke kolom URL gambar konten.');}catch{notify('Browser tidak mengizinkan penyalinan otomatis.',true);}}));
          $$( '[data-delete-media]' ).forEach(btn=>btn.addEventListener('click',async()=>{if(!confirm('Hapus gambar ini dari Google Drive? File yang sedang dipakai konten akan ditolak oleh server.'))return;try{await api('drive/files/'+btn.dataset.deleteMedia,{method:'DELETE'});notify('Gambar dihapus dari Drive.');loadGallery();}catch(e){notify(e.message,true);}}));
        }catch(e){gallery.innerHTML='<div class="media-warning">'+escapeHTML(e.message)+'</div>';}
      };
      const loadStatus=async()=>{
        try{
          const data=await api('drive/status');
          if(!data.configured){
            statusEl.innerHTML='<div class="media-warning"><b>Konfigurasi OAuth belum lengkap.</b><br />Tambahkan GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, dan GOOGLE_DRIVE_TOKEN_KEY sebagai secrets di Cloudflare Pages, lalu deploy ulang.</div>';
            uploadPanel.hidden=true;return;
          }
          if(!data.connected){
            statusEl.innerHTML='<div class="media-connect"><div><b>Google Drive belum terhubung</b><p>Hubungkan akun Google yang ditentukan agar CMS dapat menyimpan media ke folder khusus VANNDIK.</p></div><button class="action-btn" id="connectDrive">Hubungkan Google Drive ↗</button></div>';
            uploadPanel.hidden=true;$('#connectDrive').addEventListener('click',()=>{window.location.href='/api/cms/drive/connect';});return;
          }
          if(data.reauthRequired){
            statusEl.innerHTML='<div class="media-connect"><div><b>Google Drive perlu dihubungkan ulang</b><p>'+escapeHTML(data.reauthMessage||'Refresh token Google tidak dapat digunakan.')+'</p><small>File yang sudah tersimpan di Drive tidak dihapus. Hubungkan ulang akun dickv940@gmail.com untuk memulihkan akses CMS.</small></div><button class="action-btn" id="reconnectDrive">Hubungkan Ulang ↗</button></div>';
            uploadPanel.hidden=true;
            $('#reconnectDrive').addEventListener('click',()=>{window.location.href='/api/cms/drive/connect';});
            return;
          }
          statusEl.innerHTML='<div class="media-connect"><div><b><span class="drive-dot"></span> Google Drive terhubung</b><p>'+escapeHTML(data.email)+' · Folder: '+escapeHTML(data.folderName)+'</p><small>Media publik dapat ditampilkan di halaman website. Token akses disimpan terenkripsi di Cloudflare D1.</small></div><span class="status published">CONNECTED</span></div>';
          uploadPanel.hidden=false;await loadGallery();
        }catch(e){statusEl.innerHTML='<div class="media-warning">'+escapeHTML(e.message)+'</div>';uploadPanel.hidden=true;}
      };
      $('#refreshMedia').addEventListener('click',loadStatus);
      $('#uploadMedia').addEventListener('click',async()=>{
        const file=$('#mediaFile').files?.[0];if(!file){notify('Pilih gambar terlebih dahulu.',true);return;}
        const message=$('#uploadMessage');message.textContent='Mengunggah '+file.name+'...';
        const form=new FormData();form.append('file',file,file.name);
        try{await api('drive/upload',{method:'POST',body:form});message.textContent='Upload berhasil. Gambar sudah tersimpan di Google Drive.';$('#mediaFile').value='';notify('Media berhasil diunggah.');await loadGallery();}
        catch(e){message.textContent=e.message;notify(e.message,true);}
      });
      await loadStatus();
      const params=new URLSearchParams(location.search);
      if(params.get('drive')==='connected'){notify('Google Drive berhasil dihubungkan.');history.replaceState({},'',location.pathname);}
      if(params.has('drive_error')){const messages={wrong_google_account:'Login menggunakan akun dickv940@gmail.com.',consent_denied:'Izin Google Drive tidak diberikan.',oauth_not_configured:'Konfigurasi OAuth belum lengkap.',state_expired:'Sesi koneksi kedaluwarsa. Coba hubungkan kembali.',refresh_token_missing:'Google tidak mengirim refresh token. Coba hubungkan ulang dan setujui akses.',token_exchange_failed:'Google gagal memverifikasi OAuth client.'};notify(messages[params.get('drive_error')]||'Koneksi Google Drive gagal.',true);history.replaceState({},'',location.pathname);}
    }
    async function renderBackup(){
      view.innerHTML='<div class="page-head"><div><div class="eyebrow">DATA PROTECTION</div><h1>Backup & Restore</h1><p>Lindungi konten dan pengaturan VANNDIK dengan salinan data yang dapat disimpan di perangkat Anda.</p></div></div><div class="backup-grid"><div class="panel backup-card"><div class="eyebrow">EXPORT DATA</div><h3>Cadangkan data CMS</h3><p>Buat file backup JSON berisi konten website, konfigurasi tema, navigasi, bahasa, dan riwayat aktivitas admin.</p><div class="backup-includes"><span><i class="backup-check">✓</i> Artikel, berita, produk affiliate</span><span><i class="backup-check">✓</i> Game dan aplikasi / tools</span><span><i class="backup-check">✓</i> Tema global dan tema per halaman</span><span><i class="backup-check">✓</i> Navigasi, footer, dan bahasa</span><span><i class="backup-check">✓</i> Log aktivitas admin terbaru</span></div><div class="backup-actions"><button class="action-btn" id="exportBackup">↓ Unduh backup sekarang</button></div><div class="backup-meta" id="backupStatus">Backup belum dibuat pada sesi ini.</div></div><div class="panel backup-card"><div class="eyebrow">BACKUP GUIDELINE</div><h3>Strategi perlindungan data</h3><p>Gunakan backup berkala dan simpan salinan di lokasi terpisah dari website.</p><div class="backup-steps"><div class="backup-step"><strong>01</strong><span><b>Unduh backup rutin</b><small>Lakukan setiap kali ada perubahan konten penting atau minimal mingguan.</small></span></div><div class="backup-step"><strong>02</strong><span><b>Simpan dua salinan</b><small>Simpan satu di komputer dan satu lagi di Google Drive pribadi.</small></span></div><div class="backup-step"><strong>03</strong><span><b>Jaga akses admin</b><small>Jangan memasukkan password, passkey, atau token rahasia ke file backup.</small></span></div></div><div class="backup-warning"><b>Catatan penting:</b> file gambar dan media tetap berada di Google Drive folder VANNDIK Media. Backup ini berisi data dan URL media, bukan salinan file gambar. Kredensial admin, sesi login, passkey, dan token OAuth sengaja tidak diekspor.</div></div></div><div class="panel backup-card backup-history"><h3>Checklist backup</h3><p>Pastikan langkah berikut dilakukan setelah mengunduh file.</p><div class="backup-steps"><div class="backup-step"><strong>✓</strong><span><b>Periksa file JSON</b><small>Pastikan file tersimpan dan ukurannya tidak nol.</small></span></div><div class="backup-step"><strong>✓</strong><span><b>Simpan di lokasi aman</b><small>Gunakan folder backup khusus dan jangan unggah ke repositori publik.</small></span></div><div class="backup-step"><strong>✓</strong><span><b>Jangan hapus media sumber</b><small>Jaga folder Google Drive agar gambar yang direferensikan website tetap tersedia.</small></span></div></div></div>';
      $('#exportBackup').addEventListener('click',async()=>{
        const button=$('#exportBackup'),status=$('#backupStatus');
        button.disabled=true;button.textContent='Menyiapkan backup...';status.textContent='Mengambil data CMS dengan sesi admin yang aktif...';
        try{
          const data=await api('backup/export');
          const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
          const href=URL.createObjectURL(blob),link=document.createElement('a');
          const date=new Date().toISOString().slice(0,10);
          link.href=href;link.download='vanndik-cms-backup-'+date+'.json';document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(href);
          status.textContent='Backup berhasil dibuat: '+date+' · '+(data.data?.content?.length||0)+' konten · '+(data.data?.settings?.length||0)+' pengaturan.';
          notify('File backup VANNDIK berhasil diunduh.');
        }catch(error){status.textContent='Backup gagal: '+error.message;notify(error.message,true);}
        finally{button.disabled=false;button.textContent='↓ Unduh backup sekarang';}
      });
    }

    async function renderSecurity(){
      view.innerHTML='<div class="page-head"><div><div class="eyebrow">ACCOUNT PROTECTION</div><h1>Keamanan Admin</h1><p>Kelola password, passkey, biometrik perangkat, dan sesi admin.</p></div></div><div class="panel security-card"><div class="security-row"><span><b>Password admin</b><small>Password disimpan dalam bentuk hash PBKDF2-SHA256, bukan teks asli.</small></span><span class="status published">PROTECTED</span></div><div class="security-row"><span><b>Passkey / biometrik</b><small>Gunakan sidik jari, Face ID, Windows Hello, PIN perangkat, atau security key yang kompatibel.</small></span><button class="action-btn" id="addPasskey">＋ Daftarkan perangkat ini</button></div><label class="field">Password admin untuk konfirmasi pengelolaan passkey<input id="securityPasskeyPassword" type="password" autocomplete="current-password" maxlength="128" /></label><div id="passkeyList"><div class="empty-state">Memuat perangkat...</div></div></div><div class="panel security-card" style="margin-top:14px"><h3 style="margin:0 0 8px;font:700 13px Manrope">Ganti password admin</h3><p style="margin:0 0 15px;color:#8796ac;font-size:10px;line-height:1.8">Gunakan password unik 14–128 karakter. Setelah diganti, sesi login pada perangkat lain akan dicabut.</p><div class="settings-grid"><label class="field">Password saat ini<input id="securityCurrentPassword" type="password" autocomplete="current-password" maxlength="128" /></label><label class="field">Password baru<input id="securityNewPassword" type="password" autocomplete="new-password" minlength="14" maxlength="128" /></label><label class="field">Konfirmasi password baru<input id="securityConfirmPassword" type="password" autocomplete="new-password" minlength="14" maxlength="128" /></label></div><button class="action-btn" id="changeAdminPassword">Simpan password baru</button></div><div class="panel security-card" style="margin-top:14px"><h3 style="margin:0 0 8px;font:700 13px Manrope">Cabut sesi perangkat lain</h3><p style="margin:0 0 12px;color:#8796ac;font-size:10px;line-height:1.8">Jika pernah login dari perangkat bersama atau mencurigai sesi lain masih aktif, masukkan password saat ini untuk mengeluarkan perangkat lain. Perangkat yang sedang digunakan tetap masuk.</p><label class="field">Konfirmasi password saat ini<input id="revokeSessionsPassword" type="password" autocomplete="current-password" maxlength="128" /></label><button class="action-btn secondary" id="revokeOtherSessions">Keluar dari perangkat lain</button></div><div class="panel security-card" style="margin-top:14px"><h3 style="margin:0 0 8px;font:700 13px Manrope">Tips keamanan</h3><p style="margin:0;color:#8796ac;font-size:10px;line-height:1.8">Daftarkan lebih dari satu passkey agar tetap bisa masuk jika satu perangkat hilang. Aktifkan MFA pada akun Cloudflare, GitHub, dan Google. Jangan bagikan kode aktivasi, password, atau token rahasia.</p></div>';
      $('#addPasskey').addEventListener('click',async()=>{const currentPassword=$('#securityPasskeyPassword').value;if(!currentPassword){notify('Masukkan password admin saat ini untuk mendaftarkan passkey.',true);return;}try{const options=await api('passkey/register/options',{method:'POST',body:JSON.stringify({currentPassword})});const response=await startRegistration({optionsJSON:options});await api('passkey/register/verify',{method:'POST',body:JSON.stringify({response,deviceName:navigator.userAgent.includes('Android')?'Android device':navigator.userAgent.includes('iPhone')?'iPhone / iPad':'Laptop / desktop'})});$('#securityPasskeyPassword').value='';notify('Passkey berhasil didaftarkan.');renderSecurity();}catch(e){notify(e.message||'Pendaftaran passkey dibatalkan.',true);}});
      $('#changeAdminPassword').addEventListener('click',async()=>{const currentPassword=$('#securityCurrentPassword').value,newPassword=$('#securityNewPassword').value,confirmPassword=$('#securityConfirmPassword').value;if(newPassword.length<14){notify('Password baru minimal 14 karakter.',true);return;}if(newPassword!==confirmPassword){notify('Konfirmasi password baru tidak cocok.',true);return;}const button=$('#changeAdminPassword');button.disabled=true;try{const result=await api('security/password',{method:'POST',body:JSON.stringify({currentPassword,newPassword,confirmPassword})});$('#securityCurrentPassword').value='';$('#securityNewPassword').value='';$('#securityConfirmPassword').value='';notify('Password berhasil diganti. '+Number(result.otherSessionsRevoked||0)+' sesi perangkat lain dicabut.');}catch(e){notify(e.message||'Password belum dapat diganti.',true);}finally{button.disabled=false;}});
      $('#revokeOtherSessions').addEventListener('click',async()=>{const currentPassword=$('#revokeSessionsPassword').value;if(!currentPassword){notify('Masukkan password saat ini untuk konfirmasi.',true);return;}if(!confirm('Keluarkan semua sesi admin pada perangkat lain?'))return;const button=$('#revokeOtherSessions');button.disabled=true;try{const result=await api('security/sessions/revoke',{method:'POST',body:JSON.stringify({currentPassword})});$('#revokeSessionsPassword').value='';notify(Number(result.otherSessionsRevoked||0)+' sesi perangkat lain telah dicabut.');}catch(e){notify(e.message||'Sesi perangkat lain belum dapat dicabut.',true);}finally{button.disabled=false;}});
      try{const data=await api('passkeys');$('#passkeyList').innerHTML=data.items.length?data.items.map(p=>'<div class="security-row"><span><b>'+escapeHTML(p.device_name||'Perangkat')+'</b><small>Terdaftar '+escapeHTML(p.created_at)+' · terakhir digunakan '+escapeHTML(p.last_used_at||'belum pernah')+'</small></span><button class="tiny-btn danger" data-remove-passkey="'+p.id+'">Hapus</button></div>').join(''):'<div class="empty-state">Belum ada passkey. Tambahkan perangkat untuk login biometrik.</div>';$('[data-remove-passkey]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Hapus passkey perangkat ini?'))return;try{const currentPassword=$('#securityPasskeyPassword').value;if(!currentPassword){notify('Masukkan password admin saat ini untuk menghapus passkey.',true);return;}await api('passkeys/'+b.dataset.removePasskey,{method:'DELETE',body:JSON.stringify({currentPassword})});$('#securityPasskeyPassword').value='';notify('Passkey dihapus.');renderSecurity();}catch(e){notify(e.message,true);}}));}catch(e){notify(e.message,true);}
    }

    boot();
