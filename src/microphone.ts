type Devices = Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'>;

const clearVoice: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const nameOf = (cause: unknown) => (cause as { name?: string } | null)?.name ?? '';
/** Asking again cannot help when the answer was no, or when the browser forbids the microphone here. */
const isFinal = (cause: unknown) => ['NotAllowedError', 'SecurityError'].includes(nameOf(cause));

/**
 * Opens a working microphone. The default one often fails to start: a Bluetooth headset may be asleep or
 * busy, or a driver may refuse voice processing. So try it plainly, then try every other microphone.
 */
export async function openMicrophone(devices: Devices, wanted = () => true, pause = 400): Promise<MediaStream> {
  let failure: unknown;
  const attempt = async (audio: MediaTrackConstraints | true) => {
    try { return await devices.getUserMedia({ audio, video: false }); }
    catch (cause) { if (isFinal(cause) || !wanted()) throw cause; failure = cause; return null; }
  };
  const first = await attempt(clearVoice);
  if (first) return first;
  await new Promise(done => setTimeout(done, pause));
  if (!wanted()) throw failure;
  const plain = await attempt(true);
  if (plain) return plain;
  const all = await devices.enumerateDevices().catch(() => []);
  for (const { kind, deviceId } of all) {
    // "default" and "communications" only point at a microphone that is also listed by itself.
    if (kind !== 'audioinput' || !deviceId || deviceId === 'default' || deviceId === 'communications') continue;
    if (!wanted()) break;
    const other = await attempt({ deviceId: { exact: deviceId } });
    if (other) return other;
  }
  throw failure;
}

export function microphoneError(cause: unknown): string {
  switch (nameOf(cause)) {
    case 'NotAllowedError': case 'SecurityError':
      return 'Microphone permission was not granted. You can enable it in your browser settings.';
    case 'NotFoundError': return 'No microphone was found on this device.';
    case 'NotReadableError': case 'AbortError':
      return 'The microphone is busy or asleep. Close other apps that use it, or disconnect your Bluetooth headset, then try again.';
    default: return 'The microphone could not start. Refresh the page, then try again.';
  }
}
