import * as THREE from './vendor.js';
import { buildEarth, buildStarfield, RADIUS } from './earth.js';
import { buildSpacecraft } from './spacecraft.js';
import { loadMeshData } from './mesh-assets.js';
import { spaceEnvironment } from './space-light.js';
import { sampleCameraFromKeys, smooth } from './timeline.js';

const craftPosition = new THREE.Vector3(-5, 9, 5.4);
const localScale = .001;
const landscapeWidth = 17200 * localScale;

// All views approach the same tangent point. The instrument's local +Z axis
// finishes on the line from the craft to the center of the landscape.
const views = [
  { p: 0, pos: [-43, 91, -23], target: [0, -40, 0], fov: 43, roll: 0 },
  { p: .08, pos: [-13, 18, 43], target: [-3, 2, 4], fov: 43, roll: -.018 },
  { p: .13, pos: [-4, 13.8, 27], target: [-4.5, 6.6, 5], fov: 39, roll: -.06 },
  { p: .20, pos: [-1, 12.2, 18.7], target: [-4.8, 8.8, 5.2], fov: 37, roll: -.07 },
  { p: .30, pos: [-2.3, 11.5, 17.5], target: [-4.6, 8.65, 5.3], fov: 35, roll: -.055 },
  { p: .38, pos: [2.1, 9.4, 15], target: [-4.6, 8.42, 4.8], fov: 39, roll: -.045 },
  { p: .43, pos: [4.7, 8.7, 11.7], target: [-4.2, 7.76, 4.4], fov: 42, roll: -.035 },
  { p: .47, pos: [6.3, 7.7, 8.8], target: [-4.55, 7.95, 4.8], fov: 43, roll: -.02 },
  { p: .483, pos: [6.4, 7.9, 8.4], target: [-4.25, 7.65, 4.5], fov: 43, roll: -.015 },
  { p: .51, pos: [4.3, 9.1, 9.5], target: [-1.5, 3.6, 1.7], fov: 44, roll: -.008 },
  { p: .56, pos: [.2, 6.1, 6.6], target: [0, 0, 0], fov: 39, roll: 0 },
];

function addLight(scene, color, intensity, x, y, z) {
  const light = new THREE.DirectionalLight(color, intensity);
  light.position.set(x, y, z);
  scene.add(light);
  return light;
}

function addRegionalSurface(scene, texture, radius) {
  // These UVs register the same illustrated regional map used by the ground
  // scene to a 17.2-unit patch on the sphere, including its river bends.
  const geometry = new THREE.PlaneGeometry(landscapeWidth, landscapeWidth, 48, 48);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  material.onBeforeCompile = shader => {
    shader.uniforms.radius = radius;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float radius; varying float airDepth;')
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        transformed.y=sqrt(radius*radius-dot(position.xz,position.xz))-radius+.018;
      `)
      .replace('#include <project_vertex>', '#include <project_vertex>\nairDepth=-mvPosition.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float airDepth;')
      .replace('#include <map_fragment>', `
      #include <map_fragment>
      float haze = .10 + .25*smoothstep(4.,18.,airDepth);
      diffuseColor.rgb = mix(diffuseColor.rgb * 1.12,vec3(.185,.255,.28),haze);
      vec2 edge = abs(vMapUv - 0.5);
      diffuseColor.a *= 1.0 - smoothstep(0.29, 0.498, max(edge.x, edge.y));
    `);
  };
  const surface = new THREE.Mesh(geometry, material);
  surface.renderOrder = 1;
  scene.add(surface);
  return surface;
}

export async function createOrbit({ scene, renderer, signal, loadTexture, textureLimit }) {
  const map = name => loadTexture('/cinematic/textures/' + name);
  const earthMaps = textureLimit <= 2048
    ? ['earth-day-2048.webp', 'earth-clouds-2048.webp', 'earth-night-2048.webp']
    : ['earth-day.jpg', 'earth-clouds.jpg', 'earth-night.png'];
  const [day, clouds, night, delta, ship, metal, solar] = await Promise.all([
    ...earthMaps.map(map),
    loadTexture('/cinematic/home-flight/ground/delta.webp'),
    loadMeshData('spacecraft', signal),
    Promise.all(['color', 'roughness', 'normal'].map(type => map('surfaces/metal-' + type + '.png'))),
    Promise.all(['color', 'roughness', 'normal'].map(type => map('surfaces/solar-' + type + '.png'))),
  ]);
  signal.throwIfAborted();
  function surfaceMaps([map, roughnessMap, normalMap]) {
    for (const texture of [map, roughnessMap, normalMap]) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    return { map, roughnessMap, normalMap };
  }
  for (const texture of [day, night, delta]) texture.colorSpace = THREE.SRGBColorSpace;
  const earth = buildEarth({ day, night, clouds });
  earth.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), Math.PI - .19);
  earth.userData.thailandFocus.visible = false;
  const surface = earth.userData.surface.material;
  const prepareEarth = surface.onBeforeCompile;
  surface.onBeforeCompile = shader => {
    prepareEarth(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        float water = smoothstep(.001, .014, diffuseColor.b-max(diffuseColor.r,diffuseColor.g));
        diffuseColor.rgb += water * vec3(.009,.028,.058);
      `)
      .replace('#include <opaque_fragment>', `
        float limb = pow(1.-max(dot(normalize(vNormal),normalize(vViewPosition)),0.),3.2);
        float daylight = smoothstep(-.32,.55,dot(normalize(earthNormal),normalize(vec3(-30.,30.,18.))));
        outgoingLight += vec3(.075,.19,.38)*limb*(.16+.84*daylight);
        #include <opaque_fragment>
      `);
  };
  scene.add(earth);
  const radius = { value: RADIUS };
  const regional = addRegionalSurface(scene, delta, radius);
  const atmosphere = earth.userData.atmosphere.material;
  atmosphere.fragmentShader = `
    varying vec3 n; varying vec3 v; varying vec3 worldN; uniform float opacity;
    void main(){
      float mu=clamp(dot(normalize(n),normalize(v)),0.,1.);
      float column=mu-sqrt(max(0.,mu*mu-.0341));
      float solar=dot(normalize(worldN),normalize(vec3(-30.,30.,18.)));
      float daylight=smoothstep(-.25,.45,solar);
      gl_FragColor=vec4(mix(vec3(.035,.08,.19),vec3(.16,.43,.78),daylight),
                        min(1.,column*5.1)*(.10+.53*daylight)*opacity);
    }`;
  const stars = buildStarfield();
  stars.material.opacity = .48;
  stars.material.size = .14;
  scene.add(stars);

  const craft = buildSpacecraft(ship, { metal: surfaceMaps(metal), solar: surfaceMaps(solar) });
  scene.add(craft);
  craft.position.copy(craftPosition);
  const craftMaterials = [];
  craft.traverse(part => {
    if (!part.isMesh) return;
    const material = part.material;
    craftMaterials.push(material);
    material.emissive.setHex(0);
    material.emissiveIntensity = 0;
    if (part.name.includes('optical activation')) {
      material.color.set(0x18416a);
      material.metalness = .72;
      material.roughness = .17;
    }
    if (part.name.includes('ceramic armour')) {
      material.color.set(0xa7acac);
      material.metalness = .28;
      material.roughness = .37;
    }
    if (part.name.includes('satin ceramic')) material.color.set(0x424a52);
    if (part.name.includes('status gold')) material.color.set(0xcf9441);
    if (part.name.includes('multispectral glass')) {
      // Coated glass seen through the moving iris reflects a cool Earth limb.
      // Model-space lens coordinates keep the reflection seated inside the well.
      material.color.set(0x071e29);
      material.roughness = .10;
      material.clearcoat = 1;
      material.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 lensUv; varying vec2 eyeOffset;')
          .replace('#include <begin_vertex>', `
            #include <begin_vertex>
            lensUv=position.xy/.43;
            vec3 eye=normalize(cameraPosition-(modelMatrix*vec4(position,1.)).xyz);
            eyeOffset=vec2(dot(eye,modelMatrix[0].xyz),dot(eye,modelMatrix[1].xyz));
          `);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 lensUv; varying vec2 eyeOffset;')
          .replace('#include <opaque_fragment>', `
            vec2 reflected=lensUv+.45*eyeOffset;
            float blueGlass=exp(-pow((length(reflected-vec2(-.26,.96))-.87)*3.8,2.));
            float coating=exp(-pow((length(reflected-vec2(.54,-1.13))-1.05)*6.,2.));
            float well=1.-smoothstep(.52,.90,length(lensUv));
            outgoingLight += well*(vec3(.021,.085,.125)*blueGlass+vec3(.039,.021,.060)*coating);
            #include <opaque_fragment>
          `);
      };
    }
    if (material.userData.surface === 'solar') {
      material.color.set(0x385d91);
      material.metalness = .5;
      material.roughness = .34;
      material.envMapIntensity = .88;
      material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
          #include <map_fragment>
          float finger = vMapUv.y * 43.0;
          float footprint = max(fwidth(finger),.018);
          float line = 1.-smoothstep(.035,.035+footprint,abs(fract(finger)-.5));
          float resolved = 1.-smoothstep(.27,.88,footprint);
          vec2 cell=floor((vMapUv+vec2(.07,.11))*vec2(4.,4.));
          float variation=fract(sin(dot(cell,vec2(27.21,77.13)))*251.43);
          diffuseColor.rgb *= mix(vec3(.78,.88,1.12),vec3(.94,1.04,1.),variation);
          diffuseColor.rgb += vec3(.043,.055,.067)*line*resolved;
        `);
      };
    }
  });
  const env = spaceEnvironment(renderer);
  scene.environment = env.texture;
  scene.environmentIntensity = .62;
  scene.background = new THREE.Color(0x040810);
  scene.add(new THREE.HemisphereLight(0xb8daef, 0x51646e, .26));
  const sun = addLight(scene, 0xffdfa9, 2.55, -18, 30, 10);
  sun.target.position.copy(craftPosition);
  scene.add(sun.target);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -5.5, right: 5.5, top: 5.5, bottom: -5.5, near: 1, far: 44 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = .008;
  sun.shadow.bias = -.00025;
  addLight(scene, 0xa2cefb, .58, 20, 12, -17);
  // Camera-side bounce recovers the dark instrument housing against the limb.
  const bounce = new THREE.PointLight(0xc7e6ff, 34, 25);
  scene.add(bounce);
  const rim = new THREE.PointLight(0xffc184, 190, 18);
  rim.position.copy(craftPosition).add(new THREE.Vector3(-4, 4, -5));
  scene.add(rim);
  const camera = new THREE.PerspectiveCamera(40, 1, .035, 700);
  const scaledGroundPosition = new THREE.Vector3();
  const cameraSide = new THREE.Vector3();
  const orbitalNorth = new THREE.Vector3(0, .27, -.96);
  const aimPitch = Math.atan2(craftPosition.y, Math.hypot(craftPosition.x, craftPosition.z));
  const aimYaw = Math.atan2(-craftPosition.x, -craftPosition.z);

  function update(progress, aspect, groundCamera) {
    const pose = sampleCameraFromKeys(views, Math.min(progress, .56), 1.6);
    const portrait = 1 - smooth(.82, 1.3, aspect);
    const opening = 1 - smooth(.015, .15, progress);
    // Fit both wings horizontally on narrow displays; the local pass to the
    // optic can approach again once the instrument has taken over the frame.
    const craftFit = 1 + Math.max(0, 1.27 / aspect - 1) * (1 - smooth(.407, .56, progress));
    const globeFit = Math.max(1, .93 / aspect);
    const inspection = smooth(.19, .28, progress) * (1 - smooth(.395, .44, progress));
    const fit = THREE.MathUtils.lerp(craftFit, globeFit, opening) * (1 - .105 * inspection * (1-portrait));
    camera.position.copy(pose.position).sub(pose.target).multiplyScalar(fit).add(pose.target);
    camera.aspect = aspect;
    camera.fov = pose.fov + portrait * 2;
    camera.up.set(0, 1, 0).lerp(orbitalNorth, 1 - smooth(.018, .12, progress)).normalize();
    camera.lookAt(pose.target);
    camera.rotateZ(pose.roll);
    if (groundCamera) {
      const join = smooth(.518, .574, progress);
      camera.position.lerp(scaledGroundPosition.copy(groundCamera.position).multiplyScalar(localScale), join);
      camera.quaternion.slerp(groundCamera.quaternion, join);
      camera.fov = THREE.MathUtils.lerp(camera.fov, groundCamera.fov, join);
    }
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] += .28 * opening * (1 - portrait);
    camera.projectionMatrix.elements[9] -= .18 * opening * portrait;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    const turn = smooth(.11, .40, progress);
    const faceGround = smooth(.29, .507, progress);
    craft.rotation.set(
      THREE.MathUtils.lerp(-.12 + .15 * turn, aimPitch, faceGround),
      THREE.MathUtils.lerp(-.79 + 1.04 * turn, aimYaw, faceGround),
      (-.44 + .51 * turn - portrait * .10) * (1 - faceGround),
      'YXZ',
    );
    craft.userData.apply({ deployment: smooth(.16, .41, progress), activation: 0 });
    // Reveal the craft against open sky once both wings have cleared the limb.
    const reveal = smooth(.08, .10, progress);
    craft.visible = reveal > 0 && progress < .58;
    for (const material of craftMaterials) {
      if (material.transparent !== (reveal < 1)) {
        material.transparent = reveal < 1;
        material.needsUpdate = true;
      }
      material.opacity = reveal;
    }
    bounce.position.copy(craftPosition).addScaledVector(cameraSide.copy(camera.position).sub(craftPosition).normalize(), 7);
    const approach = smooth(.46, .605, progress);
    const expansion = 1 + 1.6*smooth(.26, .565, progress);
    radius.value = RADIUS*expansion;
    earth.scale.setScalar(expansion);
    earth.position.y = -radius.value;
    regional.material.opacity = smooth(.456, .572, progress);
    regional.visible = regional.material.opacity > 0;
    earth.userData.clouds.material.opacity = .54 * (1 - approach);
    earth.userData.highClouds.material.opacity = .31 * (1 - approach);
    earth.userData.cloudShadow.material.opacity = .15 * (1 - approach);
    earth.userData.atmosphere.material.uniforms.opacity.value = 1 - approach;
    // Stars are at optical infinity; translation should not enlarge them on phones.
    stars.position.copy(camera.position);
    return camera;
  }
  return { update, regionalTexture: delta, dispose() { env.dispose(); sun.shadow.dispose(); } };
}
