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
      part: { type: 'text', default: '', label: 'Part', when: isModel, help: 'For a file that holds several things, such as five kinds of trees: the name of the one you want. Leave empty for everything.' },
      show: { type: 'text', default: '', label: 'Shows', when: isModel, help: 'For a model with exchangeable parts, such as a person with many kinds of hair and clothes: the names of the parts to show, with commas in between. Leave empty for everything.' },
      colors: { type: 'text', default: '', label: 'Colors', when: isModel, help: 'Other colors for the materials of the model, for example: Hair #5a3a28, Coat #3f9a94' },
      detail: { type: 'file', accept: 'image', default: '', label: 'Fine detail', when: isModel, help: 'A surface picture, such as rock, laid thinly over the model. It keeps a big model sharp when you stand right in front of it.' },
      detailTile: { type: 'number', default: 1.5, min: 0.1, step: 0.5, label: 'Its size', when: (v) => isModel(v) && v.detail, help: 'How many metres one picture covers.' },
      wind: { type: 'number', default: 0, min: 0, max: 5, step: 0.1, label: 'Moves in wind', when: isModel, help: 'For trees and plants. 1 is a light breeze.' },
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
      glowAt: { type: 'select', default: 'always', options: ['always', 'night', 'day'], label: 'Glows', when: (v) => isSolid(v) && v.glow > 0, help: 'For scenes with day and night. night: only when it is dark, such as a street lamp. day: with the light of the sky, such as a window seen from inside.' },
      opacity: { type: 'number', default: 1, min: 0, max: 1, step: 0.05, when: (v) => !isModel(v) },
      held: { type: 'bool', default: false, label: 'Held in hands', when: (v) => isModel(v) || isSolid(v), help: 'For what the player holds in first person: it is drawn in front of everything, so it never pokes into a wall.' },
      whole: { type: 'bool', default: false, label: 'Stays whole', when: (v) => isModel(v) || isSolid(v), help: 'For scenes with "Look through walls at": this thing does not open up. Good for thin things that hide nothing, such as a lamp post.' },
      castShadow: { type: 'bool', default: true, label: 'Casts shadow', when: (v) => !isText(v) && !isSprite(v) },
      receiveShadow: { type: 'bool', default: true, label: 'Receives shadow', when: (v) => !isText(v) && !isSprite(v) },
    },
  },
  ground: {
    label: 'Ground',
    help: 'Hilly ground. The size of the object is the size of the ground. Shape it with "Land shape" objects: hills, flat places, paths. Give it Physics to stand on it.',
    fields: {
      detail: { type: 'number', default: 1, min: 0.25, max: 10, step: 0.25, label: 'Detail', help: 'Metres between two points. Smaller is finer, and slower.' },
      bumps: { type: 'number', default: 0.5, min: 0, step: 0.1, label: 'Bumps', help: 'How high the gentle hills are that it has everywhere, in metres.' },
      bumpSize: { type: 'number', default: 18, min: 1, step: 1, label: 'Bump size' },
      seed: { type: 'number', default: 1, min: 0, step: 1, label: 'Dice', help: 'Another number gives other bumps.' },
      color: { type: 'color', default: '#55652f', when: (v) => !v.texture },
      texture: { type: 'file', accept: 'image', default: '', label: 'Picture', help: 'What it looks like where nothing else is. More pictures next to it with the same name are used too: -normal (bumps), -orm (shade and shine) and -height (what sticks out where two pictures meet).' },
      tile: { type: 'number', default: 3, min: 0.1, step: 0.5, label: 'Picture size', when: (v) => v.texture },
      steepTexture: { type: 'file', accept: 'image', default: '', label: 'Steep places', help: 'The picture for steep sides, such as rock.' },
      steepTile: { type: 'number', default: 5, min: 0.1, step: 0.5, label: 'Its size', when: (v) => v.steepTexture },
      steepFrom: { type: 'number', default: 34, min: 1, max: 89, step: 1, label: 'Steep from', when: (v) => v.steepTexture, help: 'Degrees.' },
      paint1: { type: 'file', accept: 'image', default: '', label: 'Paint 1', help: 'Extra pictures, such as gravel, that "Land shape" objects can paint with.' },
      paintTile1: { type: 'number', default: 2.5, min: 0.1, step: 0.5, label: 'Its size', when: (v) => v.paint1 },
      paint2: { type: 'file', accept: 'image', default: '', label: 'Paint 2' },
      paintTile2: { type: 'number', default: 2.5, min: 0.1, step: 0.5, label: 'Its size', when: (v) => v.paint2 },
      paint3: { type: 'file', accept: 'image', default: '', label: 'Paint 3' },
      paintTile3: { type: 'number', default: 2.5, min: 0.1, step: 0.5, label: 'Its size', when: (v) => v.paint3 },
    },
  },
  land: {
    label: 'Land shape',
    help: 'Changes the ground under it. Its place and size say where. Later ones in the list go over earlier ones.',
    fields: {
      kind: { type: 'select', default: 'hill', options: ['hill', 'flat', 'path', 'valley', 'paint'], help: 'hill: goes up (or down with a height below 0). flat: a level place at the height of this object, for a building. path: runs through the objects you put inside it. valley: everything outside it goes up. paint: only another picture.' },
      height: { type: 'number', default: 3, step: 0.5, when: (v) => ['hill', 'valley', 'path'].includes(v.kind), help: 'Metres. Below 0 it digs.' },
      width: { type: 'number', default: 3, min: 0.1, step: 0.5, when: (v) => v.kind === 'path' },
      follow: { type: 'select', default: 'ground', options: ['ground', 'points'], label: 'Its height', when: (v) => v.kind === 'path', help: 'ground: the path lies on the hills. points: the ground moves to the height of the objects inside the path, for a stream or a dam.' },
      edge: { type: 'number', default: 5, min: 0.1, step: 0.5, label: 'Soft edge', help: 'How many metres it takes to change.' },
      crags: { type: 'number', default: 0, min: 0, step: 0.5, label: 'Crags', when: (v) => ['hill', 'valley'].includes(v.kind), help: 'Makes it rocky and uneven, in metres.' },
      round: { type: 'bool', default: true, when: (v) => v.kind !== 'path' },
      paint: { type: 'number', default: 0, min: 0, max: 3, step: 1, label: 'Paint', help: '1, 2 or 3 paints it with that picture of the ground. 0 leaves it as it is.' },
      clear: { type: 'bool', default: false, label: 'Nothing grows here', help: 'Keeps plants away, for paths and buildings.' },
    },
  },
  plants: {
    label: 'Plants',
    help: 'Fills its area with grass, bushes or trees. They stand on the ground, and stay out of water, solid things and places where nothing grows.',
    fields: {
      kind: { type: 'select', default: 'grass', options: ['grass', 'model'] },
      model: { type: 'file', accept: 'model', default: '', label: 'Model file', when: (v) => v.kind === 'model' },
      part: { type: 'text', default: '', label: 'Part', when: (v) => v.kind === 'model', help: 'For a file with several plants. "birch" uses everything whose name starts with birch. Empty uses all of them, mixed.' },
      amount: { type: 'number', default: 1200, min: 0.05, step: 10, label: 'How many', help: 'On every 100 square metres. Grass needs hundreds, trees 1 to 5.' },
      size: { type: 'number', default: 0.35, min: 0.01, step: 0.05, help: 'For grass the height in metres. For a model 1 is its own size.' },
      vary: { type: 'number', default: 0.3, min: 0, max: 0.9, step: 0.05, label: 'Differences' },
      tall: { type: 'number', default: 1, min: 0.1, step: 0.1, label: 'Stretch up', when: (v) => v.kind === 'grass' },
      color: { type: 'color', default: '#4d5f2c', when: (v) => v.kind === 'grass' },
      color2: { type: 'color', default: '#7f8648', label: 'Second color', when: (v) => v.kind === 'grass' },
      patchy: { type: 'number', default: 0, min: 0, max: 1, step: 0.05, label: 'In patches', help: '0 is everywhere, 0.5 about half of the area, in groups.' },
      steepest: { type: 'number', default: 35, min: 0, max: 90, step: 1, label: 'Steepest place', help: 'Degrees.' },
      only: { type: 'number', default: 0, min: 0, max: 3, step: 1, label: 'Only on paint', help: '1, 2 or 3: only grows where that picture of the ground is. 0 is everywhere.' },
      avoid: { type: 'number', default: 0, min: 0, max: 3, step: 1, label: 'Not on paint', help: '1, 2 or 3: does not grow where that picture of the ground is.' },
      room: { type: 'number', default: 0, min: 0, step: 0.5, label: 'Room around', help: 'How many metres it stays away from solid things, so branches do not grow through a wall.' },
      round: { type: 'bool', default: false, label: 'Round area' },
      solid: { type: 'bool', default: false, label: 'Solid', when: (v) => v.kind === 'model', help: 'You bump into them. For trees only the trunk, if the model has a part called Solid.' },
      castShadow: { type: 'bool', default: true, label: 'Casts shadow', when: (v) => v.kind === 'model' },
      wind: { type: 'number', default: 1, min: 0, max: 5, step: 0.1, label: 'Moves in wind' },
      see: { type: 'number', default: 45, min: 0, step: 5, label: 'See distance', help: 'Metres. Beyond this they are left out. 0 always shows them.' },
      simple: { type: 'number', default: 30, min: 1, step: 5, label: 'Simple from', when: (v) => v.kind === 'model', help: 'Metres. Beyond this the simpler part called Far is shown, if the model has one.' },
      seed: { type: 'number', default: 1, min: 0, step: 1, label: 'Dice', help: 'Another number puts them in other places.' },
    },
  },
  water: {
    label: 'Water',
    help: 'A flat sheet of water at the height of the object. It shows wherever the ground is lower.',
    fields: {
      color: { type: 'color', default: '#0f2c2c', label: 'Deep color' },
      shallow: { type: 'color', default: '#4d7468', label: 'Shallow color' },
      clear: { type: 'number', default: 0.9, min: 0.05, step: 0.1, label: 'Clearness', help: 'How many metres down you can see.' },
      waves: { type: 'number', default: 0.35, min: 0, max: 2, step: 0.05 },
      flow: { type: 'number', default: 0.3, step: 0.1, label: 'Flows', help: 'Metres per second, toward the front of the object.' },
    },
  },
  body: {
    label: 'Physics',
    help: 'Makes the object solid, or lets it fall and collide.',
    fields: {
      type: { type: 'select', default: 'static', options: ['static', 'dynamic', 'kinematic', 'character'], help: 'static: never moves (floors, walls). dynamic: falls and gets pushed. kinematic: moved by a script (platforms, doors). character: a player or enemy that walks and jumps.' },
      shape: { type: 'select', default: 'auto', options: ['auto', 'box', 'sphere', 'capsule', 'mesh'], label: 'Collider', help: 'auto matches the visible shape. mesh follows a model exactly (slower).' },
      wide: { type: 'number', default: 0, min: 0, step: 0.05, label: 'Width', when: (v) => v.type === 'character', help: 'In metres. 0 measures the shape. A model with its arms stretched out is measured far too wide: give a person 0.7.' },
      tall: { type: 'number', default: 0, min: 0, step: 0.05, label: 'Height', when: (v) => v.type === 'character' && v.wide > 0, help: 'In metres, from the feet up. A person is about 1.75.' },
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
      glowAt: { type: 'select', default: 'always', options: ['always', 'night'], label: 'Shines', when: (v) => v.type !== 'sun', help: 'For scenes with day and night: always, or only when it is dark.' },
    },
  },
  room: {
    label: 'Room',
    help: 'A place of its own, such as the inside of a house. What hangs on this object is lit separately and only shown while the camera is in there or close by. Put it far away from everything else, such as 200 metres up, and let a script bring the player there.',
    fields: {
      near: { type: 'number', default: 15, min: 0, step: 1, label: 'Shown from', help: 'How many metres outside the room the camera can be.' },
      bright: { type: 'number', default: 1, min: 0, max: 6, step: 0.1, label: 'Daylight', help: 'How much of the light outside comes in. Rooms with small windows are friendlier with 2 or 3.' },
      around: { type: 'color', default: '#1b1820', label: 'Color around it' },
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
  skyTurn: { type: 'number', default: 0, step: 5, label: 'Turn the sky', when: (v) => v.skyPicture || v.dayNight },
  ambient: { type: 'number', default: 1, min: 0, max: 5, step: 0.05, label: 'Sky light' },
  realistic: { type: 'bool', default: false, label: 'Realistic light', help: 'Light bounces off walls, glowing things light up the room, corners get soft shade, and bright things glare like in a film. Slower computers do a little less of it by themselves.' },
  exposure: { type: 'number', default: 1, min: 0.1, max: 5, step: 0.05, label: 'Brightness', when: (v) => v.realistic },
  bloom: { type: 'number', default: 0.35, min: 0, max: 2, step: 0.05, label: 'Glare', when: (v) => v.realistic, help: 'How much bright things shine beyond their edges.' },
  haze: { type: 'number', default: 0, min: 0, max: 1, step: 0.05, label: 'Haze', when: (v) => v.realistic, help: 'Far things fade into the color of the sky, as they do outdoors. Try 0.3.' },
  dayNight: { type: 'bool', default: false, label: 'Day and night', help: 'The sun rises and sets, with moon, stars and clouds, and the light goes with the time of day. Needs one sun in the scene.' },
  hour: { type: 'number', default: 10, min: 0, max: 24, step: 0.25, label: 'Time of day', when: (v) => v.dayNight, help: 'When the scene starts: 0 to 24. Scripts can read and change it: scene.hour.' },
  dayLength: { type: 'number', default: 0, min: 0, step: 1, label: 'Length of a day', when: (v) => v.dayNight, help: 'In minutes. 0: the time stands still, unless a script moves it.' },
  sunrise: { type: 'number', default: 6, min: 1, max: 11, step: 0.25, label: 'Sunrise', when: (v) => v.dayNight },
  sunset: { type: 'number', default: 20, min: 13, max: 23, step: 0.25, label: 'Sunset', when: (v) => v.dayNight },
  sunHigh: { type: 'number', default: 58, min: 10, max: 90, step: 1, label: 'Sun at noon', when: (v) => v.dayNight, help: 'How high it stands, in degrees. Lower gives longer shadows.' },
  clouds: { type: 'number', default: 0.4, min: 0, max: 1, step: 0.05, label: 'Clouds', when: (v) => v.dayNight },
  wind: { type: 'number', default: 1, min: 0, max: 5, step: 0.1, label: 'Wind', help: 'For plants.' },
  windFrom: { type: 'number', default: 0, step: 15, label: 'Wind turns', help: 'Degrees. Which way it blows.' },
  fog: { type: 'bool', default: false },
  fogColor: { type: 'color', default: '#cfe6f2', label: 'Fog color', when: (v) => v.fog },
  fogNear: { type: 'number', default: 20, min: 0, step: 1, label: 'Fog starts', when: (v) => v.fog },
  fogFar: { type: 'number', default: 120, min: 1, step: 1, label: 'Fog is solid at', when: (v) => v.fog },
  gravity: { type: 'number', default: 20, step: 1, help: 'Earth is 9.8. Games usually feel better around 20.' },
  seeThrough: { type: 'text', default: '', label: 'Look through walls at', help: 'The name of an object, such as Player. For games seen from above: a wall or roof that would hide it opens up around it.' },
  seeThroughSize: { type: 'number', default: 2.4, min: 0.5, max: 20, step: 0.1, label: 'Opening', when: (v) => v.seeThrough, help: 'How far around it, in metres.' },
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
  font: ['woff2', 'woff', 'ttf', 'otf'],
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
