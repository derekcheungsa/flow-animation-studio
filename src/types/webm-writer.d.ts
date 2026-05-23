declare module "webm-writer" {
  export interface WebMWriterOptions {
    quality?: number;
    frameRate?: number;
    frameDuration?: number;
    transparent?: boolean;
    alphaQuality?: number;
  }

  export default class WebMWriter {
    constructor(options: WebMWriterOptions);
    addFrame(frame: HTMLCanvasElement): void;
    complete(): Promise<Blob>;
  }
}