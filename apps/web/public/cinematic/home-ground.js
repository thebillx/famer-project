import * as THREE from './vendor.js';

const DIRECTORY = new URL('./home-flight/ground/', import.meta.url);
const RADIUS = 60000;
const { clamp, degToRad, lerp, smoothstep } = THREE.MathUtils;

// Each station is [scroll, distance south of the parcel, height, downward pitch].
// Interpolate log distance and height with monotone tangents, then settle at the parcel.
const STATIONS = [
  [.52, 8200, 7900, 45], [.57, 5600, 5500, 42], [.62, 3950, 3150, 37],
  [.685, 2550, 1500, 29], [.735, 1550, 790, 23], [.78, 870, 345, 17],
  [.815, 495, 182, 15.9], [.85, 325, 118, 14.9], [.90, 250, 92, 13.7]
];
function cameraTrack(column, logarithmic) {
  const values = STATIONS.map(row => logarithmic ? Math.log(row[column]) : row[column]);
  const intervals = STATIONS.slice(1).map((row, i) => row[0] - STATIONS[i][0]);
  const slopes = intervals.map((dt, i) => (values[i + 1] - values[i]) / dt);
  const tangents = slopes.map((s, i) => i ? 2 / (1 / slopes[i - 1] + 1 / s) : s);
  tangents.push(0);
  return time => {
    const i = Math.max(0, STATIONS.findIndex(row => time <= row[0]) - 1);
    if (time >= STATIONS.at(-1)[0]) return STATIONS.at(-1)[column];
    const t = clamp((time - STATIONS[i][0]) / intervals[i], 0, 1);
    const t2 = t * t, t3 = t2 * t;
    const value = (2*t3 - 3*t2 + 1) * values[i] + (t3 - 2*t2 + t) * intervals[i] * tangents[i]
      + (-2*t3 + 3*t2) * values[i + 1] + (t3 - t2) * intervals[i] * tangents[i + 1];
    return logarithmic ? Math.exp(value) : value;
  };
}
const distanceAt = cameraTrack(1, true);
const heightAt = cameraTrack(2, true);
const pitchAt = cameraTrack(3, false);

function elevation(x, north) {
  const r2 = x*x + north*north;
  const curvature = .72 - r2 / (RADIUS + Math.sqrt(Math.max(1, RADIUS*RADIUS - r2)));
  // Keep the cultivated floodplain level. Rolling shoulders begin outside the valley.
  const highland = smoothstep(Math.abs(x - .18 * north), 900, 4900);
  const folds = .50 + .23*Math.sin(x/820+north/1200) + .17*Math.sin(x/1950-north/710)
    + .08*Math.sin(north/390+x/840);
  return curvature + highland * folds * 270;
}

const SURVEY_VERTEX = `
varying vec3 vWorld;
void main(){
  vWorld = (modelMatrix * vec4(position,1.)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld,1.);
}`;

const SURVEY_FRAGMENT = `
uniform sampler2D deltaMap, districtMap, landingMap, paddyMap, waterMask;
uniform float highAir;
varying vec3 vWorld;
float edgeMask(vec2 uv, float width){
  vec2 edge = min(uv, 1.-uv);
  return smoothstep(0., width, min(edge.x,edge.y));
}
void main(){
  vec2 xy = vec2(vWorld.x,-vWorld.z);
  vec2 delta = (xy+8600.)/17200.;
  vec2 district = (xy+vec2(2100.,1850.))/vec2(4200.,4300.);
  vec2 landing = (xy+vec2(340.,230.))/vec2(680.,1000.);
  // Crop of the full-resolution landing map. Use original pixel/world registration.
  vec2 pixel = vec2(landing.x*3000., (1.-landing.y)*4412.);
  vec2 paddy = vec2((pixel.x-840.)/1320., 1.-(pixel.y-2825.)/1296.);
  float districtCoverage = edgeMask(district,.085);
  float landingCoverage = edgeMask(landing,.065);
  vec2 repeatDelta = 1.-abs(mod(delta,2.)-1.);
  vec3 ink = texture2D(deltaMap,repeatDelta).rgb;
  ink = mix(ink,texture2D(districtMap,district).rgb,districtCoverage);
  ink = mix(ink,texture2D(landingMap,landing).rgb,landingCoverage);
  ink = mix(ink,texture2D(paddyMap,paddy).rgb,edgeMask(paddy,.045));
  float water = texture2D(waterMask,repeatDelta).r;
  water = mix(water,texture2D(waterMask,district).g,districtCoverage);
  water = mix(water,texture2D(waterMask,landing).b,landingCoverage);
  vec3 viewDir = normalize(cameraPosition-vWorld);
  vec3 lightDir = normalize(vec3(.32,.19,-.92));
  float glint = pow(max(normalize(viewDir+lightDir).y,0.),36.);
  // Painted water includes dark banks. Add the broad moving reflection only inside the channel.
  ink = mix(ink,vec3(.52,.38,.21), water * .30*glint);
  vec3 n = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  float slope = clamp(dot(n.xz, lightDir.xz)*1.8,-.23,.17);
  // Broad, stationary changes of light model distant cloud shadows, without a
  // foreground cloud plane. Their footprint stays attached to the same geography.
  float shade=.5+.24*sin(xy.x/1300.+xy.y/845.)+.16*sin(xy.y/455.-xy.x/750.)
    +.10*sin(xy.x/380.+xy.y/910.);
  ink *= (1.17+slope)*mix(1.,.79+.40*shade,highAir);
  float d = length(vWorld - cameraPosition);
  float distant = mix(smoothstep(420.,4200.,d)*.64,smoothstep(4800.,19500.,d)*.33,highAir);
  // Open water reflects sky even away from the solar highlight. At regional
  // distances this separates successive meanders from the dark planted banks.
  float broadWater=water*smoothstep(220.,1100.,d);
  ink=mix(ink,vec3(.255,.32,.325),broadWater*.56);
  float warmth = smoothstep(-.28,.63,-viewDir.x);
  vec3 air = mix(vec3(.165,.221,.247),vec3(.45,.399,.306),warmth);
  air = mix(air,vec3(.237,.32,.365),highAir*.7);
  float haze = distant + highAir*.073*(1.-distant);
  vec3 eye=cameraPosition+vec3(0.,60000.,0.);
  float horizonDistance = sqrt(max(dot(eye,eye)-60000.*60000.,1.));
  float az = atan(-viewDir.x,viewDir.z);
  vec3 rim = mix(vec3(.285,.325,.337),vec3(.67,.44,.265),smoothstep(-.32,.43,az));
  float skyU=.7+(az-.138)/1.58;
  float hasSky=smoothstep(0.,.065,skyU)*(1.-smoothstep(.93,1.,skyU));
  vec3 paintedHorizon=mix(vec3(.26,.261,.273),vec3(.74,.545,.354),smoothstep(.33,.85,skyU));
  rim=mix(rim,paintedHorizon,hasSky*(1.-highAir));
  vec3 terrain=mix(ink,air,haze);
  terrain=mix(terrain,rim,.88*smoothstep(.60,1.03,d/horizonDistance));
  gl_FragColor=vec4(terrain,1.);
  #include <colorspace_fragment>
}`;

const SKY_VERTEX = `
varying vec3 vRay;
void main(){
  vRay=position;
  vec4 clip = projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
  gl_Position=clip.xyww;
}`;
const SKY_FRAGMENT = `
uniform sampler2D skyMap;
uniform float highAir, wind;
varying vec3 vRay;
void main(){
  vec3 ray=normalize(vRay);
  vec3 eye=cameraPosition+vec3(0.,60000.,0.);
  float clearance=asin(clamp(dot(ray,normalize(eye)),-1.,1.))+acos(clamp(60000./length(eye),-1.,1.));
  float az=atan(ray.x,-ray.z);
  vec2 uv=vec2(.700+(az-.138)/1.58,clearance*1.844+.0053);
  float upper=smoothstep(.08,.52,uv.y);
  uv.x-=wind*.0045*upper;
  vec3 painted=texture2D(skyMap,clamp(uv,0.,1.)).rgb;
  vec3 sunset=mix(vec3(.285,.325,.337),vec3(.67,.44,.265),smoothstep(-.32,.43,az));
  vec3 sky=mix(sunset,vec3(.078,.15,.228),smoothstep(.035,.50,clearance));
  float crop=smoothstep(.0,.065,uv.x)*(1.-smoothstep(.93,1.,uv.x));
  // Keep the native horizon and lower cirrus; its tall overscan grades into open sky.
  float cirrus=crop*(1.-smoothstep(.32,.57,uv.y))*(1.-highAir);
  painted=pow(painted,vec3(.94,.98,1.03))*1.18;
  sky=mix(sky,painted,cirrus);
  float angle=length(vec2(az-.138,clearance-.031));
  sky+=vec3(.57,.36,.11)*exp(-angle*32.)*(1.-highAir);
  sky+=vec3(1.4,1.16,.65)*(1.-smoothstep(.004,.007,angle))*(1.-highAir);
  gl_FragColor=vec4(sky,1.);
  #include <colorspace_fragment>
}`;

function surfaceGeometry() {
  // Concentrate triangles around the arrival. Broad rings retain a curved horizon.
  const positive=[0];
  for (let p=16; p<30000; p+=Math.max(16,p*.095)) positive.push(p);
  const axis=positive.slice(1).reverse().map(n=>-n).concat(positive);
  const position=[], indices=[];
  const count=axis.length;
  for (let row=0;row<count;row++) {
    const north=axis[row];
    for (let col=0;col<count;col++) {
      const x=axis[col];
      position.push(x,elevation(x,north),-north);
      if(row===count-1 || col===count-1) continue;
      const a=row*count+col;
      indices.push(a,a+1,a+count, a+count,a+1,a+count+1);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  geometry.setIndex(indices);
  return geometry;
}

function leveeGeometry(parcel) {
  const vertices=[], indices=[];
  for (let side=0;side<parcel.length;side++) {
    const a=parcel[side], b=parcel[(side+1)%parcel.length];
    const dx=b[0]-a[0], dy=b[1]-a[1], span=Math.hypot(dx,dy);
    const start=vertices.length/3;
    for (let s=0;s<=12;s++) {
      for (const [shift,height] of [[-.49,.03],[-.24,.36],[.24,.36],[.49,.03]]) {
        const x=a[0]+dx*s/12-dy/span*shift, north=a[1]+dy*s/12+dx/span*shift;
        vertices.push(x,elevation(x,north)+height,-north);
      }
      if(s===12) continue;
      for(let k=0;k<3;k++) {
        const i=start+s*4+k;
        indices.push(i,i+4,i+1,i+1,i+4,i+5);
      }
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setIndex(indices);
  return geometry;
}

// Thin branches render as isolated dark pixels well before a whole tree is
// visible. Ground maps already contain canopy cover at those distances.
function canopyMaterial(parameters,viewportHeight) {
  const material=new THREE.MeshBasicMaterial(parameters);
  material.onBeforeCompile=shader=>{
    shader.uniforms.viewportHeight=viewportHeight;
    shader.vertexShader='uniform float viewportHeight;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec4 base=modelViewMatrix*vec4(instanceMatrix[3].xyz,1.);
      float pixels=length(instanceMatrix[1].xyz)*projectionMatrix[1][1]*viewportHeight*.5/max(-base.z,1.);
      transformed*=smoothstep(2.1,6.8,pixels);
    `);
  };
  return material;
}
function addBanks(scene,source,atlas,surveyMaterial,viewportHeight) {
  scene.add(new THREE.Mesh(leveeGeometry(source.parcel),surveyMaterial));
  const pose=new THREE.Object3D();
  const treeGroups=[[],[]];
  for (const tree of source.trees) treeGroups[tree[4]].push(tree);
  for (const [type,placements] of treeGroups.entries()) {
    const geometry=new THREE.PlaneGeometry(1,1);
    geometry.translate(0,.40,0);
    const uvs=geometry.attributes.uv;
    for(let i=0;i<uvs.count;i++) uvs.setX(i,uvs.getX(i)*.5+type*.5);
    const material=canopyMaterial({map:atlas, color:0xb7aa8c, side:THREE.DoubleSide, alphaTest:.43,toneMapped:false},viewportHeight);
    const mesh=new THREE.InstancedMesh(geometry,material,placements.length*2);
    for(const [i,[x,north,width,height]] of placements.entries()) {
      pose.position.set(x,elevation(x,north),-north);
      for(let j=0;j<2;j++) {
        pose.rotation.y=.47*Math.sin(i*2.75)+j*1.05;
        pose.scale.set(width*(j ? .86 : 1),height,1);
        pose.updateMatrix();
        mesh.setMatrixAt(2*i+j,pose.matrix);
      }
    }
    scene.add(mesh);
  }
  const palette=['#443c2d','#716443','#323b25','#47502c','#636739','#73723c'].map(hex=>new THREE.Color(hex));
  const position=[], colors=[];
  for (const [i,j,k,material] of source.palmMesh.triangles) {
    for (const index of [i,j,k]) {
      position.push(...source.palmMesh.vertices[index]);
      colors.push(...palette[material].toArray());
    }
  }
  const palm=new THREE.BufferGeometry();
  palm.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  palm.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  const foliage=canopyMaterial({vertexColors:true,side:THREE.DoubleSide,toneMapped:false},viewportHeight);
  const palms=new THREE.InstancedMesh(palm,foliage,source.palms.length);
  for (const [i,[x,north,h]] of source.palms.entries()) {
    pose.position.set(x,elevation(x,north),-north);
    pose.rotation.y=i*2.4;
    pose.scale.setScalar(h);
    pose.updateMatrix();
    palms.setMatrixAt(i,pose.matrix);
  }
  scene.add(palms);
}

// Store decoded textures only while this scene is alive. Fetch and decoding also
// reject during unmount, including when a sibling asset has already failed.
export async function createGroundScene({renderer,signal,regionalTexture,onAssetLoaded}) {
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(35,1,1,105000);
  const textures=[];
  // Reuse the orbit's decoded regional image with the ground's terrain sampling.
  const delta=regionalTexture.clone();
  delta.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const controller=new AbortController();
  const abort=()=>controller.abort();
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted) abort();
  const options={signal:controller.signal};
  async function fetchAsset(name) {
    const response=await fetch(new URL(name,DIRECTORY),options);
    if(!response.ok) throw new Error('Unable to load ground asset '+name);
    return response;
  }
  async function texture(name,color=true) {
    const blob=await (await fetchAsset(name)).blob();
    const bitmap=await createImageBitmap(blob,{imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none'});
    if(controller.signal.aborted) {
      bitmap.close();
      controller.signal.throwIfAborted();
    }
    const tex=new THREE.Texture(bitmap);
    tex.flipY=false;
    tex.colorSpace=color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    tex.needsUpdate=true;
    textures.push(tex);
    onAssetLoaded?.();
    return tex;
  }
  const highAir={value:1},wind={value:0},viewportHeight={value:800};
  function dispose() {
    abort();
    signal?.removeEventListener('abort',abort);
    const materials=new Set();
    scene.traverse(object=>{
      object.geometry?.dispose();
      if(object.material) materials.add(object.material);
      if(object.isInstancedMesh) object.dispose();
    });
    for(const material of materials) material.dispose();
    delta.dispose();
    for(const t of textures) { t.dispose(); t.image.close(); }
    textures.length=0;
    scene.clear();
  }
  try {
    const [district,landing,paddy,water,sky,trees,banks]=await Promise.all([
      texture('district.webp'),texture('landing.webp'),texture('paddy.webp'),
      texture('water.png',false),texture('sky.webp'),texture('trees.webp'),
      fetchAsset('banks.json').then(response=>response.json()).then(banks=>{
        controller.signal.throwIfAborted();
        onAssetLoaded?.();
        return banks;
      })
    ]);
    controller.signal.throwIfAborted();
    const survey=new THREE.ShaderMaterial({
      uniforms:{deltaMap:{value:delta},districtMap:{value:district},landingMap:{value:landing},
        paddyMap:{value:paddy},waterMask:{value:water},highAir},
      vertexShader:SURVEY_VERTEX,fragmentShader:SURVEY_FRAGMENT,toneMapped:false
    });
    scene.add(new THREE.Mesh(surfaceGeometry(),survey));
    addBanks(scene,banks,trees,survey,viewportHeight);
    scene.fog=new THREE.FogExp2(0x9e9d87,.00051);
    const dome=new THREE.Mesh(new THREE.SphereGeometry(1,32,20),new THREE.ShaderMaterial({
      uniforms:{skyMap:{value:sky},highAir,wind},vertexShader:SKY_VERTEX,fragmentShader:SKY_FRAGMENT,
      side:THREE.BackSide, depthWrite:false,depthTest:false,toneMapped:false
    }));
    dome.frustumCulled=false;
    dome.renderOrder=-1;
    scene.add(dome);
  } catch(error) {
    dispose();
    throw error;
  }
  function update(progress,aspect) {
    const p=clamp(progress,STATIONS[0][0],.90);
    const distance=distanceAt(p),height=heightAt(p);
    // Swing onto the east bank, looking northwest. The inlet, western bend
    // and crop parcel then share the narrow portrait frame on final approach.
    const eastBank=smoothstep(p,.54,.84);
    const lateral=distance*lerp(-.026,.27,eastBank);
    const aimX=-12*eastBank;
    camera.position.set(lateral,height,distance);
    camera.rotation.order='YXZ';
    camera.rotation.set(-degToRad(pitchAt(p)),Math.atan2(lateral-aimX,distance),0);
    camera.aspect=aspect;
    // The narrow frame retains enough vertical angle to keep the complete paddy in view.
    const portraitFov=lerp(37,54,smoothstep(p,.64,.80));
    camera.fov=lerp(portraitFov,35,smoothstep(aspect,.52,1.55));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    viewportHeight.value=renderer.domElement.clientHeight || 800;
    highAir.value=smoothstep(Math.log(height),Math.log(180),Math.log(4700));
    scene.fog.density=lerp(.00049,.000024,highAir.value);
    wind.value=smoothstep(p,.67,.90);
  }
  update(.52,1);
  return {scene,camera,textures:[delta,...textures],update,dispose};
}
