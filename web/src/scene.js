// The site as a solid model: turn it, tap it to run a drop of water downhill,
// or cut a line through it.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

const S = 100; // model width in scene units
const BASE = 5; // thickness of the block under the lowest ground
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const ease = (t) => 1 - (1 - t) ** 3;

const COMMON = /* glsl */ `
  uniform sampler2D uGround, uSurface, uFrom, uTo;
  uniform float uMix, uScale, uTexel, uRise;
  varying vec2 vUv;
  float ground(vec2 p) { return texture2D(uGround, p).r; }
  float top(vec2 p) { return mix(ground(p), texture2D(uSurface, p).r, uRise); }
  float depth(vec2 p) { return mix(texture2D(uFrom, p).r, texture2D(uTo, p).r, uMix); }
`;
const WATER_COLOR = /* glsl */ `
  vec3 water(float d) {
    vec3 c = mix(vec3(.66,.86,.94), vec3(.42,.72,.87), smoothstep(.08, .6, d));
    c = mix(c, vec3(.2,.52,.72), smoothstep(.5, 1.6, d));
    return mix(c, vec3(.08,.34,.54), smoothstep(1.4, 3.5, d));
  }
`;

export function createScene(host, { onHover, onTap, onView }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "application");
  canvas.setAttribute("aria-label", "3D model of the site. Arrow keys turn it, plus and minus zoom.");
  host.append(canvas);

  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, 1, 1000);
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.09, maxPolarAngle: 1.36, minDistance: 18, maxDistance: 330, zoomToCursor: true });

  const uniforms = {
    uGround: { value: null }, uSurface: { value: null }, uRise: { value: 0 }, uFrom: { value: null }, uTo: { value: null }, uPicture: { value: null },
    uMix: { value: 1 }, uScale: { value: 1 }, uTexel: { value: 1 }, uShade: { value: 0 }, uTime: { value: 0 }, uBase: { value: -BASE },
  };
  const shader = (vertexShader, fragmentShader, extra) => new THREE.ShaderMaterial({ uniforms, vertexShader: COMMON + vertexShader, fragmentShader: COMMON + fragmentShader, ...extra });

  const groundMat = shader(
    `void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(position.x, top(uv) * uScale, position.z, 1.); }`,
    `uniform sampler2D uPicture; uniform float uShade;
     void main() {
       vec3 c = texture2D(uPicture, vUv).rgb;
       float e = uTexel * 1.5;
       vec2 g = vec2(top(vUv + vec2(e, 0.)) - top(vUv - vec2(e, 0.)), top(vUv + vec2(0., e)) - top(vUv - vec2(0., e))) * uScale / (2. * e * ${S}.);
       float light = dot(normalize(vec3(-g.x, 1., -g.y)), normalize(vec3(-.55, .8, -.5)));
       gl_FragColor = vec4(c * mix(1., clamp(light / .74, .55, 1.18), uShade), 1.);
     }`);
  const waterMat = shader(
    `varying vec3 vPos;
     void main() { vUv = uv; vPos = vec3(position.x, (ground(uv) + depth(uv)) * uScale, position.z); gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.); }`,
    `uniform float uTime; varying vec3 vPos; ${WATER_COLOR}
     void main() {
       float d = depth(vUv);
       if (d < .08) discard;
       vec2 p = vPos.xz;
       vec2 ripple = vec2(cos(p.x * 2.1 + p.y * 1.3 + uTime * 1.6) + cos(p.x * -1.4 + p.y * 3.1 + uTime * 1.1), cos(p.y * 2.4 - p.x * .8 + uTime * 1.3) + cos(p.x * 3.3 + p.y * .7 - uTime * 1.7)) * .035;
       vec3 view = normalize(cameraPosition - vPos), n = normalize(vec3(ripple.x, 1., ripple.y));
       float sky = pow(1. - max(dot(view, n), 0.), 3.), glint = pow(max(dot(reflect(-normalize(vec3(-.5, .7, -.45)), n), view), 0.), 60.);
       gl_FragColor = vec4(mix(water(d), vec3(.87, .95, .98), sky * .55) + glint * .5, mix(.72, .93, smoothstep(.1, 1.2, d)));
     }`, { transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  // Cut faces of the block: earth below, a slice of water above it.
  const wall = (top) => shader(
    `attribute float rise; varying float vRise; varying float vY; uniform float uBase;
     void main() {
       vUv = uv; vRise = rise;
       float g = ${top ? "ground" : "top"}(uv) * uScale;
       vY = ${top ? "g + depth(uv) * uScale * rise" : "mix(uBase, g, rise)"};
       gl_Position = projectionMatrix * viewMatrix * vec4(position.x, vY, position.z, 1.);
     }`,
    top
      ? `varying float vRise; ${WATER_COLOR} void main() { float d = depth(vUv); if (d < .08) discard; gl_FragColor = vec4(water(d) * .88, .85); }`
      : `varying float vY; uniform float uBase;
         void main() {
           float down = (top(vUv) * uScale - vY);
           vec3 c = mix(vec3(.55,.40,.22), vec3(.80,.66,.42), smoothstep(.0, 1.1, down));
           c = mix(c, vec3(.70,.55,.33), step(.5, fract(down * .28)) * .35);
           gl_FragColor = vec4(c * (abs(vUv.x - .5) > .499 ? .86 : 1.), 1.);
         }`,
    { side: THREE.DoubleSide, transparent: top });

  // The neighbourhood lies flat at the site's lowest ground and fades out at its edges.
  const around = { uMap: { value: null }, uReach: { value: 5 }, uOn: { value: 0 } };
  const land = new THREE.Mesh(new THREE.PlaneGeometry(S, S).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: around, transparent: true,
    vertexShader: `varying vec2 vUv; void main() { vUv = vec2(uv.x, 1. - uv.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform sampler2D uMap; uniform float uReach, uOn; varying vec2 vUv;
      void main() {
        vec3 c = mix(texture2D(uMap, vUv).rgb, vec3(1.), .12);
        vec2 p = (vUv - .5) * uReach, off = max(abs(p) - .5, 0.);
        c *= 1. - .42 * exp(-length(off) * 26.);
        gl_FragColor = vec4(c, uOn * (1. - smoothstep(.36, .5, length(vUv - .5))));
      }`,
  }));
  land.position.y = -0.15; land.renderOrder = -1; land.visible = false; land.frustumCulled = false;
  scene.add(land);

  const model = new THREE.Group(), marks = new THREE.Group(), drops = [];
  scene.add(model, marks);
  let site = null, stretch = 1, picked = null, alive = false, dirty = true, tweens = new Set(), raining = null, hasWater = false, cloud = null;

  const texture = (values, n) => {
    const half = new Uint16Array(values.length);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(values[i] || 0);
    const t = new THREE.DataTexture(half, n, n, THREE.RedFormat, THREE.HalfFloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  const tween = (ms, step, done) => {
    const t = { at: performance.now(), ms: calm.matches ? 1 : ms, step, done };
    tweens.add(t);
    return t;
  };

  function surface(c, r, wet = true) {
    const { ground, n, low, depth, surface: roof } = site;
    const i = Math.max(0, Math.min(n - 1, Math.round(r))) * n + Math.max(0, Math.min(n - 1, Math.round(c)));
    const bare = (Number.isFinite(ground[i]) ? ground[i] - low : 0) + (wet && depth ? depth[i] : 0);
    return (roof ? Math.max(bare, roof[i] - low) : bare) * uniforms.uScale.value;
  }
  const spot = (c, r, lift = 0.2) => new THREE.Vector3(((c + 0.5) / site.n - 0.5) * S, surface(c, r) + lift, ((r + 0.5) / site.n - 0.5) * S);

  /** Cell under a screen point, by stepping along the ray until it goes underground. */
  function pick(e) {
    if (!site) return null;
    const b = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), camera);
    const { origin: o, direction: d } = ray.ray, top = (Math.max(site.high, site.roof ?? 0) - site.low + 12) * uniforms.uScale.value;
    let near = 0, far = 2000;
    for (const [p, v, lo, hi] of [[o.x, d.x, -S / 2, S / 2], [o.y, d.y, -BASE, top], [o.z, d.z, -S / 2, S / 2]]) {
      const a = (lo - p) / v, z = (hi - p) / v;
      near = Math.max(near, Math.min(a, z)); far = Math.min(far, Math.max(a, z));
    }
    const step = S / site.n / 1.5;
    for (let t = near; t <= far; t += step) {
      const c = ((o.x + d.x * t) / S + 0.5) * site.n - 0.5, r = ((o.z + d.z * t) / S + 0.5) * site.n - 0.5;
      if (o.y + d.y * t <= surface(c, r)) return { c: Math.max(0, Math.min(site.n - 1, Math.round(c))), r: Math.max(0, Math.min(site.n - 1, Math.round(r))) };
    }
    return null;
  }

  const lineMat = (color, width) => new LineMaterial({ color, linewidth: width, transparent: true, depthWrite: false });
  const line = (points, color, width, order) => {
    const g = new LineGeometry();
    g.setPositions(points.flatMap((p) => [p.x, p.y, p.z]));
    const l = new Line2(g, lineMat(color, width));
    l.renderOrder = order; l.frustumCulled = false;
    return l;
  };
  const ball = (radius, color) => new THREE.Mesh(new THREE.SphereGeometry(radius, 20, 14), new THREE.MeshBasicMaterial({ color }));
  const cursor = ball(0.75, 0xa41269);
  cursor.visible = false;
  const pin = new THREE.Group();
  {
    const head = ball(1.5, 0xa41269), stem = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 6), new THREE.MeshBasicMaterial({ color: 0x162936 }));
    head.position.y = 6.6; stem.position.y = 3; pin.add(head, stem);
  }
  const me = new THREE.Group();
  {
    const dot = ball(1.25, 0x1f5fe0), rim = ball(1.6, 0xffffff), post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 9), new THREE.MeshBasicMaterial({ color: 0x1f5fe0 }));
    dot.renderOrder = 8; dot.material.depthTest = false; rim.renderOrder = 7; rim.material.depthTest = false; // seen even behind a building
    dot.material.transparent = rim.material.transparent = true;
    dot.position.y = rim.position.y = 10; post.position.y = 4.5; me.add(post, rim, dot);
  }
  me.visible = false;
  marks.add(cursor, pin, me);
  const discard = (o) => { o.removeFromParent(); o.traverse?.((x) => { x.geometry?.dispose(); x.material?.dispose?.(); }); };

  function rebuildMarks() {
    for (const d of drops) layDrop(d);
    if (site.outline) api.setOutline(site.outline);
    if (site.section) api.setSection(...site.section);
    if (site.pin) pin.position.copy(spot(...site.pin, 0));
    if (site.me) me.position.copy(spot(...site.me, 0));
    if (picked) cursor.position.copy(spot(picked.c, picked.r, 0.3));
  }
  /** The path steps cell to cell; ease the corners so it reads as a stream. */
  const flow = (points) => points.map((p, i) => {
    const k = Math.min(5, i, points.length - 1 - i);
    let c = 0, r = 0;
    for (let j = i - k; j <= i + k; j++) { c += points[j][0]; r += points[j][1]; }
    return [c / (2 * k + 1), r / (2 * k + 1)];
  });
  function layDrop(d, animate) {
    if (d.group) discard(d.group);
    const g = (d.group = new THREE.Group()), pts = flow(d.points).map(([c, r]) => spot(c, r, 0.35));
    marks.add(g);
    const bead = ball(0.95, 0x1d6c98);
    bead.position.copy(pts.at(-1));
    g.add(bead);
    if (pts.length < 2) return;
    const lines = [line(pts, 0xffffff, 6, 3), line(pts, 0x14618c, 3, 4)];
    g.add(...lines);
    if (!animate) return;
    const count = pts.length - 1, show = (k) => { lines.forEach((l) => (l.geometry.instanceCount = Math.max(1, k))); bead.position.copy(pts[Math.min(count, k)]); };
    show(1);
    tween(Math.min(3500, 500 + count * 9), (t) => d.group === g && show(Math.round(count * t)), animate);
  }

  // Taps and hovers, kept apart from turning the model.
  let down = null, fingers = 0;
  canvas.addEventListener("pointerdown", (e) => { fingers++; down = fingers === 1 ? { x: e.clientX, y: e.clientY, at: performance.now() } : null; dirty = true; });
  const lift = (e) => {
    fingers = Math.max(0, fingers - 1);
    if (e.type === "pointerup" && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 7 && performance.now() - down.at < 500) { const p = pick(e); if (p) onTap(p); }
    down = null;
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);
  canvas.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && !e.buttons) { const p = pick(e); api.point(p); onHover(p); } });
  canvas.addEventListener("pointerleave", () => { api.point(null); onHover(null); });
  canvas.addEventListener("keydown", (e) => {
    const turn = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key], zoom = { "+": 0.88, "=": 0.88, "-": 1.14 }[e.key];
    if (!turn && !zoom) return;
    e.preventDefault();
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    if (turn) { s.theta += turn[0]; s.phi = Math.min(1.36, Math.max(0.02, s.phi + turn[1])); } else s.radius = Math.min(330, Math.max(18, s.radius * zoom));
    camera.position.setFromSpherical(s).add(controls.target);
    dirty = true;
  });
  controls.addEventListener("change", () => (dirty = true));

  function resize() {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(host);

  function frame(now) {
    if (!alive) return;
    requestAnimationFrame(frame);
    for (const t of [...tweens]) {
      const k = Math.min(1, (now - t.at) / t.ms);
      t.step(Math.max(0, k)); dirty = true;
      if (k >= 1) { tweens.delete(t); t.done?.(); }
    }
    controls.update();
    if (raining) {
      const p = raining.geometry.attributes.position;
      for (let i = 0; i < p.count; i += 2) {
        let y = p.getY(i) - 1.5;
        if (y < 0) y += 55;
        p.setY(i, y); p.setY(i + 1, y + 1.8);
      }
      p.needsUpdate = true; dirty = true;
    }
    if (hasWater && !calm.matches) { uniforms.uTime.value = now / 1000; dirty = true; }
    if (dirty) { renderer.render(scene, camera); dirty = false; tell(); }
  }

  /** Which way we're facing, and how big a foot is at the middle of the view. */
  function tell() {
    if (!site) return;
    const away = camera.position.distanceTo(controls.target), perUnit = host.clientHeight / (2 * away * Math.tan((camera.fov * Math.PI) / 360));
    onView({ turn: (-controls.getAzimuthalAngle() * 180) / Math.PI, pxPerFt: (perUnit * S) / (site.n * site.cell) });
  }

  function view(polar, azimuth, distance) {
    controls.target.set(0, camera.aspect < 1 ? -9 : -2, 0); // sit clear of the controls below
    camera.position.setFromSphericalCoords(distance, polar, azimuth).add(controls.target);
  }
  const reach = () => Math.max(172, 205 / Math.min(1.2, camera.aspect));

  const api = {
    setSite(next) {
      model.children.slice().forEach(discard);
      drops.splice(0).forEach((d) => discard(d.group));
      api.setSection(null);
      api.setPoints(null);
      api.setOutline(null);
      api.setMe(null);
      site = { ...next, depth: null };
      const { ground, n, low } = site, seg = Math.min(n - 1, 560);
      for (const k of ["uGround", "uSurface", "uFrom", "uTo"]) uniforms[k].value?.dispose();
      uniforms.uGround.value = texture(ground.map((v) => (Number.isFinite(v) ? v - low : 0)), n);
      uniforms.uSurface.value = texture(new Float32Array(1), 1);
      uniforms.uRise.value = 0;
      uniforms.uFrom.value = texture(new Float32Array(n * n), n);
      uniforms.uTo.value = texture(new Float32Array(n * n), n);
      uniforms.uTexel.value = 1 / n;
      hasWater = false;
      api.setAround(null);
      const top = new THREE.PlaneGeometry(S, S, seg, seg).rotateX(-Math.PI / 2), uv = top.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); // row 0 of the data is north
      const pos = [], uvs = [], rise = [], index = [];
      for (const edge of [(t) => [t, 0], (t) => [t, 1], (t) => [0, t], (t) => [1, t]])
        for (let i = 0; i <= seg; i++) {
          const [u, v] = edge(i / seg), k = rise.length;
          for (const q of [0, 1]) { pos.push((u - 0.5) * S, 0, (v - 0.5) * S); uvs.push(u, v); rise.push(q); }
          if (i < seg) index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      const side = new THREE.BufferGeometry();
      side.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      side.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      side.setAttribute("rise", new THREE.Float32BufferAttribute(rise, 1));
      side.setIndex(index);
      [[top, groundMat, 0], [side, wall(false), 0], [side.clone(), wall(true), 1], [top.clone(), waterMat, 2]].forEach(([g, m, order]) => {
        const mesh = new THREE.Mesh(g, m.clone());
        mesh.material.uniforms = uniforms;
        mesh.renderOrder = order; mesh.frustumCulled = false;
        model.add(mesh);
      });
      pin.position.copy(spot(...site.pin, 0));
    },
    start() {
      alive || (alive = true, requestAnimationFrame(frame));
      resize();
    },
    stop() { alive = false; },
    /** Open looking straight down, like the map, then tip over into the model. */
    enter() {
      const d = reach();
      controls.enabled = false;
      tween(1500, (t) => { const k = ease(t); view(0.02 + 0.98 * k, -0.5 * k, d * (1.12 - 0.12 * k)); }, () => (controls.enabled = true));
    },
    faceNorth() {
      const from = controls.getAzimuthalAngle(), polar = controls.getPolarAngle(), away = camera.position.distanceTo(controls.target);
      controls.enabled = false;
      tween(500, (t) => { camera.position.setFromSphericalCoords(away, polar, from * (1 - ease(t))).add(controls.target); }, () => (controls.enabled = true));
    },
    /** cell: [c, r] of the person, or null. */
    setMe(cell) {
      if (site) site.me = cell;
      me.visible = !!cell;
      if (cell) me.position.copy(spot(...cell, 0));
      dirty = true;
    },
    /** A still of the whole model from its opening angle, whatever the person is looking at. */
    still(w = 1500, h = 820) {
      const pos = camera.position.clone(), aim = controls.target.clone(), aspect = camera.aspect, ratio = renderer.getPixelRatio(), hid = [cursor.visible, me.visible];
      cursor.visible = me.visible = false;
      renderer.setPixelRatio(1); renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      controls.target.set(0, 1, 0);
      camera.position.setFromSphericalCoords(178, 1, -0.5).add(controls.target);
      camera.lookAt(controls.target);
      const back = scene.background;
      scene.background = new THREE.Color(0xe4f1f6);
      renderer.render(scene, camera);
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(canvas, 0, 0);
      scene.background = back;
      [cursor.visible, me.visible] = hid;
      camera.position.copy(pos); controls.target.copy(aim); camera.aspect = aspect;
      renderer.setPixelRatio(ratio);
      resize(); camera.lookAt(aim); dirty = true;
      return c;
    },
    home() { view(1, -0.5, reach()); dirty = true; },
    setStretch(x) {
      stretch = x;
      uniforms.uScale.value = (S / (site.n * site.cell)) * stretch;
      rebuildMarks(); dirty = true;
    },
    setPicture(source, isPhoto) {
      uniforms.uPicture.value?.dispose();
      const t = new THREE.CanvasTexture(source);
      t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8;
      uniforms.uPicture.value = t;
      uniforms.uShade.value = isPhoto ? 0.8 : 0;
      dirty = true;
    },
    /** Raise buildings and trees out of the ground (a grid of heights), or lower them again. */
    setSurface(roof) {
      const from = uniforms.uRise.value;
      if (roof) {
        uniforms.uSurface.value.dispose();
        uniforms.uSurface.value = texture(roof.map((v) => v - site.low), site.n);
        site.roof = roof.reduce((a, b) => Math.max(a, b), 0);
      } else site.roof = null;
      site.surface = roof;
      tween(900, (t) => (uniforms.uRise.value = from + ((roof ? 1 : 0) - from) * ease(t)));
      rebuildMarks();
    },
    /** p: { x, y, z } in feet from the north-west corner, rgb: a colour per point. */
    setPoints(p, rgb) {
      if (cloud) { discard(cloud); cloud = null; dirty = true; }
      if (!p) return;
      const side = site.n * site.cell, pos = new Float32Array(p.x.length * 3);
      for (let i = 0; i < p.x.length; i++) pos.set([(p.x[i] / side - 0.5) * S, p.z[i] - site.low, (p.y[i] / side - 0.5) * S], i * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("tint", new THREE.BufferAttribute(rgb, 3, true));
      cloud = new THREE.Points(g, new THREE.ShaderMaterial({
        uniforms: { uScale: uniforms.uScale, uSize: { value: 0.0011 * renderer.getPixelRatio() * Math.min(2.2, Math.max(0.7, 900 / Math.sqrt(p.x.length))) } },
        vertexShader: `attribute vec3 tint; varying vec3 vTint; uniform float uScale, uSize; void main() { vTint = tint; vec4 m = viewMatrix * vec4(position.x, position.y * uScale + .12, position.z, 1.); gl_Position = projectionMatrix * m; gl_PointSize = max(1.5, uSize * 460000. / -m.z); }`,
        fragmentShader: `varying vec3 vTint; void main() { if (length(gl_PointCoord - .5) > .5) discard; gl_FragColor = vec4(vTint, 1.); }`,
      }));
      cloud.frustumCulled = false;
      scene.add(cloud);
      dirty = true;
    },
    /** ring: the site boundary in cells. */
    setOutline(ring) {
      if (api.edge) discard(api.edge);
      api.edge = null;
      if (site) site.outline = ring;
      if (!ring) return;
      const pts = [], n = ring.length;
      for (let i = 0; i < n; i++) {
        const [a, b] = [ring[i], ring[(i + 1) % n]], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
        for (let j = 0; j < k; j++) pts.push(spot(a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k, 0.3));
      }
      pts.push(pts[0].clone());
      marks.add((api.edge = line(pts, 0xa41269, 3.5, 5)));
      dirty = true;
    },
    /** image: north-up square, `reach` site-widths across. null takes it away. */
    setAround(image, reach) {
      around.uMap.value?.dispose();
      around.uMap.value = null;
      land.visible = !!image;
      dirty = true;
      if (!image) return;
      const c = document.createElement("canvas");
      c.width = image.width; c.height = image.height;
      c.getContext("2d").drawImage(image, 0, 0);
      const t = new THREE.CanvasTexture(c);
      t.flipY = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      around.uMap.value = t;
      around.uReach.value = reach;
      land.scale.set(reach, 1, reach);
      tween(500, (k) => (around.uOn.value = k));
    },
    setDepth(depth, ms = 220) {
      const { n } = site;
      uniforms.uFrom.value.dispose();
      uniforms.uFrom.value = uniforms.uTo.value;
      uniforms.uTo.value = texture(depth ?? new Float32Array(n * n), n);
      uniforms.uMix.value = 0;
      site.depth = depth;
      hasWater = !!depth;
      tween(ms, (t) => (uniforms.uMix.value = t));
      rebuildMarks();
    },
    addDrop(points, done) {
      while (drops.length > 7) discard(drops.shift().group);
      const d = { points };
      drops.push(d);
      layDrop(d, done);
    },
    clearDrops() { drops.splice(0).forEach((d) => discard(d.group)); dirty = true; },
    /** a and b are cells; b may be missing while the line is half drawn. */
    setSection(a, b) {
      if (api.cut) discard(api.cut);
      api.cut = null;
      if (site) site.section = a ? [a, b] : null;
      dirty = true;
      if (!a) return;
      const g = (api.cut = new THREE.Group());
      marks.add(g);
      for (const p of [a, b]) if (p) { const m = ball(1.1, 0xa41269); m.position.copy(spot(p.c, p.r, 0.3)); g.add(m); }
      if (b) {
        const pts = Array.from({ length: 200 }, (_, i) => spot(a.c + ((b.c - a.c) * i) / 199, a.r + ((b.r - a.r) * i) / 199, 0.4));
        g.add(line(pts, 0xffffff, 6, 5), line(pts, 0xa41269, 3.5, 6));
      }
    },
    point(p) {
      picked = p;
      cursor.visible = !!p;
      if (p) cursor.position.copy(spot(p.c, p.r, 0.3));
      dirty = true;
    },
    setRain(on) {
      if (on && !raining && !calm.matches) {
        const p = new Float32Array(500 * 6);
        for (let i = 0; i < 500; i++) {
          const x = (Math.random() - 0.5) * S, z = (Math.random() - 0.5) * S, y = Math.random() * 55;
          p.set([x, y, z, x, y + 1.8, z], i * 6);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(p, 3));
        raining = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x1d6c98, transparent: true, opacity: 0.4 }));
        scene.add(raining);
      } else if (!on && raining) { discard(raining); raining = null; dirty = true; }
    },
    get busy() { return tweens.size > 0; },
  };
  return api;
}
