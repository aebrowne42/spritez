// Everything an object in a scene can have, described as data.
//
// This one list drives: the inspector UI, default values, and the engine.
// To add a setting: add a field here, then use it in nodes.js / physics.js / etc.
//
// Field types: number, bool, color, select, file, text
//   file fields have `accept`: 'model' | 'image' | 'audio' | 'script'
//   `when(values)` hides a field that does not apply

const isModel = (v) => v.shape === 'model';
const isText = (v) => v.shape === 'text';
const isSprite = (v) => v.shape === 'sprite';
const isSolid = (v) => !isModel(v) && !isText(v) && !isSprite(v);

export const COMPONENTS = {
  mesh: {
    label: 'Shape',
    help: 'What the object looks like.',
    fields: {
      shape: { type: 'select', default: 'box', options: ['box', 'sphere', 'capsule', 'cylinder', 'cone', 'plane', 'ramp', 'torus', 'sprite', 'text', 'model'] },
      model: { type: 'file', accept: 'model', default: '', label: 'Model file', when: isModel },
      animation: { type: 'text', default: '', label: 'Animation', when: isModel, help: 'Name of the animation to loop from the start. Leave empty for none.' },
      text: { type: 'text', default: 'Hello', when: isText },
      color: { type: 'color', default: '#ffffff', when: (v) => !isModel(v) },
      texture: { type: 'file', accept: 'image', default: '', label: 'Picture', when: (v) => !isModel(v) && !isText(v), help: 'For a lifelike surface, put more pictures next to it with the same name: wall-normal (bumps), wall-rough, wall-metal, wall-ao, wall-orm (those three in one) or wall-glow.' },
      tile: { type: 'number', default: 0, min: 0, step: 0.5, label: 'Picture size', when: (v) => isSolid(v) && v.texture, help: 'How many metres one picture covers, so it looks the same on every wall and lines up from one to the next. 0 stretches it over each side.' },
      repeat: { type: 'number', default: 1, min: 0.01, step: 0.5, label: 'Picture repeat', when: (v) => isSolid(v) && !(v.tile > 0) },
      bevel: { type: 'number', default: 0, min: 0, step: 0.01, label: 'Rounded edges', when: (v) => ['box', 'cylinder'].includes(v.shape), help: 'In metres. Real things never have perfectly sharp edges: 0.03 is a good start for a wall.' },
      roughness: { type: 'number', default: 0.8, min: 0, max: 1, step: 0.05, when: isSolid },
      metalness: { type: 'number', default: 0, min: 0, max: 1, step: 0.05, when: isSolid },
      glow: { type: 'number', default: 0, min: 0, max: 100, step: 0.1, when: isSolid, help: 'With "Realistic light" switched on, glowing things light up what is around them. Try 10 for a lamp.' },
      opacity: { type: 'number', default: 1, min: 0, max: 1, step: 0.05, when: (v) => !isModel(v) },
      held: { type: 'bool', default: false, label: 'Held in hands', when: (v) => isModel(v) || isSolid(v), help: 'For what the player holds in first person: it is drawn in front of everything, so it never pokes into a wall.' },
      castShadow: { type: 'bool', default: true, label: 'Casts shadow', when: (v) => !isText(v) && !isSprite(v) },
      receiveShadow: { type: 'bool', default: true, label: 'Receives shadow', when: (v) => !isText(v) && !isSprite(v) },
    },
  },
  body: {
    label: 'Physics',
    help: 'Makes the object solid, or lets it fall and collide.',
    fields: {
      type: { type: 'select', default: 'static', options: ['static', 'dynamic', 'kinematic', 'character'], help: 'static: never moves (floors, walls). dynamic: falls and gets pushed. kinematic: moved by a script (platforms, doors). character: a player or enemy that walks and jumps.' },
      shape: { type: 'select', default: 'auto', options: ['auto', 'box', 'sphere', 'capsule', 'mesh'], label: 'Collider', help: 'auto matches the visible shape. mesh follows a model exactly (slower).' },
      trigger: { type: 'bool', default: false, label: 'Trigger only', help: 'Things pass through it, but scripts are told (onTrigger).', when: (v) => v.type !== 'character' },
      mass: { type: 'number', default: 1, min: 0.01, step: 0.5, when: (v) => v.type === 'dynamic' },
      friction: { type: 'number', default: 0.6, min: 0, max: 2, step: 0.05, when: (v) => v.type !== 'character' },
      bounce: { type: 'number', default: 0, min: 0, max: 1, step: 0.05, when: (v) => v.type !== 'character' },
      lockRotation: { type: 'bool', default: false, label: 'Stay upright', when: (v) => v.type === 'dynamic' },
      gravityScale: { type: 'number', default: 1, step: 0.1, label: 'Gravity', when: (v) => v.type === 'dynamic' || v.type === 'character' },
    },
  },
  light: {
    label: 'Light',
    help: 'Lights up the scene. Sun and spot shine along the blue arrow, away from it.',
    fields: {
      type: { type: 'select', default: 'point', options: ['sun', 'point', 'spot'] },
      color: { type: 'color', default: '#ffffff' },
      intensity: { type: 'number', default: 1, min: 0, step: 0.1 },
      range: { type: 'number', default: 12, min: 0.1, step: 1, when: (v) => v.type !== 'sun' },
      angle: { type: 'number', default: 40, min: 1, max: 89, step: 1, when: (v) => v.type === 'spot' },
      shadows: { type: 'bool', default: false },
    },
  },
  camera: {
    label: 'Camera',
    help: 'What the player sees through. The game uses the first camera marked active.',
    fields: {
      active: { type: 'bool', default: true },
      fov: { type: 'number', default: 60, min: 10, max: 120, step: 1, label: 'Field of view' },
      far: { type: 'number', default: 500, min: 1, step: 10, label: 'See distance' },
    },
  },
  particles: {
    label: 'Particles',
    help: 'Smoke, sparks, fire, magic.',
    fields: {
      playing: { type: 'bool', default: true, label: 'Always on', help: 'Turn off to only use bursts from a script: this.object.burst(20)' },
      rate: { type: 'number', default: 20, min: 0, max: 500, step: 1, label: 'Per second' },
      life: { type: 'number', default: 1.2, min: 0.05, step: 0.1, label: 'Lifetime' },
      speed: { type: 'number', default: 2, step: 0.1 },
      spread: { type: 'number', default: 25, min: 0, max: 180, step: 1, help: 'Degrees. 0 is a straight jet upward, 180 is every direction.' },
      picture: { type: 'file', accept: 'image', default: '', label: 'Picture', help: 'Empty is a soft round dot. If there is another picture with the same name and -glow at the end, that is the part that shines, such as the fire in smoke.' },
      frames: { type: 'number', default: 1, min: 1, max: 16, step: 1, label: 'Film', when: (v) => v.picture, help: 'For a picture that holds a whole film: 8 means 8 pictures across and 8 down. It plays once during the lifetime.' },
      area: { type: 'number', default: 0, min: 0, step: 0.1, label: 'Start area', help: 'How far around the object they can start, in metres.' },
      size: { type: 'number', default: 0.25, min: 0.01, step: 0.05 },
      endSize: { type: 'number', default: 0, min: 0, step: 0.05, label: 'End size' },
      gravity: { type: 'number', default: 0, step: 0.5 },
      drag: { type: 'number', default: 0, min: 0, step: 0.5, label: 'Air resistance', help: 'Slows them down after a fast start, like the smoke of an explosion. Try 3.' },
      stretch: { type: 'number', default: 0, min: 0, step: 0.01, label: 'Streaks', help: 'Draws each one as a streak along its path. Try 0.03 for sparks.' },
      color: { type: 'color', default: '#ffd27a' },
      endColor: { type: 'color', default: '#ff5a36', label: 'End color' },
      opacity: { type: 'number', default: 0.9, min: 0, max: 1, step: 0.05 },
      glow: { type: 'bool', default: true, label: 'Glowing' },
      brightness: { type: 'number', default: 1, min: 0, max: 100, step: 0.5, help: 'With "Realistic light" switched on, more than 1 really shines. Try 8 for sparks.' },
    },
  },
  sound: {
    label: 'Sound',
    help: 'Plays an audio file from this object.',
    fields: {
      file: { type: 'file', accept: 'audio', default: '' },
      autoplay: { type: 'bool', default: true, label: 'Play at start' },
      loop: { type: 'bool', default: true },
      volume: { type: 'number', default: 0.7, min: 0, max: 1, step: 0.05 },
      range: { type: 'number', default: 0, min: 0, step: 1, help: '0 is heard everywhere. Otherwise it fades out at this distance.' },
    },
  },
};

export const SETTINGS = {
  skyTop: { type: 'color', default: '#3f86c9', label: 'Sky top' },
  skyHorizon: { type: 'color', default: '#cfe6f2', label: 'Sky horizon' },
  skyGround: { type: 'color', default: '#8a8f86', label: 'Below horizon' },
  skyPicture: { type: 'file', accept: 'image', default: '', label: 'Sky picture', help: 'A picture that goes all the way around (360 degrees). Leave it empty for the plain colors above.' },
  skyTurn: { type: 'number', default: 0, step: 5, label: 'Turn the sky', when: (v) => v.skyPicture },
  ambient: { type: 'number', default: 1, min: 0, max: 5, step: 0.05, label: 'Sky light' },
  realistic: { type: 'bool', default: false, label: 'Realistic light', help: 'Light bounces off walls, glowing things light up the room, corners get soft shade, and bright things glare like in a film. Slower computers do a little less of it by themselves.' },
  exposure: { type: 'number', default: 1, min: 0.1, max: 5, step: 0.05, label: 'Brightness', when: (v) => v.realistic },
  bloom: { type: 'number', default: 0.35, min: 0, max: 2, step: 0.05, label: 'Glare', when: (v) => v.realistic, help: 'How much bright things shine beyond their edges.' },
  fog: { type: 'bool', default: false },
  fogColor: { type: 'color', default: '#cfe6f2', label: 'Fog color', when: (v) => v.fog },
  fogNear: { type: 'number', default: 20, min: 0, step: 1, label: 'Fog starts', when: (v) => v.fog },
  fogFar: { type: 'number', default: 120, min: 1, step: 1, label: 'Fog is solid at', when: (v) => v.fog },
  gravity: { type: 'number', default: 20, step: 1, help: 'Earth is 9.8. Games usually feel better around 20.' },
};

function fill(fields, data) {
  const out = {};
  for (const key in fields) out[key] = data?.[key] ?? fields[key].default;
  return out;
}

export const withDefaults = (component, data) => fill(COMPONENTS[component].fields, data);
export const withSettings = (data) => fill(SETTINGS, data);

/** Only keep values that differ from the defaults, so scene files stay short. */
export function trim(fields, data) {
  const out = {};
  for (const key in data) if (!(key in fields) || data[key] !== fields[key].default) out[key] = data[key];
  return out;
}

export const FILE_TYPES = {
  model: ['glb'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'flac'],
  script: ['js'],
};

export function fileKind(path) {
  if (path.endsWith('.scene.json')) return 'scene';
  if (path.endsWith('.prefab.json')) return 'prefab';
  const ext = path.split('.').pop().toLowerCase();
  for (const kind in FILE_TYPES) if (FILE_TYPES[kind].includes(ext)) return kind;
  return 'other';
}

/** Checks a parsed scene or prefab. Returns a plain-English problem, or null if it is fine. */
export function sceneProblem(scene) {
  if (!scene || typeof scene !== 'object' || !Array.isArray(scene.objects)) return 'it needs an "objects" list';
  const ids = new Set();
  for (const o of scene.objects) {
    if (!o || typeof o !== 'object') return 'every entry in "objects" must be an object';
    if (typeof o.id !== 'string' || !o.id) return `"${o.name ?? 'an object'}" needs a text "id"`;
    if (ids.has(o.id)) return `two objects share the id "${o.id}"`;
    ids.add(o.id);
    for (const key of ['position', 'rotation', 'scale']) {
      if (o[key] !== undefined && !(Array.isArray(o[key]) && o[key].length === 3 && o[key].every(Number.isFinite))) return `"${key}" on "${o.id}" must be three numbers`;
    }
    if (o.scripts !== undefined && !(Array.isArray(o.scripts) && o.scripts.every((s) => typeof s?.file === 'string'))) return `"scripts" on "${o.id}" must be a list of { "file": ... }`;
  }
  const parents = new Map(scene.objects.map((o) => [o.id, o.parent]));
  for (const o of scene.objects) {
    if (o.parent && !ids.has(o.parent)) return `"${o.id}" has parent "${o.parent}", which does not exist`;
    const seen = new Set();
    for (let id = o.id; id; id = parents.get(id)) {
      if (seen.has(id)) return `"${o.id}" is its own ancestor`;
      seen.add(id);
    }
  }
  return null;
}
