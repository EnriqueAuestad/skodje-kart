// Kamera som følger bak bilen. Ett per spiller (delt skjerm kommer i fase 3).
import * as THREE from 'three';

const approach = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

export class ChaseCamera {
  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(68, aspect, 0.1, 3000);
    this.yaw = null;
    this.look = new THREE.Vector3();
  }

  update(dt, kart, T, track) {
    const K = T.kamera;
    if (this.yaw === null) { this.yaw = kart.heading; dt = 10; } // første bilde: hopp rett på plass
    // kameraets retning henger litt etter bilen, så man ser drift og sving
    let diff = kart.heading - this.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    this.yaw += diff * (1 - Math.exp(-K.stivhet * 0.6 * dt));

    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const cam = this.camera;
    const target = new THREE.Vector3(kart.pos.x - fx * K.avstand, kart.pos.y + K.hoyde, kart.pos.z - fz * K.avstand);
    // paraglider: kameraet glir ut og opp på nordsiden, så man ser Skodje nordfra (mot sør)
    this.air = approach(this.air || 0, kart.gliding ? 1 : 0, kart.gliding ? 0.9 : 2.5, dt);
    if (this.air > 0.001) target.lerp(new THREE.Vector3(kart.pos.x + fx * 6, kart.pos.y + 26, kart.pos.z - 44), this.air);
    cam.position.x = approach(cam.position.x, target.x, K.stivhet, dt);
    cam.position.y = approach(cam.position.y, target.y, K.stivhet, dt);
    cam.position.z = approach(cam.position.z, target.z, K.stivhet, dt);
    // aldri under bakken (f.eks. i bakker)
    if (track) cam.position.y = Math.max(cam.position.y, track.heightAt(cam.position.x, cam.position.z) + 1.2);

    this.look.set(kart.pos.x + fx * K.se_fremover, kart.pos.y + 1.1, kart.pos.z + fz * K.se_fremover);
    if (this.air > 0.001) this.look.lerp(new THREE.Vector3(kart.pos.x, kart.pos.y - 8, kart.pos.z + 30), this.air);
    cam.lookAt(this.look);

    const speedRatio = Math.max(0, kart.speed) / T.fart.toppfart;
    const fov = K.synsvinkel + K.fart_zoom * Math.min(1.4, speedRatio) + (kart.boostTime > 0 ? 4 : 0);
    cam.fov = approach(cam.fov, fov, 4, dt);
    cam.updateProjectionMatrix();
  }

  snap() { this.yaw = null; }
}
