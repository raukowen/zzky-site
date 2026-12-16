/* ZZKY — Lightweight Sculptural Three.js Layer (spatial.js)
 * Lazy-loads Three.js only when [data-spatial] slots are present.
 * Includes the 1:1 Photogrammetry + 3-Piece Parametric Diffuser & WLED Simulator for Gılama LED.
 * Disposes all GPU resources cleanly on hash navigation and pauses offscreen.
 */
(() => {
  'use strict';

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let threePromise = null;
  const simCache = new Map();
  let activeInstances = [];
  let rafId = 0;

  function loadThree() {
    if (!threePromise) {
      threePromise = import('./vendor/three.module.min.js').catch(() => null);
    }
    return threePromise;
  }

  function loadGilamaBinary(url) {
    if (!simCache.has(url)) {
      simCache.set(url, fetch(url).then(r => {
        if (!r.ok) throw new Error('Sim binary HTTP ' + r.status);
        return r.arrayBuffer();
      }).then(buf => {
        const dv = new DataView(buf);
        const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
        if (magic !== 'GLMA') throw new Error('Invalid GLMA header');
        const metaLen = dv.getUint32(4, true);
        const metaTxt = new TextDecoder().decode(new Uint8Array(buf, 8, metaLen));
        const meta = JSON.parse(metaTxt);
        const binBase = 8 + metaLen;
        const decodedMeshes = {};
        for (const m of meta.meshes) {
          const posI16 = new Int16Array(buf, binBase + m.posOff, m.vCount * 3);
          const normI8 = new Int8Array(buf, binBase + m.normOff, m.vCount * 3);
          const idxU16 = new Uint16Array(buf, binBase + m.idxOff, m.iCount);

          const pos = new Float32Array(m.vCount * 3);
          const q = meta.qScale;
          for (let i = 0; i < pos.length; i++) pos[i] = posI16[i] * q;

          const norm = new Float32Array(m.vCount * 3);
          for (let i = 0; i < norm.length; i++) norm[i] = normI8[i] / 127.0;

          let uv = null;
          if (m.uvOff >= 0) {
            const uvU16 = new Uint16Array(buf, binBase + m.uvOff, m.vCount * 2);
            uv = new Float32Array(m.vCount * 2);
            for (let i = 0; i < uv.length; i++) uv[i] = uvU16[i] / 65535.0;
          }

          decodedMeshes[m.name] = {
            name: m.name,
            vCount: m.vCount,
            pos,
            norm,
            uv,
            idx: new Uint16Array(idxU16),
            explode: m.explode || [0, 0, 0.4]
          };
        }
        return { meta, meshes: decodedMeshes };
      }).catch(() => null));
    }
    return simCache.get(url);
  }

  function parseCssColor(varName, fallback) {
    const raw = getComputedStyle(document.body).getPropertyValue(varName).trim();
    return raw || fallback;
  }

  function easeOutCubic(x) {
    const t = Math.max(0, Math.min(1, x));
    return 1 - Math.pow(1 - t, 3);
  }

  function smoothstep(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a || 1)));
    return t * t * (3 - 2 * t);
  }

  function disposeAll() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    for (const inst of activeInstances) {
      inst.cleanup();
    }
    activeInstances = [];
  }

  // Compute WLED pixel RGB [0..1] for pixel s in [0..1] at timeSec
  function evalWledPalette(preset, s, timeSec, outRgb) {
    if (preset === 1) {
      // Kapadokya: Molten coral-crimson base -> glowing amber mid -> emerald-jade upper fork (DSCF9383 / DSCF9535)
      const drift = 0.5 + 0.5 * Math.sin(timeSec * 1.35 - s * 5.2);
      const pulse = 0.84 + 0.16 * Math.sin(timeSec * 2.1 + s * 3.1);
      if (s < 0.58) {
        const k = s / 0.58;
        // Coral-crimson (1.0, 0.22, 0.08) -> Golden amber (1.0, 0.68, 0.16)
        outRgb[0] = 1.0 * pulse;
        outRgb[1] = (0.20 + 0.52 * k + 0.10 * drift) * pulse;
        outRgb[2] = (0.07 + 0.09 * k + 0.05 * (1 - k) * drift) * pulse;
      } else {
        const k = smoothstep(0.58, 0.96, s);
        // Golden amber -> Phosphorescent emerald-teal (0.16, 0.88, 0.52)
        outRgb[0] = (1.0 * (1 - k) + 0.18 * k) * pulse;
        outRgb[1] = (0.72 * (1 - k) + 0.90 * k) * pulse;
        outRgb[2] = (0.16 * (1 - k) + 0.52 * k + 0.08 * drift) * pulse;
      }
    } else if (preset === 2) {
      // Arınma: Mineral moonlight ivory + bioluminescent violet-cyan drift (DSCF9504)
      const wave = 0.5 + 0.5 * Math.sin(timeSec * 1.5 - s * 6.4);
      const shimmer = 0.82 + 0.18 * Math.cos(timeSec * 2.4 - s * 4.0);
      outRgb[0] = (0.64 + 0.28 * wave) * shimmer;
      outRgb[1] = (0.70 + 0.22 * (1 - wave * 0.4)) * shimmer;
      outRgb[2] = (0.96 + 0.04 * wave) * shimmer;
    } else {
      // Kor Kehribar: Living hearth amber-gold breathing flow
      const wave = 0.5 + 0.5 * Math.sin(timeSec * 1.6 - s * 5.6);
      const ember = 0.5 + 0.5 * Math.cos(timeSec * 0.95 + s * 7.5);
      const inten = 0.78 + 0.22 * wave;
      outRgb[0] = 1.0 * inten;
      outRgb[1] = (0.38 + 0.34 * wave + 0.08 * ember) * inten;
      outRgb[2] = (0.06 + 0.14 * wave * wave) * inten;
    }
  }

  function createGilamaSimInstance(THREE, slot) {
    const isDetail = slot.dataset.simDetail === 'true';
    const simSrc = slot.dataset.simSrc;
    const barkSrc = slot.dataset.barkSrc;
    const heroWrap = slot.closest('.showroom-hero');

    slot.classList.add('is-gilama-sim');

    const canvas = document.createElement('canvas');
    canvas.className = 'spatial-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    slot.replaceChildren(canvas);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance'
      });
    } catch {
      slot.replaceChildren();
      return null;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    if ('SRGBColorSpace' in THREE) renderer.outputColorSpace = THREE.SRGBColorSpace;
    if ('ACESFilmicToneMapping' in THREE) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(0, 0.0, isDetail ? 4.85 : 5.05);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const disposables = [];
    const track = obj => {
      if (obj) disposables.push(obj);
      return obj;
    };

    // Studio & Nocturnal Gallery Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xf6efe2, 0x2c231c, 1.35);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.2);
    keyLight.position.set(2.8, 3.4, 4.2);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xd9e2ec, 0.75);
    fillLight.position.set(-3.2, 0.8, 2.2);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffcf96, 0.95);
    rimLight.position.set(0.4, -2.6, -3.0);
    scene.add(rimLight);

    // 5 dynamic internal WLED PointLights placed along the root groove (casts warm bounce onto bark!)
    const grooveLights = [];
    const grooveLightIndices = [4, 16, 28, 40, 51];
    for (let i = 0; i < grooveLightIndices.length; i++) {
      const pl = new THREE.PointLight(0xff8833, 0, 2.5, 1.25);
      rootGroup.add(pl);
      grooveLights.push(pl);
    }

    // Subtle loading placeholder ring until 389 KB binary arrives
    const loaderGeo = track(new THREE.TorusGeometry(0.45, 0.008, 8, 48));
    const loaderMat = track(new THREE.MeshBasicMaterial({ color: 0xc88a55, transparent: true, opacity: 0.35 }));
    const loaderMesh = new THREE.Mesh(loaderGeo, loaderMat);
    rootGroup.add(loaderMesh);

    // Simulation state
    const STAGE_META = [
      { num: '01 / 04', title: 'HAM GİLAMA KÖKÜ', desc: 'Bağdan seçilmiş asma kökü · 3D fotogrametri ikizi (686 mm)' },
      { num: '02 / 04', title: 'AKILLI LED & ESP32 ÇEKİRDEK', desc: 'Doğal oluk boyunca 56 adreslenebilir piksel ve gizli kontrolcü yerleşimi' },
      { num: '03 / 04', title: '3 PARÇALI PARAMETRİK DİFÜZÖR', desc: 'Yalnız bu dala kenetlenen geçmeli PLA kabuk ve gömme vidalı kapak' },
      { num: '04 / 04', title: 'ATEŞLEME & YAŞAYAN IŞIK', desc: 'Homojen difüzyon ve ahşap kıvrımlarına düşen WLED ışık akışı' }
    ];

    let autoCycle = isDetail && !reducedMotion.matches;
    let activeStage = isDetail ? (reducedMotion.matches ? 3 : 0) : 3;
    let manualExplode = false;
    let lightPreset = 1; // Default to iconic Kapadokya (Amber/Coral/Emerald)
    let cycleClock = 0;
    let lastTime = 0;

    // Smoothly interpolated visual parameters
    let curStrip = isDetail && !reducedMotion.matches ? 0 : 1;
    let curDiffParts = isDetail && !reducedMotion.matches ? [0, 0, 0, 0] : [1, 1, 1, 1]; // base, lid, mid, top
    let curGlow = isDetail && !reducedMotion.matches ? 0 : 1;
    let curNight = isDetail && !reducedMotion.matches ? 0 : 1;
    let curExplode = 0;
    let curCamZ = isDetail ? 4.85 : 5.05;

    // HUD elements (only for detail hero stage)
    let badgeNumEl = null, badgeTitleEl = null, badgeDescEl = null;
    let stageBtns = [], autoBtn = null, explodeBtn = null, presetBtns = [];
    let hudToolbar = null;

    function syncHudButtons() {
      if (!isDetail) return;
      const meta = STAGE_META[activeStage] || STAGE_META[0];
      if (badgeNumEl) badgeNumEl.textContent = meta.num;
      if (badgeTitleEl) badgeTitleEl.textContent = meta.title;
      if (badgeDescEl) badgeDescEl.textContent = meta.desc;
      stageBtns.forEach((b, idx) => {
        b.setAttribute('aria-pressed', String(!autoCycle && activeStage === idx));
        b.classList.toggle('is-current', activeStage === idx);
      });
      if (autoBtn) autoBtn.setAttribute('aria-pressed', String(autoCycle));
      if (explodeBtn) explodeBtn.setAttribute('aria-pressed', String(manualExplode));
      presetBtns.forEach((b, idx) => {
        b.setAttribute('aria-pressed', String(lightPreset === idx));
      });
    }

    if (isDetail && heroWrap) {
      const overlay = document.createElement('div');
      overlay.className = 'sim-stage-overlay';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.innerHTML =
        '<div class="sim-stage-badge">' +
          '<span class="sim-stage-num"></span>' +
          '<strong class="sim-stage-title"></strong>' +
          '<span class="sim-stage-desc"></span>' +
        '</div>' +
        '<span class="sim-drag-hint">360° sürükle · incele</span>';
      slot.append(overlay);
      badgeNumEl = overlay.querySelector('.sim-stage-num');
      badgeTitleEl = overlay.querySelector('.sim-stage-title');
      badgeDescEl = overlay.querySelector('.sim-stage-desc');

      // Remove any previous toolbar on re-mount
      heroWrap.querySelector('.sim-toolbar')?.remove();
      hudToolbar = document.createElement('div');
      hudToolbar.className = 'sim-toolbar';
      hudToolbar.setAttribute('role', 'region');
      hudToolbar.setAttribute('aria-label', 'Gılama LED 3D simülasyon kontrolleri');
      hudToolbar.innerHTML =
        '<div class="sim-group sim-stages" role="group" aria-label="Montaj aşamaları">' +
          '<button type="button" data-sim-stage="0"><span>01</span> Kök</button>' +
          '<button type="button" data-sim-stage="1"><span>02</span> LED Hattı</button>' +
          '<button type="button" data-sim-stage="2"><span>03</span> Difüzör</button>' +
          '<button type="button" data-sim-stage="3"><span>04</span> Işık</button>' +
          '<button type="button" class="sim-auto-btn" data-sim-auto>⟳ Döngü</button>' +
        '</div>' +
        '<div class="sim-group sim-options" role="group" aria-label="Kesit ve ışık modu">' +
          '<button type="button" class="sim-explode-btn" data-sim-explode>Patlatılmış Kesit</button>' +
          '<div class="sim-presets" role="group" aria-label="WLED ışık atmosferi">' +
            '<button type="button" data-sim-preset="0" title="Kor Kehribar"><i class="swatch swatch-amber"></i>Kor</button>' +
            '<button type="button" data-sim-preset="1" title="Kapadokya (Mercan · Kehribar · Zümrüt)"><i class="swatch swatch-cappadocia"></i>Kapadokya</button>' +
            '<button type="button" data-sim-preset="2" title="Arınma (Ay Işığı · Biyolüminesans)"><i class="swatch swatch-moon"></i>Arınma</button>' +
          '</div>' +
        '</div>';
      heroWrap.append(hudToolbar);

      stageBtns = [...hudToolbar.querySelectorAll('[data-sim-stage]')];
      autoBtn = hudToolbar.querySelector('[data-sim-auto]');
      explodeBtn = hudToolbar.querySelector('[data-sim-explode]');
      presetBtns = [...hudToolbar.querySelectorAll('[data-sim-preset]')];

      hudToolbar.addEventListener('click', e => {
        const stBtn = e.target.closest('[data-sim-stage]');
        if (stBtn) {
          autoCycle = false;
          activeStage = Number(stBtn.dataset.simStage);
          syncHudButtons();
          return;
        }
        if (e.target.closest('[data-sim-auto]')) {
          autoCycle = !autoCycle;
          if (autoCycle) {
            // Align cycle clock with current activeStage so it continues seamlessly
            const starts = [0, 4.2, 8.6, 13.4];
            cycleClock = starts[activeStage] || 0;
          }
          syncHudButtons();
          return;
        }
        if (e.target.closest('[data-sim-explode]')) {
          manualExplode = !manualExplode;
          if (manualExplode && activeStage < 2) {
            autoCycle = false;
            activeStage = 3;
          }
          syncHudButtons();
          return;
        }
        const prBtn = e.target.closest('[data-sim-preset]');
        if (prBtn) {
          lightPreset = Number(prBtn.dataset.simPreset);
          if (activeStage < 3) {
            autoCycle = false;
            activeStage = 3;
          }
          syncHudButtons();
        }
      });

      syncHudButtons();
    }

    // Scene assembly references populated once binary resolves
    let simReady = false;
    let ledData = [];
    let ledInstMesh = null;
    let ledStripMesh = null;
    let ledStripMat = null;
    let espGroup = null;
    let diffParts = []; // { name, group, shellMat, glowMesh, glowMat, colorAttr, ledMap, explodeVec }
    const dummyObj = new THREE.Object3D();
    const tmpColor = new THREE.Color();
    const pixelColors = []; // Array of [r, g, b]

    // Load binary + bark texture asynchronously
    let disposed = false;
    loadGilamaBinary(simSrc).then(pkg => {
      if (!pkg || disposed || !slot.isConnected) return;
      rootGroup.remove(loaderMesh);

      const { meta, meshes } = pkg;
      ledData = meta.leds || [];
      for (let i = 0; i < ledData.length; i++) pixelColors.push([1, 0.5, 0.1]);

      // Position groove point lights slightly above LED positions along outward normal
      grooveLightIndices.forEach((ledIdx, i) => {
        const ld = ledData[Math.min(ledIdx, ledData.length - 1)];
        if (ld) {
          grooveLights[i].position.set(
            ld[0] + ld[3] * 0.08,
            ld[1] + ld[4] * 0.08,
            ld[2] + ld[5] * 0.08
          );
        }
      });

      // 1. Build Scanned Gılama Root Mesh
      const rm = meshes.root;
      if (rm) {
        const rGeo = track(new THREE.BufferGeometry());
        rGeo.setAttribute('position', new THREE.BufferAttribute(rm.pos, 3));
        rGeo.setAttribute('normal', new THREE.BufferAttribute(rm.norm, 3));
        if (rm.uv) rGeo.setAttribute('uv', new THREE.BufferAttribute(rm.uv, 2));
        rGeo.setIndex(new THREE.BufferAttribute(rm.idx, 1));

        const rMat = track(new THREE.MeshStandardMaterial({
          color: 0x9b6b4a,
          roughness: 0.85,
          metalness: 0.04
        }));

        if (barkSrc) {
          const texLoader = new THREE.TextureLoader();
          texLoader.load(barkSrc, tex => {
            if (disposed) { tex.dispose(); return; }
            track(tex);
            if ('SRGBColorSpace' in THREE) tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy?.() || 1);
            rMat.map = tex;
            rMat.bumpMap = tex;
            rMat.bumpScale = 0.016;
            rMat.color.setHex(0xffffff);
            rMat.needsUpdate = true;
          });
        }

        const rootMesh = new THREE.Mesh(rGeo, rMat);
        rootGroup.add(rootMesh);
      }

      // 2. Build Flexible Copper/PCB Strip + 56 Addressable WS2812B LEDs + ESP32 Module
      if (ledData.length >= 4) {
        const curvePts = ledData.map(d => new THREE.Vector3(
          d[0] - d[3] * 0.008,
          d[1] - d[4] * 0.008,
          d[2] - d[5] * 0.008
        ));
        const curve = new THREE.CatmullRomCurve3(curvePts);
        const stripGeo = track(new THREE.TubeGeometry(curve, 72, 0.011, 6, false));
        stripGeo.setDrawRange(0, Infinity);
        ledStripMat = track(new THREE.MeshStandardMaterial({
          color: 0x261d18,
          roughness: 0.55,
          metalness: 0.45,
          transparent: true,
          opacity: 1
        }));
        ledStripMesh = new THREE.Mesh(stripGeo, ledStripMat);
        ledStripMesh.userData.fullCount = stripGeo.index ? stripGeo.index.count : stripGeo.attributes.position.count;
        rootGroup.add(ledStripMesh);

        // 56 SMD LEDs
        const smdGeo = track(new THREE.BoxGeometry(0.022, 0.022, 0.012));
        const smdMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
        ledInstMesh = new THREE.InstancedMesh(smdGeo, smdMat, ledData.length);
        track(ledInstMesh);
        const upVec = new THREE.Vector3(0, 1, 0);
        const nVec = new THREE.Vector3();
        for (let i = 0; i < ledData.length; i++) {
          const d = ledData[i];
          dummyObj.position.set(d[0], d[1], d[2]);
          nVec.set(d[3], d[4], d[5]).normalize();
          dummyObj.quaternion.setFromUnitVectors(upVec, nVec);
          dummyObj.scale.setScalar(0.001);
          dummyObj.updateMatrix();
          ledInstMesh.setMatrixAt(i, dummyObj.matrix);
          ledInstMesh.setColorAt(i, tmpColor.setRGB(1, 0.7, 0.3));
        }
        ledInstMesh.instanceMatrix.needsUpdate = true;
        if (ledInstMesh.instanceColor) ledInstMesh.instanceColor.needsUpdate = true;
        rootGroup.add(ledInstMesh);
      }

      // ESP32 Controller + Radar Sensor Core inside Part 3 Base Cavity
      if (meta.esp) {
        espGroup = new THREE.Group();
        const pcbGeo = track(new THREE.BoxGeometry(0.072, 0.105, 0.026));
        const pcbMat = track(new THREE.MeshStandardMaterial({ color: 0x182420, roughness: 0.5, metalness: 0.35 }));
        const pcbMesh = new THREE.Mesh(pcbGeo, pcbMat);
        const canGeo = track(new THREE.BoxGeometry(0.052, 0.056, 0.032));
        const canMat = track(new THREE.MeshStandardMaterial({ color: 0xb9c0c5, roughness: 0.28, metalness: 0.85 }));
        const canMesh = new THREE.Mesh(canGeo, canMat);
        canMesh.position.set(0, 0.012, 0.004);
        const statusGeo = track(new THREE.SphereGeometry(0.009, 8, 8));
        const statusMat = track(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
        const statusDot = new THREE.Mesh(statusGeo, statusMat);
        statusDot.position.set(0.02, -0.035, 0.016);
        espGroup.add(pcbMesh, canMesh, statusDot);
        espGroup.position.set(meta.esp.pos[0], meta.esp.pos[1], meta.esp.pos[2]);
        espGroup.lookAt(
          meta.esp.pos[0] + meta.esp.normal[0],
          meta.esp.pos[1] + meta.esp.normal[1],
          meta.esp.pos[2] + meta.esp.normal[2]
        );
        espGroup.scale.setScalar(0.001);
        rootGroup.add(espGroup);
      }

      // 3. Build 3-Piece Parametric Diffuser + Screw Lid with Subsurface Per-Vertex WLED Diffusion
      const order = ['diff_base', 'diff_lid', 'diff_mid', 'diff_top'];
      for (const pname of order) {
        const dm = meshes[pname];
        if (!dm) continue;
        const dGeo = track(new THREE.BufferGeometry());
        dGeo.setAttribute('position', new THREE.BufferAttribute(dm.pos, 3));
        dGeo.setAttribute('normal', new THREE.BufferAttribute(dm.norm, 3));
        dGeo.setIndex(new THREE.BufferAttribute(dm.idx, 1));

        const colors = new Float32Array(dm.vCount * 3);
        const colorAttr = new THREE.BufferAttribute(colors, 3);
        dGeo.setAttribute('color', colorAttr);

        // Precompute nearest 2 WLED indices + subsurface attenuation for each diffuser vertex
        const ledMap = new Float32Array(dm.vCount * 4); // [idxA, idxB, mix, atten]
        for (let v = 0; v < dm.vCount; v++) {
          const vx = dm.pos[v * 3], vy = dm.pos[v * 3 + 1], vz = dm.pos[v * 3 + 2];
          let bestA = 0, bestB = 0, distA = 1e9, distB = 1e9;
          for (let l = 0; l < ledData.length; l++) {
            const dx = vx - ledData[l][0], dy = vy - ledData[l][1], dz = vz - ledData[l][2];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < distA) {
              distB = distA; bestB = bestA;
              distA = d2; bestA = l;
            } else if (d2 < distB) {
              distB = d2; bestB = l;
            }
          }
          const dA = Math.sqrt(distA);
          const dB = Math.sqrt(distB);
          const mix = dA / Math.max(1e-5, dA + dB);
          // Smooth optical PLA subsurface falloff across shell wall
          const atten = pname === 'diff_lid'
            ? Math.max(0.10, 0.42 * Math.exp(-dA * 3.8))
            : Math.max(0.22, Math.min(1.0, 1.12 * Math.exp(-dA * 2.2)));
          ledMap[v * 4] = bestA;
          ledMap[v * 4 + 1] = bestB;
          ledMap[v * 4 + 2] = mix;
          ledMap[v * 4 + 3] = atten;
        }

        // Physical frosted PLA outer shell
        const shellMat = track(new THREE.MeshStandardMaterial({
          color: 0xefe8d8,
          roughness: 0.36,
          metalness: 0.02,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide
        }));
        const shellMesh = new THREE.Mesh(dGeo, shellMat);

        // Coincident subsurface luminance layer (shares exact same geometry — zero extra vertex memory!)
        const glowMat = track(new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1
        }));
        const glowMesh = new THREE.Mesh(dGeo, glowMat);
        glowMesh.visible = false;

        const partGroup = new THREE.Group();
        partGroup.add(shellMesh, glowMesh);
        partGroup.visible = false;
        rootGroup.add(partGroup);

        diffParts.push({
          name: pname,
          group: partGroup,
          shellMat,
          glowMesh,
          glowMat,
          colorAttr,
          ledMap,
          vCount: dm.vCount,
          explodeVec: new THREE.Vector3(dm.explode[0], dm.explode[1], dm.explode[2])
        });
      }

      simReady = true;
    });

    // Resize, Intersection, Pointer & Drag Orbit Interaction
    let visible = true;
    let targetX = 0, targetY = 0;
    let dragActive = false, lastX = 0, lastY = 0;
    let userYaw = 0, userPitch = 0;

    function resize() {
      const rect = slot.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Pull camera back slightly on narrow mobile viewports so full 686mm root fits comfortably
      const aspectBoost = camera.aspect < 1.15 ? (1.15 - camera.aspect) * 1.45 : 0;
      camera.userData.aspectBoost = aspectBoost;
      camera.updateProjectionMatrix();
    }

    const ro = new ResizeObserver(resize);
    ro.observe(slot);
    resize();

    const io = new IntersectionObserver(entries => {
      visible = entries.some(e => e.isIntersecting);
    }, { threshold: 0.05 });
    io.observe(slot);

    const onPointerMove = e => {
      if (dragActive) {
        userYaw += (e.clientX - lastX) * 0.011;
        userPitch = Math.max(-1.05, Math.min(1.05, userPitch + (e.clientY - lastY) * 0.011));
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      const rect = slot.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      if (Math.abs(nx) <= 1.6 && Math.abs(ny) <= 1.6) {
        targetY = nx * 0.24;
        targetX = ny * 0.16;
      }
    };

    const onPointerDown = e => {
      dragActive = true;
      lastX = e.clientX;
      lastY = e.clientY;
      slot.style.cursor = 'grabbing';
      slot.setPointerCapture?.(e.pointerId);
    };

    const onPointerUp = e => {
      if (!dragActive) return;
      dragActive = false;
      slot.style.cursor = 'grab';
      slot.releasePointerCapture?.(e.pointerId);
    };

    slot.style.touchAction = 'pan-y';
    slot.style.cursor = 'grab';
    slot.addEventListener('pointerdown', onPointerDown);
    slot.addEventListener('pointerup', onPointerUp);
    slot.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    function tick(timeMs) {
      if (!visible || document.hidden) return;
      const timeSec = timeMs * 0.001;
      const dt = lastTime ? Math.min(0.08, timeSec - lastTime) : 0.016;
      lastTime = timeSec;

      if (!simReady) {
        loaderMesh.rotation.z = timeSec * 1.8;
        renderer.render(scene, camera);
        return;
      }

      // 1. Determine target state from 19.5s automatic narrative cycle or manual activeStage
      let tgtStrip = 0;
      let tgtParts = [0, 0, 0, 0];
      let tgtGlow = 0;
      let tgtNight = 0;
      let tgtCamZ = 4.85;

      if (autoCycle) {
        cycleClock = (cycleClock + dt) % 19.5;
        const c = cycleClock;
        let computedStage = 0;
        if (c < 4.0) {
          // Stage 01: Raw Gılama Root
          computedStage = 0;
          tgtStrip = 0;
          tgtParts = [0, 0, 0, 0];
          tgtGlow = 0;
          tgtNight = 0;
          tgtCamZ = 4.85;
        } else if (c < 8.4) {
          // Stage 02: Smart LED Strip & ESP32 seating along natural groove
          computedStage = 1;
          tgtStrip = smoothstep(4.1, 6.9, c);
          tgtParts = [0, 0, 0, 0];
          tgtGlow = 0;
          tgtNight = 0.08;
          tgtCamZ = 4.50;
        } else if (c < 13.2) {
          // Stage 03: Staggered 3-Piece Parametric Diffuser + Screw Lid snap-fit
          computedStage = 2;
          tgtStrip = 1;
          tgtParts = [
            easeOutCubic((c - 8.5) / 1.4),  // Part 3 Base Housing
            easeOutCubic((c - 9.4) / 1.3),  // Flush 4-Screw Lid
            easeOutCubic((c - 10.2) / 1.4), // Part 2 Mid Diffuser
            easeOutCubic((c - 11.1) / 1.4)  // Part 1 Top Diffuser
          ];
          tgtGlow = 0;
          tgtNight = 0.14;
          tgtCamZ = 4.95;
        } else if (c < 18.4) {
          // Stage 04: Ignition & Living WLED Light in nocturnal gallery
          computedStage = 3;
          tgtStrip = 1;
          tgtParts = [1, 1, 1, 1];
          tgtGlow = smoothstep(13.2, 14.5, c);
          tgtNight = smoothstep(13.2, 14.6, c);
          tgtCamZ = 4.78;
        } else {
          // Gentle fade reset back to Stage 01
          computedStage = 0;
          const k = 1 - smoothstep(18.4, 19.45, c);
          tgtStrip = k;
          tgtParts = [k, k, k, k];
          tgtGlow = k;
          tgtNight = k;
          tgtCamZ = 4.85;
        }
        if (computedStage !== activeStage) {
          activeStage = computedStage;
          syncHudButtons();
        }
        // Directly follow narrative curve in auto mode for crisp mechanical timing
        curStrip += (tgtStrip - curStrip) * Math.min(1, dt * 10);
        for (let i = 0; i < 4; i++) curDiffParts[i] += (tgtParts[i] - curDiffParts[i]) * Math.min(1, dt * 11);
        curGlow += (tgtGlow - curGlow) * Math.min(1, dt * 7);
        curNight += (tgtNight - curNight) * Math.min(1, dt * 6);
      } else {
        // Manual stage inspection mode
        tgtStrip = activeStage >= 1 ? 1 : 0;
        tgtParts = activeStage >= 2 ? [1, 1, 1, 1] : [0, 0, 0, 0];
        tgtGlow = activeStage >= 3 ? 1 : 0;
        tgtNight = activeStage >= 3 ? 1 : (activeStage === 1 ? 0.08 : 0.12);
        tgtCamZ = isDetail ? (activeStage === 1 ? 4.50 : (activeStage === 3 ? 4.78 : 4.88)) : 5.05;

        const rate = Math.min(1, dt * 6.5);
        curStrip += (tgtStrip - curStrip) * rate;
        const staggerRates = [dt * 7.5, dt * 6.4, dt * 5.6, dt * 4.9];
        for (let i = 0; i < 4; i++) {
          curDiffParts[i] += (tgtParts[i] - curDiffParts[i]) * Math.min(1, staggerRates[i]);
        }
        curGlow += (tgtGlow - curGlow) * Math.min(1, dt * 5.5);
        curNight += (tgtNight - curNight) * Math.min(1, dt * 5.0);
      }

      const tgtExplode = manualExplode ? 1 : 0;
      curExplode += (tgtExplode - curExplode) * Math.min(1, dt * 7.0);
      curCamZ += ((tgtCamZ + (camera.userData.aspectBoost || 0) + curExplode * 0.72) - curCamZ) * Math.min(1, dt * 4.5);
      camera.position.z = curCamZ;

      // Sync nocturnal CSS backdrop vignette on slot
      slot.style.setProperty('--sim-night', curNight.toFixed(3));

      // 2. Update Studio Lights (dim studio smoothly during Stage 04 while preserving sculptural bark relief!)
      const dayFactor = 1 - curNight * 0.58;
      hemiLight.intensity = 1.38 * dayFactor;
      keyLight.intensity = 2.25 * dayFactor;
      fillLight.intensity = 0.80 * dayFactor;
      rimLight.intensity = 1.15 * (1 - curNight * 0.25);

      // 3. Update LED Strip, ESP32, and Per-Pixel WLED Colors
      const nLeds = ledData.length;
      if (ledStripMesh && ledStripMat) {
        ledStripMesh.visible = curStrip > 0.01;
        const drawCount = Math.floor(ledStripMesh.userData.fullCount * Math.min(1, curStrip));
        ledStripMesh.geometry.setDrawRange(0, Math.max(0, drawCount));
        ledStripMat.opacity = Math.min(1, curStrip * 1.5);
      }
      if (espGroup) {
        const espScale = easeOutCubic(Math.min(1, curStrip * 1.4));
        espGroup.visible = espScale > 0.01;
        espGroup.scale.setScalar(Math.max(0.001, espScale));
      }

      const upVec = new THREE.Vector3(0, 1, 0);
      const nVec = new THREE.Vector3();
      const rgb = [0, 0, 0];

      if (ledInstMesh && nLeds > 0) {
        ledInstMesh.visible = curStrip > 0.01;
        const activeLedFloat = curStrip * nLeds;
        for (let i = 0; i < nLeds; i++) {
          const d = ledData[i];
          const localPop = easeOutCubic(Math.max(0, Math.min(1, activeLedFloat - i)));
          // Slight floating drop-in along groove normal when seating!
          const lift = (1 - localPop) * 0.14;
          dummyObj.position.set(
            d[0] + d[3] * lift,
            d[1] + d[4] * lift,
            d[2] + d[5] * lift
          );
          nVec.set(d[3], d[4], d[5]).normalize();
          dummyObj.quaternion.setFromUnitVectors(upVec, nVec);
          dummyObj.scale.setScalar(Math.max(0.001, localPop));
          dummyObj.updateMatrix();
          ledInstMesh.setMatrixAt(i, dummyObj.matrix);

          const s = i / Math.max(1, nLeds - 1);
          evalWledPalette(lightPreset, s, timeSec, rgb);

          if (curGlow > 0.02) {
            // Live WLED emission
            const g = 0.25 + 0.75 * curGlow;
            pixelColors[i][0] = rgb[0] * g;
            pixelColors[i][1] = rgb[1] * g;
            pixelColors[i][2] = rgb[2] * g;
            ledInstMesh.setColorAt(i, tmpColor.setRGB(
              Math.min(1, rgb[0] * g * 1.15),
              Math.min(1, rgb[1] * g * 1.15),
              Math.min(1, rgb[2] * g * 1.15)
            ));
          } else {
            // Stage 02 subtle warm diagnostic pilot pulse along seated LEDs
            const diag = Math.exp(-Math.pow(((timeSec * 0.65) % 1.2) - s, 2) * 48);
            const baseC = 0.28 + 0.72 * diag;
            pixelColors[i][0] = baseC;
            pixelColors[i][1] = baseC * 0.68;
            pixelColors[i][2] = baseC * 0.34;
            ledInstMesh.setColorAt(i, tmpColor.setRGB(baseC, baseC * 0.72, baseC * 0.40));
          }
        }
        ledInstMesh.instanceMatrix.needsUpdate = true;
        if (ledInstMesh.instanceColor) ledInstMesh.instanceColor.needsUpdate = true;
      }

      // 4. Update 5 Groove PointLights (casts real WLED color onto Gılama wood bark!)
      for (let i = 0; i < grooveLights.length; i++) {
        const lIdx = Math.min(nLeds - 1, grooveLightIndices[i]);
        if (lIdx >= 0 && curGlow > 0.01) {
          const pc = pixelColors[lIdx];
          grooveLights[i].color.setRGB(pc[0], pc[1], pc[2]);
          grooveLights[i].intensity = curGlow * 2.35;
        } else {
          grooveLights[i].intensity = 0;
        }
      }

      // 5. Update 3-Piece Parametric Diffuser + Screw Lid positions & subsurface glow
      for (let pIdx = 0; pIdx < diffParts.length; pIdx++) {
        const part = diffParts[pIdx];
        const mountProg = curDiffParts[pIdx] ?? 1;
        if (mountProg <= 0.005) {
          part.group.visible = false;
          continue;
        }
        part.group.visible = true;

        // Distance from wood seat: flies in from outward normal during Stage 03, plus user Exploded View toggle
        const flyOffset = (1 - mountProg) * 1.35 + curExplode * 1.05;
        part.group.position.set(
          part.explodeVec.x * flyOffset,
          part.explodeVec.y * flyOffset,
          part.explodeVec.z * flyOffset
        );

        // Frosted PLA translucency
        const baseAlpha = Math.min(1, mountProg * 1.35) * (0.90 - curGlow * 0.14);
        part.shellMat.opacity = baseAlpha;
        // Tint outer PLA shell subtly warm/cool in nocturnal mode so unlit plastic doesn't look chalky
        const shellShade = 1 - curNight * 0.62;
        part.shellMat.color.setRGB(0.94 * shellShade, 0.91 * shellShade, 0.85 * shellShade);

        if (curGlow > 0.01) {
          part.glowMesh.visible = true;
          // Slightly softer internal glow if exploded away from the LED strip!
          const explodeFalloff = 1 - curExplode * 0.42;
          part.glowMat.opacity = curGlow * 0.88 * Math.min(1, mountProg * 1.4) * explodeFalloff;

          const colArr = part.colorAttr.array;
          const map = part.ledMap;
          for (let v = 0; v < part.vCount; v++) {
            const iA = map[v * 4];
            const iB = map[v * 4 + 1];
            const mix = map[v * 4 + 2];
            const att = map[v * 4 + 3];
            const cA = pixelColors[iA];
            const cB = pixelColors[iB];
            const inv = 1 - mix;
            colArr[v * 3]     = (cA[0] * inv + cB[0] * mix) * att;
            colArr[v * 3 + 1] = (cA[1] * inv + cB[1] * mix) * att;
            colArr[v * 3 + 2] = (cA[2] * inv + cB[2] * mix) * att;
          }
          part.colorAttr.needsUpdate = true;
        } else {
          part.glowMesh.visible = false;
        }
      }

      // 6. Smooth Cinematic Camera / Sculpture Orbit
      // Graceful front-3/4 pendulum arc so the LED groove & 3-piece diffuser stay showcased in view (while user drag allows full 360°!)
      const autoAngle = reducedMotion.matches
        ? -0.18
        : (isDetail
          ? -0.18 + Math.sin(timeSec * 0.40) * 0.62
          : -0.18 + Math.sin(timeSec * 0.48) * 0.68);
      const desiredY = autoAngle + targetY + userYaw;
      const desiredX = (reducedMotion.matches ? 0 : Math.sin(timeSec * 0.42) * 0.09) + targetX + userPitch;
      rootGroup.rotation.y += (desiredY - rootGroup.rotation.y) * 0.07;
      rootGroup.rotation.x += (desiredX - rootGroup.rotation.x) * 0.07;

      renderer.render(scene, camera);
    }

    function cleanup() {
      disposed = true;
      ro.disconnect();
      io.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      slot.removeEventListener('pointerdown', onPointerDown);
      slot.removeEventListener('pointerup', onPointerUp);
      slot.removeEventListener('pointercancel', onPointerUp);
      hudToolbar?.remove();
      disposables.forEach(d => d.dispose?.());
      renderer.dispose();
      slot.classList.remove('is-gilama-sim');
      slot.style.removeProperty('--sim-night');
      slot.replaceChildren();
    }

    return { tick, cleanup };
  }

  function createInstance(THREE, slot) {
    const kind = slot.dataset.spatial;
    const storeIndex = Number(slot.dataset.storeIndex || 0);

    // Real 1:1 Gılama LED 4-Stage Simulation when data-sim-src is present
    if (kind === 'store' && slot.dataset.simSrc) {
      return createGilamaSimInstance(THREE, slot);
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'spatial-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    slot.replaceChildren(canvas);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'low-power'
      });
    } catch {
      slot.replaceChildren();
      return null;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(0, 0, kind === 'home' ? 5.8 : 4.4);

    const accentHex = parseCssColor('--accent', '#965435');
    const inkHex = parseCssColor('--ink', '#293b32');
    const accentColor = new THREE.Color(accentHex);
    const inkColor = new THREE.Color(inkHex);

    const root = new THREE.Group();
    scene.add(root);

    const disposables = [];
    const track = obj => {
      disposables.push(obj);
      return obj;
    };

    let poseHome;
    if (kind === 'home') {
      // Continuous silhouettes keep the mitres crisp at masthead size.
      const z = [[-0.84, 1], [0.84, 1], [0.84, 0.84], [-0.60, -0.85],
        [0.84, -0.85], [0.84, -1], [-0.84, -1], [-0.84, -0.84],
        [0.60, 0.85], [-0.84, 0.85]];
      const k = [[-0.80, 1], [-0.56, 1], [-0.56, 0.07], [0.50, 1],
        [0.83, 1], [-0.17, 0.10], [0.84, -1], [0.49, -1],
        [-0.35, -0.08], [-0.56, -0.27], [-0.56, -1], [-0.80, -1]];
      const y = [[-0.88, 1], [-0.53, 1], [0, 0.15], [0.53, 1],
        [0.88, 1], [0.15, -0.13], [0.15, -1], [-0.15, -1], [-0.15, -0.13]];
      const polygonCentroid = pts => {
        let area2 = 0, cx = 0, cy = 0;
        for (let i = 0; i < pts.length; i++) {
          const [x0, y0] = pts[i];
          const [x1, y1] = pts[(i + 1) % pts.length];
          const cross = x0 * y1 - x1 * y0;
          area2 += cross;
          cx += (x0 + x1) * cross;
          cy += (y0 + y1) * cross;
        }
        return area2 ? [cx / (3 * area2), cy / (3 * area2)] : [0, 0];
      };
      const plates = [
        // 1. Kök (organik koyu kahverengi ahşap/kök)
        {
          outline: z, scale: 1.16,
          mat: { color: 0x6e472b, metalness: 0.06, roughness: 0.78 },
          speed: [0.58, 0.92, 0.34], offset: [0.2, 0.0, 0.1]
        },
        // 2. Oksitli bakır (patinalı bakır-turkuaz)
        {
          outline: z, scale: 1.16,
          mat: { color: 0x43877a, emissive: 0x162d27, emissiveIntensity: 0.28, metalness: 0.48, roughness: 0.42 },
          speed: [-0.84, 0.62, -0.51], offset: [1.1, 1.7, 0.8]
        },
        // 3. Neodimyum mıknatıs (parlak nikel-gümüş metal)
        {
          outline: k, scale: 1.16,
          mat: { color: 0xd3dae0, emissive: 0x2a3138, emissiveIntensity: 0.32, metalness: 0.82, roughness: 0.18 },
          speed: [1.05, -0.78, 0.66], offset: [2.3, 0.9, 1.9]
        },
        // 4. Fosfor (ışıldayan fosfor yeşili çekirdek)
        {
          outline: y, scale: 1.16,
          mat: { color: 0x4ee878, emissive: 0x22d158, emissiveIntensity: 0.72, metalness: 0.08, roughness: 0.26 },
          speed: [-1.22, -1.04, 0.88], offset: [0.6, 2.8, 2.4]
        }
      ];
      const rodGeo = track(new THREE.CylinderGeometry(0.027, 0.027, 1, 8, 1));
      const jointGeo = track(new THREE.SphereGeometry(0.028, 8, 8));
      const upVec = new THREE.Vector3(0, 1, 0);
      const dirVec = new THREE.Vector3();
      const midVec = new THREE.Vector3();

      const addRod = (group, a, b, material) => {
        dirVec.subVectors(b, a);
        const len = dirVec.length();
        if (len < 1e-4) return;
        const m = new THREE.Mesh(rodGeo, material);
        midVec.addVectors(a, b).multiplyScalar(0.5);
        m.position.copy(midVec);
        m.scale.set(1, len, 1);
        m.quaternion.setFromUnitVectors(upVec, dirVec.normalize());
        group.add(m);
      };

      for (const plate of plates) {
        const [cx, cy] = polygonCentroid(plate.outline);
        const material = track(new THREE.MeshStandardMaterial({
          ...plate.mat,
          transparent: true,
          opacity: 1
        }));
        plate.material = material;
        plate.baseEmissive = plate.mat.emissiveIntensity || 0;

        const group = new THREE.Group();
        const halfD = 0.055;
        const pts = plate.outline.map(([x, y]) => [x - cx, y - cy]);
        const frontPts = pts.map(([x, y]) => new THREE.Vector3(x, y, halfD));
        const backPts = pts.map(([x, y]) => new THREE.Vector3(x, y, -halfD));

        for (let j = 0; j < pts.length; j++) {
          const next = (j + 1) % pts.length;
          // Front & back hollow contour loops + depth struts at corners
          addRod(group, frontPts[j], frontPts[next], material);
          addRod(group, backPts[j], backPts[next], material);
          addRod(group, frontPts[j], backPts[j], material);

          const jf = new THREE.Mesh(jointGeo, material);
          jf.position.copy(frontPts[j]);
          group.add(jf);

          const jb = new THREE.Mesh(jointGeo, material);
          jb.position.copy(backPts[j]);
          group.add(jb);
        }

        plate.mesh = group;
        plate.mesh.scale.setScalar(plate.scale);
        plate.mesh.position.set(0, 0, 0);
        root.add(plate.mesh);
      }
      scene.add(track(new THREE.AmbientLight(0xfff5e8, 1.2)));
      scene.add(track(new THREE.HemisphereLight(0xf6f8fa, 0x4b3f33, 0.95)));
      const key = track(new THREE.DirectionalLight(0xfff1dc, 2.2));
      key.position.set(-3, 5, 6);
      const rim = track(new THREE.DirectionalLight(0xeef6ff, 1.6));
      rim.position.set(4, -2, -4);
      scene.add(key, rim);

      // Organic, non-repeating multi-axis 360° tumble around shared center of mass (0,0,0)
      const tumbleParams = [
        { wx:  0.41, wy:  0.67, wz:  0.29, px: 0.3, py: 0.8, pz: 1.4 },
        { wx: -0.59, wy:  0.43, wz: -0.37, px: 1.7, py: 2.4, pz: 0.5 },
        { wx:  0.53, wy: -0.61, wz:  0.47, px: 2.9, py: 1.1, pz: 2.1 },
        { wx: -0.71, wy: -0.49, wz:  0.58, px: 0.9, py: 3.5, pz: 3.0 }
      ];

      poseHome = t => {
        const sec = t / 0.45;
        plates.forEach((plate, i) => {
          const p = tumbleParams[i];
          plate.mesh.rotation.set(
            p.px + sec * p.wx + Math.sin(sec * 0.37 + i * 1.9) * 0.35,
            p.py + sec * p.wy + Math.cos(sec * 0.29 + i * 2.3) * 0.35,
            p.pz + sec * p.wz,
            'YXZ'
          );
          plate.mesh.scale.setScalar(plate.scale);
          plate.material.opacity = 0.95;
          plate.material.depthWrite = true;
          if (plate.baseEmissive) {
            plate.material.emissiveIntensity = plate.baseEmissive;
          }
        });
      };
    } else if (kind === 'game') {
      const icoGeo = track(new THREE.OctahedronGeometry(1.38, 0));
      const edges = track(new THREE.EdgesGeometry(icoGeo));
      const lineMat = track(new THREE.LineBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.55
      }));
      const cage = new THREE.LineSegments(edges, lineMat);
      root.add(cage);

      const innerGeo = track(new THREE.IcosahedronGeometry(0.76, 0));
      const innerEdges = track(new THREE.EdgesGeometry(innerGeo));
      const innerMat = track(new THREE.LineBasicMaterial({
        color: inkColor,
        transparent: true,
        opacity: 0.32
      }));
      root.add(new THREE.LineSegments(innerEdges, innerMat));

      const dotGeo = track(new THREE.SphereGeometry(0.06, 12, 12));
      const dotMat = track(new THREE.MeshBasicMaterial({ color: accentColor }));
      const vertices = [
        [1.38, 0, 0], [-1.38, 0, 0],
        [0, 1.38, 0], [0, -1.38, 0]
      ];
      vertices.forEach(([x, y, z]) => {
        const m = new THREE.Mesh(dotGeo, dotMat);
        m.position.set(x, y, z);
        cage.add(m);
      });
    } else if (kind === 'store') {
      const sampleSurfaceParticles = (geo, targetCount) => {
        const nonIdx = geo.index ? geo.toNonIndexed() : geo;
        const pos = nonIdx.getAttribute('position');
        const triCount = Math.floor(pos.count / 3);
        const out = new Float32Array(targetCount * 3);
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        for (let i = 0; i < targetCount; i++) {
          const tIdx = (i * 7919) % Math.max(1, triCount);
          a.fromBufferAttribute(pos, tIdx * 3);
          b.fromBufferAttribute(pos, tIdx * 3 + 1);
          c.fromBufferAttribute(pos, tIdx * 3 + 2);
          let r1 = Math.abs(Math.sin(i * 12.9898 + 1.3)) % 1;
          let r2 = Math.abs(Math.cos(i * 78.233 + 2.7)) % 1;
          if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
          const r3 = 1 - r1 - r2;
          const jitter = 1 + (Math.sin(i * 43.17) * 0.025);
          out[i * 3]     = (a.x * r1 + b.x * r2 + c.x * r3) * jitter;
          out[i * 3 + 1] = (a.y * r1 + b.y * r2 + c.y * r3) * jitter;
          out[i * 3 + 2] = (a.z * r1 + b.z * r2 + c.z * r3) * jitter;
        }
        if (nonIdx !== geo) nonIdx.dispose();
        return out;
      };

      let mainGeo;
      if (storeIndex === 0) {
        mainGeo = track(new THREE.TorusKnotGeometry(0.86, 0.25, 96, 16, 2, 3));
      } else if (storeIndex === 1) {
        mainGeo = track(new THREE.OctahedronGeometry(1.22, 2));
      } else {
        mainGeo = track(new THREE.DodecahedronGeometry(1.12, 1));
      }

      const wf = track(new THREE.WireframeGeometry(mainGeo));
      const wfMat = track(new THREE.LineBasicMaterial({
        color: inkColor,
        transparent: true,
        opacity: 0.13
      }));
      root.add(new THREE.LineSegments(wf, wfMat));

      const particlePositions = sampleSurfaceParticles(mainGeo, 1500);
      const pGeo = track(new THREE.BufferGeometry());
      pGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
      const pMat = track(new THREE.PointsMaterial({
        color: accentColor,
        size: 0.038,
        transparent: true,
        opacity: 0.86,
        sizeAttenuation: true
      }));
      const cloud = new THREE.Points(pGeo, pMat);
      root.add(cloud);

      const coreCount = 260;
      const corePos = new Float32Array(coreCount * 3);
      for (let i = 0; i < coreCount; i++) {
        const theta = i * 2.39996;
        const phi = Math.acos(1 - 2 * ((i + 0.5) / coreCount));
        const rad = 0.45 + 0.25 * Math.sin(i * 7.13);
        corePos[i * 3]     = rad * Math.sin(phi) * Math.cos(theta);
        corePos[i * 3 + 1] = rad * Math.sin(phi) * Math.sin(theta);
        corePos[i * 3 + 2] = rad * Math.cos(phi);
      }
      const coreGeo = track(new THREE.BufferGeometry());
      coreGeo.setAttribute('position', new THREE.BufferAttribute(corePos, 3));
      const coreMat = track(new THREE.PointsMaterial({
        color: inkColor,
        size: 0.026,
        transparent: true,
        opacity: 0.45
      }));
      root.add(new THREE.Points(coreGeo, coreMat));

      if (storeIndex === 2) {
        const ringGeo = track(new THREE.TorusGeometry(1.38, 0.012, 8, 72));
        const ringMat = track(new THREE.MeshBasicMaterial({ color: accentColor, transparent: true, opacity: 0.32 }));
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = 1.1;
        root.add(ring);
      }

      const modelSrc = slot.dataset.modelSrc;
      const modelExt = slot.dataset.modelExt;
      if (modelSrc && modelExt === 'ply') {
        fetch(modelSrc).then(r => r.ok ? r.text() : '').then(txt => {
          if (!txt || !slot.isConnected) return;
          const lines = txt.split(/\r?\n/);
          const endIdx = lines.findIndex(l => l.trim() === 'end_header');
          if (endIdx < 0) return;
          const coords = [];
          for (let i = endIdx + 1; i < lines.length && coords.length < 18000; i++) {
            const parts = lines[i].trim().split(/\s+/);
            if (parts.length >= 3) {
              const x = parseFloat(parts[0]), y = parseFloat(parts[1]), z = parseFloat(parts[2]);
              if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) coords.push(x, y, z);
            }
          }
          if (coords.length >= 30) {
            const customGeo = track(new THREE.BufferGeometry());
            customGeo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
            customGeo.computeBoundingSphere();
            const s = customGeo.boundingSphere?.radius || 1;
            const c = customGeo.boundingSphere?.center || new THREE.Vector3();
            customGeo.translate(-c.x, -c.y, -c.z);
            customGeo.scale(1.35 / s, 1.35 / s, 1.35 / s);
            root.clear();
            root.add(new THREE.Points(customGeo, pMat));
          }
        }).catch(() => {});
      }
    }

    let visible = true;
    let targetX = 0;
    let targetY = 0;
    let dragActive = false;
    let lastX = 0;
    let lastY = 0;
    let userYaw = 0;
    let userPitch = 0;

    function resize() {
      const rect = slot.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }

    const ro = new ResizeObserver(resize);
    ro.observe(slot);
    resize();

    const io = new IntersectionObserver(entries => {
      visible = entries.some(e => e.isIntersecting);
    }, { threshold: 0.05 });
    io.observe(slot);

    const onPointerMove = e => {
      if (dragActive) {
        userYaw += (e.clientX - lastX) * 0.012;
        userPitch = Math.max(-1.1, Math.min(1.1, userPitch + (e.clientY - lastY) * 0.012));
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      const rect = slot.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      if (kind === 'home') {
        const over = Math.abs(nx) <= 1 && Math.abs(ny) <= 1;
        targetY = over ? nx * 0.15 : 0;
        targetX = over ? ny * 0.11 : 0;
        return;
      }
      if (Math.abs(nx) <= 1.8 && Math.abs(ny) <= 1.8) {
        targetY = nx * 0.35;
        targetX = ny * 0.25;
      }
    };

    const onPointerDown = e => {
      if (kind !== 'store' && kind !== 'game' && kind !== 'home') return;
      dragActive = true;
      lastX = e.clientX;
      lastY = e.clientY;
      slot.setPointerCapture?.(e.pointerId);
    };

    const onPointerUp = e => {
      if (!dragActive) return;
      dragActive = false;
      slot.releasePointerCapture?.(e.pointerId);
    };

    if (kind === 'store' || kind === 'game' || kind === 'home') {
      slot.style.touchAction = kind === 'home' ? 'none' : 'pan-y';
      slot.style.cursor = 'grab';
      slot.addEventListener('pointerdown', onPointerDown);
      slot.addEventListener('pointerup', onPointerUp);
      slot.addEventListener('pointercancel', onPointerUp);
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    function tick(time) {
      if (!visible || document.hidden) return;
      const t = reducedMotion.matches ? 0 : time * 0.00045;
      if (poseHome) {
        poseHome(t);
        root.rotation.y = reducedMotion.matches ? 0 : THREE.MathUtils.lerp(root.rotation.y, targetY + userYaw, 0.1);
        root.rotation.x = reducedMotion.matches ? 0 : THREE.MathUtils.lerp(root.rotation.x, targetX + userPitch, 0.1);
        renderer.render(scene, camera);
        return;
      }
      const desiredY = t * 0.7 + targetY + userYaw + storeIndex * 0.8;
      const desiredX = (reducedMotion.matches ? 0 : Math.sin(t * 0.9) * 0.14) + targetX + userPitch;
      root.rotation.y += (desiredY - root.rotation.y) * 0.06;
      root.rotation.x += (desiredX - root.rotation.x) * 0.06;
      renderer.render(scene, camera);
    }

    function cleanup() {
      ro.disconnect();
      io.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      slot.removeEventListener('pointerdown', onPointerDown);
      slot.removeEventListener('pointerup', onPointerUp);
      slot.removeEventListener('pointercancel', onPointerUp);
      disposables.forEach(d => d.dispose?.());
      renderer.dispose();
      slot.replaceChildren();
    }

    return { tick, cleanup };
  }

  function loop(time) {
    if (!activeInstances.length) {
      rafId = 0;
      return;
    }
    for (const inst of activeInstances) {
      inst.tick(time);
    }
    rafId = requestAnimationFrame(loop);
  }

  let mountToken = 0;
  async function mountSpatial() {
    disposeAll();
    const slots = [...document.querySelectorAll('[data-spatial]')];
    if (!slots.length) return;
    // Respect reduced motion on purely decorative non-store slots
    const eligible = reducedMotion.matches
      ? slots.filter(s => s.dataset.spatial === 'store' && s.dataset.simSrc)
      : slots;
    if (!eligible.length) return;

    const token = ++mountToken;
    const THREE = await loadThree();
    if (!THREE || token !== mountToken) return;

    for (const slot of eligible) {
      if (!slot.isConnected) continue;
      const inst = createInstance(THREE, slot);
      if (inst) activeInstances.push(inst);
    }
    if (activeInstances.length && !rafId) {
      rafId = requestAnimationFrame(loop);
    }
  }

  document.addEventListener('zzky:render', () => {
    setTimeout(mountSpatial, 40);
  });
  reducedMotion.addEventListener?.('change', mountSpatial);

  if (document.readyState === 'complete') {
    setTimeout(mountSpatial, 60);
  } else {
    window.addEventListener('load', () => setTimeout(mountSpatial, 60), { once: true });
  }
})();
