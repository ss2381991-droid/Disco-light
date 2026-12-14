#!/usr/bin/env node
/**
 * Idempotently adds the permissions PulseTorch needs to the generated native projects.
 *
 *   node scripts/configure-native.mjs                    patch whatever platforms exist
 *   node scripts/configure-native.mjs --add=android,ios  create missing platforms first
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const MANIFEST = resolve(root, 'android/app/src/main/AndroidManifest.xml');
const PLIST = resolve(root, 'ios/App/App/Info.plist');

const PERMISSIONS = ['CAMERA', 'FLASHLIGHT', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'WAKE_LOCK'];
const FEATURES = [
  'android.hardware.camera',
  'android.hardware.camera.flash',
  'android.hardware.camera.autofocus',
  'android.hardware.microphone'
];
const USAGE = {
  NSCameraUsageDescription: 'PulseTorch uses the camera only to control the rear flashlight. Nothing is recorded.',
  NSMicrophoneUsageDescription:
    'PulseTorch listens to music to flash lights in time with the beat. Audio is never recorded or sent.'
};

const addArg = process.argv.find((arg) => arg.startsWith('--add='));
if (addArg) {
  for (const platform of addArg.slice('--add='.length).split(',')) {
    if (!['android', 'ios'].includes(platform)) throw new Error(`Unknown platform: ${platform}`);
    if (!existsSync(resolve(root, platform))) execSync(`npx cap add ${platform}`, { stdio: 'inherit' });
  }
}

function patchAndroid() {
  const original = readFileSync(MANIFEST, 'utf8');
  const lines = [];
  for (const name of PERMISSIONS) {
    const full = `android.permission.${name}`;
    if (!new RegExp(`<uses-permission[^>]*android:name="${full}"`).test(original)) {
      lines.push(`<uses-permission android:name="${full}" />`);
    }
  }
  for (const name of FEATURES) {
    const pattern = new RegExp(`<uses-feature[^>]*android:name="${name.replaceAll('.', '\\.')}"`);
    if (!pattern.test(original)) lines.push(`<uses-feature android:name="${name}" android:required="false" />`);
  }
  if (!lines.length) return console.log('Android: already configured.');

  if (!/<application[\s>]/.test(original)) throw new Error('AndroidManifest.xml has no <application> element.');
  const block = lines.map((line) => `    ${line}`).join('\n');
  writeFileSync(MANIFEST, original.replace(/^([ \t]*)<application(?=[\s>])/m, `${block}\n\n$1<application`));
  console.log(`Android: added ${lines.length} manifest entries.`);
}

function patchIos() {
  let plist = readFileSync(PLIST, 'utf8');
  const missing = Object.entries(USAGE).filter(([key]) => !plist.includes(`<key>${key}</key>`));
  if (!missing.length) return console.log('iOS: already configured.');

  const end = plist.lastIndexOf('</dict>');
  if (end === -1) throw new Error('Info.plist has no closing </dict>.');
  const block = missing.map(([key, text]) => `\t<key>${key}</key>\n\t<string>${text}</string>\n`).join('');
  plist = plist.slice(0, end) + block + plist.slice(end);
  writeFileSync(PLIST, plist);
  console.log(`iOS: added ${missing.length} usage description(s).`);
}

let found = 0;
if (existsSync(MANIFEST)) {
  patchAndroid();
  found += 1;
}
if (existsSync(PLIST)) {
  patchIos();
  found += 1;
}
if (!found) {
  console.error('No native project found. Run "npm run setup:android" or "npm run setup:ios" first.');
  process.exit(1);
}
