const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

function powerShellPath() {
  return path.join(
    process.env.WINDIR || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
}

function decodePowerShellOutput(buffer) {
  if (!buffer || !buffer.length) return '';
  const utf8 = buffer.toString('utf8');
  // PowerShell 5.1 的错误流使用系统 ANSI 编码（中文系统为 GBK）
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    return new TextDecoder('gbk').decode(buffer);
  } catch (_) {
    return utf8;
  }
}

function resolveScript(scriptName, appDir) {
  // 打包后外部进程读不到 asar 内的脚本，需从 resources/scripts 取
  const packaged = process.resourcesPath
    ? path.join(process.resourcesPath, 'scripts', scriptName)
    : '';
  return packaged && fs.existsSync(packaged)
    ? packaged
    : path.join(appDir || __dirname, scriptName);
}

function runPowerShell(scriptName, args, appDir) {
  return new Promise((resolve, reject) => {
    const script = resolveScript(scriptName, appDir);
    execFile(
      powerShellPath(),
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
      { windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(decodePowerShellOutput(stderr).trim() || error.message));
          return;
        }
        resolve(decodePowerShellOutput(stdout).trim());
      }
    );
  });
}

module.exports = { runPowerShell, powerShellPath, resolveScript };
