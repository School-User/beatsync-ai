import assert from 'node:assert/strict';
import { quaternion, facing, Front, Fusion, Place } from '../head.js';
import { hear, speaker } from '../spatial.js';
import { faceLook, headWidth } from '../face.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const still = quaternion([0, 0, 0]);
// z is up, so a negative turn around it faces right. x points right, so a positive turn looks up.
near(facing(quaternion([0, 0, -0.5]), still).right, 0.5);
near(facing(quaternion([0.4, 0, 0]), still).up, 0.4);
near(facing(quaternion([0, 0.6, 0]), still).right, 0);      // tilting sideways is not turning
// Recenter: the same turn counts from any starting direction.
const from = facing(quaternion([0, 0, -2.5]), quaternion([0, 0, -2]));
near(from.right, 0.5);
near(from.up, 0);
// Facing front, the left speaker is front left. Facing it puts it straight ahead.
const left = speaker(-Math.PI / 6, 0), ahead = speaker(-Math.PI / 6, -Math.PI / 6);
assert.ok(left[0] < 0 && left[2] < 0);
near(ahead[0], 0);
near(ahead[2], -1);

// Webcam: a nose pointing to the picture's left is the person looking right.
const pointing = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, x, y, z, 0, 0, 0, -40, 1];
near(faceLook(pointing(-Math.sin(0.3), 0, Math.cos(0.3))).right, 0.3);
near(faceLook(pointing(0, Math.sin(0.2), Math.cos(0.2))).up, 0.2);

// Both sensors: headphones lead, and the webcam removes their wrong starting direction and drift.
const run = (sign, seconds, fusion = new Fusion()) => {
  let reversed = false;
  for (let t = 0; t < seconds * 1000; t += 15) {
    const real = 0.4 * Math.sin(t / 500);
    fusion.fromHead({ right: sign * real + 1 + t * 1e-5, up: 0 }, t);
    if (t % 60 === 0) reversed ||= fusion.fromFace({ right: real, up: 0 }, t);
  }
  return { fusion, reversed, t: seconds * 1000 };
};
const good = run(1, 10);
assert.equal(good.reversed, false);
assert.ok(Math.abs(good.fusion.look(good.t).right - 0.4 * Math.sin((good.t + 120) / 500)) < 0.04);   // predicted 120 ms ahead
assert.equal(good.fusion.look(good.t).by, 'headphones');
assert.equal(run(-1, 10).reversed, true, 'Backwards headphones are noticed');

const solo = new Fusion();
solo.fromFace({ right: 0.5, up: 0.1 }, 0);
near(solo.look(10).right, 0.5);                     // the webcam works without headphones
assert.equal(solo.look(10).by, 'webcam');
solo.recenter();
near(solo.look(10).right, 0);
assert.equal(solo.look(2000), null);                // old readings are not used

// Prediction beats using the last reading on a quick turn, and adds nothing while still.
const turning = new Fusion(), resting = new Fusion();
for (let t = 0; t <= 300; t += 15) {
  turning.fromHead({ right: 3 + t * 0.002, up: 0 }, t);      // crosses straight behind on purpose
  resting.fromHead({ right: 1, up: 0 }, t);
}
near(turning.look(300).right, 3 + 0.84 - 2 * Math.PI);
near(resting.look(300).right, 1);

// Auto-recenter: glancing away does not move the front, staying there does, without a jump.
const front = new Front();
let before = 0, jump = 0, at;
const face = (right, from, to, seen = false) => {
  for (let t = from; t < to; t += 15) {
    at = front.turn(right, t, seen);
    if (t > from) jump = Math.max(jump, Math.abs(at - before));
    before = at;
  }
  return at;
};
near(face(1, 0, 5000), 1);
near(face(0, 5000, 10000), 0);
near(face(1, 10000, 15900), 1);
near(face(1, 15900, 18000), 0);
assert.ok(jump < 0.013, 'The front glides');
near(face(1, 18000, 21000, true), 1);               // the webcam sees the screen is still to the left

// The listener moves and the speakers stay put. These match test_spotify_surround.py.
const deg = Math.PI / 180, close = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);
close(hear(0, 0, { x: 0.2, toward: 0, fit: 1 }).angle / deg, -11.310);       // moving right puts the center to the left
close(hear(0, 0, { x: 0, toward: 0.3, fit: 1 }).gain, 1.429);                // closer is louder
close(hear(-130 * deg, 0, { x: 0, toward: 0.3, fit: 1 }).gain, 0.821);       // and what is behind gets quieter
close(hear(-40 * deg, 0, { x: 0, toward: 0, fit: 1.1 }).angle / deg, -44);   // a bigger head

// Width from the eye ruler: a 15.3 cm head 60 cm away, its sides 6.2 cm behind the eyes.
const points = [], dot = (i, x, z) => { points[i] = { x: 0.5 + x / (z * 2), y: 0.5 }; };
dot(234, -7.65, 66.2); dot(454, 7.65, 66.2);
dot(469, -3.785, 60); dot(471, -2.615, 60); dot(474, 2.615, 60); dot(476, 3.785, 60);
close(headWidth(points, 640, 480, 60), 15.3);

const place = new Place();
const look = (x, toward) => ({ right: 0, up: 0, x, toward, head: 16.83 });
let now = 0;
const sit = (l, ms) => { for (const end = now + ms; now < end; now += 50) { place.fromFace(l); place.step(now); } return place.at; };
close(sit(look(5, -60), 3000).x, 0);                // where you start is home
close(place.at.fit, 1.1);
close(sit(look(15, -40), 3000).x, 0.1);
close(place.at.toward, 0.2);
close(sit(null, 12000).x, 0);                       // no face: drift back home, but keep the fit
close(place.at.fit, 1.1);
console.log('Head tracking math PASS');
