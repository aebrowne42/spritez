import { Script } from 'spritez';

// A quick puff of particles that cleans itself up.
export default class Sparkle extends Script {
  start() {
    this.object.burst(24);
    this.after(1.5, () => this.object.destroy());
  }
}
