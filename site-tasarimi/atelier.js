/* Presentation only. Source text, artwork order and routes stay in app.js/data.js. */
(() => {
  'use strict';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = matchMedia('(hover: hover) and (pointer: fine)');
  const svg = content => `<svg viewBox="0 0 200 160" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${content}</svg>`;
  const orbit = '<g class="mark-orbit"><ellipse cx="100" cy="80" rx="69" ry="51"/><ellipse cx="100" cy="80" rx="69" ry="24" transform="rotate(-38 100 80)"/><ellipse cx="100" cy="80" rx="28" ry="65" transform="rotate(-38 100 80)"/><circle cx="100" cy="80" r="3" fill="currentColor"/><circle cx="149" cy="44" r="5" fill="currentColor"/></g>';
  const marks = {
    earth: orbit,
    stone: '<path d="M39 120 73 37 121 28 162 93 136 132 71 136Z M73 37 92 96 136 132M39 120 92 96 162 93M121 28 92 96"/><ellipse cx="101" cy="145" rx="62" ry="5"/>',
    paper: Array.from({length:7},(_,i)=>`<path d="M${30+i*8} 129 Q${25+i*9} ${12+i*4} ${115+i*7} 34 Q${167-i*3} ${66+i*5} ${61+i*9} 138"/>`).join(''),
    reading: '<path d="M30 36Q64 24 100 43Q136 24 170 36V127Q136 117 100 138Q64 117 30 127ZM100 43V138M44 53Q66 49 84 58M44 69Q66 65 84 74M44 85Q66 81 84 90M116 58Q138 49 156 53M116 74Q138 65 156 69M116 90Q138 81 156 85"/>',
    clay: '<path d="M50 132Q31 107 64 82Q81 66 70 32Q99 12 126 32Q115 63 136 83Q169 119 145 132Z"/><ellipse cx="98" cy="32" rx="28" ry="9"/><path d="M54 111Q93 126 147 108M61 91Q99 104 140 91"/>',
    game: '<circle cx="100" cy="80" r="57"/><path d="m50 50 100 60M150 50 50 110M50 50h100v60H50Z"/><g fill="var(--paper)"><circle cx="50" cy="50" r="12"/><circle cx="150" cy="50" r="12"/><circle cx="50" cy="110" r="12"/><circle cx="150" cy="110" r="12"/></g>',
    forest: '<path d="M100 142V30M100 117Q43 119 39 65Q88 68 100 117ZM100 94Q155 94 159 40Q111 44 100 94ZM100 67Q62 53 70 19Q103 27 100 67ZM100 117 58 82M100 94 144 55"/>',
    signal: Array.from({length:9},(_,i)=>`<path d="M22 ${38+i*10}C65 ${-12+i*13} 131 ${168-i*12} 178 ${38+i*10}"/>`).join('')
  };
  marks.olive = marks.forest;
  marks.stage = marks.signal;
  marks.violet = marks.signal;
  marks.cyan = marks.signal;
  marks.amber = marks.clay;

  const progress = document.createElement('div');
  progress.className = 'reading-progress';
  progress.setAttribute('aria-hidden','true');
  document.body.append(progress);
  let scheduled = false;
  function updateProgress() {
    scheduled = false;
    const distance = document.documentElement.scrollHeight - innerHeight;
    progress.style.transform = `scaleX(${distance > 0 ? Math.min(1, scrollY / distance) : 0})`;
  }
  function requestProgress() {
    if (!scheduled) { scheduled = true; requestAnimationFrame(updateProgress); }
  }
  addEventListener('scroll', requestProgress, {passive:true});
  addEventListener('resize', requestProgress, {passive:true});
  new ResizeObserver(requestProgress).observe(document.querySelector('main'));

  function decorate() {
    const heading = document.querySelector('.page-heading');
    heading.querySelector('.chapter-mark')?.remove();
    const mark = document.createElement('div');
    mark.className = 'chapter-mark';
    mark.setAttribute('aria-hidden','true');
    mark.innerHTML = svg(marks[document.body.dataset.theme] || orbit);
    heading.append(mark);
    const home = document.querySelector('.home-work');
    if (home) {
      const seal = document.createElement('span');
      seal.className = 'orbit-seal';
      seal.setAttribute('aria-hidden','true');
      seal.innerHTML = svg(orbit);
      home.append(seal);
    }
    document.querySelectorAll('.video iframe[data-video-src]').forEach(frame => {
      const player = frame.closest('.video');
      // A file:// page cannot provide the HTTP Referer required by YouTube.
      // Use its original watch link instead of presenting a broken embed.
      const canEmbed = ['http:', 'https:'].includes(location.protocol);
      const watchUrl = player.dataset.watchUrl || '';
      const vid = player.dataset.videoId || '';
      if (!canEmbed && !watchUrl) return;
      const play = document.createElement(canEmbed ? 'button' : 'a');
      if (canEmbed) play.type = 'button';
      else {
        play.href = watchUrl;
        play.target = '_blank';
        play.rel = 'noopener';
      }
      play.className = 'video-poster';
      const label = canEmbed ? 'Videoyu oynat' : "YouTube'da izle ↗";
      play.setAttribute('aria-label',label);
      play.innerHTML = `<span class="play-disc" aria-hidden="true">▶</span><span class="play-label">${label}</span>`;
      if (vid) {
        const thumb = document.createElement('img');
        thumb.className = 'video-thumb';
        thumb.alt = '';
        thumb.loading = 'lazy';
        thumb.decoding = 'async';
        thumb.onerror = () => { thumb.hidden = true; };
        thumb.src = 'https://i.ytimg.com/vi/' + encodeURIComponent(vid) + '/hqdefault.jpg';
        play.prepend(thumb);
      }
      if (canEmbed) play.addEventListener('click', () => {
        const source = new URL(frame.dataset.videoSrc, location.href);
        source.searchParams.set('autoplay','1');
        source.searchParams.set('origin',location.origin);
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.src = source.href;
        frame.hidden = false;
        play.remove();
        frame.focus();
      }, {once:true});
      player.append(play);
    });
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).getPropertyValue('--paper').trim();
    requestProgress();
  }
  document.addEventListener('zzky:render', decorate);
  if (document.body.dataset.page) decorate();

  // Tiny, local pointer responses; no animation loop or off-screen rendering.
  let active = null;
  document.addEventListener('pointermove', event => {
    if (motion.matches || !pointer.matches) return;
    const surface = event.target.closest('.home-work, .chapter-mark, .game-diagram');
    if (active && active !== surface) {
      active.style.removeProperty('--turn-x');
      active.style.removeProperty('--turn-y');
    }
    active = surface;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    surface.style.setProperty('--turn-x', `${((event.clientY-rect.top)/rect.height-.5)*-12}deg`);
    surface.style.setProperty('--turn-y', `${((event.clientX-rect.left)/rect.width-.5)*16}deg`);
  }, {passive:true});
  document.addEventListener('pointerleave', () => {
    active?.style.removeProperty('--turn-x');
    active?.style.removeProperty('--turn-y');
    active = null;
  });
})();
