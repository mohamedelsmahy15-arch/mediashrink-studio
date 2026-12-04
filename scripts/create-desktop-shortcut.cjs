const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execSync } = require('node:child_process');

function createShortcut() {
  const desktopDir = path.join(os.homedir(), 'Desktop');
  if (!fs.existsSync(desktopDir)) {
    throw new Error('Desktop directory not found: ' + desktopDir);
  }

  const shortcutPath = path.join(desktopDir, 'MediaShrink Studio.lnk');
  const projectDir = path.resolve(__dirname, '..');
  const targetExe = path.join(projectDir, 'node_modules', 'electron', 'dist', 'electron.exe');
  const iconPath = path.join(projectDir, 'build-resources', 'icon.ico');

  if (!fs.existsSync(targetExe)) {
    throw new Error('Electron executable not found: ' + targetExe);
  }
  if (!fs.existsSync(iconPath)) {
    throw new Error('Icon not found: ' + iconPath);
  }

  const psScriptPath = path.join(__dirname, 'make_shortcut.ps1');
  const psScript = [
    `$WshShell = New-Object -ComObject WScript.Shell`,
    `$Shortcut = $WshShell.CreateShortcut('${shortcutPath.replace(/'/g, "''")}')`,
    `$Shortcut.TargetPath = '${targetExe.replace(/'/g, "''")}'`,
    `$Shortcut.Arguments = '.'`,
    `$Shortcut.WorkingDirectory = '${projectDir.replace(/'/g, "''")}'`,
    `$Shortcut.IconLocation = '${iconPath.replace(/'/g, "''")},0'`,
    `$Shortcut.Description = 'MediaShrink Studio — Smart Media Optimization'`,
    `$Shortcut.WindowStyle = 1`,
    `$Shortcut.Save()`,
  ].join('\r\n');

  fs.writeFileSync(psScriptPath, psScript, 'utf8');

  try {
    execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${psScriptPath}"`, {
      stdio: 'inherit',
    });
  } finally {
    if (fs.existsSync(psScriptPath)) {
      fs.unlinkSync(psScriptPath);
    }
  }

  if (!fs.existsSync(shortcutPath)) {
    throw new Error('Shortcut was not created successfully: ' + shortcutPath);
  }

  console.log('Shortcut created successfully at:', shortcutPath);
  console.log('Shortcut file size:', fs.statSync(shortcutPath).size, 'bytes');
}

createShortcut();
