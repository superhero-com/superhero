/** Runs one NIP-49 task off the main thread; scrypt would freeze the page for about a second. */
import { runNip49, type Nip49Task } from './nip49-task';

globalThis.addEventListener('message', (event: MessageEvent<Nip49Task>) => {
  globalThis.postMessage(runNip49(event.data));
});
