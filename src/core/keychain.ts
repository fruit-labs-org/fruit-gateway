// Optional "unlock automatically on this computer": a random secret kept by the system keychain.
// macOS Keychain, Linux Secret Service (secret-tool), Windows DPAPI. Secrets go through stdin,
// never through command arguments, so other processes cannot see them.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './crypto.js';

const SERVICE = 'fruit-gateway';
const run = (cmd: string, args: string[], input?: string) => {
  const r = spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 20000, windowsHide: true });
  return r.status === 0 ? (r.stdout ?? '') : undefined;
};
const ps = (script: string, input: string) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Security;${script}`], input);
const account = (dir: string) => sha256(dir).slice(0, 16);

export function keychainName(): string | undefined {
  if (process.platform === 'darwin') return 'macOS Keychain';
  if (process.platform === 'win32') return 'Windows account';
  if (process.platform === 'linux' && process.env.DBUS_SESSION_BUS_ADDRESS && run('which', ['secret-tool'])) return 'system keyring';
  return undefined;
}

export function keychainSet(dir: string, secret: string): boolean {
  if (process.platform === 'darwin') return run('security', ['-i'], `add-generic-password -U -a ${account(dir)} -s ${SERVICE} -w ${secret}\n`) !== undefined && keychainGet(dir) === secret;
  if (process.platform === 'win32') {
    const out = ps('$b=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd().Trim());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,"CurrentUser"))', secret);
    if (!out) return false;
    writeFileSync(join(dir, 'device.key'), out.trim());
    return keychainGet(dir) === secret;
  }
  return run('secret-tool', ['store', '--label=Fruit Gateway', 'service', SERVICE, 'account', account(dir)], secret) !== undefined && keychainGet(dir) === secret;
}

export function keychainGet(dir: string): string | undefined {
  if (process.platform === 'darwin') return run('security', ['find-generic-password', '-a', account(dir), '-s', SERVICE, '-w'])?.trim() || undefined;
  if (process.platform === 'win32') {
    const f = join(dir, 'device.key');
    if (!existsSync(f)) return undefined;
    return ps('$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,"CurrentUser"))', readFileSync(f, 'utf8'))?.trim() || undefined;
  }
  return run('secret-tool', ['lookup', 'service', SERVICE, 'account', account(dir)])?.trim() || undefined;
}

export function keychainDelete(dir: string) {
  if (process.platform === 'darwin') run('security', ['delete-generic-password', '-a', account(dir), '-s', SERVICE]);
  else if (process.platform === 'win32') rmSync(join(dir, 'device.key'), { force: true });
  else run('secret-tool', ['clear', 'service', SERVICE, 'account', account(dir)]);
}
