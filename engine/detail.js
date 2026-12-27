// "Fine detail": a surface picture laid thinly over a model. A scan of a whole rock is blurry from close by, this keeps it sharp.
// It comes in from three sides (left, top, front) and only shows near you, so it costs nothing in the distance.
import * as THREE from 'three';

const PASS = 'varying vec3 vFineAt; varying vec3 vFineUp; varying mat3 vFineTurn;';
const PLACE = `
  { mat4 fm = modelMatrix;
    #ifdef USE_INSTANCING
      fm = modelMatrix * instanceMatrix;
    #endif
    vec3 fs = vec3( length( fm[0].xyz ), length( fm[1].xyz ), length( fm[2].xyz ) );   // in metres, however big the model was made
    vFineAt = transformed * fs; vFineUp = objectNormal / fs;
    vFineTurn = mat3( viewMatrix ) * mat3( fm[0].xyz / fs.x, fm[1].xyz / fs.y, fm[2].xyz / fs.z ); }`;
const COLOR = `
  vec3 fineW = pow( abs( normalize( vFineUp ) ), vec3( 6.0 ) ); fineW /= fineW.x + fineW.y + fineW.z;
  vec2 fineA = vFineAt.zy / fineSize, fineB = vFineAt.xz / fineSize, fineC = vFineAt.xy / fineSize;
  float fineNear = smoothstep( 28.0, 6.0, vViewPosition.z );
  { vec3 c = texture2D( fineMap, fineA ).rgb * fineW.x + texture2D( fineMap, fineB ).rgb * fineW.y + texture2D( fineMap, fineC ).rgb * fineW.z;
    c /= max( textureLod( fineMap, vec2( 0.5 ), 16.0 ).rgb, vec3( 0.02 ) );   // lighter or darker than its average: the model keeps its own color
    diffuseColor.rgb *= mix( vec3( 1.0 ), mix( vec3( dot( c, vec3( 0.3333 ) ) ), c, 0.4 ), fineNear * 0.9 ); }`;
const BUMPS = `
  { vec2 a = texture2D( fineBumps, fineA ).xy * 2.0 - 1.0, b = texture2D( fineBumps, fineB ).xy * 2.0 - 1.0, c = texture2D( fineBumps, fineC ).xy * 2.0 - 1.0;
    normal = normalize( normal + vFineTurn * ( vec3( 0.0, a.yx ) * fineW.x + vec3( b.x, 0.0, b.y ) * fineW.y + vec3( c, 0.0 ) * fineW.z ) * fineNear ); }`;

const looks = new WeakMap();

/** Gives a mesh fine detail. Copies of the same model share one material. */
export function fineDetail(mesh, picture, bumps, size) {
  const plain = mesh.material;
  if (Array.isArray(plain) || !plain.isMeshStandardMaterial) return;
  if (!looks.has(plain)) looks.set(plain, new Map());
  const known = looks.get(plain), key = `${picture.uuid} ${size}`;
  if (!known.has(key)) {
    const own = plain.clone(), uniforms = { fineMap: { value: picture }, fineBumps: { value: bumps ?? null }, fineSize: { value: Math.max(0.05, size) } };
    own.userData = { ...plain.userData, prepare: { name: `fine ${!!bumps}`, run(shader) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace('void main() {', `${PASS}\nvoid main() {`).replace('#include <project_vertex>', `#include <project_vertex>\n${PLACE}`);
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', `${PASS}\nuniform sampler2D fineMap, fineBumps; uniform float fineSize;\nvoid main() {`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${COLOR}`);
      if (bumps) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${BUMPS}`);
    } } };
    known.set(key, own);
  }
  mesh.material = known.get(key);
}
