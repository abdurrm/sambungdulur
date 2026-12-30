/// <reference types="vite/client" />

interface Window {
  /** Files and links the operating system opened with the installed app (Chromium only, not in TypeScript's DOM types). */
  launchQueue?: { setConsumer(consumer: (launch: { files?: readonly FileSystemFileHandle[]; targetURL?: string }) => void): void };
}
