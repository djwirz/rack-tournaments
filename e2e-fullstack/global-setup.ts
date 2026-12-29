import { localEnv, resetData } from './support.ts';

// Starts every run from an empty database, and refuses anything but the local stack.
export default function globalSetup(): void {
  localEnv();
  resetData();
}
