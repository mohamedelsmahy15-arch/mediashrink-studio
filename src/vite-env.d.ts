/// <reference types="vite/client" />
import type { MediaShrinkBridge } from '../shared/contracts';

declare global {
  interface Window {
    mediashrinkAPI?: MediaShrinkBridge;
  }
}
