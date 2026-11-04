import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, realpath } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { environmentSchema, type AndroidEnvironment } from '../protocol.js';
const execute = promisify(execFile);
export function discoveryEnvironment(exe: string, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const systemRoot = source.SystemRoot ?? 'C:/Windows';
  return { SystemRoot: systemRoot, WINDIR: systemRoot, TEMP: source.TEMP, TMP: source.TMP, PATH: dirname(exe) + ';' + (source.PATH ?? ''), USERPROFILE: source.USERPROFILE, APPDATA: source.APPDATA, LOCALAPPDATA: source.LOCALAPPDATA,
    ANDROID_SDK_ROOT: source.ANDROID_SDK_ROOT, ANDROID_HOME: source.ANDROID_HOME, ANDROID_USER_HOME: source.ANDROID_USER_HOME, ANDROID_EMULATOR_HOME: source.ANDROID_EMULATOR_HOME ?? source.ANDROID_USER_HOME, ANDROID_AVD_HOME: source.ANDROID_AVD_HOME, ANDROID_SDK_HOME: source.ANDROID_SDK_HOME, ADB_VENDOR_KEYS: source.ADB_VENDOR_KEYS };
}
export async function probe(exe: string, args: string[]) { const result = await execute(exe, args, { windowsHide: true, timeout: 5000, maxBuffer: 131072, encoding: 'utf8', env: discoveryEnvironment(exe) }); return result.stdout.trim(); }
async function existing(path: string | undefined) { if (!path) return; try { await access(path); return await realpath(path); } catch { return; } }
async function where(name: string) { try { return await existing((await probe(resolve(process.env.SystemRoot ?? 'C:/Windows', 'System32/where.exe'), [name])).split(/\r?\n/)[0]); } catch { return; } }
export function parseDevices(raw: string): AndroidEnvironment['devices'] {
  return raw.split(/\r?\n/).filter(line => line.trim() && !/^List of devices|^\*/.test(line)).map(line => {
    const parts = line.trim().split(/\s+/); const serial = parts[0]!; const state = parts[1];
    return { serial, state: state === 'device' || state === 'offline' || state === 'unauthorized' ? state : state === 'no' && parts[2] === 'permissions' ? 'no-permissions' : 'unknown', model: /\bmodel:([^\s]+)/.exec(line)?.[1] ?? '', emulator: serial.startsWith('emulator-') };
  }) as AndroidEnvironment['devices'];
}
export async function discover(): Promise<AndroidEnvironment> {
  const diagnostics: string[] = [];
  let sdk = await existing(process.env.ANDROID_SDK_ROOT ?? process.env.ANDROID_HOME ?? (process.env.LOCALAPPDATA ? resolve(process.env.LOCALAPPDATA, 'Android/Sdk') : undefined));
  const adb = await existing(sdk && resolve(sdk, 'platform-tools/adb.exe')) ?? await where('adb.exe');
  if (!sdk && adb) sdk = await existing(resolve(dirname(adb), '..'));
  const emulator = await existing(sdk && resolve(sdk, 'emulator/emulator.exe'));
  const java = await existing(process.env.JAVA_HOME && resolve(process.env.JAVA_HOME, 'bin/java.exe')) ?? await where('java.exe');
  let devices: AndroidEnvironment['devices'] = []; let avds: string[] = [];
  if (adb) { try { devices = parseDevices(await probe(adb, ['devices', '-l'])); } catch { diagnostics.push('ADB 发现失败/超时；检查 SDK、ADB 服务和 USB 授权后重新扫描'); } } else diagnostics.push('未找到 ADB；设置 ANDROID_SDK_ROOT/ANDROID_HOME 或安装 platform-tools，重启后重新扫描');
  if (emulator) { try { avds = (await probe(emulator, ['-list-avds'])).split(/\r?\n/).filter(Boolean); } catch { diagnostics.push('AVD 清单读取失败；检查 emulator 和虚拟化配置'); } } else diagnostics.push('未找到 Android Emulator；安装模拟器与系统镜像，或连接真机');
  if (!java) diagnostics.push('未找到 JDK；安装基线 JDK 并配置 JAVA_HOME 后重启');
  for (const device of devices) if (device.state !== 'device') diagnostics.push(`${device.serial}: ${device.state}；核对设备 USB 调试授权/权限，重新连接后扫描`);
  if (!devices.length) diagnostics.push('没有已发现设备；选择 AVD 启动，或连接开启 USB 调试的真机');
  return environmentSchema.parse({ ...(sdk ? { sdk } : {}), ...(adb ? { adb } : {}), ...(emulator ? { emulator } : {}), ...(java ? { java } : {}), devices, avds, diagnostics });
}
