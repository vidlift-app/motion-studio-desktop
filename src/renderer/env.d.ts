/// <reference types="vite/client" />
import type { MotionStudioApi } from "../shared/types";

declare global {
  interface Window {
    mspx: MotionStudioApi;
  }
}
