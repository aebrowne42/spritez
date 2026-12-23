// Describes the 'spritez' module so the code editor can suggest and check things.
declare module 'spritez' {
  export interface Vec3 {
    x: number; y: number; z: number;
    set(x: number, y: number, z: number): this;
    copy(v: Vec3): this; clone(): Vec3;
    add(v: Vec3): this; sub(v: Vec3): this; multiplyScalar(n: number): this;
    normalize(): this; length(): number; distanceTo(v: Vec3): number;
    lerp(v: Vec3, amount: number): this;
    [more: string]: any;
  }
  type Point = Vec3 | [number, number, number] | { x: number; y: number; z: number };

  export class GameObject {
    readonly id: string;
    name: string;
    tags: string[];
    readonly alive: boolean;
    visible: boolean;
    /** Where it is, relative to its parent. */
    position: Vec3;
    /** In degrees. */
    rotation: { x: number; y: number; z: number; set(x: number, y: number, z: number): any };
    scale: Vec3;
    readonly worldPosition: Vec3;
    /** The direction it faces. */
    readonly forward: Vec3;
    readonly right: Vec3;
    readonly parent: GameObject | null;
    readonly children: GameObject[];
    color: string;
    /** The words shown, for text shapes. */
    text: string;
    hasTag(tag: string): boolean;
    distanceTo(other: GameObject | Point): number;
    lookAt(target: GameObject | Point): void;
    lookAt(x: number, y: number, z: number): void;
    /** Speed and direction. Set it with setVelocity or by assigning. */
    velocity: Vec3;
    setVelocity(x: number, y: number, z: number): void;
    /** A sudden shove (dynamic physics). */
    push(x: number, y: number, z: number): void;
    push(v: Point): void;
    /** A sudden twist (dynamic physics). */
    spin(x: number, y: number, z: number): void;
    /** Walk at this speed (character physics). Call it every frame. */
    walk(x: number, z: number): void;
    /** Jump with this upward speed (character physics). */
    jump(speed: number): void;
    readonly grounded: boolean;
    /** Play one of the model's animations. */
    play(name: string, options?: { loop?: boolean; fade?: number; speed?: number }): boolean;
    readonly animations: string[];
    /** Throw out particles (needs the Particles component). */
    burst(count?: number): void;
    /** Another script on this object, by class or file name. */
    getScript(type: string | Function): any;
    destroy(): void;
    /** The three.js object underneath, for advanced effects. */
    node: any;
  }

  export class Script {
    /** The object this script is attached to. */
    object: GameObject;
    [prop: string]: any;
    /** Settings shown in the inspector, with their starting values. */
    static props?: Record<string, any>;
    start(): void;
    after(seconds: number, fn: () => void): { stop(): void };
    every(seconds: number, fn: () => void): { stop(): void };
  }

  export const input: {
    /** Is any of these keys down? Names: 'a', '1', 'space', 'shift', 'left', 'mouse', 'mouse-right', 'pad-a' */
    held(...keys: string[]): boolean;
    /** Went down this frame. */
    pressed(...keys: string[]): boolean;
    released(...keys: string[]): boolean;
    /** Left/right from -1 to 1 (A/D, arrows, gamepad). */
    readonly x: number;
    /** Back/forward from -1 to 1 (S/W, arrows, gamepad). */
    readonly y: number;
    readonly mouse: { x: number; y: number; dx: number; dy: number; wheel: number; locked: boolean };
    readonly pad: { x: number; y: number; lookX: number; lookY: number };
    /** Hide and capture the mouse once the player clicks. */
    lockMouse(): void;
    unlockMouse(): void;
  };

  export const scene: {
    readonly name: string;
    readonly objects: GameObject[];
    readonly camera: GameObject | null;
    find(name: string): GameObject | null;
    findAll(tag: string): GameObject[];
    /** Create a copy of a prefab: scene.spawn('Coin', 0, 1, 0) */
    spawn(prefab: string, x: number, y: number, z: number): GameObject;
    spawn(prefab: string, at?: GameObject | Point): GameObject;
    load(sceneName: string): void;
    restart(): void;
    useCamera(object: GameObject): void;
    raycast(from: GameObject | Point, direction: Point, distance?: number, ignore?: GameObject): { object: GameObject; distance: number; point: Vec3; normal: Vec3 } | null;
    underMouse(): { object: GameObject; point: Vec3 } | null;
    readonly three: any;
  };

  export const ui: {
    text(id: string, text: string | number, options?: { at?: Spot; size?: number; color?: string }): void;
    button(id: string, label: string, onClick: () => void, options?: { at?: Spot; size?: number }): void;
    /** A bar from 0 to 1. */
    bar(id: string, value: number, options?: { at?: Spot; color?: string; width?: number }): void;
    remove(id: string): void;
    clear(): void;
  };
  type Spot = 'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right';

  export const audio: {
    play(file: string, options?: { volume?: number; loop?: boolean; pitch?: number }): { stop(): void; volume: number };
    /** A generated sound that needs no file. */
    beep(options?: { from?: number; to?: number; time?: number; volume?: number; wave?: 'square' | 'sine' | 'triangle' | 'sawtooth' }): void;
    stopAll(): void;
  };

  /** now: seconds since the scene began. scale: 0.5 is slow motion, 0 is frozen. */
  export const time: { readonly now: number; readonly delta: number; scale: number };
  /** Remembers things between plays, like a high score. */
  export const save: { get(key: string, fallback?: any): any; set(key: string, value: any): void; remove(key: string): void };
  export function random(min?: number, max?: number): number;
  export function pick<T>(list: T[]): T;
  export function clamp(n: number, min: number, max: number): number;
  export function lerp(a: number, b: number, t: number): number;
  export function vec(x: number, y: number, z: number): Vec3;
}
declare module 'three';
