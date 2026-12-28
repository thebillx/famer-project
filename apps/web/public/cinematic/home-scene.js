import * as THREE from './vendor.js';
import { createOrbit } from './home-orbit.js';
import { smooth } from './timeline.js';

// Beyond this point the orbit camera begins following the ground camera.
const CAMERA_JOIN = .518;

// The browser owns the context, including Three's private fallback textures.
// Retire it on disposal and revive it only if the same canvas is mounted again.
const retiredContexts = new WeakMap();

function retireContext(canvas, renderer) {
  const gl = renderer.getContext();
  if (gl.isContextLost()) return;
  const extension = gl.getExtension('WEBGL_lose_context');
  if (!extension) return;
  const lost = new Promise(resolve => {
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      // Restoration is legal only after the canceled loss event has returned.
      setTimeout(resolve, 0);
    }, { once: true, capture: true });
  });
  retiredContexts.set(canvas, { lost, extension });
  extension.loseContext();
}

async function reviveContext(canvas, signal) {
  const previous = retiredContexts.get(canvas);
  if (!previous) return;
  previous.ready ??= previous.lost.then(() => new Promise(resolve => {
    canvas.addEventListener('webglcontextrestored', () => {
      retiredContexts.delete(canvas);
      resolve();
    }, { once: true });
    previous.extension.restoreContext();
  }));
  let stop;
  try {
    await Promise.race([previous.ready, new Promise((_, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
    })]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

function releaseScene(scene) {
  const resources = new Set();
  scene.traverse(object => {
    if (object.geometry) resources.add(object.geometry);
    for (const material of [].concat(object.material || [])) resources.add(material);
  });
  for (const resource of resources) resource.dispose();
  scene.clear();
}

export async function mountHomeScene(canvas, { signal, onAssetLoaded }) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const active = controller.signal;
  const textures = new Set();
  const orbitalScene = new THREE.Scene();
  const composite = new THREE.Scene();
  let renderer, orbit, ground, target, disposed = false;
  let groundReady = false;
  const abort = () => dispose();
  signal.addEventListener('abort', abort, { once: true });

  function dispose() {
    if (disposed) return;
    disposed = true;
    controller.abort();
    signal.removeEventListener('abort', abort);
    ground?.dispose();
    orbit?.dispose();
    releaseScene(orbitalScene);
    releaseScene(composite);
    for (const texture of textures) texture.dispose();
    textures.clear();
    target?.dispose();
    if (renderer) {
      renderer.dispose();
      retireContext(canvas, renderer);
    }
    orbit = ground = renderer = target = undefined;
  }

  try {
    await reviveContext(canvas, active);
    active.throwIfAborted();
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.info.autoReset = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const textureLimit = Math.min(renderer.capabilities.maxTextureSize, canvas.clientWidth < 650 ? 2048 : 4096);
    const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);
    async function loadTexture(url) {
      const response = await fetch(url, { signal: active });
      if (!response.ok) throw new Error('Could not load cinematic texture: ' + url);
      const objectUrl = URL.createObjectURL(await response.blob());
      try {
        const image = new Image();
        image.src = objectUrl;
        await image.decode();
        active.throwIfAborted();
        let source = image;
        const scale = textureLimit / Math.max(image.naturalWidth, image.naturalHeight);
        if (scale < 1) {
          source = document.createElement('canvas');
          source.width = Math.max(1, Math.round(image.naturalWidth * scale));
          source.height = Math.max(1, Math.round(image.naturalHeight * scale));
          const context = source.getContext('2d');
          if (!context) throw new Error('Could not resize cinematic texture');
          context.drawImage(image, 0, 0, source.width, source.height);
        }
        const texture = new THREE.Texture(source);
        texture.anisotropy = anisotropy;
        texture.needsUpdate = true;
        textures.add(texture);
        onAssetLoaded?.();
        return texture;
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    }
    orbit = await createOrbit({ scene: orbitalScene, renderer, signal: active, loadTexture, textureLimit });
    if (active.aborted) { orbit.dispose(); active.throwIfAborted(); }

    async function loadGround() {
      const { createGroundScene } = await import('./home-ground.js');
      active.throwIfAborted();
      onAssetLoaded?.();
      const result = await createGroundScene({ renderer, signal: active, regionalTexture: orbit.regionalTexture, onAssetLoaded });
      if (active.aborted) { result.dispose(); active.throwIfAborted(); }
      ground = result;
      // The camera is usually moving by now. Let the driver compile every variant
      // in the background and hand textures over one per frame, so none of this
      // stops the flight. Then submit the actual blend offscreen: the one-pixel
      // read waits for uploads and drawing without blocking input.
      const warmup = new THREE.WebGLRenderTarget(1, 1);
      try {
        const orbitCamera = orbit.update(shown, width / height, null);
        await Promise.all([
          compileFor(null, ground.scene, ground.camera), compileFor(null, composite, flatCamera),
          compileFor(warmup, ground.scene, ground.camera), compileFor(warmup, composite, flatCamera),
          compileFor(blendTarget(), orbitalScene, orbitCamera),
        ]);
        active.throwIfAborted();
        for (const texture of ground.textures) {
          renderer.initTexture(texture);
          await new Promise(resolve => setTimeout(resolve, 32));
          active.throwIfAborted();
        }
        let uploaded;
        try {
          render(.57, warmup);
          uploaded = renderer.readRenderTargetPixelsAsync(warmup, 0, 0, 1, 1, new Uint8Array(4));
        } finally {
          renderer.setRenderTarget(null);
        }
        await uploaded;
        active.throwIfAborted();
        groundReady = true;
      } finally {
        warmup.dispose();
      }
    }

    // Three's compileAsync keeps polling after its materials are disposed. This
    // stops with the scene, and also waits for each render target's own variant.
    async function compileFor(output, scene, camera) {
      let programs;
      renderer.setRenderTarget(output);
      try {
        programs = [...renderer.compile(scene, camera)].map(material => renderer.properties.get(material).currentProgram);
      } finally { renderer.setRenderTarget(null); }
      while (!programs.every(program => program.isReady())) {
        await new Promise(resolve => setTimeout(resolve, 10));
        active.throwIfAborted();
      }
    }
    function blendTarget() {
      if (!target) {
        target = new THREE.WebGLRenderTarget(buffer.x, buffer.y, {
          type: renderer.extensions.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType,
          minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
        });
        uniforms.orbital.value = target.texture;
      }
      return target;
    }

    const uniforms = { orbital: { value: null }, opacity: { value: 1 } };
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms, depthWrite: false, depthTest: false, transparent: true,
      vertexShader: 'varying vec2 st; void main(){st=uv; gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `varying vec2 st; uniform sampler2D orbital; uniform float opacity;
        void main() {
          gl_FragColor = vec4(texture2D(orbital,st).rgb,opacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    plane.frustumCulled = false;
    composite.add(plane);
    const flatCamera = new THREE.Camera();
    let width = 0, height = 0, scale = 0, shown = 0;
    const buffer = new THREE.Vector2();
    function render(value, output = null) {
      if (disposed) return;
      const progress = THREE.MathUtils.clamp(value, 0, groundReady || output ? 1 : CAMERA_JOIN);
      if (!output) shown = progress;
      const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(2100000 / (w * h)));
      if (!output && (w !== width || h !== height || dpr !== scale)) {
        width = w; height = h; scale = dpr;
        renderer.setDrawingBufferSize(w, h, dpr);
        renderer.getDrawingBufferSize(buffer);
        target?.setSize(buffer.x, buffer.y);
      }
      const aspect = w / h;
      const groundWeight = smooth(.565, .675, progress);
      renderer.info.reset();
      if (progress > CAMERA_JOIN) ground.update(progress, aspect);
      if (groundWeight < 1) {
        const camera = orbit.update(progress, aspect, progress > CAMERA_JOIN ? ground.camera : null);
        renderer.setRenderTarget(groundWeight > 0 ? blendTarget() : output);
        renderer.render(orbitalScene, camera);
      }
      if (groundWeight > 0) {
        renderer.setRenderTarget(output);
        renderer.render(ground.scene, ground.camera);
        if (groundWeight < 1) {
          uniforms.opacity.value = 1 - groundWeight;
          renderer.autoClear = false;
          try { renderer.render(composite, flatCamera); }
          finally { renderer.autoClear = true; }
        }
      }
      if (!output) {
        canvas.dataset.draws = String(renderer.info.render.calls);
        canvas.dataset.triangles = String(renderer.info.render.triangles);
      }
    }
    // Warm both spacecraft shader variants while the poster is visible. The
    // ground blend looks away from the craft, so it cannot warm those draws.
    render(.09);
    render(.20);
    let groundLoad;
    return {
      get availableProgress() { return groundReady ? 1 : CAMERA_JOIN; },
      prepareGround() { return groundLoad ??= loadGround(); },
      render, dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
