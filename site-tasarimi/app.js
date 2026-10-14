(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  if (!window.ZZKY_DATA) {
    if (/\/site-tasarimi\/index\.html$/.test(location.pathname)) {
      location.replace('../site/index.html' + location.hash);
      return;
    }
    $('#page-title').textContent = 'Site içeriği yüklenemedi';
    $('#content').textContent = 'Site klasörünün tamamını birlikte açın. Sorun sürerse Siteyi Hazirla dosyasını yeniden çalıştırın.';
    return;
  }
  const { pages, roots } = window.ZZKY_DATA;
  const content = $('#content'), title = $('#page-title'), mobile = $('#mobile-nav');
  const box = $('#lightbox'), search = $('#search-dialog');
  const expanded = new Set(), galleryState = new Map();
  let current = '', images = [], selected = 0, lastImageButton = null, searchTrigger = null, textSize = 0;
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
    home:'Nesne / iz / hareket', portfolio:'Biçim / malzeme / algı', sculpture:'Nesne / mekân / dönüşüm',
    pattern:'Çizgi / yüzey / ritim', digital:'Işık / veri / beden', yazilar:'Metinler / manifestolar / tez',
    thesis:'Nesne / algı', hamleci:'Mekân / hafıza', gilama:'Malzeme / süreç', biricik:'Biriciklik / bilgi / anı',
    projects:'Oyun / ilişki / gerçeklik', gerceklik:'Para / emek / söz', offerings:'Sahne / ses / görüntü',
    kiwina:'Kiwina Production / 2020–2023', minifest:'Kapadokya / 2022', ebm:'Elektronik müzik / Ankara',
    zemi:'Müzik / vadi / deneyim', seten:'Projection mapping / 2021', ancient:'Ses / mekân / antik izler',
    frog:'Sahne / projection mapping', '13':'Kinetik / interaktif / ses',
    experiments:'Üretim / araştırma / dönüşüm', ateliers:'Sanat / zanaat / teknoloji', labs:'Doğa / süreç / döngü',
    store:'Showrooms', contact:'Bağlantılar / iletişim'
  };
  const themes = {
    home:'earth', portfolio:'stone', sculpture:'stone', pattern:'paper', digital:'signal',
    yazilar:'reading', thesis:'reading', hamleci:'clay', gilama:'olive', biricik:'reading',
    projects:'game', gerceklik:'game', offerings:'stage', kiwina:'stage', minifest:'violet',
    ebm:'cyan', zemi:'forest', seten:'amber', ancient:'amber', frog:'cyan', '13':'violet',
    experiments:'olive', ateliers:'clay', labs:'forest', store:'clay', contact:'paper'
  };
  const ancestors = id => { const list=[]; let p=pages[id]; while(p?.parent){list.unshift(pages[p.parent]);p=pages[p.parent]} return list; };
  const children = id => {
    const order = [...(fragments.get(id)?.querySelectorAll('.card') || [])].map(a => decodeURIComponent(a.hash.slice(1)));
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
    return '<ul class="nav-children">'+children(id).map(p=>'<li>'+pageLink(p)+(p.id!=='yazilar'&&children(p.id).length?childList(p.id):'')+'</li>').join('')+'</ul>';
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
    const group=page.parent ? pages[page.parent] : (children(page.id).length ? page : null);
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
      const full=page.cover || preview('home');
      const caption=page.cover_caption || '';
      intro.innerHTML=`<div class="home-copy"><p class="home-quote">Yaşam mekanın hareketidir.<br>Güzellik mekanın izidir.</p><div class="home-entry"><a href="#portfolio">İşlere bak <span>↗</span></a><a href="#yazilar">Yazıları oku <span>↗</span></a></div></div><figure class="home-work"><a href="#sculpture" aria-label="Heykel çalışmalarına bak"><img src="${escape(full)}" alt="${escape(caption)}" fetchpriority="high"></a><figcaption>${escape(caption)} <span>↗</span></figcaption></figure>`;
      const exploration=document.createElement('nav'); exploration.className='home-explore'; exploration.setAttribute('aria-label','Keşfet');
      exploration.innerHTML=[['sculpture',17],['pattern',54],['digital',5]].map(([id,index])=>`<a href="${route(id)}"><img src="${escape(pages[id].cover || preview(id,index))}" alt="" loading="lazy"><span>${escape(pages[id].title)} <b>↗</b></span></a>`).join('');
      content.prepend(exploration);
    } else if(page.kind==='gallery') {
      const count=content.querySelectorAll('.gallery figure').length;
      intro.innerHTML=`<p class="collection-count">${count} görsel <span>Bir görsele dokunarak yakından bakın.</span></p>`;
      if(id==='digital') {
        const player=content.querySelector('.video');
        if(player) {
          const film=document.createElement('div');film.className='gallery-film';
          const action=player.nextElementSibling,source=action?.nextElementSibling;
          film.append(player);if(action?.classList.contains('video-action'))film.append(action);
          if(source?.tagName==='P')film.append(source);
          intro.append(film);$('.page-heading').classList.add('has-media');
        }
      }
    } else if(page.parent==='yazilar') {
      intro.innerHTML=`<p class="collection-count">${readingTime(id)} dk okuma <span>${escape(descriptors[id]||'')}</span></p>`;
    } else if(id==='offerings'||id==='experiments') {
      const src=page.cover || (id==='offerings'?preview('frog',1):preview('labs',0));
      $('.page-heading').classList.add('has-cover');
      intro.innerHTML=`<figure class="section-cover"><img src="${escape(src)}" alt="${id==='offerings'?'Frog sahne görselleri':'King of Labs'}" fetchpriority="high"></figure>`;
    }
  }
  function styleCards() {
    
    content.querySelectorAll('.card').forEach(card=>{
      const id=decodeURIComponent(card.hash.slice(1));
      if(pages[id]?.cover&&card.querySelector('img'))card.querySelector('img').src=pages[id].cover;
      if(current==='yazilar') {
        const meta=document.createElement('small'); meta.textContent=`${readingTime(id)} dk okuma · ${descriptors[id]||''}`;card.append(meta);
      }
      if(id==='gerceklik') {
        const graphic=document.createElement('div'); graphic.className='game-diagram';graphic.setAttribute('aria-hidden','true');
        graphic.innerHTML='<i></i><span>Emek</span><span>Söz</span><span>Para</span><span>Gerçeklik</span>';
        card.prepend(graphic);
      }
    });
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
      if(cards){cards.classList.add('production-cards');content.prepend(cards)}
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
    if(revision){const url=new URL(src);url.searchParams.set('v',revision);target=url.href}
    frame.src=target;content.querySelector('.game-open').href=target;
    const note=content.querySelector('.game-status');if(note)note.textContent=label+' açık.';
    content.querySelectorAll('[data-game-src]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.gameSrc===src)));
  }
  function gameSetup() {
    const panel=content.querySelector('.game-panel');if(!panel)return;
    const remote=panel.querySelector('[data-game-src^="https:"]');if(!remote)return;
    const local=panel.querySelector('[data-game-src="oyun/index.html"]');
    let touched=false;
    panel.addEventListener('click',()=>{touched=true},{once:true});
    remote.disabled=true;remote.setAttribute('aria-pressed','false');local.setAttribute('aria-pressed','true');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),3500);
    fetch(new URL('zzky-game-version.json',remote.dataset.gameSrc),{cache:'no-store',signal:controller.signal})
      .then(r=>r.ok?r.json():Promise.reject())
      .then(version=>{
        if(version.application!=='gerceklik-oyunu'||!panel.isConnected)return;
        remote.disabled=false;
        remote.dataset.gameRevision=/^[a-f0-9]{7,64}$/i.test(version.revision||'')?version.revision:'';
        if(!touched)selectGame(remote.dataset.gameSrc,'Güncel yayın',remote.dataset.gameRevision);
      }).catch(()=>{}).finally(()=>clearTimeout(timer));
  }
  function pageTools(page) {
    const tools=$('#page-tools');tools.replaceChildren();
    const reading=page.parent==='yazilar';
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
    current=id;
    if(box.open)box.close();if(mobile.open)mobile.close();if(search.open)search.close();
    document.body.dataset.page=id;
    document.body.dataset.section=ancestors(id)[0]?.id||id;
    document.body.dataset.theme=themes[id]||themes[ancestors(id)[0]?.id]||'earth';
    document.body.dataset.reading=String(pages[id]?.parent==='yazilar');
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
      heading(page);styleCards();productionSetup();gallerySetup();pageTools(page);sectionNavigation(page);gameSetup();
      if(location.protocol==='file:'&&document.querySelector('main .video')) {
        $('#page-tools').insertAdjacentHTML('beforeend','<p class="video-file-note">Video burada açılmazsa altındaki YouTube bağlantısından izleyebilirsiniz.</p>');
      }
      document.title=page.title+' | ZZKY';
    }
    navigation();window.scrollTo({top:0,behavior:'instant'});title.focus({preventScroll:true});
    document.dispatchEvent(new CustomEvent('zzky:render'));
  }
  function showImage(index) {
    if(!images.length)return;
    selected=(index+images.length)%images.length;
    const b=images[selected],im=$('#lightbox-image');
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
    const version=target.closest('[data-game-src]');
    if(version){selectGame(version.dataset.gameSrc,version.textContent,version.dataset.gameRevision);return}
    const group=target.closest('[data-group]');
    if(group){const id=group.dataset.group,nav=group.closest('nav');expanded.has(id)?expanded.delete(id):expanded.add(id);navigation();nav.querySelector(`[data-group="${id}"]`)?.focus({preventScroll:true});return}
    const searchOpen=target.closest('[data-search-open]');if(searchOpen){openSearch(searchOpen);return}
    const jump=target.closest('[data-jump]');
    if(jump){const dest=document.getElementById(jump.dataset.jump);jump.closest('details').open=false;dest.scrollIntoView({behavior:reduced()?'instant':'smooth',block:'start'});dest.focus({preventScroll:true});return}
    const size=target.closest('[data-text-size]');if(size){textSize=Math.min(2,Math.max(-1,textSize+Number(size.dataset.textSize)));updateReadingSize();return}
    const density=target.closest('button[data-density]');if(density){galleryState.get(current).density=density.dataset.density;updateGallery();return}
    const more=target.closest('[data-more],[data-all]');if(more){const state=galleryState.get(current);const firstNew=content.querySelector('.gallery figure[hidden] .art');state.limit=more.hasAttribute('data-all')?Infinity:state.limit+24;updateGallery();firstNew?.focus({preventScroll:true});return}
    const top=target.closest('[data-top]');if(top){window.scrollTo({top:0,behavior:reduced()?'instant':'smooth'});title.focus({preventScroll:true});return}
    const lang=target.closest('[data-language]');
    if(lang){content.querySelectorAll('[data-lang]').forEach(el=>el.hidden=el.dataset.lang!==lang.dataset.language);content.querySelectorAll('[data-language]').forEach(b=>b.setAttribute('aria-pressed',String(b===lang)));title.textContent=lang.dataset.language==='en'?'INSIDE;':'İÇERİSİ;';document.documentElement.lang=lang.dataset.language;return}
    const art=target.closest('.art');
    if(art){images=[...content.querySelectorAll('.art')].filter(b=>!b.closest('[data-lang][hidden]'));lastImageButton=art;showImage(images.indexOf(art));box.showModal();return}
    const close=target.closest('[data-close]');if(close)close.closest('dialog').close();
    const same=target.closest('a[href^="#"]');
    if(same&&same.hash===location.hash){if(mobile.open)mobile.close();if(search.open)search.close()}
  });
  document.addEventListener('input',e=>{if(e.target.id==='site-search')searchPages();if(e.target.id==='event-search')filterEvents()});
  document.addEventListener('change',e=>{if(e.target.id==='event-year')filterEvents()});
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!box.open){e.preventDefault();if(!search.open)openSearch()}
  });
  $('#menu-open').addEventListener('click',()=>mobile.showModal());
  $('#previous').addEventListener('click',()=>showImage(selected-1));$('#next').addEventListener('click',()=>showImage(selected+1));
  box.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'){e.preventDefault();showImage(selected-1)}if(e.key==='ArrowRight'){e.preventDefault();showImage(selected+1)}});
  box.addEventListener('close',()=>lastImageButton?.isConnected&&lastImageButton.focus({preventScroll:true}));
  search.addEventListener('close',()=>searchTrigger?.isConnected&&searchTrigger.focus({preventScroll:true}));
  [mobile,box,search].forEach(d=>d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()}}));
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
