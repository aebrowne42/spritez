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
  leafSoft: { value: 1 },
  farShadowMap: { value: null }, farShadowMatrix: { value: new THREE.Matrix4() }, farShadowOn: { value: 0 },
  nightOn: { value: 1 }, skyNow: { value: new THREE.Color(1, 1, 1) },   // for what glows only in the dark, and for windows that show the sky
  cloudMap: { get value() { return this.map ?? nothing; }, set value(v) { this.map = v; } }, cloudDrift: { value: new THREE.Vector3() }, cloudWay: { value: new THREE.Vector3(0, 1, 0) }, cloudShade: { value: 0 }, cloudAmount: { value: 0 },
  hazeSun: { value: new THREE.Color() }, hazeSky: { value: new THREE.Color() }, hazeWay: { value: new THREE.Vector3(0, 1, 0) }, hazeThick: { value: 0 },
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
  #ifdef OWN_SHADE
    ambientOcclusion *= ownShade;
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

// Softer sun shadows: 12 looks at the shadow picture instead of 5. Each look follows the slope of the surface it is for. Otherwise the ground would
// lie in its own shadow, or shadows would have to begin a hand's breadth behind what throws them, with a line of light in between.
const SLOPE = `shadowCoord.xyz /= shadowCoord.w;
      vec3 slopeX = dFdx( shadowCoord.xyz ), slopeY = dFdy( shadowCoord.xyz ); float slopeArea = slopeX.x * slopeY.y - slopeX.y * slopeY.x;
      vec2 slope = abs( slopeArea ) > 1e-14 ? vec2( slopeX.z * slopeY.y - slopeY.z * slopeX.y, slopeX.x * slopeY.z - slopeY.x * slopeX.z ) / slopeArea : vec2( 0.0 );`;
const SOFT = `{
        float most = - shadowBias * 13.0, back = min( ( abs( slope.x ) + abs( slope.y ) ) * texelSize.x, - shadowBias * 5.0 );
        #ifdef LEAF
          slope = vec2( 0.0 ); back = - shadowBias * 4.0;   // needles and grass are too thin for that
        #endif
        shadow = 0.0;
        for ( int s = 0; s < 12; s ++ ) { vec2 off = vogelDiskSample( s, 12, phi ) * radius; shadow += texture( shadowMap, vec3( shadowCoord.xy + off, shadowCoord.z - back + clamp( dot( off, slope ), - most, most ) ) ); }
        shadow /= 12.0;
      }`;

const SOFT_SHADOWS = THREE.ShaderChunk.shadowmap_pars_fragment.replace('shadowCoord.xyz /= shadowCoord.w;', SLOPE).replace(/shadow = \(\s*texture\( shadowMap[\s\S]*?\) \* 0\.2;/, SOFT);
const NEAR_SHADOW = `#ifdef LEAF
    #define PUSH 1.0
  #else
    #define PUSH 0.33
  #endif
  ${THREE.ShaderChunk.shadowmap_vertex.replace(/directionalLightShadow\.shadowNormalBias|directionalLightShadows\[ i \]\.shadowNormalBias/g, '$& * PUSH')}`;

// The sharp sun shadows end some 35 metres away. From there on a still picture of all shadows in the level takes over (see outdoors.js).
const FAR_SHADOW = `
  uniform highp sampler2DShadow farShadowMap; uniform mat4 farShadowMatrix; uniform float farShadowOn;
  uniform highp sampler3D cloudMap; uniform vec3 cloudDrift, cloudWay; uniform float cloudShade, cloudAmount;
  // Is there a cloud between here and the sun? The same rule as in sky.js, for the middle of the layer.
  float underClouds(vec3 spot) {
    if (cloudShade <= 0.0) return 1.0;
    vec3 world = ((vec4(spot, 1.0) - viewMatrix[3]) * viewMatrix).xyz;
    vec3 at = (world + cloudWay * (540.0 - world.y) / max(cloudWay.y, 0.2) + cloudDrift) / 2600.0;
    float d = textureLod(cloudMap, at, 0.0).r * 0.62 + textureLod(cloudMap, vec3(at.x * 0.31, 0.37, at.z * 0.31), 0.0).b * 0.62 - mix(0.67, 0.35, cloudAmount);
    return 1.0 - cloudShade * smoothstep(0.0, 0.14, d);
  }
  float beyond(float near, vec4 at, vec3 spot, vec3 n) {
    vec2 e = abs(at.xy / at.w - 0.5) * 2.0;
    float edge = smoothstep(0.84, 0.97, max(e.x, e.y));
    if (farShadowOn < 0.5 || edge <= 0.0) return near;
    vec3 world = ((vec4(spot, 1.0) - viewMatrix[3]) * viewMatrix).xyz + ((vec4(n, 0.0)) * viewMatrix).xyz * 0.16;
    vec4 s = farShadowMatrix * vec4(world, 1.0); s.xyz /= s.w; s.z -= 0.0006;
    if (any(lessThan(s.xyz, vec3(0.0))) || any(greaterThan(s.xyz, vec3(1.0)))) return mix(near, 1.0, edge);
    float r = 0.0004, far = texture(farShadowMap, s.xyz) * 2.0;
    far += texture(farShadowMap, s.xyz + vec3(r, r * 0.4, 0.0)) + texture(farShadowMap, s.xyz + vec3(-r, -r * 0.4, 0.0)) + texture(farShadowMap, s.xyz + vec3(-r * 0.4, r, 0.0)) + texture(farShadowMap, s.xyz + vec3(r * 0.4, -r, 0.0));
    return mix(near, far / 6.0, edge);
  }`;

// Air is not quite clear: far things take on the color of the sky, more golden toward the sun.
const HAZE = `
  uniform vec3 hazeSun, hazeSky, hazeWay; uniform float hazeThick;
  vec3 hazed(vec3 color) {
    if (hazeThick <= 0.0) return color;
    vec3 way = ((vec4(-vViewPosition, 0.0)) * viewMatrix).xyz; float away = length(way); way /= max(away, 1e-3);
    float low = clamp(1.0 - way.y * 1.5, 0.35, 1.0), k = 1.0 - exp(-max(away - 6.0, 0.0) * hazeThick * low);
    return mix(color, mix(hazeSky, hazeSun, pow(max(dot(way, hazeWay), 0.0), 5.0)), k);
  }`;

// Leaves are thin: sun on one side makes the other side glow. And both sides are lit alike, or a tree looks like a pile of cards.
const LEAF = `
  uniform float leafSoft;
  void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
    RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    float back = saturate( dot( - geometryNormal, directLight.direction ) ), toward = pow4( saturate( dot( - geometryViewDir, directLight.direction ) ) );
    reflectedLight.directDiffuse += directLight.color * material.diffuseContribution * vec3( 1.08, 1.16, 0.55 ) * RECIPROCAL_PI * ( 0.06 + back * 0.55 + toward * 0.7 );
  }
  #undef RE_Direct
  #define RE_Direct RE_Direct_Leaf`;
// Close by, the edge of a leaf is sharp. Far away one pixel holds many needles and gaps, so there it is partly see-through:
// "leafSoft" says how many of the samples in a pixel can tell the difference. Without them it is all or nothing.
const LEAF_EDGE = `
  #if defined( USE_MAP ) && defined( USE_ALPHATEST )
    { vec2 size = vec2( textureSize( map, 0 ) ), dx = dFdx( vMapUv * size ), dy = dFdy( vMapUv * size ); float lx = dot( dx, dx ), ly = dot( dy, dy );
      float small = 0.5 * log2( max( max( min( lx, ly ), max( lx, ly ) / 64.0 ), 1e-6 ) ), a = diffuseColor.a;
      // Branches at different distances leave out different dots, so together they fill the crown. Deep inside (darker) there are always more behind.
      float inner = 0.0;
      #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
        inner = clamp( ( 0.86 - vColor.g ) * 2.2, 0.0, 1.0 );
      #endif
      float dots = fract( 52.9829189 * fract( dot( gl_FragCoord.xy + 5.588238 * mod( floor( vViewPosition.z * 3.0 ), 64.0 ), vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
      float cover = clamp( a * ( 1.25 + 1.9 * inner ) - 0.04, 0.0, 1.0 );
      diffuseColor.a = mix( clamp( ( a - alphaTest ) / max( fwidth( a ), 1e-3 ) + 0.5, 0.0, 1.0 ), clamp( cover + dots * 2.0 * cover * ( 1.0 - cover ), 0.0, 1.0 ), smoothstep( 0.6, 3.0, small ) );
      if ( leafSoft < 0.5 ) diffuseColor.a = step( 0.5, diffuseColor.a );
      if ( diffuseColor.a < 0.06 ) discard; }
  #endif`;

// Looking through walls at someone (scene setting "seeThrough"): what stands between the eye and that someone opens up in a circle.
// The lowest metre stays, and so does everything with a skeleton. `cutSpot` is where their feet are, and how wide the circle is.
// What comes right in front of the lens fades away, except the ground and water. Thin things ("Stays whole") do only that.
const cut = { cutSpot: { value: new THREE.Vector4(0, 0, 0, 0) } };
const CUT_VERTEX = `
  vCut = vec4( mvPosition.xyz, 1.0 );
  #ifdef USE_SKINNING
    vCut.w = 0.0;
  #endif`;
const CUT = `
  uniform vec4 cutSpot; varying vec4 vCut;
  void lookThrough() {
    if ( cutSpot.w <= 0.0 || vCut.w < 0.5 ) return;
    float dots = fract( 52.9829189 * fract( dot( floor( gl_FragCoord.xy ), vec2( 0.06711056, 0.00583715 ) ) ) );
    #ifndef LAND
      if ( smoothstep( 0.9, 2.1, - vCut.z ) <= dots ) discard;
    #endif
    #ifdef WHOLE
      return;
    #endif
    vec3 feet = ( viewMatrix * vec4( cutSpot.xyz, 1.0 ) ).xyz, body = feet + viewMatrix[ 1 ].xyz * 0.9;
    float high = dot( viewMatrix[ 1 ].xyz, vCut.xyz - feet );
    if ( vCut.z < body.z + 0.3 || high < 0.9 ) return;
    float away = length( ( vCut.xy / vCut.z - body.xy / body.z ) * body.z ) / cutSpot.w;
    if ( max( smoothstep( 0.72, 1.0, away ), 1.0 - smoothstep( 0.95, 1.1, high ) ) <= dots ) discard;
  }`;
let cutting = false;
/** For materials made from now on. */
export const useSeeThrough = (value) => { cutting = value; if (!value) cut.cutSpot.value.w = 0; };
export const lookThroughTo = (feet, wide) => cut.cutSpot.value.set(feet.x, feet.y, feet.z, wide);
const opened = (shader, whole = false, land = false) => {
  Object.assign(shader.uniforms, cut);
  shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec4 vCut;\nvoid main() {').replace('#include <project_vertex>', `#include <project_vertex>\n${CUT_VERTEX}`);
  shader.fragmentShader = shader.fragmentShader.replace('void main() {', `${whole ? '#define WHOLE\n' : ''}${land ? '#define LAND\n' : ''}${CUT}\nvoid main() {\n lookThrough();`);
};
const isLand = (m) => ['ground', 'water'].includes(m.userData.prepare?.name);
/** The same holes in the quick first drawing, which works out the shade (effects.js). `like` is the real material. */
export function openUp(material, like) {
  const whole = !!like.userData?.whole, land = isLand(like);
  material.onBeforeCompile = (shader) => { if (cutting) opened(shader, whole, land); };
  material.customProgramCacheKey = () => (cutting ? `open ${whole} ${land}` : '');
  return material;
}
/** Things that open up in another way cannot share a material for that first drawing. */
export const cutKind = (m) => (!cutting ? 0 : m.userData?.whole ? 1000 : isLand(m) ? 2000 : 0);

let on = false;
/** Materials made from now on get realistic light, or the ordinary look again. */
export const useRealisticShading = (value) => { on = value; };
export const isRealistic = () => on;

const proto = THREE.MeshStandardMaterial.prototype;
// Which special kind of surface is this? Held in the hands, a mark on a wall, or a leaf.
const glowAt = (m) => (['night', 'day'].includes(m.userData.glowAt) ? m.userData.glowAt : '');
const kind = (m) => (m.userData.held ? '#define HELD\n' : '') + (m.userData.mark ? '#define MARK\n' : '') + (m.userData.leaf ? '#define LEAF\n' : '');
const upgrade = function (shader) {
  this.userData.prepare?.run(shader);   // what is special about this one material, such as moving in the wind
  if (this.userData.tint) {             // a colour laid over one object: object.tint()
    shader.uniforms.tint = this.userData.tint;
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform vec4 tint;\nvoid main() {').replace('#include <opaque_fragment>', 'outgoingLight = mix( outgoingLight, tint.rgb, tint.a );\n#include <opaque_fragment>');
  }
  if (cutting && !this.userData.held) opened(shader, this.userData.whole, isLand(this));
  if (glowAt(this)) {   // glows only when it is dark, such as a street lamp, or with the light of the sky, such as a window seen from inside
    Object.assign(shader.uniforms, { nightOn: shared.nightOn, skyNow: shared.skyNow });
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform float nightOn; uniform vec3 skyNow;\nvoid main() {').replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n totalEmissiveRadiance *= ${glowAt(this) === 'night' ? 'nightOn' : 'skyNow'};`);
  }
  if (!on) return;
  Object.assign(shader.uniforms, shared);
  shader.vertexShader = kind(this) + shader.vertexShader;
  shader.fragmentShader = kind(this) + shader.fragmentShader;
  shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>', `#if defined( HELD ) && defined( USE_SHADOWMAP )
    worldPosition.xyz = mix( cameraPosition, worldPosition.xyz, 0.4 );
  #endif
  #if defined( DOUBLE_SIDED ) && ! defined( LEAF ) && defined( USE_SHADOWMAP )
    if ( dot( transformedNormal, mvPosition.xyz ) > 0.0 ) transformedNormal = - transformedNormal;   // the back of a thin cloth would otherwise stand in its own shadow
  #endif
  ${NEAR_SHADOW}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `${READ_BOUNCE}\n${READ_SHADE}\n${READ_DEPTH}\n${HAZE}\nvoid main() {\n${ONLY_ON_SURFACE}`)
    .replace('#include <fog_fragment>', '#include <fog_fragment>\n gl_FragColor.rgb = hazed( gl_FragColor.rgb );')
    .replace('#include <lights_fragment_maps>', FROM_AROUND)
    .replace('#include <lights_pars_begin>', THREE.ShaderChunk.lights_pars_begin.replace('max( pow( lightDistance, decayExponent ), 0.01 )', '( pow( lightDistance, decayExponent ) + 0.4 )'))   // a lamp is not a tiny dot: right next to it things do not burn to white
    .replace('#include <aomap_fragment>', SHADE)
    .replace('#include <shadowmap_pars_fragment>', SOFT_SHADOWS + FAR_SHADOW)
    .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(/getShadow\( directionalShadowMap\[ i \],[^;]*?vDirectionalShadowCoord\[ i \] \)/, (get) => `beyond( ${get}, vDirectionalShadowCoord[ i ], geometryPosition, nonPerturbedNormal ) * underClouds( geometryPosition )`));
  if (this.userData.leaf) shader.fragmentShader = shader.fragmentShader
    .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
    .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${LEAF}`)
    .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n material.specularColor *= 0.25; material.specularColorBlended *= 0.25; material.specularF90 *= 0.12;')   // needles are not little mirrors
    .replace('#include <alphatest_fragment>', LEAF_EDGE);
};
proto.onBeforeCompile = upgrade;
proto.customProgramCacheKey = function () { return (on ? 'realistic ' + kind(this) : '') + glowAt(this) + (cutting && !this.userData.held ? (this.userData.whole ? 'whole ' : 'open ') : '') + (this.userData.tint ? 'tint ' : '') + (this.userData.prepare?.name ?? '') + (this.onBeforeCompile === upgrade ? '' : this.onBeforeCompile.toString()); };

/** Making a shader takes long, so none is ever thrown away. The next level, or a restart, can then use it at once. */
export function keepShaders(renderer) {
  for (const shader of renderer.info.programs) if (!shader.kept) { shader.kept = true; shader.usedTimes++; }
}
