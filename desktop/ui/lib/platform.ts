// Everything that touches the computer goes through here: reading the game clients' files (read-only), paths, the
// clipboard, opening links, the overlay window. All of it is Tauri (src-tauri/), allowed by capabilities/default.json.
import { open as openFile, readDir, readFile, stat, SeekMode } from '@tauri-apps/plugin-fs';
import { homeDir, join, localDataDir } from '@tauri-apps/api/path';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { openUrl } from '@tauri-apps/plugin-opener';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { Window } from '@tauri-apps/api/window';
import { emit, listen, type UnlistenFn } from '@tauri-apps/api/event';

export const isMac = /Mac/i.test(navigator.userAgent);
export const isWindows = /Windows/i.test(navigator.userAgent);

export type FileInfo = { path: string; size: number; mtime: number };

export async function info(path: string): Promise<FileInfo | null> {
  try { const s = await stat(path); return s.isFile ? { path, size: s.size, mtime: s.mtime ? s.mtime.getTime() : 0 } : null; }
  catch { return null; }
}
export async function isDir(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory; } catch { return false; }
}
export const readBytes = (path: string) => readFile(path);

/** Bytes [from, to) of a file that may still be growing. */
export async function readRange(path: string, from: number, to: number): Promise<Uint8Array> {
  const f = await openFile(path, { read: true });
  try {
    await f.seek(from, SeekMode.Start);
    const out = new Uint8Array(Math.max(0, to - from));
    let got = 0;
    while (got < out.length) {
      const n = await f.read(out.subarray(got));
      if (!n) break;
      got += n;
    }
    return out.subarray(0, got);
  } finally { await f.close(); }
}

/** Files under `dir` whose names pass `want`, at most `depth` folders down. Folders that can't be read are skipped. */
// Paths are built by hand in the walk (a join() per entry is a round trip to the app each time).
const SEP = /Windows/i.test(navigator.userAgent) ? '\\' : '/';
const child = (d: string, name: string) => (d.endsWith(SEP) ? d + name : d + SEP + name);
export async function findFiles(dir: string, want: (name: string) => boolean, depth = 8, limit = 20000): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, left: number) => {
    if (out.length >= limit) return;
    let entries;
    try { entries = await readDir(d); } catch { return; }
    for (const e of entries) {
      const p = child(d, e.name);
      if (e.isFile && want(e.name)) out.push(p);
      else if (e.isDirectory && left > 0) await walk(p, left - 1);
    }
  };
  await walk(dir, depth);
  return out;
}
export async function listDir(dir: string): Promise<string[]> {
  try { return (await readDir(dir)).filter(e => e.isFile).map(e => child(dir, e.name)); } catch { return []; }
}

/**
 * MTGO's mtgo.log lives in its program folder, not its data folder: Apps\2.0\<x>\<y>\mtgo..tion_<…>\Logs\mtgo.log,
 * beside Apps\2.0\Data\… where the game logs are. Given any folder inside Apps\2.0, finds those (every installed
 * version; the caller takes the newest).
 */
export async function mtgoClientLogs(inside: string): Promise<string[]> {
  const m = inside.match(/^(.*?[\\/]Apps[\\/]2\.0)(?:[\\/]|$)/i);
  if (!m) return [];
  const apps = m[1], out: string[] = [];
  const dirs = async (d: string) => { try { return (await readDir(d)).filter(e => e.isDirectory).map(e => e.name); } catch { return []; } };
  for (const a of await dirs(apps)) {
    if (/^(data|manifests)$/i.test(a)) continue;
    for (const b of await dirs(child(apps, a)))
      for (const c of await dirs(child(child(apps, a), b)))
        if (/^mtgo/i.test(c)) {
          const log = child(child(child(child(apps, a), b), c), 'Logs');
          for (const n of await listDir(log)) if (/[\\/]mtgo\.log$/i.test(n)) out.push(n);
        }
  }
  return out;
}
/** Where MTGO keeps its data (game logs and mtgo.log): the ClickOnce folder on Windows, CrossOver bottles on a Mac. */
export async function mtgoRoots(): Promise<string[]> {
  const home = await homeDir();
  if (isWindows) return [await join(await localDataDir(), 'Apps', '2.0', 'Data')];
  const bottles = await join(home, 'Library', 'Application Support', 'CrossOver', 'Bottles');
  const out: string[] = [];
  try {
    for (const b of await readDir(bottles)) if (b.isDirectory) {
      const users = await join(bottles, b.name, 'drive_c', 'users');
      try { for (const u of await readDir(users)) if (u.isDirectory) out.push(await join(users, u.name, 'AppData', 'Local', 'Apps', '2.0', 'Data')); } catch { /* not a Windows bottle */ }
    }
  } catch { /* no CrossOver */ }
  return out;
}
export async function arenaLogDir(): Promise<string> {
  const home = await homeDir();
  return isWindows ? join(home, 'AppData', 'LocalLow', 'Wizards Of The Coast', 'MTGA') : join(home, 'Library', 'Logs', 'Wizards Of The Coast', 'MTGA');
}
export const joinPath = (...parts: string[]) => join(...parts);
export const baseName = (p: string) => p.split(/[\\/]/).pop() || p;
export const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '');

export async function pickFolder(title: string): Promise<string | null> {
  // recursive: the folder's subfolders become readable too (MTGO keeps its logs several levels down).
  const r = await openDialog({ directory: true, multiple: false, recursive: true, title });
  return typeof r === 'string' ? r : null;
}
export async function copy(text: string): Promise<boolean> {
  try { await writeText(text); return true; } catch { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }
}
export const openLink = (url: string) => openUrl(url);

/* the overlay window (defined in tauri.conf.json, hidden until asked for) */
export async function showOverlay(on: boolean) {
  const w = await Window.getByLabel('overlay');
  if (!w) return;
  if (on) { await w.show(); await w.setAlwaysOnTop(true); } else await w.hide();
}
export const sendToOverlay = (payload: unknown) => emit('overlay-view', payload);
export const onOverlayView = <T>(f: (v: T) => void): Promise<UnlistenFn> => listen<T>('overlay-view', e => f(e.payload));
export const askForOverlayView = () => emit('overlay-ready', null);
export const onOverlayReady = (f: () => void): Promise<UnlistenFn> => listen('overlay-ready', () => f());
export async function hideSelf() { await Window.getCurrent().hide(); }

/* the stream overlay window (for OBS and the like) */
export async function showStream(on: boolean) {
  const w = await Window.getByLabel('stream');
  if (!w) return;
  if (on) { await w.show(); await w.setFocus(); } else await w.hide();
}
export const sendStream = (payload: unknown) => emit('stream-view', payload);
export const onStreamView = <T>(f: (v: T) => void): Promise<UnlistenFn> => listen<T>('stream-view', e => f(e.payload));
export const askForStreamView = () => emit('stream-ready', null);
export const onStreamReady = (f: () => void): Promise<UnlistenFn> => listen('stream-ready', () => f());
export const startDrag = () => Window.getCurrent().startDragging();
