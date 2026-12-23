// "Realistic light" for materials. Normally a three.js material lights its shadow side with the sky, even deep inside a building.
// This teaches it to use the light that really arrives there (bounce.js) and the soft shade in corners (effects.js).
// Scenes without "Realistic light" keep the ordinary look.
import * as THREE from 'three';

const nothing = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
nothing.needsUpdate = true;
const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
white.needsUpdate = true;

/** Values that every material shares. */
export const shared = {
  bounceMap: { get value() { return this.map ?? nothing; }, set value(v) { this.map = v; } },
  bounceCorner: { value: new THREE.Vector3() }, bounceGrid: { value: new THREE.Vector3(1, 1, 1) }, bounceCell: { value: 1 }, bounceOn: { value: 0 },
  depthMap: { get value() { return this.map ?? white; }, set value(v) { this.map = v; } }, depthLook: { value: new THREE.Vector4(1, 1, 0.05, 500) }, depthOn: { value: 0 },
  shadeMap: { get value() { return this.map ?? white; }, set value(v) { this.map = v; } }, shadeScale: { value: new THREE.Vector2(1, 1) }, shadeOn: { value: 0 },
};

/** Reads the grid of light. Each point stores how much light arrives, and from where, for red, green and blue. */
export const READ_BOUNCE = `
  uniform highp sampler3D bounceMap; uniform vec3 bounceCorner, bounceGrid; uniform float bounceCell, bounceOn;
  struct Arriving { vec3 all, red, green, blue; float known; };

  Arriving readBounce(vec3 spot) {
    Arriving r;
    vec3 at = (spot - bounceCorner) / bounceCell, edge = min(at, bounceGrid - at);
    r.known = bounceOn * clamp(min(edge.x, min(edge.y, edge.z)), 0.0, 1.0);   // fades out where the grid ends
    at = clamp(at, vec3(0.5), bounceGrid - 0.5);
    float slab = bounceGrid.y + 2.0, deep = slab * 4.0;
    vec3 uv = vec3(at.xz / bounceGrid.xz, (at.y + 1.0) / deep);
    vec4 a = textureLod(bounceMap, uv, 0.0);
    float say = 1.0 / max(a.w, 1e-4);   // points inside walls have no say
    r.all = a.rgb * say;
    r.red = textureLod(bounceMap, uv + vec3(0.0, 0.0, slab / deep), 0.0).xyz * say;
    r.green = textureLod(bounceMap, uv + vec3(0.0, 0.0, slab * 2.0 / deep), 0.0).xyz * say;
    r.blue = textureLod(bounceMap, uv + vec3(0.0, 0.0, slab * 3.0 / deep), 0.0).xyz * say;
    r.known *= step(1e-4, a.w);
    return r;
  }

  // How much of it lands on a surface facing this way (Graham Hazel's formula, which never goes below zero).
  float landing(float all, vec3 way, vec3 n) {
    way *= 0.5;
    float len = max(length(way), 1e-5), share = min(len / max(all, 1e-5), 1.0), q = 0.5 + 0.5 * dot(way / len, n);
    float p = 1.0 + 2.0 * share, a = (1.0 - share) / (1.0 + share);
    return all * (a + (1.0 - a) * (p + 1.0) * pow(max(q, 0.0), p));
  }
  vec3 bounceToward(Arriving r, vec3 n) { return vec3(landing(r.all.r, r.red, n), landing(r.all.g, r.green, n), landing(r.all.b, r.blue, n)) * r.known; }`;

/** Things held in the hands are drawn into the front slice of the depth, so they never disappear into a wall. This undoes that. */
export const HELD_SLICE = 0.05;
export const READ_DEPTH = `
  uniform sampler2D depthMap; uniform vec4 depthLook; uniform float depthOn;   // depthLook: 1 / picture size, near, far
  float awayBehind() {   // how far away is what was drawn at this spot?
    if (depthOn < 0.5) return 1e5;
    float d = textureLod(depthMap, gl_FragCoord.xy * depthLook.xy, 0.0).x;
    if (d < ${HELD_SLICE}) d /= ${HELD_SLICE};
    return depthLook.z * depthLook.w / (depthLook.w - d * (depthLook.w - depthLook.z));
  }`;

/** For shaders of things that float in the air, such as smoke: how light is it there? */
export const READ_AROUND = `
  #ifdef LIT
    ${READ_BOUNCE}
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
      uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ]; uniform highp sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
    #endif
    #if NUM_DIR_LIGHTS > 0
      struct DirectionalLight { vec3 direction; vec3 color; }; uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
    #endif
    #if NUM_POINT_LIGHTS > 0
      struct PointLight { vec3 position; vec3 color; float distance; float decay; }; uniform PointLight pointLights[ NUM_POINT_LIGHTS ];
    #endif
    vec3 lightInAir(vec3 spot) {
      vec3 sum = readBounce(spot).all * bounceOn + vec3(0.8) * (1.0 - bounceOn);
      #if NUM_DIR_LIGHTS > 0
        float sunny = 1.0;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          vec4 s = directionalShadowMatrix[ 0 ] * vec4(spot, 1.0); s.xyz /= s.w;
          if (all(greaterThan(s.xyz, vec3(0.0))) && all(lessThan(s.xyz, vec3(1.0)))) sunny = texture(directionalShadowMap[ 0 ], s.xyz);
        #endif
        sum += directionalLights[ 0 ].color * sunny * 0.3;
      #endif
      #if NUM_POINT_LIGHTS > 0
        vec3 seen = (viewMatrix * vec4(spot, 1.0)).xyz;
        for (int i = 0; i < NUM_POINT_LIGHTS; i++) { float d = distance(seen, pointLights[ i ].position), k = clamp(1.0 - pow(d / max(pointLights[ i ].distance, 0.01), 4.0), 0.0, 1.0); sum += pointLights[ i ].color * k * k / (pow(max(d, 0.5), 1.6) + 0.5) * 0.3; }
      #endif
      return sum / 3.14159265;
    }
  #endif`;

const READ_SHADE = `
  uniform sampler2D shadeMap; uniform vec2 shadeScale; uniform float shadeOn;
  // The shade is drawn at half size. Only use the parts that belong to this surface, not to something in front or behind.
  float cornerShade(float away) {
    if (shadeOn < 0.5) return 1.0;
    vec2 at = gl_FragCoord.xy * shadeScale - 0.5, base = floor(at), f = at - base;
    ivec2 last = textureSize(shadeMap, 0) - 1;
    float sum = 0.0, total = 0.0;
    for (int i = 0; i < 4; i++) {
      ivec2 o = ivec2(i & 1, i >> 1);
      vec2 s = texelFetch(shadeMap, clamp(ivec2(base) + o, ivec2(0), last), 0).rg;
      float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y) + 0.001;
      w *= max(1e-5, 1.0 - abs(s.g - away) / (0.03 * away + 0.02));
      sum += s.r * w; total += w;
    }
    return total > 1e-4 ? sum / total : 1.0;
  }`;

// Instead of three's "lights_fragment_maps": what a surface gets that does not come straight from a lamp or the sun.
const FROM_AROUND = `
  #if defined( RE_IndirectDiffuse )
    vec3 rSpot = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
    #ifdef HELD
      rSpot = mix( cameraPosition, rSpot, 0.3 );   // held things can stick into a wall, so take the light from closer by
    #endif
    vec3 rNormal = transformNormalByInverseViewMatrix( geometryNormal, viewMatrix );
    Arriving arriving = readBounce( rSpot + transformNormalByInverseViewMatrix( nonPerturbedNormal, viewMatrix ) * bounceCell * 0.5 );
    #ifdef HELD
      arriving.red *= 0.3; arriving.green *= 0.3; arriving.blue *= 0.3;   // and more evenly from all sides, or your own hands turn black when you look into the sun
    #endif
    #ifdef USE_LIGHTMAP
      irradiance += texture2D( lightMap, vLightMapUv ).rgb * lightMapIntensity;
    #endif
    #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
      if ( arriving.known < 1.0 ) irradiance += getIBLIrradiance( geometryNormal ) * ( 1.0 - arriving.known );
    #endif
    irradiance += bounceToward( arriving, rNormal );
  #endif
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
    vec3 rMirror = transformDirectionByInverseViewMatrix( normalize( mix( reflect( - geometryViewDir, geometryNormal ), geometryNormal, pow4( material.roughness ) ) ), viewMatrix );
    // Reflections show the open air. In a dark room they must be dark too, so compare the light here with the light there.
    vec3 rThere = PI * textureLod( envMap, envMapRotation * rMirror, ENVMAP_MAX_LOD ).rgb * envMapIntensity;
    vec3 rHere = bounceToward( arriving, rMirror );
    vec3 rDim = mix( vec3( 1.0 ), min( rHere / max( rThere, vec3( 1e-3 ) ), vec3( 3.0 ) ), arriving.known );
    radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * rDim;
    #ifdef USE_CLEARCOAT
      clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness ) * rDim;
    #endif
  #endif`;

const SHADE = `
  float ambientOcclusion = cornerShade( vViewPosition.z );
  #ifdef USE_AOMAP
    ambientOcclusion *= ( texture2D( aoMap, vAoMapUv ).r - 1.0 ) * aoMapIntensity + 1.0;
  #endif
  reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( ambientOcclusion, material.diffuseContribution );
  #ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect *= computeSpecularOcclusion( saturate( dot( geometryClearcoatNormal, geometryViewDir ) ), ambientOcclusion, material.clearcoatRoughness );
  #endif
  #ifdef USE_SHEEN
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( computeSpecularOcclusion( saturate( dot( geometryNormal, geometryViewDir ) ), ambientOcclusion, material.roughness ), material.specularColorBlended );`;

// A mark on a wall ends where the wall ends.
const ONLY_ON_SURFACE = `
  #ifdef MARK
    if ( depthOn > 0.5 && abs( awayBehind() - vViewPosition.z ) > 0.03 + vViewPosition.z * 0.012 + fwidth( vViewPosition.z ) * 3.0 ) discard;
  #endif`;

// Softer sun shadows: 12 looks at the shadow picture instead of 5.
const SOFT = `{ shadow = 0.0; for ( int s = 0; s < 12; s ++ ) shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( s, 12, phi ) * radius, shadowCoord.z ) ); shadow /= 12.0; }`;

let on = false;
/** Materials made from now on get realistic light, or the ordinary look again. */
export const useRealisticShading = (value) => { on = value; };
export const isRealistic = () => on;

const proto = THREE.MeshStandardMaterial.prototype;
// Which special kind of surface is this? Held in the hands, or a mark on a wall.
const kind = (m) => (m.userData.held ? '#define HELD\n' : '') + (m.userData.mark ? '#define MARK\n' : '');
const upgrade = function (shader) {
  if (!on) return;
  Object.assign(shader.uniforms, shared);
  shader.vertexShader = kind(this) + shader.vertexShader;
  shader.fragmentShader = kind(this) + shader.fragmentShader;
  shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>', `#if defined( HELD ) && defined( USE_SHADOWMAP )
    worldPosition.xyz = mix( cameraPosition, worldPosition.xyz, 0.4 );
  #endif
  #include <shadowmap_vertex>`);
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `${READ_BOUNCE}\n${READ_SHADE}\n${READ_DEPTH}\nvoid main() {\n${ONLY_ON_SURFACE}`)
    .replace('#include <lights_fragment_maps>', FROM_AROUND)
    .replace('#include <lights_pars_begin>', THREE.ShaderChunk.lights_pars_begin.replace('max( pow( lightDistance, decayExponent ), 0.01 )', '( pow( lightDistance, decayExponent ) + 0.4 )'))   // a lamp is not a tiny dot: right next to it things do not burn to white
    .replace('#include <aomap_fragment>', SHADE)
    .replace('#include <shadowmap_pars_fragment>', THREE.ShaderChunk.shadowmap_pars_fragment.replace(/shadow = \(\s*texture\( shadowMap[\s\S]*?\) \* 0\.2;/g, SOFT));
};
proto.onBeforeCompile = upgrade;
proto.customProgramCacheKey = function () { return (on ? 'realistic ' + kind(this) : '') + (this.onBeforeCompile === upgrade ? '' : this.onBeforeCompile.toString()); };

/** Making a shader takes long, so none is ever thrown away. The next level, or a restart, can then use it at once. */
export function keepShaders(renderer) {
  for (const shader of renderer.info.programs) if (!shader.kept) { shader.kept = true; shader.usedTimes++; }
}
