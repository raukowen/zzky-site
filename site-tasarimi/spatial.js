/* ZZKY — Lightweight Sculptural Three.js Layer (spatial.js)
 * Lazy-loads Three.js only when [data-spatial] slots are present.
 * Disposes all GPU resources cleanly on hash navigation and pauses offscreen.
 */
(() => {
  'use strict';

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let threePromise = null;
  let activeInstances = [];
  let rafId = 0;

  function loadThree() {
    if (!threePromise) {
      threePromise = import('./vendor/three.module.min.js').catch(() => null);
    }
    return threePromise;
  }

  function parseCssColor(varName, fallback) {
    const raw = getComputedStyle(document.body).getPropertyValue(varName).trim();
    return raw || fallback;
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

  function createInstance(THREE, slot) {
    const kind = slot.dataset.spatial;
    const storeIndex = Number(slot.dataset.storeIndex || 0);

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
    camera.position.set(0, 0, kind === 'home' ? 5.2 : 4.4);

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

    if (kind === 'home') {
      // "Zamansızlığın Çemberi" — magnetic orbital rings & trace particles
      const ringConfigs = [
        { r: 1.55, rx: 0.92, ry: -0.35, color: accentColor, opacity: 0.42 },
        { r: 1.22, rx: -0.68, ry: 0.54, color: inkColor, opacity: 0.24 },
        { r: 1.82, rx: 1.24, ry: 0.22, color: accentColor, opacity: 0.22 }
      ];
      ringConfigs.forEach(cfg => {
        const pts = [];
        const segs = 96;
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(a) * cfg.r, Math.sin(a) * cfg.r, 0));
        }
        const geo = track(new THREE.BufferGeometry().setFromPoints(pts));
        const mat = track(new THREE.LineBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: cfg.opacity
        }));
        const line = new THREE.Line(geo, mat);
        line.rotation.set(cfg.rx, cfg.ry, 0);
        root.add(line);
      });

      // Magnetic node sphere
      const nodeGeo = track(new THREE.SphereGeometry(0.065, 16, 16));
      const nodeMat = track(new THREE.MeshBasicMaterial({ color: accentColor }));
      const magnetNode = new THREE.Mesh(nodeGeo, nodeMat);
      magnetNode.position.set(1.55, 0, 0);
      root.children[0].add(magnetNode);

      // Subtle trace dust cloud along torus orbit
      const count = 110;
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const t = (i / count) * Math.PI * 2;
        const spread = (Math.sin(i * 12.9898) * 0.5) * 0.26;
        positions[i * 3] = Math.cos(t) * (1.48 + spread);
        positions[i * 3 + 1] = Math.sin(t) * (1.48 + spread) * 0.68;
        positions[i * 3 + 2] = Math.sin(t * 2.0) * 0.42;
      }
      const pGeo = track(new THREE.BufferGeometry());
      pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const pMat = track(new THREE.PointsMaterial({
        color: accentColor,
        size: 0.036,
        transparent: true,
        opacity: 0.55
      }));
      const points = new THREE.Points(pGeo, pMat);
      root.add(points);
    } else if (kind === 'game') {
      // "Gerçeklik Oyunu" — Emek / Söz / Para / Gerçeklik spatial equilibrium network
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
      // 3D Sculptural Particle-Cloud Showrooms (Rodin particle aesthetic + optional .ply / .glb loader)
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
        // Gılamaled: Organic sculptural torus-knot light vessel
        mainGeo = track(new THREE.TorusKnotGeometry(0.86, 0.25, 96, 16, 2, 3));
      } else if (storeIndex === 1) {
        // Orgonit: Crystalline bipyramid / octahedral matrix
        mainGeo = track(new THREE.OctahedronGeometry(1.22, 2));
      } else {
        // 3D Print Market (Aztek düdüğü, tarak çalgı, kashaka): Dual acoustic resonator
        mainGeo = track(new THREE.DodecahedronGeometry(1.12, 1));
      }

      // Faint structural filament cage
      const wf = track(new THREE.WireframeGeometry(mainGeo));
      const wfMat = track(new THREE.LineBasicMaterial({
        color: inkColor,
        transparent: true,
        opacity: 0.13
      }));
      root.add(new THREE.LineSegments(wf, wfMat));

      // Dense sculptural particle cloud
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

      // Inner luminous core dust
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

      // Optional real 3D model (.ply / .glb) auto-loader when placed in icerik/STORE/<showroom>/Model/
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
      if (Math.abs(nx) <= 1.8 && Math.abs(ny) <= 1.8) {
        targetY = nx * 0.35;
        targetX = ny * 0.25;
      }
    };

    const onPointerDown = e => {
      if (kind !== 'store' && kind !== 'game') return;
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

    if (kind === 'store' || kind === 'game') {
      slot.style.touchAction = 'pan-y';
      slot.style.cursor = 'grab';
      slot.addEventListener('pointerdown', onPointerDown);
      slot.addEventListener('pointerup', onPointerUp);
      slot.addEventListener('pointercancel', onPointerUp);
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    function tick(time) {
      if (!visible || document.hidden) return;
      const t = time * 0.00045;
      const desiredY = t * (kind === 'home' ? 0.55 : 0.7) + targetY + userYaw + storeIndex * 0.8;
      const desiredX = Math.sin(t * 0.9) * 0.14 + targetX + userPitch;
      root.rotation.y += (desiredY - root.rotation.y) * 0.06;
      root.rotation.x += (desiredX - root.rotation.x) * 0.06;
      if (kind === 'home' && root.children[0]) {
        root.children[0].rotation.z = t * 0.85;
      }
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
    if (reducedMotion.matches) return;
    const slots = [...document.querySelectorAll('[data-spatial]')];
    if (!slots.length) return;

    const token = ++mountToken;
    const THREE = await loadThree();
    if (!THREE || token !== mountToken) return;

    for (const slot of slots) {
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
