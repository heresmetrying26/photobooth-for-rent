// electron-builder settings for the separate "photobooth4u Photoman" app (camera + Photographer desk).
// Same code as the booth app; its own app id, name, installer and settings folder, so both can be installed on one laptop.
//   node scripts/prepare.mjs && npx electron-builder --config photoman.config.cjs --win   (or --mac)
const base = require('./package.json').build;
const mac = { ...base.mac, extendInfo: { ...base.mac.extendInfo } };

module.exports = {
  ...base,
  appId: 'app.photobooth4u.photoman',
  productName: 'photobooth4u Photoman',
  executableName: 'photobooth4u-photoman',
  extraMetadata: { name: 'photobooth4u-photoman', productName: 'photobooth4u Photoman' },
  directories: { ...base.directories, output: 'dist-photoman' },
  win: { ...base.win, artifactName: 'photobooth4u-photoman-${version}-windows-${arch}.${ext}' },
  nsis: { ...base.nsis, shortcutName: 'photobooth4u Photoman', include: 'resources/installer-photoman.nsh' },
  mac,
  dmg: { artifactName: 'photobooth4u-photoman-${version}-mac-${arch}.${ext}' },
};
