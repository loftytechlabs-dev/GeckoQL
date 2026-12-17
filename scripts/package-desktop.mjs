import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const desktopDir = path.join(rootDir, 'apps', 'desktop');
const stageDir = path.join(desktopDir, '.stage');
const releaseDir = path.join(desktopDir, 'release');

const targetArgs = process.argv.slice(2);
const EXTERNAL_RUNTIME_DEPS = ['mysql2', 'pg', 'sql.js', 'xlsx'];

function copyResolvedPackageTree(pkgRealDir, destNodeModules, visitedRealDirs, copiedPkgNames) {
  if (visitedRealDirs.has(pkgRealDir)) return;
  visitedRealDirs.add(pkgRealDir);

  const pkgJsonPath = path.join(pkgRealDir, 'package.json');
  const pkgName = fs.existsSync(pkgJsonPath)
    ? JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')).name
    : path.basename(pkgRealDir);

  if (pkgName && !copiedPkgNames.has(pkgName)) {
    copiedPkgNames.add(pkgName);
    const destPkgDir = path.join(destNodeModules, ...pkgName.split('/'));
    fs.mkdirSync(path.dirname(destPkgDir), { recursive: true });
    fs.cpSync(pkgRealDir, destPkgDir, {
      recursive: true,
      dereference: true,
      filter: (src) => path.basename(src) !== 'node_modules',
    });
  }

  // In pnpm's virtual store, all dependencies of pkgRealDir are symlinked alongside it in siblingNm.
  const siblingNm = path.dirname(pkgRealDir);
  if (path.basename(siblingNm) === 'node_modules') {
    for (const entry of fs.readdirSync(siblingNm)) {
      if (entry.startsWith('.') || entry === '@types') continue;
      const entryPath = path.join(siblingNm, entry);
      if (entry.startsWith('@')) {
        for (const sub of fs.readdirSync(entryPath)) {
          const resolved = fs.realpathSync(path.join(entryPath, sub));
          copyResolvedPackageTree(resolved, destNodeModules, visitedRealDirs, copiedPkgNames);
        }
      } else {
        const resolved = fs.realpathSync(entryPath);
        copyResolvedPackageTree(resolved, destNodeModules, visitedRealDirs, copiedPkgNames);
      }
    }
  } else if (fs.existsSync(path.join(pkgRealDir, 'node_modules'))) {
    // Nested non-pnpm node_modules fallback
    const nestedNm = path.join(pkgRealDir, 'node_modules');
    for (const entry of fs.readdirSync(nestedNm)) {
      if (entry.startsWith('.') || entry === '@types') continue;
      const entryPath = path.join(nestedNm, entry);
      const resolved = fs.realpathSync(entryPath);
      copyResolvedPackageTree(resolved, destNodeModules, visitedRealDirs, copiedPkgNames);
    }
  }
}

function getInstalledElectronVersion() {
  const pkgPath = fs.realpathSync(path.join(desktopDir, 'node_modules', 'electron', 'package.json'));
  return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
}

function buildSha256Sums() {
  if (!fs.existsSync(releaseDir)) return;
  const entries = fs.readdirSync(releaseDir).filter((name) => {
    const full = path.join(releaseDir, name);
    return fs.statSync(full).isFile() && /\.(dmg|zip|exe|AppImage|deb)$/i.test(name);
  });
  if (entries.length === 0) return;
  const lines = entries.sort().map((file) => {
    const data = fs.readFileSync(path.join(releaseDir, file));
    const hash = crypto.createHash('sha256').update(data).digest('hex');
    return `${hash}  ${file}`;
  });
  fs.writeFileSync(path.join(releaseDir, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`, 'utf8');
  console.log(`Wrote SHA256SUMS.txt for ${entries.length} release artifacts.`);
}

function hasTool(cmd, args = ['--version']) {
  try {
    return spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
  } catch {
    return false;
  }
}

function findGeckoRepo() {
  const candidates = [
    path.join(rootDir, 'gecko.cpp'),
    path.resolve(rootDir, '..', 'gecko.cpp'),
  ];
  return candidates.find((p) => fs.existsSync(path.join(p, 'CMakeLists.txt'))) || null;
}

function findBuiltGeckoExe(buildDir) {
  const exeName = process.platform === 'win32' ? 'gecko.exe' : 'gecko';
  const candidates = [
    path.join(buildDir, exeName),
    path.join(buildDir, 'Release', exeName),
    path.join(buildDir, 'Debug', exeName),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function compileGeckoBinary(geckoRepoDir, buildDir, osxArch) {
  const useNinja = hasTool('ninja');
  const configArgs = [
    '-S', geckoRepoDir,
    '-B', buildDir,
    ...(useNinja ? ['-G', 'Ninja'] : []),
    '-DCMAKE_BUILD_TYPE=Release',
    '-DGECKO_BUILD_TESTS=OFF',
    '-DGECKO_BUILD_BENCHMARKS=OFF',
    '-DGECKO_BUILD_NODE_ADDON=OFF',
  ];
  if (process.platform === 'darwin' && osxArch) {
    configArgs.push(`-DCMAKE_OSX_ARCHITECTURES=${osxArch}`, `-DCMAKE_SYSTEM_PROCESSOR=${osxArch}`);
  }
  const cfg = spawnSync('cmake', configArgs, { stdio: 'inherit' });
  if (cfg.status !== 0) {
    throw new Error(`CMake configure failed for gecko.cpp (${osxArch || process.arch})`);
  }
  const buildRes = spawnSync(
    'cmake',
    ['--build', buildDir, '--target', 'gecko-cli', '--config', 'Release', '--parallel'],
    { stdio: 'inherit' }
  );
  if (buildRes.status !== 0) {
    throw new Error(`CMake build failed for gecko.cpp (${osxArch || process.arch})`);
  }
  const built = findBuiltGeckoExe(buildDir);
  if (!built) {
    throw new Error(`Compiled gecko binary not found in ${buildDir}`);
  }
  return built;
}

function stageGeckoBinary(stageDir, stageBuild) {
  const exeName = process.platform === 'win32' ? 'gecko.exe' : 'gecko';
  const geckoOutDir = path.join(stageDir, 'resources', 'gecko');
  const destBin = path.join(geckoOutDir, exeName);
  fs.mkdirSync(geckoOutDir, { recursive: true });

  const geckoRepoDir = findGeckoRepo();
  if (geckoRepoDir && hasTool('cmake')) {
    const tmpGeckoBuildRoot = path.join(stageDir, '.gecko-build');
    fs.mkdirSync(tmpGeckoBuildRoot, { recursive: true });
    try {
      if (process.platform === 'darwin' && targetArgs.includes('--mac')) {
        const armBin = compileGeckoBinary(geckoRepoDir, path.join(tmpGeckoBuildRoot, 'arm64'), 'arm64');
        const x64Bin = compileGeckoBinary(geckoRepoDir, path.join(tmpGeckoBuildRoot, 'x86_64'), 'x86_64');
        const lipo = spawnSync('lipo', ['-create', armBin, x64Bin, '-output', destBin], { stdio: 'inherit' });
        if (lipo.status !== 0) {
          throw new Error('Failed to create universal macOS gecko binary via lipo');
        }
      } else {
        const built = compileGeckoBinary(geckoRepoDir, path.join(tmpGeckoBuildRoot, 'host'), null);
        fs.copyFileSync(built, destBin);
      }
      if (process.platform !== 'win32') fs.chmodSync(destBin, 0o755);
      console.log(`Bundled native gecko.cpp binary into ${destBin}`);
      stageBuild.extraResources = [
        ...(stageBuild.extraResources || []),
        { from: 'resources/gecko', to: 'gecko' },
      ];
      return;
    } finally {
      fs.rmSync(tmpGeckoBuildRoot, { recursive: true, force: true });
    }
  }

  // Fallback: copy prebuilt binary if present
  const prebuilt = geckoRepoDir ? findBuiltGeckoExe(path.join(geckoRepoDir, 'build')) : null;
  if (prebuilt) {
    fs.copyFileSync(prebuilt, destBin);
    if (process.platform !== 'win32') fs.chmodSync(destBin, 0o755);
    console.log(`Bundled prebuilt gecko.cpp binary from ${prebuilt}`);
    stageBuild.extraResources = [
      ...(stageBuild.extraResources || []),
      { from: 'resources/gecko', to: 'gecko' },
    ];
    return;
  }

  throw new Error('Could not build or locate gecko.cpp binary to bundle inside GeckoQL installer.');
}

function main() {
  const desktopPkg = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
  const electronVersion = getInstalledElectronVersion();

  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  fs.cpSync(path.join(desktopDir, 'dist'), path.join(stageDir, 'dist'), { recursive: true });
  fs.cpSync(path.join(desktopDir, 'dist-electron'), path.join(stageDir, 'dist-electron'), { recursive: true });
  fs.cpSync(path.join(desktopDir, 'build'), path.join(stageDir, 'build'), { recursive: true });

  const stageNm = path.join(stageDir, 'node_modules');
  fs.mkdirSync(stageNm, { recursive: true });

  const visitedRealDirs = new Set();
  const copiedPkgNames = new Set();
  const runtimeDeps = {};
  for (const dep of EXTERNAL_RUNTIME_DEPS) {
    if (desktopPkg.dependencies?.[dep]) {
      runtimeDeps[dep] = desktopPkg.dependencies[dep];
    }
    const entry = path.join(desktopDir, 'node_modules', dep);
    if (fs.existsSync(entry)) {
      copyResolvedPackageTree(fs.realpathSync(entry), stageNm, visitedRealDirs, copiedPkgNames);
    }
  }

  const stageBuild = structuredClone(desktopPkg.build || {});
  stageBuild.directories = {
    ...(stageBuild.directories || {}),
    output: '../release',
  };
  stageBuild.electronVersion = electronVersion;
  stageBuild.npmRebuild = false;

  stageGeckoBinary(stageDir, stageBuild);

  const stagePkg = {
    name: desktopPkg.name,
    version: desktopPkg.version,
    description: desktopPkg.description,
    author: desktopPkg.author,
    license: desktopPkg.license,
    private: true,
    type: 'module',
    main: desktopPkg.main,
    dependencies: runtimeDeps,
    build: stageBuild,
  };

  fs.writeFileSync(path.join(stageDir, 'package.json'), JSON.stringify(stagePkg, null, 2), 'utf8');

  const binName = process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder';
  const builderBin = path.join(desktopDir, 'node_modules', '.bin', binName);

  // dmg-builder executes `python` and imports plistlib/pyexpat when building macOS DMGs;
  // pick a Python binary whose stdlib (including plistlib) actually loads cleanly on this host.
  let extraPath = '';
  const worksForDmg = (bin) => {
    try {
      return Boolean(bin) && fs.existsSync(bin) && spawnSync(bin, ['-c', 'import plistlib'], { stdio: 'ignore' }).status === 0;
    } catch {
      return false;
    }
  };
  if (!worksForDmg('python')) {
    const pyenvVersionsDir = path.join(process.env.HOME || '', '.pyenv', 'versions');
    const pyenvBins = fs.existsSync(pyenvVersionsDir)
      ? fs
          .readdirSync(pyenvVersionsDir)
          .map((v) => path.join(pyenvVersionsDir, v, 'bin', 'python'))
      : [];
    const py3Candidates = [
      process.env.PYTHON,
      '/usr/bin/python3',
      '/Library/Developer/CommandLineTools/usr/bin/python3',
      ...pyenvBins,
      '/opt/homebrew/bin/python3',
      '/usr/local/bin/python3',
    ].filter(Boolean);
    const py3FromPath = spawnSync('which', ['python3'], { encoding: 'utf8' });
    if (py3FromPath.status === 0 && py3FromPath.stdout.trim()) {
      py3Candidates.push(py3FromPath.stdout.trim());
    }
    const resolvedPy3 = py3Candidates.find(worksForDmg);
    if (resolvedPy3) {
      const exeRes = spawnSync(resolvedPy3, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
      const realPythonBin =
        exeRes.status === 0 && exeRes.stdout.trim() && fs.existsSync(exeRes.stdout.trim())
          ? exeRes.stdout.trim()
          : fs.realpathSync(resolvedPy3);
      const shimDir = path.join(stageDir, '.bin');
      fs.mkdirSync(shimDir, { recursive: true });
      fs.symlinkSync(realPythonBin, path.join(shimDir, process.platform === 'win32' ? 'python.exe' : 'python'));
      extraPath = `${shimDir}${path.delimiter}`;
    }
  }

  const res = spawnSync(builderBin, ['--projectDir', stageDir, ...targetArgs], {
    cwd: desktopDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PATH: `${extraPath}${process.env.PATH || ''}`,
      CSC_IDENTITY_AUTO_DISCOVERY: process.env.CSC_LINK ? 'true' : 'false',
    },
  });

  fs.rmSync(stageDir, { recursive: true, force: true });

  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }

  buildSha256Sums();
}

main();
