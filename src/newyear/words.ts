import type { Role } from '../../shared/types';

// Aswin sees how things work. Kunjii only sees kind words, never instructions.
export const isGuest = (role: Role | null | undefined) => role === 'Kunjii';
export const words = (role: Role | null | undefined, instruction: string, sweet: string) => isGuest(role) ? sweet : instruction;

// The server and the garden explain what is missing. Kunjii gets a gentle line for each instead.
// The first match wins. Problems are still told honestly, only more softly.
const gentle: [RegExp, string][] = [
  [/open this gift/, 'That one is for you. It’s just a few steps away.'],
  [/been reset|New Year reset/, 'A fresh start. Happy New Year all over again!'],
  [/same picture/, 'This picture will be even better with both of you in it.'],
  [/after the cake/, 'Something lovely is saved for after the cake.'],
  [/fireworks|lakeside|the bench/, 'The best seats are by the lake, side by side.'],
  [/dessert table/, 'Your favourite is saved for sharing.'],
  [/lunch table/, 'Lunch is warm and waiting for you.'],
  [/under the lanterns/, 'The flowers are saving you a cosy spot.'],
  [/lunch|on your plate/, 'Enjoy every bite. There’s no rush at all.'],
  [/hands first/, 'Two hands, happily held.'],
  [/lying down|from the grass|in the grass|Stand up/, 'Such a comfy spot. Stay as long as you like.'],
  [/a wish/, 'This wish is all yours.'],
  [/candles|cake/, 'There’s cake whenever you’re both ready.'],
  [/closer/, 'Almost there. Good things are close by.'],
  [/slowly|inside our garden|Invalid|before moving/, 'No hurry. The whole garden is yours.'],
  [/photo is ready/, 'Your photo is ready, and it’s a lovely one. It’s waiting in the little frame.'],
  [/could not be taken/, 'That photo got shy. One more try?'],
  [/Wait a moment while|Reconnect to/, 'Finding the garden again. Everything is safe.'],
  [/need a connection/, 'Your words will be ready to send in just a moment.'],
  [/message could not be sent/, 'That message didn’t go through. It’s still here, ready to try again.'],
  [/Music is unavailable/, 'The music is resting. The garden is still all yours.'],
  [/music box/, 'A little music box is playing for you.'],
  [/Unknown|not available yet/, 'That one needs a moment. The garden will wait.'],
];
const gentleVoice: [RegExp, string][] = [
  [/permission/, 'Your microphone is feeling shy. Say yes to it in your browser, and your voice can join in.'],
  [/HTTPS/, 'Voices can’t reach the garden from this page just yet. Chat is open for you.'],
  [/No microphone/, 'No microphone is around right now. Chat is open for you.'],
  [/busy or asleep|could not start/, 'Your microphone is having a little nap. Give it a moment and try once more, or chat here.'],
  [/interrupted|disconnected|ended|paused|Switch/, 'The voices drifted apart for a moment. The little microphone will bring them back.'],
];
export const voiceErrorFor = (role: Role | null | undefined, error: string) =>
  isGuest(role) ? gentleVoice.find(([match]) => match.test(error))?.[1] ?? 'Voice couldn’t get through this time. You can always chat.' : error;
export const noticeFor = (role: Role | null | undefined, notice: string) =>
  isGuest(role) ? gentle.find(([match]) => match.test(notice))?.[1] ?? notice : notice;
