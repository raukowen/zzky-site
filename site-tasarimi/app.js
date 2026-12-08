(async () => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  // The build places generated content alongside these five presentation files.
  if (/\/site-tasarimi\/(?:index\.html)?$/.test(location.pathname)) {
    location.replace('../site/index.html' + location.search + location.hash);
    return;
  }
  if (!window.ZZKY_DATA) {
    await new Promise(resolve => {
      const script = document.createElement('script');
      script.onload = script.onerror = resolve;
      script.src = 'data.js';
      document.head.append(script);
    });
  }
  if (!window.ZZKY_DATA) {
    $('#page-title').textContent = 'Site içeriği yüklenemedi';
    $('#content').textContent = 'Site klasörünün tamamını birlikte açın. Sorun sürerse Siteyi Hazirla dosyasını yeniden çalıştırın.';
    return;
  }
  const { pages, roots } = window.ZZKY_DATA;
  const content = $('#content'), title = $('#page-title'), mobile = $('#mobile-nav');
  const box = $('#lightbox'), search = $('#search-dialog');
  const vaultAuth = $('#vault-auth-dialog'), vaultReader = $('#vault-reader-dialog');
  const expanded = new Set(), galleryState = new Map();
  let current = '', images = [], selected = 0, lastImageButton = null, searchTrigger = null, textSize = 0;
  let pendingVaultButton = null, activeVaultObjectUrls = [];
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const route = id => '#' + encodeURIComponent(id);
  const plain = value => value.replace(/\u200b/g, '').trim();
  const fold = value => value.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fragments = new Map(Object.values(pages).map(p => {
    const template = document.createElement('template'); template.innerHTML = p.body;
    return [p.id, template.content];
  }));
  const descriptors = {
    home:'Öznesiz sanat / nesne / iz', portfolio:'Biçim / malzeme / algı', sculpture:'Nesne / mekân / dönüşüm',
    pattern:'Çizgi / yüzey / ritim', digital:'Işık / veri / beden', yazilar:'Metinler / manifestolar / tez',
    thesis:'Nesne / algı', hamleci:'Mekân / hafıza', gilama:'Malzeme / süreç', biricik:'Biriciklik / bilgi / anı',
    'gerceklik-manifesto':'Para / emek / söz', projects:'Oyun / anıt / mekân', gerceklik:'Para / emek / söz',
    'gilama-led':'Işık / form / gılama', 'urgup-gilamasi':'Anıt heykel / Ürgüp Meydanı',
    offerings:'Sahne / ses / görüntü',
    kiwina:'Kiwina Production / 2020–2023', minifest:'Kapadokya / 2022', ebm:'Elektronik müzik / Ankara',
    zemi:'Müzik / vadi / deneyim', seten:'Projection mapping / 2021', ancient:'Ses / mekân / antik izler',
    frog:'Sahne / projection mapping', '13':'Kinetik / interaktif / ses',
    experiments:'Üretim / araştırma / dönüşüm', ateliers:'Sanat / zanaat / teknoloji', labs:'Doğa / süreç / döngü',
    store:'3D Showroom / üretim', 'store-gilamaled':'Işık / heykel / showroom',
    'store-orgonit':'Rezonans / malzeme / showroom', 'store-3d-print-market':'Akustik nesneler / 3D üretim',
    contact:'Bağlantılar / iletişim'
  };
  const themes = {
    home:'earth', portfolio:'stone', sculpture:'stone', pattern:'paper', digital:'signal',
    yazilar:'reading', thesis:'reading', hamleci:'clay', gilama:'olive', biricik:'reading',
    'gerceklik-manifesto':'reading', projects:'game', gerceklik:'game',
    'gilama-led':'amber', 'urgup-gilamasi':'clay',
    offerings:'stage', kiwina:'stage', minifest:'violet',
    ebm:'cyan', zemi:'forest', seten:'amber', ancient:'amber', frog:'cyan', '13':'violet',
    experiments:'olive', ateliers:'clay', labs:'forest',
    store:'clay', 'store-gilamaled':'amber', 'store-orgonit':'clay', 'store-3d-print-market':'stone',
    contact:'paper'
  };
  const ancestors = id => { const list=[]; let p=pages[id]; while(p?.parent){list.unshift(pages[p.parent]);p=pages[p.parent]} return list; };
  const children = id => {
    const frag = fragments.get(id);
    const selectors = [...(frag?.querySelectorAll('.card, .writing-row, .showroom-enter') || [])];
    const order = selectors.map(a => decodeURIComponent(a.hash.slice(1)));
    return Object.values(pages).filter(p => p.parent===id).sort((a,b) => {
      const x=order.indexOf(a.id), y=order.indexOf(b.id);
      return (x<0?999:x)-(y<0?999:y);
    });
  };
  const pageLink = (p, extra='') => `<a href="${route(p.id)}" ${p.id===current?'aria-current="page"':''} ${extra}>${escape(p.title)}</a>`;
  const preview = (id,index=0) => {
    const imgs=fragments.get(id)?.querySelectorAll('img');
    const im=imgs?.[index] || imgs?.[0];
    if(!im)return '';
    return im.closest('.art')?.dataset.full || im.getAttribute('src');
  };
  const readingTime = id => Math.max(1,Math.ceil((fragments.get(id)?.textContent || '').split(/\s+/).length/200));
  function childList(id) {
    return '<ul class="nav-children">'+children(id).map(p=>'<li>'+pageLink(p)+(expanded.has(p.id)&&children(p.id).length?childList(p.id):'')+'</li>').join('')+'</ul>';
  }
  function navigation() {
    const trail=ancestors(current).map(p=>p.id);
    const nav='<ul class="nav-list">'+roots.map((id,index)=>{
      const p=pages[id],has=children(id).length,open=expanded.has(id);
      return `<li><div class="nav-root ${trail.includes(id)?'on-trail':''}"><span class="nav-number" aria-hidden="true">${String(index+1).padStart(2,'0')}</span>${pageLink(p)}${has?`<button data-group="${id}" aria-label="${escape(p.title)} alt sayfaları" aria-expanded="${open}">${open?'−':'+'}</button>`:''}</div>${has?`<div ${open?'':'hidden'}>${childList(id)}</div>`:''}</li>`;
    }).join('')+'</ul>';
    $('#desktop-nav').innerHTML=nav; $('#mobile-links').innerHTML=nav;
  }
  function sectionNavigation(page) {
    const group=page.parent && !children(page.id).length ? pages[page.parent] : null;
    $('#section-nav').innerHTML=group ? children(group.id).map(p=>pageLink(p)).join('') : '';
    const peers=page.parent ? children(page.parent) : roots.map(id=>pages[id]);
    const i=peers.findIndex(p=>p.id===page.id);
    const previous=peers[i-1], next=peers[i+1];
    $('#continue-nav').innerHTML=(previous?`<a href="${route(previous.id)}"><small>← Önceki</small><span>${escape(previous.title)}</span></a>`:'<span></span>')+(next?`<a href="${route(next.id)}"><small>Sonraki →</small><span>${escape(next.title)}</span></a>`:'<span></span>');
  }
  function heading(page) {
    const id=page.id, intro=$('#page-intro');
    title.textContent=id==='home'?'İÇERİSİ;':page.title;
    $('#breadcrumbs').innerHTML=ancestors(id).map(p=>pageLink(p)).join('<span aria-hidden="true"> / </span>');
    const root=ancestors(id)[0]||page;
    $('#page-index').innerHTML=`<span>${String(roots.indexOf(root.id)+1).padStart(2,'0')} / ${escape(root.title)}</span><span>${escape(descriptors[id]||'')}</span>`;
    intro.replaceChildren();
    $('.page-heading').classList.remove('has-cover','has-media');
    if(id==='home') {
      intro.innerHTML='<div class="home-masthead-accent"><div class="spatial-slot spatial-home" data-spatial="home" aria-hidden="true"></div></div>';
    } else if(page.kind==='gallery') {
      const count=content.querySelectorAll('.gallery figure').length;
      intro.innerHTML=`<p class="collection-count">${count} görsel <span>Bir görsele dokunarak yakından bakın.</span></p>`;
      if(id==='digital') {
        const player=content.querySelector('.video');
        if(player) {
          const film=document.createElement('div');film.className='gallery-film';
          const action = [...player.parentElement.querySelectorAll('.video-action')].find(link =>
            link.getAttribute('href') === player.dataset.watchUrl);
          film.append(player);
          if (action) film.append(action);
          intro.append(film);$('.page-heading').classList.add('has-media');
        }
      }
    } else if(page.parent==='yazilar') {
      intro.innerHTML=`<p class="collection-count">${readingTime(id)} dk okuma <span>${escape(descriptors[id]||'')}</span></p>`;
    } else if(id==='offerings'||id==='experiments') {
      const src=page.cover || (id==='offerings'?preview('frog',1):preview('labs',0));
      if (!src) return;
      $('.page-heading').classList.add('has-cover');
      intro.innerHTML=`<figure class="section-cover"><img src="${escape(src)}" alt="${id==='offerings'?'Frog sahne görselleri':'King of Labs'}" fetchpriority="high"></figure>`;
      intro.querySelector("img").onerror = () => { intro.replaceChildren(); $(".page-heading").classList.remove("has-cover"); };
    }
  }
  function styleCards() {
    content.querySelectorAll('.writing-row').forEach(row => {
      const id = decodeURIComponent(row.hash.slice(1));
      const meta = document.createElement('span');
      meta.className = 'writing-meta';
      const desc = descriptors[id] || '';
      meta.textContent = `${readingTime(id)} dk okuma` + (desc ? ` · ${desc}` : '');
      row.querySelector('.writing-arrow')?.before(meta);
    });
    content.querySelectorAll('.card').forEach(card=>{
      const id=decodeURIComponent(card.hash.slice(1));
      if(current==='portfolio') {
        const count = pages[id]?.kind === 'gallery'
          ? (fragments.get(id)?.querySelectorAll('.gallery figure').length || 0) + ' eser'
          : '';
        const desc = descriptors[id] || '';
        const parts = [count, desc].filter(Boolean).join(' · ');
        if (parts && !card.querySelector('.card-sub')) {
          const sub = document.createElement('small');
          sub.className = 'card-sub';
          sub.textContent = parts;
          card.append(sub);
        }
      } else if (descriptors[id] && !card.querySelector('.card-sub')) {
        const sub = document.createElement('small');
        sub.className = 'card-sub';
        sub.textContent = descriptors[id];
        card.append(sub);
      }
      if(id==='gerceklik') {
        card.querySelector('.card-monogram')?.remove();
        card.classList.remove('has-monogram');
        card.classList.add('is-featured-game');
        const graphic=document.createElement('div'); graphic.className='game-diagram';graphic.setAttribute('aria-hidden','true');
        graphic.innerHTML='<div class="spatial-slot spatial-game" data-spatial="game" aria-hidden="true"></div><i></i><span>Emek</span><span>Söz</span><span>Para</span><span>Gerçeklik</span>';
        card.prepend(graphic);
      }
    });
  }

  // --- Pure-JS SHA-256 + RFC 8439 ChaCha20 Vault Engine (file://, http://, https://) ---
  const SHA256_K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ]);
  function sha256Bytes(msg) {
    const len = msg.length;
    const total = ((len + 9 + 63) & ~63);
    const pad = new Uint8Array(total);
    pad.set(msg);
    pad[len] = 0x80;
    const dv = new DataView(pad.buffer);
    const bitHi = Math.floor((len * 8) / 0x100000000);
    const bitLo = (len * 8) >>> 0;
    dv.setUint32(total - 8, bitHi, false);
    dv.setUint32(total - 4, bitLo, false);
    let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
    const w = new Uint32Array(64);
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const x = w[i-15], y = w[i-2];
        const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
      }
      let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h=g; g=f; f=e; e=(d + t1) >>> 0; d=c; c=b; b=a; a=(t1 + t2) >>> 0;
      }
      h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
      h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
    }
    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    [h0,h1,h2,h3,h4,h5,h6,h7].forEach((v,i) => odv.setUint32(i * 4, v, false));
    return out;
  }
  const hexToBytes = hex => {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  };
  const bytesToHex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  function deriveVaultKey(password, saltHex) {
    const salt = hexToBytes(saltHex);
    const pw = new TextEncoder().encode(password);
    const init = new Uint8Array(salt.length + 1 + pw.length);
    init.set(salt, 0); init[salt.length] = 0x3a; init.set(pw, salt.length + 1);
    let h = sha256Bytes(init);
    const roundBuf = new Uint8Array(32 + salt.length);
    roundBuf.set(salt, 32);
    for (let i = 0; i < 4095; i++) {
      roundBuf.set(h, 0);
      h = sha256Bytes(roundBuf);
    }
    const vPre = new TextEncoder().encode('verify:');
    const vBuf = new Uint8Array(vPre.length + 32 + salt.length);
    vBuf.set(vPre, 0); vBuf.set(h, vPre.length); vBuf.set(salt, vPre.length + 32);
    return { key: h, verify: bytesToHex(sha256Bytes(vBuf)).slice(0, 24) };
  }
  function chacha20Xor(data, keyBytes, nonceBytes) {
    const kdv = new DataView(keyBytes.buffer, keyBytes.byteOffset, 32);
    const ndv = new DataView(nonceBytes.buffer, nonceBytes.byteOffset, 12);
    const base = new Uint32Array(16);
    base[0]=0x61707865; base[1]=0x3320646e; base[2]=0x79622d32; base[3]=0x6b206574;
    for (let i = 0; i < 8; i++) base[4 + i] = kdv.getUint32(i * 4, true);
    for (let i = 0; i < 3; i++) base[13 + i] = ndv.getUint32(i * 4, true);
    const out = new Uint8Array(data.length);
    const w = new Uint32Array(16);
    const blockBytes = new Uint8Array(64);
    const bdv = new DataView(blockBytes.buffer);
    const qr = (a,b,c,d) => {
      let x;
      w[a]=(w[a]+w[b])>>>0; x=w[d]^w[a]; w[d]=((x<<16)|(x>>>16))>>>0;
      w[c]=(w[c]+w[d])>>>0; x=w[b]^w[c]; w[b]=((x<<12)|(x>>>20))>>>0;
      w[a]=(w[a]+w[b])>>>0; x=w[d]^w[a]; w[d]=((x<<8)|(x>>>24))>>>0;
      w[c]=(w[c]+w[d])>>>0; x=w[b]^w[c]; w[b]=((x<<7)|(x>>>25))>>>0;
    };
    let counter = 1;
    for (let off = 0; off < data.length; off += 64) {
      base[12] = counter >>> 0;
      w.set(base);
      for (let r = 0; r < 10; r++) {
        qr(0,4,8,12); qr(1,5,9,13); qr(2,6,10,14); qr(3,7,11,15);
        qr(0,5,10,15); qr(1,6,11,12); qr(2,7,8,13); qr(3,4,9,14);
      }
      for (let i = 0; i < 16; i++) bdv.setUint32(i * 4, (w[i] + base[i]) >>> 0, true);
      const end = Math.min(64, data.length - off);
      for (let j = 0; j < end; j++) out[off + j] = data[off + j] ^ blockBytes[j];
      counter++;
    }
    return out;
  }
  const getVaultPassword = () => {
    try { return sessionStorage.getItem('zzky_vault_pw') || ''; } catch { return ''; }
  };
  const setVaultPassword = pw => {
    try {
      if (pw) sessionStorage.setItem('zzky_vault_pw', pw);
      else sessionStorage.removeItem('zzky_vault_pw');
    } catch {}
  };
  function syncVaultUI() {
    const firstBtn = content.querySelector('.vault-item');
    if (!firstBtn) return;
    const saved = getVaultPassword();
    let unlocked = false;
    if (saved) {
      const { verify } = deriveVaultKey(saved, firstBtn.dataset.vaultSalt);
      unlocked = verify === firstBtn.dataset.vaultVerify;
      if (!unlocked) setVaultPassword('');
    }
    content.querySelectorAll('.vault-item').forEach(btn => {
      btn.dataset.unlocked = String(unlocked);
      const icon = btn.querySelector('.vault-icon');
      const cta = btn.querySelector('.vault-cta');
      if (icon) icon.textContent = unlocked ? '🔓' : '🔒';
      if (cta) cta.textContent = unlocked ? 'Belgeyi aç →' : 'Şifre ile aç →';
    });
    const manageBtn = content.querySelector('[data-vault-manage]');
    if (manageBtn) {
      manageBtn.dataset.unlocked = String(unlocked);
      manageBtn.textContent = unlocked ? '🔓 Kilit Açık · Kilitle' : 'Şifre gir';
    }
  }
  function revokeVaultBlobs() {
    activeVaultObjectUrls.forEach(u => URL.revokeObjectURL(u));
    activeVaultObjectUrls = [];
  }
  async function openVaultDocument(btn, password) {
    const { key, verify } = deriveVaultKey(password, btn.dataset.vaultSalt);
    if (verify !== btn.dataset.vaultVerify) return false;
    setVaultPassword(password);
    syncVaultUI();
    revokeVaultBlobs();
    $('#vault-reader-badge').textContent = `${btn.dataset.vaultExt} · ${btn.dataset.vaultSize}`;
    $('#vault-reader-title').textContent = btn.dataset.vaultTitle;
    $('#vault-open-tab').hidden = true;
    $('#vault-download').hidden = true;
    $('#vault-reader-body').innerHTML = '<div class="vault-loading">Şifreli belge çözülüyor…</div>';
    if (!vaultReader.open) vaultReader.showModal();
    try {
      const resp = await fetch(btn.dataset.vaultSrc);
      if (!resp.ok) throw new Error('Dosya yüklenemedi');
      const encBytes = new Uint8Array(await resp.arrayBuffer());
      const plainBytes = chacha20Xor(encBytes, key, hexToBytes(btn.dataset.vaultNonce));
      const metaLen = new DataView(plainBytes.buffer, plainBytes.byteOffset, 4).getUint32(0, true);
      const metaJson = new TextDecoder().decode(plainBytes.subarray(4, 4 + metaLen));
      const meta = JSON.parse(metaJson);
      const rawFile = plainBytes.subarray(4 + metaLen);
      const blob = new Blob([rawFile], { type: meta.mime || 'application/octet-stream' });
      const blobUrl = URL.createObjectURL(blob);
      activeVaultObjectUrls.push(blobUrl);
      const dl = $('#vault-download');
      dl.href = blobUrl;
      dl.download = meta.name || btn.dataset.vaultName || 'belge';
      dl.hidden = false;
      const openTab = $('#vault-open-tab');
      if (meta.kind === 'pdf') {
        openTab.href = blobUrl;
        openTab.hidden = false;
        $('#vault-reader-body').innerHTML = `<iframe class="vault-pdf-frame" src="${escape(blobUrl)}" title="${escape(meta.title || meta.name)}"></iframe>`;
      } else if (meta.kind === 'image') {
        openTab.href = blobUrl;
        openTab.hidden = false;
        $('#vault-reader-body').innerHTML = `<figure class="vault-image-view"><img src="${escape(blobUrl)}" alt="${escape(meta.title || '')}"></figure>`;
      } else if (meta.html) {
        $('#vault-reader-body').innerHTML = meta.html;
      } else {
        $('#vault-reader-body').innerHTML = '<div class="vault-loading"><p>Bu dosya tarayıcı içinde önizlenemiyor. Sağ üstteki <strong>Dosyayı İndir ↓</strong> düğmesiyle bilgisayarınıza kaydedebilirsiniz.</p></div>';
      }
    } catch {
      $('#vault-reader-body').innerHTML = '<div class="vault-loading"><p>Şifreli dosya okunamadı. Lütfen yerel HTTP önizleme sunucusu veya web yayını üzerinden deneyin.</p></div>';
    }
    return true;
  }
  function promptVaultAuth(targetBtn = null) {
    pendingVaultButton = targetBtn;
    const err = $('#vault-auth-error');
    err.hidden = true;
    $('#vault-password').value = '';
    const desc = $('#vault-auth-desc');
    desc.textContent = targetBtn
      ? `“${targetBtn.dataset.vaultTitle}” dokümanını görüntülemek için erişim şifresini girin.`
      : 'Laboratuvar araştırma ve üretim dokümanlarının kilidini açmak için şifreyi girin.';
    vaultAuth.showModal();
    $('#vault-password').focus();
  }

  function setupExhibitions() {
    const list = content.querySelector('.exhibitions');
    const items = list.querySelectorAll(':scope > p');
    if (items.length <= 8) return;
    const toggle = document.createElement('button');
    toggle.className = 'disclosure';
    list.append(toggle);
    function expand(open) {
      items.forEach((item,i) => item.hidden = !open && i >= 8);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Daralt ↑' : 'Tüm sergileri göster (' + items.length + ') ↓';
    }
    toggle.onclick = () => expand(toggle.getAttribute('aria-expanded') !== 'true');
    expand(false);
  }

  function setupGameModes(panel) {
    const essay = content.querySelector('.prose');
    const bar = document.createElement('div');
    bar.className = 'game-modes';
    bar.setAttribute('role','group');
    bar.setAttribute('aria-label','Görünüm');
    panel.before(bar);
    for (const [mode,label] of [['play','Etkileşimli Sistem (Oyna)'],['read','Manifesto (1.1–1.5)'],['both','Birlikte']]) {
      const button = document.createElement('button');
      button.textContent = label;
      button.setAttribute('aria-pressed', String(mode === 'both'));
      button.onclick = () => {
        panel.hidden = mode === 'read';
        essay.hidden = mode === 'play';
        const toc = document.querySelector('.page-toc');
        if (toc) toc.hidden = essay.hidden;
        bar.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed',String(b === button)));
      };
      bar.append(button);
    }
    bar.insertAdjacentHTML('beforeend','<a href="#gerceklik-manifesto">Manifesto · PORTFOLIO / Yazılar ↗</a>');
  }

  function setupContact() {
    const directory = content.querySelector('.contact');
    const rows = [...directory.children];
    function column(title) {
      const section = document.createElement('section');
      const heading = document.createElement('h2');
      heading.textContent = title;
      section.append(heading);
      directory.append(section);
      return section;
    }
    const social = column('Kanallar & Sosyal Ağlar'), mail = column('E-posta');
    const platforms = {'linktr.ee':'Linktree','twitter.com':'X / Twitter','x.com':'X / Twitter','youtube.com':'YouTube','instagram.com':'Instagram'};
    let previous = '';
    rows.forEach(row => {
      const link = row.querySelector('a');
      const isMail = link?.protocol === 'mailto:';
      (isMail || row.textContent.trim() === 'Mail' ? mail : social).append(row);
      if (!link) return;
      if (link.href === previous && row.textContent.trim() === link.textContent.trim()) row.hidden = true;
      previous = link.href;
      if (isMail) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'copy-mail';
        button.dataset.copy = link.href.slice(7);
        button.textContent = 'Kopyala';
        button.setAttribute('aria-live','polite');
        button.onclick = async () => {
          try {
            await navigator.clipboard.writeText(button.dataset.copy);
            button.textContent = 'Kopyalandı ✓';
          } catch {
            const range = document.createRange();
            range.selectNodeContents(link);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            button.textContent = document.execCommand('copy') ? 'Kopyalandı ✓' : 'Adresi seçip kopyalayın';
          }
        };
        row.append(button);
      } else {
        const label = platforms[link.hostname.replace(/^www\./,'')];
        if (label) link.dataset.platform = label;
      }
    });
  }

  function setupPageContent() {
    if (current === 'portfolio') setupExhibitions();
    if (current === 'contact') setupContact();
    if (current === 'kiwina') content.querySelectorAll('.event-lead').forEach(lead => {
      const source = lead.querySelector('h3 a, :scope > a');
      if (!source) return;
      const pill = source.cloneNode(false);
      pill.className = 'event-action';
      pill.textContent = 'Kaydı aç ↗';
      lead.append(pill);
    });
    syncVaultUI();
  }

  function gallerySetup() {
    const figures=[...content.querySelectorAll('.gallery figure')];
    if(figures.length<12)return;
    const state=galleryState.get(current)||{limit:24,density:current==='sculpture'?'close':'overview'};
    galleryState.set(current,state);content.dataset.density=state.density;
    const toolbar=document.createElement('div');toolbar.className='gallery-toolbar';
    toolbar.innerHTML=`<span class="gallery-status" role="status"></span><div role="group" aria-label="Galeri görünümü"><button data-density="close" aria-pressed="${state.density==='close'}">Yakın</button><button data-density="overview" aria-pressed="${state.density==='overview'}">Genel</button></div>`;
    content.querySelector('.gallery').before(toolbar);
    const more=document.createElement('div');more.className='gallery-more';
    more.innerHTML='<button data-more>24 görsel daha ↓</button><button data-all>Tümünü göster</button>';
    content.querySelectorAll('.gallery')[content.querySelectorAll('.gallery').length-1].after(more);
    updateGallery();
  }
  function updateGallery() {
    const state=galleryState.get(current);if(!state)return;
    const figs=[...content.querySelectorAll('.gallery figure')];
    figs.forEach((fig,i)=>fig.hidden=i>=state.limit);
    const shown=Math.min(state.limit,figs.length);
    content.querySelector('.gallery-status').textContent=`${shown} / ${figs.length} görsel`;
    content.querySelector('[data-more]').textContent = Math.min(24, figs.length-shown) + ' görsel daha ↓';
    content.querySelector('.gallery-more').hidden=shown===figs.length;
    content.dataset.density=state.density;
    content.querySelectorAll('[data-density]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.density===state.density)));
  }
  function productionSetup() {
    if(!['offerings','kiwina'].includes(current))return;
    const profile=content.querySelector(':scope > .prose');
    if(profile) {
      profile.classList.add('production-profile');
      const service=document.createElement('div');service.className='service-lines';
      while(profile.firstElementChild && profile.firstElementChild.tagName!=='H2')service.append(profile.firstElementChild);
      profile.prepend(service);
    }
    if(current==='offerings') {
      const cards=content.querySelector(':scope > .cards');
      cards?.classList.add('production-cards');
    }
    const chronology=content.querySelector('.offerings-chronology');if(!chronology)return;
    const toolbar=document.createElement('div');toolbar.className='event-toolbar';
    toolbar.innerHTML='<label>Yıl<select id="event-year" aria-label="Yıl"><option value="all">Tüm yıllar</option></select></label><label>Etkinlik ara<input id="event-search" type="search" placeholder="Sanatçı, etkinlik, mekân…"></label><span id="event-count" role="status"></span>';
    chronology.querySelector('h2').after(toolbar);
    chronology.querySelectorAll('.offering-event').forEach(e=>e.dataset.year=e.querySelector('h3')?.textContent.slice(0,4)||'');
    const years=[...new Set([...chronology.querySelectorAll('.offering-event')].map(e=>e.dataset.year))].filter(Boolean).sort();
    years.forEach(year=>$('#event-year').add(new Option(year,year)));
    $('#event-count').textContent=chronology.querySelectorAll('.offering-event').length+' etkinlik';
    const empty=document.createElement('p');empty.id='event-empty';empty.textContent='Eşleşen etkinlik yok.';empty.hidden=true;chronology.append(empty);
  }
  function filterEvents() {
    const query=fold($('#event-search').value),year=$('#event-year').value;let count=0;
    content.querySelectorAll('.offering-event').forEach(e=>{
      e.hidden=(year!=='all'&&e.dataset.year!==year)||!fold(e.textContent).includes(query);if(!e.hidden)count++;
    });
    $('#event-count').textContent=`${count} etkinlik`;$('#event-empty').hidden=count!==0;
  }
  function selectGame(src,label,revision='') {
    const frame=content.querySelector('.game-frame');if(!frame)return;
    let target=src;
    if(revision){const url=new URL(src,location.href);url.searchParams.set('v',revision);target=url.href}
    frame.src=target;content.querySelector('.game-open').href=target;
    const note=content.querySelector('.game-status');if(note)note.textContent=label+' açık.';
    content.querySelectorAll('[data-game-src]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.gameSrc===src)));
  }
  function gameSetup() {
    const panel=content.querySelector('.game-panel');if(!panel)return;
    const remote=panel.querySelector('[data-game-src^="https:"]');if(!remote)return;
    setupGameModes(panel);
    const local=panel.querySelector('[data-game-src$="oyun/index.html"]');
    const frame=panel.querySelector('.game-frame');
    const note=panel.querySelector('.game-status');
    remote.disabled=true;remote.setAttribute('aria-pressed','false');
    if(location.protocol==='file:'||navigator.onLine===false){
      if(local)selectGame(local.dataset.gameSrc,local.textContent);
      return;
    }
    if(local)local.setAttribute('aria-pressed','false');
    if(frame)frame.src='about:blank';
    if(note)note.textContent='Güncel yayın bağlanıyor…';
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),2500);
    fetch(new URL('zzky-game-version.json',remote.dataset.gameSrc),{cache:'no-store',signal:controller.signal})
      .then(r=>r.ok?r.json():Promise.reject())
      .then(version=>{
        if(version.application!=='gerceklik-oyunu'||!panel.isConnected)return Promise.reject();
        remote.disabled=false;
        const rev=/^[a-f0-9]{7,64}$/i.test(version.revision||'')?version.revision:'';
        remote.dataset.gameRevision=rev;
        if(panel.dataset.manualGame!=='true')selectGame(remote.dataset.gameSrc,remote.textContent,rev);
      }).catch(()=>{
        if(!panel.isConnected||panel.dataset.manualGame==='true')return;
        if(local)selectGame(local.dataset.gameSrc,local.textContent);
      }).finally(()=>clearTimeout(timer));
  }
  function pageTools(page) {
    const tools=$('#page-tools');tools.replaceChildren();
    const reading = page.parent === 'yazilar' || page.id === 'home';
    let headings=[...content.querySelectorAll('.prose h2')];
    if(page.id==='zemi')headings=[];
    if(page.id==='gerceklik') {
      content.querySelectorAll('.prose p').forEach(p=>{
        if(/^1\.\d+\s/.test(p.textContent)&&p.textContent.length<130) {
          const h=document.createElement('h2');h.innerHTML=p.innerHTML;if(p.dataset.text)h.dataset.text=p.dataset.text;p.replaceWith(h);
        }
      });
      headings=[...content.querySelectorAll('.prose h2')];
    }
    if(headings.length>=3) {
      headings.forEach((h,i)=>{h.id='part-'+i;h.tabIndex=-1});
      const toc=document.createElement('details');toc.className='page-toc';
      toc.innerHTML='<summary>Bu sayfada <span>'+headings.length+' bölüm</span></summary><div>'+headings.map((h,i)=>`<button data-jump="part-${i}">${escape(plain(h.textContent))}</button>`).join('')+'</div>';
      tools.append(toc);
    }
    if(reading) {
      const controls=document.createElement('div');controls.className='reading-tools';
      controls.innerHTML='<span>Yazı boyutu</span><button data-text-size="-1" aria-label="Yazıyı küçült">A−</button><button data-text-size="1" aria-label="Yazıyı büyüt">A+</button>';
      tools.append(controls);updateReadingSize();
    }
  }
  function updateReadingSize() {
    document.body.style.setProperty('--reading-size',`${18+textSize*2}px`);
    const small=$('[data-text-size="-1"]'),large=$('[data-text-size="1"]');
    if(small)small.disabled=textSize===-1;if(large)large.disabled=textSize===2;
  }
  function render() {
    if(location.hash==='#main')return;
    let id;try{id=decodeURIComponent(location.hash.slice(1))||'home'}catch{id='home'}
    const openEssay = id === 'home-essay';
    if (openEssay) id = 'home';
    current=id;
    if(box.open)box.close();if(mobile.open)mobile.close();if(search.open)search.close();
    if(vaultAuth?.open)vaultAuth.close();if(vaultReader?.open)vaultReader.close();
    document.body.dataset.page=id;
    document.body.dataset.section=ancestors(id)[0]?.id||id;
    document.body.dataset.theme=themes[id]||themes[ancestors(id)[0]?.id]||'earth';
    document.body.dataset.reading=String(pages[id]?.parent==='yazilar' || id==='home');
    content.removeAttribute('data-density');$('#page-intro').replaceChildren();$('#page-tools').replaceChildren();$('#section-nav').replaceChildren();$('#continue-nav').replaceChildren();
    if(!pages[id]) {
      title.textContent='ZZKY';content.innerHTML='<p class="unavailable">Sayfa bulunamadı.</p><a href="#home">HOME ↗</a>';
      $('#breadcrumbs').replaceChildren();$('#page-index').replaceChildren();$('.page-heading').classList.remove('has-cover','has-media');
    } else {
      const page=pages[id];
      expanded.clear();ancestors(id).forEach(p=>expanded.add(p.id));if(children(id).length)expanded.add(id);
      const body=fragments.get(id).cloneNode(true);
      body.querySelectorAll('.video iframe').forEach(frame=>{
        frame.dataset.videoSrc=frame.getAttribute('src');
        frame.removeAttribute('src');
        frame.hidden=true;
      });
      content.replaceChildren(body);
      heading(page);setupPageContent();styleCards();productionSetup();gallerySetup();pageTools(page);sectionNavigation(page);gameSetup();
      if(location.protocol==='file:'&&document.querySelector('main .video')) {
        $('#page-tools').insertAdjacentHTML('beforeend','<p class="video-file-note">Video burada açılmazsa altındaki YouTube bağlantısından izleyebilirsiniz.</p>');
      }
      document.title=page.title+' | ZZKY';
    }
    navigation();window.scrollTo({top:0,behavior:'instant'});title.focus({preventScroll:true});
    document.dispatchEvent(new CustomEvent('zzky:render'));
    if (openEssay) document.querySelector('[data-open-essay]')?.click();
  }
  function showImage(index) {
    if(!images.length)return;
    selected=(index+images.length)%images.length;
    const b=images[selected],im=$('#lightbox-image');
    const w = Number(b.dataset.w), h = Number(b.dataset.h);
    if (w > 0 && h > 0 && Math.max(w,h) < 600) im.style.setProperty('--lb-max-w', Math.round(w * 1.55) + 'px');
    else im.style.removeProperty('--lb-max-w');
    im.src=b.dataset.full;im.alt=b.dataset.caption||b.querySelector('img').alt;
    $('#lightbox-caption').textContent=b.dataset.caption;
    $('#lightbox-counter').textContent=(selected+1)+' / '+images.length;
    $('#previous').disabled=images.length<2;$('#next').disabled=images.length<2;
  }
  const searchIndex=Object.values(pages).map(p=>({page:p,text:fold(fragments.get(p.id).textContent)}));
  function searchPages() {
    const q=fold($('#site-search').value.trim());
    const results=searchIndex.filter(r=>!q||fold(r.page.title).includes(q)||r.text.includes(q)).sort((a,b)=>Number(fold(b.page.title).includes(q))-Number(fold(a.page.title).includes(q)));
    $('#search-status').textContent=`${results.length} sayfa`;
    $('#search-results').innerHTML=results.length?results.map(({page:p})=>`<a href="${route(p.id)}"><small>${escape(ancestors(p.id).map(a=>a.title).join(' / ')||'ZZKY')}</small><span>${escape(p.title)} <b>↗</b></span></a>`).join(''):'<p>Eşleşen sayfa yok. Başka bir kelime deneyin.</p>';
  }
  function openSearch(trigger) {
    if(mobile.open)mobile.close();searchTrigger=trigger||document.activeElement;
    $('#site-search').value='';searchPages();search.showModal();$('#site-search').focus();
  }
  document.addEventListener('click',event=>{
    const target=event.target;
    const vaultBtn = target.closest('.vault-item');
    if (vaultBtn) {
      const saved = getVaultPassword();
      if (saved) {
        openVaultDocument(vaultBtn, saved).then(ok => { if (!ok) promptVaultAuth(vaultBtn); });
      } else {
        promptVaultAuth(vaultBtn);
      }
      return;
    }
    const vaultManage = target.closest('[data-vault-manage]');
    if (vaultManage) {
      if (vaultManage.dataset.unlocked === 'true') {
        setVaultPassword('');
        syncVaultUI();
      } else {
        promptVaultAuth(null);
      }
      return;
    }
    const version=target.closest('[data-game-src]');
    if(version && version.getAttribute('aria-pressed')==='true')return;
    if(version){const p=version.closest('.game-panel');if(p)p.dataset.manualGame='true';selectGame(version.dataset.gameSrc,version.textContent,version.dataset.gameRevision);return}
    const group=target.closest('[data-group]');
    if(group){const id=group.dataset.group,nav=group.closest('nav');expanded.has(id)?expanded.delete(id):expanded.add(id);navigation();nav.querySelector(`[data-group="${id}"]`)?.focus({preventScroll:true});return}
    const searchOpen=target.closest('[data-search-open]');if(searchOpen){openSearch(searchOpen);return}
    const jump=target.closest('[data-jump]');
    if(jump){const dest=document.getElementById(jump.dataset.jump);jump.closest('details').open=false;dest.scrollIntoView({behavior:reduced()?'instant':'smooth',block:'start'});dest.focus({preventScroll:true});return}
    const size=target.closest('[data-text-size]');if(size){textSize=Math.min(2,Math.max(-1,textSize+Number(size.dataset.textSize)));updateReadingSize();return}
    const density=target.closest('button[data-density]');if(density){galleryState.get(current).density=density.dataset.density;updateGallery();return}
    const more=target.closest('[data-more],[data-all]');if(more){const state=galleryState.get(current);const firstNew=content.querySelector('.gallery figure[hidden] .art');state.limit=more.hasAttribute('data-all')?Infinity:state.limit+24;updateGallery();firstNew?.focus();return}
    const top=target.closest('[data-top]');if(top){window.scrollTo({top:0,behavior:reduced()?'instant':'smooth'});title.focus({preventScroll:true});return}
    const lang=target.closest('[data-language]');
    if(lang){content.querySelectorAll('[data-lang]').forEach(el=>el.hidden=el.dataset.lang!==lang.dataset.language);content.querySelectorAll('[data-language]').forEach(b=>b.setAttribute('aria-pressed',String(b===lang)));title.textContent=lang.dataset.language==='en'?'INSIDE;':'İÇERİSİ;';document.documentElement.lang=lang.dataset.language;return}
    const art=target.closest('.art');
    if(art){images=[...content.querySelectorAll('.art')].filter(b=>!b.closest('[hidden]'));lastImageButton=art;showImage(images.indexOf(art));box.showModal();return}
    const close=target.closest('[data-close]');if(close)close.closest('dialog').close();
    const same=target.closest('a[href^="#"]');
    if(same&&same.hash===location.hash){if(mobile.open)mobile.close();if(search.open)search.close()}
  });
  document.addEventListener('input',e=>{if(e.target.id==='site-search')searchPages();if(e.target.id==='event-search')filterEvents()});
  document.addEventListener('change',e=>{if(e.target.id==='event-year')filterEvents()});
  document.addEventListener('keydown',e=>{
    if (e.key === 'Escape') {
      const dialog = [vaultReader,vaultAuth,search,box,mobile].find(d => d?.open);
      if (dialog) { e.preventDefault(); dialog.close(); return; }
    }
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!box.open){e.preventDefault();if(!search.open)openSearch()}
  });
  $('#menu-open').addEventListener('click',()=>mobile.showModal());
  $('#previous').addEventListener('click',()=>showImage(selected-1));$('#next').addEventListener('click',()=>showImage(selected+1));
  box.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'){e.preventDefault();showImage(selected-1)}if(e.key==='ArrowRight'){e.preventDefault();showImage(selected+1)}});
  box.addEventListener('close',()=>lastImageButton?.isConnected&&lastImageButton.focus({preventScroll:true}));
  search.addEventListener('close',()=>searchTrigger?.isConnected&&searchTrigger.focus({preventScroll:true}));
  $('#vault-auth-form').addEventListener('submit', async e => {
    e.preventDefault();
    const pw = $('#vault-password').value.trim();
    const checkBtn = pendingVaultButton || content.querySelector('.vault-item');
    if (!pw || !checkBtn) {
      $('#vault-auth-error').hidden = false;
      return;
    }
    const { verify } = deriveVaultKey(pw, checkBtn.dataset.vaultSalt);
    if (verify !== checkBtn.dataset.vaultVerify) {
      $('#vault-auth-error').hidden = false;
      $('#vault-password').select();
      return;
    }
    setVaultPassword(pw);
    syncVaultUI();
    const toOpen = pendingVaultButton;
    pendingVaultButton = null;
    vaultAuth.close();
    if (toOpen) await openVaultDocument(toOpen, pw);
  });
  vaultReader.addEventListener('close', () => {
    $('#vault-reader-body').replaceChildren();
    revokeVaultBlobs();
  });
  [mobile,box,search,vaultAuth,vaultReader].forEach(d=>d.addEventListener('click',e=>{if(d===box && (e.target===d || e.target.classList.contains('lightbox-stage'))) { d.close(); return; } if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()}}));
  window.addEventListener('hashchange',()=>{document.documentElement.lang='tr';render()});
  render();
  if(['127.0.0.1','localhost'].includes(location.hostname)&&new URLSearchParams(location.search).has('izle')) {
    let revision='';
    setInterval(async()=>{
      try {
        const response=await fetch('guncelleme.json',{cache:'no-store'});if(!response.ok)return;
        const value=await response.json();
        if(revision&&revision!==value.version)location.reload();
        revision=value.version;
      } catch {}
    },1800);
  }
})();
