import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Role } from '../shared/types';
import { readJson } from './api';
import { audioManager } from './audio';
import { microphoneError, openMicrophone } from './microphone';

type VoiceState = 'off' | 'connecting' | 'on' | 'error';
const publicIce: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
type Signal = { type?: 'voice-ready' | 'voice-off'; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };

/** Voice is independently opt-in on both devices; incoming offers never open the microphone. */
export function useVoice(socket: Socket | null, role: Role | null, partnerOnline: boolean): {
  state: VoiceState; error: string | null; invited: boolean; toggle: () => Promise<void>;
} {
  const [state, setState] = useState<VoiceState>('off');
  const [error, setError] = useState<string | null>(null);
  const [invited, setInvited] = useState(false);
  const localStream = useRef<MediaStream | null>(null);
  const peer = useRef<RTCPeerConnection | null>(null);
  const remoteAudio = useRef<HTMLAudioElement | null>(null);
  const optedIn = useRef(false);
  const partnerReady = useRef(false);
  const makingOffer = useRef(false);
  const ignoreOffer = useRef(false);
  const settingAnswer = useRef(false);
  const candidateQueue = useRef<RTCIceCandidateInit[]>([]);
  const requestVersion = useRef(0);
  const connectionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disconnectedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rejoinTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const meterTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const meterContext = useRef<AudioContext | null>(null);
  const meters = useRef<AnalyserNode[]>([]);
  const lastSpeech = useRef(0);
  const mounted = useRef(true);

  const clean = useCallback((notifyPartner = true) => {
    requestVersion.current++;
    if (notifyPartner && optedIn.current) socket?.emit('signal', { type: 'voice-off' });
    optedIn.current = false;
    partnerReady.current = false;
    setInvited(false);
    if (connectionTimer.current) clearTimeout(connectionTimer.current);
    if (disconnectedTimer.current) clearTimeout(disconnectedTimer.current);
    if (meterTimer.current) clearInterval(meterTimer.current);
    if (rejoinTimer.current) clearTimeout(rejoinTimer.current);
    rejoinTimer.current = null;
    connectionTimer.current = null; disconnectedTimer.current = null; meterTimer.current = null;
    if (peer.current) {
      peer.current.onicecandidate = null; peer.current.ontrack = null;
      peer.current.onconnectionstatechange = null; peer.current.close(); peer.current = null;
    }
    localStream.current?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    localStream.current = null;
    if (remoteAudio.current) { remoteAudio.current.pause(); remoteAudio.current.srcObject = null; remoteAudio.current = null; }
    void meterContext.current?.close().catch(() => {});
    meterContext.current = null; meters.current = []; candidateQueue.current = [];
    makingOffer.current = false; ignoreOffer.current = false; settingAnswer.current = false;
    audioManager.setVoiceActive(false);
  }, [socket]);

  const fail = useCallback((message: string) => {
    clean();
    if (mounted.current) { setError(message); setState('error'); }
  }, [clean]);

  /** The clock starts only once both people are ready, so nobody is cut off while waiting for the other. */
  const watchConnection = useCallback(() => {
    const pc = peer.current;
    if (!pc || !partnerReady.current || connectionTimer.current || pc.connectionState === 'connected') return;
    connectionTimer.current = setTimeout(() => {
      if (peer.current === pc && pc.connectionState !== 'connected') fail('Voice could not connect on this network. A TURN relay may be needed; text chat remains available.');
    }, 45000);
  }, [fail]);

  const addMeter = useCallback((stream: MediaStream) => {
    const ctx = meterContext.current;
    if (!ctx) return;
    // The meter only softens the music while someone speaks. Voice works without it.
    try {
      const analyser = ctx.createAnalyser(); analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      meters.current.push(analyser);
    } catch { return; }
    if (!meterTimer.current) {
      const samples = new Uint8Array(512);
      meterTimer.current = setInterval(() => {
        let speaking = false;
        for (const meter of meters.current) {
          meter.getByteTimeDomainData(samples);
          let power = 0;
          for (const sample of samples) power += ((sample - 128) / 128) ** 2;
          if (Math.sqrt(power / samples.length) > .025) speaking = true;
        }
        if (speaking) lastSpeech.current = performance.now();
        audioManager.setVoiceActive(performance.now() - lastSpeech.current < 900);
      }, 160);
    }
  }, []);

  const offer = useCallback(async () => {
    const pc = peer.current;
    if (!pc || !optedIn.current || !partnerReady.current || role !== 'Aswin' || makingOffer.current || pc.signalingState !== 'stable') return;
    makingOffer.current = true;
    try {
      await pc.setLocalDescription(await pc.createOffer());
      if (peer.current === pc) socket?.emit('signal', { description: pc.localDescription?.toJSON() });
    } catch {
      if (peer.current === pc) fail('Voice could not connect. Switch the microphone off and try again.');
    } finally { makingOffer.current = false; }
  }, [socket, role, fail]);

  useEffect(() => {
    if (!socket || !role) return;
    const receive = async (message: Signal) => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'voice-off') {
        const wasOn = optedIn.current;
        setInvited(false);
        clean(false);
        if (wasOn && mounted.current) { setState('off'); setError(null); }
        return;
      }
      if (message.type === 'voice-ready') {
        const wasReady = partnerReady.current;
        partnerReady.current = true;
        setInvited(true);
        if (optedIn.current && peer.current) {
          if (!wasReady) socket.emit('signal', { type: 'voice-ready' });
          watchConnection();
          await offer();
        }
        return;
      }
      const pc = peer.current;
      if (!pc || !optedIn.current) return;
      try {
        if (message.description) {
          const description = message.description;
          const readyForOffer = !makingOffer.current && (pc.signalingState === 'stable' || settingAnswer.current);
          const collision = description.type === 'offer' && !readyForOffer;
          ignoreOffer.current = role === 'Aswin' && collision;
          if (ignoreOffer.current) return;
          settingAnswer.current = description.type === 'answer';
          if (collision && pc.signalingState !== 'stable') await pc.setLocalDescription({ type: 'rollback' });
          await pc.setRemoteDescription(description);
          settingAnswer.current = false;
          for (const candidate of candidateQueue.current.splice(0)) await pc.addIceCandidate(candidate);
          if (description.type === 'offer') {
            await pc.setLocalDescription(await pc.createAnswer());
            if (peer.current === pc) socket.emit('signal', { description: pc.localDescription?.toJSON() });
          }
        } else if (message.candidate && !ignoreOffer.current) {
          if (pc.remoteDescription) await pc.addIceCandidate(message.candidate);
          else candidateQueue.current.push(message.candidate);
        }
      } catch {
        if (peer.current === pc && !ignoreOffer.current) fail('The voice connection was interrupted. You can reconnect with the microphone button.');
      }
    };
    const hangUp = () => { const wasOn = optedIn.current; clean(false); if (wasOn && mounted.current) { setState('off'); setError(null); } };
    // Hosts such as Vercel renew the server connection every few minutes. Voices travel directly between
    // the two devices, so a call carries on through a short reconnect and an invitation keeps waiting.
    const disconnected = (reason: string) => {
      const settled = !optedIn.current || peer.current && (peer.current.connectionState === 'connected' || !partnerReady.current);
      if (reason.startsWith('io ') || !settled) { hangUp(); return; }
      if (rejoinTimer.current) clearTimeout(rejoinTimer.current);
      rejoinTimer.current = setTimeout(hangUp, 15000);
    };
    // The server sends the chat history once a player is back in the garden and can be heard again.
    const rejoined = () => {
      if (rejoinTimer.current) clearTimeout(rejoinTimer.current);
      rejoinTimer.current = null;
      if (optedIn.current && peer.current && peer.current.connectionState !== 'connected') socket.emit('signal', { type: 'voice-ready' });
    };
    socket.on('signal', receive); socket.on('disconnect', disconnected); socket.on('history', rejoined);
    return () => { socket.off('signal', receive); socket.off('disconnect', disconnected); socket.off('history', rejoined); clean(); };
  }, [socket, role, clean, fail, offer, watchConnection]);

  useEffect(() => {
    if (partnerOnline) return;
    setInvited(false);
    if (optedIn.current) { clean(); setState('off'); setError(null); }
  }, [partnerOnline, clean]);

  useEffect(() => {
    mounted.current = true;
    const pageHide = () => { clean(); if (mounted.current) setState('off'); };
    window.addEventListener('pagehide', pageHide);
    return () => { mounted.current = false; window.removeEventListener('pagehide', pageHide); clean(); };
  }, [clean]);

  const toggle = useCallback(async () => {
    if (optedIn.current) { clean(); setState('off'); setError(null); return; }
    if (!socket?.connected || !role || !partnerOnline) { setState('error'); setError('Your partner needs to be here before you turn on voice.'); return; }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      setState('error'); setError('Voice needs HTTPS and a browser with microphone support. Text chat is still available.'); return;
    }
    optedIn.current = true;
    const version = ++requestVersion.current;
    setState('connecting'); setError(null);
    // Unlock playback during the explicit click, before the microphone permission prompt.
    try {
      meterContext.current = new AudioContext();
      void meterContext.current.resume().catch(() => {});
    } catch { meterContext.current = null; }
    let stream: MediaStream;
    try {
      stream = await openMicrophone(navigator.mediaDevices, () => version === requestVersion.current && mounted.current);
    } catch (cause) {
      if (version !== requestVersion.current || !mounted.current) return;
      console.warn('Microphone:', cause);
      fail(microphoneError(cause));
      return;
    }
    try {
      if (version !== requestVersion.current || !mounted.current || !optedIn.current) { stream.getTracks().forEach(track => track.stop()); return; }
      localStream.current = stream;
      stream.getTracks().forEach(track => { track.onended = () => fail('Microphone access ended. Enable voice again when you are ready.'); });
      addMeter(stream);
      // Without the relay settings, a direct connection is still worth trying.
      const iceServers = await fetch('/api/ice', { signal: AbortSignal.timeout(8000) })
        .then(async response => response.ok ? (await readJson<{ iceServers?: RTCIceServer[] }>(response))?.iceServers : null)
        .catch(() => null) ?? publicIce;
      if (version !== requestVersion.current || !mounted.current || !optedIn.current) return;
      const pc = new RTCPeerConnection({ iceServers });
      peer.current = pc;
      stream.getTracks().forEach(track => pc.addTrack(track, stream));
      const player = new Audio(); player.autoplay = true; player.setAttribute('playsinline', 'true');
      remoteAudio.current = player;
      pc.onicecandidate = event => { if (event.candidate) socket.emit('signal', { candidate: event.candidate.toJSON() }); };
      pc.ontrack = event => {
        if (peer.current !== pc) return;
        const incoming = event.streams[0] || new MediaStream([event.track]);
        player.srcObject = incoming; addMeter(incoming);
        void player.play().catch(() => fail('Your browser paused voice playback. Tap the microphone button to reconnect.'));
      };
      pc.onconnectionstatechange = () => {
        if (peer.current !== pc) return;
        if (pc.connectionState === 'connected') {
          if (connectionTimer.current) clearTimeout(connectionTimer.current);
          if (disconnectedTimer.current) clearTimeout(disconnectedTimer.current);
          setState('on'); setError(null);
        } else if (pc.connectionState === 'failed') {
          fail('Voice cannot cross this network. A TURN relay may be needed; text chat remains available.');
        } else if (pc.connectionState === 'disconnected') {
          setState('connecting');
          if (disconnectedTimer.current) clearTimeout(disconnectedTimer.current);
          disconnectedTimer.current = setTimeout(() => fail('Voice disconnected. Tap the microphone to try again.'), 12000);
        }
      };
      socket.emit('signal', { type: 'voice-ready' });
      watchConnection();
      await offer();
    } catch (cause) {
      if (version !== requestVersion.current || !mounted.current) return;
      console.warn('Voice:', cause);
      fail('Voice could not connect. Your microphone is fine; please try again.');
    }
  }, [socket, role, partnerOnline, clean, fail, addMeter, offer, watchConnection]);

  return { state, error, invited, toggle };
}
