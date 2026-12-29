/** The year being welcomed. The countdown, sign, cake and fireworks all follow it. */
export const NEW_YEAR = 2027;
/** One wish and one candle for each. */
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** File names refer to media in the server's private photos directory. */
export interface NewYearFrame {
  caption: string;
  text: string;
  photo: string;
}

export interface NewYearContent {
  music: string;
  reasons: string[];
  gallery: NewYearFrame[];
  gifts: {
    lockFinal: boolean;
    memories: NewYearFrame[];
    message: string;
    recording: string;
    secret: string;
  };
  eggs: { title: string; text: string }[];
  /** Optional personal lines for the little gift boxes, in box order. */
  treats?: string[];
}

export interface NewYearLetter {
  salutation: string;
  paragraphs: string[];
  signature: string;
  ready: boolean;
}
