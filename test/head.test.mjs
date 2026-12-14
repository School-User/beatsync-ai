import assert from 'node:assert/strict';
import { quaternion, facing, Fusion } from '../head.js';
import { speaker } from '../spatial.js';
import { faceLook } from '../face.js';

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
assert.ok(Math.abs(good.fusion.look(good.t).right - 0.4 * Math.sin(good.t / 500)) < 0.03);
assert.equal(good.fusion.look(good.t).by, 'headphones');
assert.equal(run(-1, 10).reversed, true, 'Backwards headphones are noticed');

const solo = new Fusion();
solo.fromFace({ right: 0.5, up: 0.1 }, 0);
near(solo.look(10).right, 0.5);                     // the webcam works without headphones
assert.equal(solo.look(10).by, 'webcam');
solo.recenter();
near(solo.look(10).right, 0);
assert.equal(solo.look(2000), null);                // old readings are not used
console.log('Head tracking math PASS');
