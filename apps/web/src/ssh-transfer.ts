export const SHELL_INPUT_LIMIT = 8192;
export const SFTP_DOWNLOAD_LIMIT = 32 * 1024 * 1024;
type Operation = (body: any) => Promise<any>;
export async function sendShellInput(text: string, send: (chunk: string) => Promise<any>) {
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + SHELL_INPUT_LIMIT, text.length);
    // Keep surrogate pairs together so JSON and SSH preserve Unicode input.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    await send(text.slice(start, end));
    start = end;
  }
}
export async function copyTerminalSelection(text: string) {
  if (!navigator.clipboard?.writeText)
    throw Error('Copy is unavailable in this browser or connection. Use HTTPS or select and copy the text manually.');
  await navigator.clipboard.writeText(text);
}
export async function exitTerminalFullscreen(element: HTMLElement | null) {
  if (!element) return;
  element.classList.remove('terminal-expanded');
  if (element.ownerDocument.fullscreenElement === element) await element.ownerDocument.exitFullscreen();
}
export async function fullscreenTerminal(element: HTMLElement | null) {
  if (!element) return false;
  if (element.ownerDocument.fullscreenElement === element || element.classList.contains('terminal-expanded')) {
    await exitTerminalFullscreen(element);
    return false;
  }
  // Mobile browsers and embedded pages may reject the Fullscreen API.
  if (element.requestFullscreen)
    try {
      await element.requestFullscreen();
      return true;
    } catch {
      /* Expand within the browser viewport instead. */
    }
  element.classList.add('terminal-expanded');
  return true;
}
export async function collectSFTPDownload(
  operation: Operation,
  path: string,
  progress?: (path: string, bytes: number, total: number) => void,
) {
  const stat = await operation({ action: 'stat', path });
  if (!stat.file || stat.link) throw Error('Only regular files can be downloaded.');
  if (!Number.isSafeInteger(stat.size) || stat.size < 0 || stat.size > SFTP_DOWNLOAD_LIMIT)
    throw Error('Browser downloads are limited to 32 MiB. Use an SFTP client for larger files.');
  const chunks: Uint8Array[] = [];
  let offset = 0;
  for (;;) {
    const r = await operation({ action: 'read', path, offset });
    const bytes = Uint8Array.from(atob(r.data), c => c.charCodeAt(0));
    if (bytes.length > SFTP_DOWNLOAD_LIMIT - offset)
      throw Error('The file exceeded the 32 MiB browser download limit. Use an SFTP client.');
    chunks.push(bytes);
    offset += bytes.length;
    progress?.(path, offset, stat.size);
    if (r.done) break;
    if (!bytes.length) throw Error('The download made no progress. Retry the download.');
  }
  return new Blob(chunks as BlobPart[]);
}
export async function uploadSFTPFiles(
  files: File[],
  directory: string,
  replace: boolean,
  operation: Operation,
  progress?: (path: string, bytes: number, total: number) => void,
) {
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    try {
      let offset = 0;
      const transfer = crypto.randomUUID(),
        path = (directory === '/' ? '' : directory) + '/' + file.name;
      progress?.(path, 0, file.size);
      do {
        const bytes = new Uint8Array(await file.slice(offset, offset + 262144).arrayBuffer());
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        await operation({ action: 'write', path, transfer, size: file.size, offset, data: btoa(binary), replace });
        offset += bytes.length;
        progress?.(path, offset, file.size);
      } while (offset < file.size);
    } catch (error) {
      throw Object.assign(new Error(error instanceof Error ? error.message : 'Upload failed'), {
        remainingFiles: files.slice(i),
      });
    }
  }
}

type NativeFileWindow = Window & {
  __iclustersNativeFileShare?: number;
  ReactNativeWebView?: { postMessage: (value: string) => void };
};
export async function saveSFTPDownload(blob: Blob, name: string) {
  const host = window as NativeFileWindow;
  if (host.__iclustersNativeFileShare === 1 && host.ReactNativeWebView) {
    if (blob.size > 2 * 1024 * 1024)
      throw Error('Mobile file sharing is limited to 2 MiB. Open the dashboard in a trusted browser for larger files.');
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(Error('Download failed'));
      reader.readAsDataURL(blob);
    });
    const id = crypto.randomUUID();
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        window.clearTimeout(timer);
        window.removeEventListener('iclusters-mobile-file-result', result);
      };
      const result = (event: Event) => {
        const detail = (event as CustomEvent).detail;
        if (detail?.id !== id) return;
        finish();
        detail.ok === true ? resolve() : reject(Error('File sharing was not confirmed.'));
      };
      const timer = window.setTimeout(() => {
        finish();
        reject(Error('File sharing was not confirmed.'));
      }, 120000);
      window.addEventListener('iclusters-mobile-file-result', result);
      try {
        host.ReactNativeWebView!.postMessage(
          JSON.stringify({ type: 'iclusters.mobile.file', version: 1, id, name, size: blob.size, data }),
        );
      } catch (error) {
        finish();
        reject(error);
      }
    });
    return;
  }
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
