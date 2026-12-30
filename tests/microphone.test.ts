import assert from 'node:assert/strict';
import test from 'node:test';
import { microphoneError, openMicrophone } from '../src/microphone.js';
import { voiceErrorFor } from '../src/newyear/words.js';

const problem = (name: string) => Object.assign(new Error(name), { name });
const listed = ['default', 'headset', 'laptop'].map(deviceId => ({ kind: 'audioinput', deviceId }) as MediaDeviceInfo);
const fake = (answer: (audio: any) => string | null) => {
  const asked: any[] = [];
  return { asked, enumerateDevices: async () => listed, getUserMedia: async ({ audio }: any) => {
    asked.push(audio);
    const name = answer(audio);
    if (name) throw problem(name);
    return { audio } as unknown as MediaStream;
  } };
};

test('a working microphone opens on the first try', async () => {
  const devices = fake(() => null);
  await openMicrophone(devices, undefined, 0);
  assert.equal(devices.asked.length, 1);
});
test('a microphone that refuses voice processing opens plainly', async () => {
  const devices = fake(audio => audio === true ? null : 'NotReadableError');
  await openMicrophone(devices, undefined, 0);
  assert.equal(devices.asked.length, 2);
});
test('another microphone is used when the default one will not start', async () => {
  const devices = fake(audio => audio?.deviceId?.exact === 'laptop' ? null : 'NotReadableError');
  await openMicrophone(devices, undefined, 0);
  assert.deepEqual(devices.asked.slice(2).map(a => a.deviceId.exact), ['headset', 'laptop']);
});
test('a refused permission is respected and never asked again', async () => {
  const devices = fake(() => 'NotAllowedError');
  await assert.rejects(openMicrophone(devices, undefined, 0), { name: 'NotAllowedError' });
  assert.equal(devices.asked.length, 1);
});
test('nothing more is opened after voice is switched off', async () => {
  let wanted = true;
  const devices = fake(() => { wanted = false; return 'NotReadableError'; });
  await assert.rejects(openMicrophone(devices, () => wanted, 0));
  assert.equal(devices.asked.length, 1);
});
test('each problem is named for Aswin and stays gentle for Kunjii', () => {
  const busy = microphoneError(problem('NotReadableError'));
  assert.match(busy, /busy or asleep/);
  assert.equal(voiceErrorFor('Aswin', busy), busy);
  assert.match(voiceErrorFor('Kunjii', busy), /little nap/);
});
