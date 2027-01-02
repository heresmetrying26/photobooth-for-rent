// What's new (photobooth4u.netlify.app/updates/) and the laptop app downloads (/app/).
//
// Releasing a new laptop app version:
//   1. Change "version" in desktop/package.json (e.g. 1.0.3), add it at the top of APP_RELEASES
//      below with a note in NOTES, and push.
//   2. Push a tag desktop-v1.0.3 (git tag desktop-v1.0.3 && git push origin desktop-v1.0.3).
//      GitHub Actions builds the installers and attaches them to the release "desktop-v1.0.3".
//   The shared feed only offers a version once its 3 installers are on GitHub. This Windows-only
//   release uses WINDOWS_ONLY_APP_RELEASES; the API routes existing Electron Windows clients to it.
import ANDROID_VERSION from './android-version.mjs';
export const REPO = 'heresmetrying26/photobooth-for-rent';
// Newest first. The newest one whose installers are on GitHub is the one offered.
export const APP_RELEASES = [
  { version: '1.1.216', date: '2027-01-02' },
  { version: '1.1.215', date: '2026-12-31' },
  { version: '1.1.214', date: '2026-12-31' },
  { version: '1.1.213', date: '2026-12-31' },
  { version: '1.1.212', date: '2026-12-31' },
  { version: '1.1.211', date: '2026-12-30' },
  { version: '1.1.210', date: '2026-12-30' },
  { version: '1.1.209', date: '2026-12-29' },
  { version: '1.1.208', date: '2026-12-28' },
  { version: '1.1.207', date: '2026-12-28' },
  { version: '1.1.206', date: '2026-12-26' },
  { version: '1.1.205', date: '2026-12-26' },
  { version: '1.1.203', date: '2026-12-23' },
  { version: '1.1.201', date: '2026-12-23' },
  { version: '1.1.200', date: '2026-12-22' },
  { version: '1.1.199', date: '2026-12-21' },
  { version: '1.1.198', date: '2026-12-21' },
  { version: '1.1.197', date: '2026-12-21' },
  { version: '1.1.196', date: '2026-12-18' },
  { version: '1.1.195', date: '2026-12-18' },
  { version: '1.1.194', date: '2026-12-17' },
  { version: '1.1.193', date: '2026-12-16' },
  { version: '1.1.192', date: '2026-12-16' },
  { version: '1.1.191', date: '2026-12-16' },
  { version: '1.1.190', date: '2026-12-15' },
  { version: '1.1.189', date: '2026-12-15' },
  { version: '1.1.188', date: '2026-12-15' },
  { version: '1.1.187', date: '2026-12-14' },
  { version: '1.1.186', date: '2026-12-14' },
  { version: '1.1.185', date: '2026-12-14' },
  { version: '1.1.184', date: '2026-12-13' },
  { version: '1.1.183', date: '2026-12-13' },
  { version: '1.1.182', date: '2026-12-13' },
  { version: '1.1.181', date: '2026-12-12' },
  { version: '1.1.180', date: '2026-12-12' },
  { version: '1.1.179', date: '2026-12-12' },
  { version: '1.1.178', date: '2026-12-11' },
  { version: '1.1.177', date: '2026-12-11' },
  { version: '1.1.176', date: '2026-12-11' },
  { version: '1.1.175', date: '2026-12-11' },
  { version: '1.1.174', date: '2026-12-11' },
  { version: '1.1.173', date: '2026-12-11' },
  { version: '1.1.172', date: '2026-12-11' },
  { version: '1.1.171', date: '2026-12-10' },
  { version: '1.1.170', date: '2026-12-10' },
  { version: '1.1.169', date: '2026-12-10' },
  { version: '1.1.168', date: '2026-12-08' },
  { version: '1.1.167', date: '2026-12-08' },
  { version: '1.1.166', date: '2026-12-08' },
  { version: '1.1.165', date: '2026-12-08' },
  { version: '1.1.164', date: '2026-12-08' },
  { version: '1.1.163', date: '2026-12-07' },
  { version: '1.1.162', date: '2026-12-07' },
  { version: '1.1.161', date: '2026-12-07' },
  { version: '1.1.160', date: '2026-12-07' },
  { version: '1.1.159', date: '2026-12-07' },
  { version: '1.1.158', date: '2026-12-07' },
  { version: '1.1.157', date: '2026-12-07' },
  { version: '1.1.156', date: '2026-12-07' },
  { version: '1.1.155', date: '2026-12-06' },
  { version: '1.1.154', date: '2026-12-05' },
  { version: '1.1.153', date: '2026-12-05' },
  { version: '1.1.152', date: '2026-12-05' },
  { version: '1.1.151', date: '2026-12-05' },
  { version: '1.1.150', date: '2026-12-05' },
  { version: '1.1.149', date: '2026-12-04' },
  { version: '1.1.148', date: '2026-12-03' },
  { version: '1.1.147', date: '2026-12-03' },
  { version: '1.1.146', date: '2026-12-03' },
  { version: '1.1.145', date: '2026-12-02' },
  { version: '1.1.144', date: '2026-12-02' },
  { version: '1.1.143', date: '2026-12-02' },
  { version: '1.1.142', date: '2026-12-02' },
  { version: '1.1.141', date: '2026-12-02' },
  { version: '1.1.140', date: '2026-12-02' },
  { version: '1.1.139', date: '2026-12-02' },
  { version: '1.1.138', date: '2026-12-02' },
  { version: '1.1.137', date: '2026-12-01' },
  { version: '1.1.136', date: '2026-12-01' },
  { version: '1.1.134', date: '2026-11-30' },
  { version: '1.1.132', date: '2026-11-30' },
  { version: '1.1.131', date: '2026-11-30' },
  { version: '1.1.130', date: '2026-11-30' },
  { version: '1.1.129', date: '2026-11-29' },
  { version: '1.1.128', date: '2026-11-29' },
  { version: '1.1.127', date: '2026-11-29' },
  { version: '1.1.126', date: '2026-11-28' },
  { version: '1.1.125', date: '2026-11-28' },
  { version: '1.1.124', date: '2026-11-28' },
  { version: '1.1.122', date: '2026-11-27' },
  { version: '1.1.121', date: '2026-11-27' },
  { version: '1.1.120', date: '2026-11-27' },
  { version: '1.1.119', date: '2026-11-27' },
  { version: '1.1.118', date: '2026-11-27' },
  { version: '1.1.117', date: '2026-11-26' },
  { version: '1.1.116', date: '2026-11-26' },
  { version: '1.1.115', date: '2026-11-26' },
  { version: '1.1.114', date: '2026-11-26' },
  { version: '1.1.113', date: '2026-11-26' },
  { version: '1.1.112', date: '2026-11-25' },
  { version: '1.1.111', date: '2026-11-25' },
  { version: '1.1.110', date: '2026-11-25' },
  { version: '1.1.109', date: '2026-11-25' },
  { version: '1.1.108', date: '2026-11-25' },
  { version: '1.1.107', date: '2026-11-25' },
  { version: '1.1.106', date: '2026-11-25' },
  { version: '1.1.105', date: '2026-11-25' },
  { version: '1.1.104', date: '2026-11-24' },
  { version: '1.1.103', date: '2026-11-24' },
  { version: '1.1.102', date: '2026-11-24' },
  { version: '1.1.101', date: '2026-11-24' },
  { version: '1.1.100', date: '2026-11-23' },
  { version: '1.1.99', date: '2026-11-23' },
  { version: '1.1.98', date: '2026-11-23' },
  { version: '1.1.97', date: '2026-11-23' },
  { version: '1.1.96', date: '2026-11-22' },
  { version: '1.1.95', date: '2026-11-22' },
  { version: '1.1.94', date: '2026-11-22' },
  { version: '1.1.93', date: '2026-11-22' },
  { version: '1.1.92', date: '2026-11-21' },
  { version: '1.1.91', date: '2026-11-21' },
  { version: '1.1.90', date: '2026-11-21' },
  { version: '1.1.89', date: '2026-11-21' },
  { version: '1.1.88', date: '2026-11-21' },
  { version: '1.1.87', date: '2026-11-21' },
  { version: '1.1.86', date: '2026-11-21' },
  { version: '1.1.85', date: '2026-11-21' },
  { version: '1.1.84', date: '2026-11-21' },
  { version: '1.1.83', date: '2026-11-21' },
  { version: '1.1.82', date: '2026-11-20' },
  { version: '1.1.81', date: '2026-11-20' },
  { version: '1.1.80', date: '2026-11-20' },
  { version: '1.1.79', date: '2026-11-19' },
  { version: '1.1.78', date: '2026-11-19' },
  { version: '1.1.77', date: '2026-11-19' },
  { version: '1.1.76', date: '2026-11-19' },
  { version: '1.1.75', date: '2026-11-19' },
  { version: '1.1.74', date: '2026-11-19' },
  { version: '1.1.73', date: '2026-11-18' },
  { version: '1.1.72', date: '2026-11-18' },
  { version: '1.1.71', date: '2026-11-18' },
  { version: '1.1.70', date: '2026-11-18' },
  { version: '1.1.69', date: '2026-11-18' },
  { version: '1.1.68', date: '2026-11-18' },
  { version: '1.1.67', date: '2026-11-18' },
  { version: '1.1.66', date: '2026-11-18' },
  { version: '1.1.65', date: '2026-11-18' },
  { version: '1.1.64', date: '2026-11-17' },
  { version: '1.1.63', date: '2026-11-17' },
  { version: '1.1.62', date: '2026-11-17' },
  { version: '1.1.61', date: '2026-11-17' },
  { version: '1.1.60', date: '2026-11-17' },
  { version: '1.1.59', date: '2026-11-17' },
  { version: '1.1.58', date: '2026-11-17' },
  { version: '1.1.57', date: '2026-11-17' },
  { version: '1.1.56', date: '2026-11-17' },
  { version: '1.1.55', date: '2026-11-16' },
  { version: '1.1.54', date: '2026-11-15' },
  { version: '1.1.53', date: '2026-11-15' },
  { version: '1.1.52', date: '2026-11-15' },
  { version: '1.1.51', date: '2026-11-15' },
  { version: '1.1.50', date: '2026-11-15' },
  { version: '1.1.49', date: '2026-11-15' },
  { version: '1.1.48', date: '2026-11-15' },
  { version: '1.1.47', date: '2026-11-15' },
  { version: '1.1.46', date: '2026-11-15' },
  { version: '1.1.45', date: '2026-11-14' },
  { version: '1.1.44', date: '2026-11-14' },
  { version: '1.1.43', date: '2026-11-14' },
  { version: '1.1.42', date: '2026-11-14' },
  { version: '1.1.41', date: '2026-11-14' },
  { version: '1.1.40', date: '2026-11-14' },
  { version: '1.1.39', date: '2026-11-14' },
  { version: '1.1.38', date: '2026-11-14' },
  { version: '1.1.37', date: '2026-11-14' },
  { version: '1.1.36', date: '2026-11-14' },
  { version: '1.1.35', date: '2026-11-13' },
  { version: '1.1.34', date: '2026-11-12' },
  { version: '1.1.33', date: '2026-11-12' },
  { version: '1.1.32', date: '2026-11-12' },
  { version: '1.1.31', date: '2026-11-12' },
  { version: '1.1.30', date: '2026-11-12' },
  { version: '1.1.29', date: '2026-11-11' },
  { version: '1.1.28', date: '2026-11-11' },
  { version: '1.1.27', date: '2026-11-11' },
  { version: '1.1.26', date: '2026-11-11' },
  { version: '1.1.25', date: '2026-11-11' },
  { version: '1.1.24', date: '2026-11-11' },
  { version: '1.1.23', date: '2026-11-11' },
  { version: '1.1.22', date: '2026-11-11' },
  { version: '1.1.21', date: '2026-11-10' },
  { version: '1.1.20', date: '2026-11-10' },
  { version: '1.1.19', date: '2026-11-10' },
  { version: '1.1.18', date: '2026-11-10' },
  { version: '1.1.17', date: '2026-11-10' },
  { version: '1.1.16', date: '2026-11-10' },
  { version: '1.1.15', date: '2026-11-10' },
  { version: '1.1.14', date: '2026-11-10' },
  { version: '1.1.13', date: '2026-11-09' },
  { version: '1.0.112', date: '2026-11-09' },
  { version: '1.0.111', date: '2026-11-09' },
  { version: '1.0.110', date: '2026-11-09' },
  { version: '1.0.109', date: '2026-11-09' },
  { version: '1.0.108', date: '2026-11-09' },
  { version: '1.0.107', date: '2026-11-08' },
  { version: '1.0.106', date: '2026-11-08' },
  { version: '1.0.105', date: '2026-11-08' },
  { version: '1.0.104', date: '2026-11-08' },
  { version: '1.0.103', date: '2026-11-08' },
  { version: '1.0.102', date: '2026-11-07' },
  { version: '1.0.101', date: '2026-11-07' },
  { version: '1.0.100', date: '2026-11-07' },
  { version: '1.0.99', date: '2026-11-07' },
  { version: '1.0.98', date: '2026-11-07' },
  { version: '1.0.97', date: '2026-11-07' },
  { version: '1.0.96', date: '2026-11-07' },
  { version: '1.0.95', date: '2026-11-06' },
  { version: '1.0.94', date: '2026-11-06' },
  { version: '1.0.93', date: '2026-11-06' },
  { version: '1.0.92', date: '2026-11-06' },
  { version: '1.0.91', date: '2026-11-06' },
  { version: '1.0.90', date: '2026-11-06' },
  { version: '1.0.89', date: '2026-11-06' },
  { version: '1.0.88', date: '2026-11-06' },
  { version: '1.0.87', date: '2026-11-06' },
  { version: '1.0.86', date: '2026-11-06' },
  { version: '1.0.85', date: '2026-11-05' },
  { version: '1.0.84', date: '2026-11-05' },
  { version: '1.0.83', date: '2026-11-05' },
  { version: '1.0.82', date: '2026-11-05' },
  { version: '1.0.81', date: '2026-11-05' },
  { version: '1.0.80', date: '2026-11-05' },
  { version: '1.0.79', date: '2026-11-05' },
  { version: '1.0.78', date: '2026-11-05' },
  { version: '1.0.77', date: '2026-11-05' },
  { version: '1.0.76', date: '2026-11-05' },
  { version: '1.0.75', date: '2026-11-05' },
  { version: '1.0.74', date: '2026-11-04' },
  { version: '1.0.73', date: '2026-11-04' },
  { version: '1.0.72', date: '2026-11-04' },
  { version: '1.0.71', date: '2026-11-04' },
  { version: '1.0.70', date: '2026-11-04' },
  { version: '1.0.69', date: '2026-11-04' },
  { version: '1.0.68', date: '2026-11-04' },
  { version: '1.0.67', date: '2026-11-04' },
  { version: '1.0.66', date: '2026-11-04' },
  { version: '1.0.65', date: '2026-11-04' },
  { version: '1.0.64', date: '2026-11-04' },
  { version: '1.0.63', date: '2026-11-03' },
  { version: '1.0.62', date: '2026-11-02' },
  { version: '1.0.61', date: '2026-11-02' },
  { version: '1.0.60', date: '2026-11-02' },
  { version: '1.0.59', date: '2026-11-02' },
  { version: '1.0.57', date: '2026-11-02' },
  { version: '1.0.56', date: '2026-11-02' },
  { version: '1.0.55', date: '2026-11-02' },
  { version: '1.0.54', date: '2026-11-02' },
  { version: '1.0.53', date: '2026-11-02' },
  { version: '1.0.52', date: '2026-11-02' },
  { version: '1.0.51', date: '2026-11-02' },
  { version: '1.0.50', date: '2026-11-02' },
  { version: '1.0.49', date: '2026-11-02' },
  { version: '1.0.48', date: '2026-11-02' },
  { version: '1.0.47', date: '2026-11-02' },
  { version: '1.0.46', date: '2026-11-01' },
  { version: '1.0.45', date: '2026-11-01' },
  { version: '1.0.44', date: '2026-11-01' },
  { version: '1.0.43', date: '2026-11-01' },
  { version: '1.0.42', date: '2026-11-01' },
  { version: '1.0.41', date: '2026-10-31' },
  { version: '1.0.40', date: '2026-10-31' },
  { version: '1.0.39', date: '2026-10-31' },
  { version: '1.0.38', date: '2026-10-31' },
  { version: '1.0.37', date: '2026-10-31' },
  { version: '1.0.36', date: '2026-10-31' },
  { version: '1.0.35', date: '2026-10-31' },
  { version: '1.0.34', date: '2026-10-30' },
  { version: '1.0.33', date: '2026-10-30' },
  { version: '1.0.32', date: '2026-10-30' },
  { version: '1.0.31', date: '2026-10-30' },
  { version: '1.0.29', date: '2026-10-30' },
  { version: '1.0.28', date: '2026-10-30' },
  { version: '1.0.27', date: '2026-10-30' },
  { version: '1.0.26', date: '2026-10-29' },
  { version: '1.0.25', date: '2026-10-29' },
  { version: '1.0.24', date: '2026-10-29' },
  { version: '1.0.23', date: '2026-10-29' },
  { version: '1.0.22', date: '2026-10-28' },
  { version: '1.0.21', date: '2026-10-28' },
  { version: '1.0.20', date: '2026-10-28' },
  { version: '1.0.19', date: '2026-10-28' },
  { version: '1.0.16', date: '2026-10-27' },
  { version: '1.0.15', date: '2026-10-27' },
  { version: '1.0.14', date: '2026-10-27' },
  { version: '1.0.13', date: '2026-10-27' },
  { version: '1.0.12', date: '2026-10-27' },
  { version: '1.0.11', date: '2026-10-27' },
  { version: '1.0.10', date: '2026-10-26' },
  { version: '1.0.9', date: '2026-10-26' },
  { version: '1.0.8', date: '2026-10-25' },
  { version: '1.0.7', date: '2026-10-25' },
  { version: '1.0.6', date: '2026-10-24' },
  { version: '1.0.5', date: '2026-10-24' },
  { version: '1.0.4', date: '2026-10-24' },
  { version: '1.0.3', date: '2026-10-24' },
  { version: '1.0.2', date: '2026-10-24' },
  { version: '1.0.1', date: '2026-10-23' }
];
export const APP = APP_RELEASES[0];
// Windows-only desktop builds can ship without asking Mac users to install a version
// that has no matching Mac installers. Keep these newest first; the updater checks the
// Windows asset before offering a version.
export const WINDOWS_ONLY_APP_RELEASES = [
  { version: '1.1.214', date: '2026-12-31', tag: 'desktop-v1.1.214' },
  { version: '1.1.213', date: '2026-12-31', tag: 'desktop-v1.1.213' },
  { version: '1.1.212', date: '2026-12-31', tag: 'desktop-v1.1.212' },
  { version: '1.1.211', date: '2026-12-30', tag: 'desktop-v1.1.211' },
  { version: '1.1.210', date: '2026-12-30', tag: 'desktop-v1.1.210' },
  { version: '1.1.209', date: '2026-12-29', tag: 'desktop-v1.1.209' },
  { version: '1.1.208', date: '2026-12-28', tag: 'desktop-v1.1.208' },
  { version: '1.1.207', date: '2026-12-28', tag: 'desktop-v1.1.207' },
  { version: '1.1.206', date: '2026-12-26', tag: 'desktop-v1.1.206' },
  { version: '1.1.205', date: '2026-12-26', tag: 'desktop-v1.1.205' },
  { version: '1.1.204', date: '2026-12-24', tag: 'desktop-v1.1.204' },
  { version: '1.1.203', date: '2026-12-23', tag: 'desktop-v1.1.203' },
  { version: '1.1.133', date: '2026-11-30', tag: 'desktop-v1.1.133' }
];
export const HELPER = { version: '1.1.40', date: '2026-12-28' };
// The newest Android tablet app (tag android-v<version> on GitHub). Tablets ask /api/updates at launch and
// offer to download it when theirs is older. Hosted directly on Netlify CDN for fast, reliable delivery.
// The tablet downloads the APK from the GitHub release, not from the website: Netlify cuts any single download
// after about 60 s, so on a slower connection the 18 MB file never finished ("unexpected end of stream").
// GitHub has no such limit. (The copy in public/downloads is still kept for the /downloads page.)
export const ANDROID = { version: ANDROID_VERSION, date: '2026-12-06', url: 'https://github.com/' + REPO + '/releases/download/android-v' + ANDROID_VERSION + '/photobooth4u-kiosk-android.apk' };

// The newest Rush ID Station tablet app (tag rushid-v<version> on GitHub, asset rush-id-station-android.apk). The Rush app asks
// /api/updates and offers to download it when its own version is older. Found on GitHub when asked (cached 10 minutes), so a new
// release shows up by itself; RUSH_FALLBACK is only used if GitHub cannot be reached and has nothing cached.
export const RUSH_FALLBACK = { version: '1.0.7', url: 'https://github.com/' + REPO + '/releases/download/rushid-v1.0.7/rush-id-station-android.apk' };
const verParts = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
const verNewer = (a, b) => { const x = verParts(a), y = verParts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const p = x[i] || 0, q = y[i] || 0; if (p !== q) return p > q; } return false; };
let liveR = { at: 0, ttl: 0, v: null };
export async function liveRush() {
  if (liveR.v && Date.now() - liveR.at < liveR.ttl) return liveR.v;
  try {
    const r = await fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=60', { headers: { accept: 'application/vnd.github+json', 'user-agent': 'photobooth4u-site' }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      let best = null;
      for (const rel of await r.json()) {
        const m = /^rushid-v(\d+(?:\.\d+)*)$/.exec(rel.tag_name || ''); if (!m || rel.draft) continue;
        const a = (rel.assets || []).find((x) => x.name === 'rush-id-station-android.apk'); if (!a || !/^https:\/\//.test(a.browser_download_url || '')) continue;
        if (!best || verNewer(m[1], best.version)) best = { version: m[1], url: a.browser_download_url };
      }
      if (best) { liveR = { at: Date.now(), ttl: 10 * 60000, v: best }; return best; }
    }
  } catch { /* offline / rate limited: keep what we had */ }
  liveR = { at: Date.now(), ttl: 2 * 60000, v: liveR.v || RUSH_FALLBACK };       // look again in 2 minutes
  return liveR.v;
}

// What tablets are offered: the newest android-v<version> release whose APK is really on GitHub. ANDROID above comes from
// android/app/build.gradle, which reaches the website before the APK is built, and offered a file that did not exist yet (and never
// offered 1.2.124, which was released from another branch).
export const ANDROID_FALLBACK = { version: '1.2.124', url: 'https://github.com/' + REPO + '/releases/download/android-v1.2.124/photobooth4u-kiosk-android.apk' };
let liveA = { at: 0, ttl: 0, v: null };
export async function liveAndroid() {
  if (liveA.v && Date.now() - liveA.at < liveA.ttl) return liveA.v;
  let best = null;
  try {
    const r = await fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=60', { headers: { accept: 'application/vnd.github+json', 'user-agent': 'photobooth4u-site' }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      for (const rel of await r.json()) {
        const m = /^android-v(\d+(?:\.\d+)*)$/.exec(rel.tag_name || ''); if (!m || rel.draft) continue;
        const a = (rel.assets || []).find((x) => x.name === 'photobooth4u-kiosk-android.apk'); if (!a || !/^https:\/\//.test(a.browser_download_url || '')) continue;
        if (!best || verNewer(m[1], best.version)) best = { version: m[1], url: a.browser_download_url };
      }
    }
  } catch { /* offline / rate limited */ }
  // Without GitHub's list (rate limited): ask for the newest APK itself.
  if (!best || verNewer(ANDROID.version, best.version)) {
    try {
      const hr = await fetch(ANDROID.url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4000) });
      if (hr.status === 200 || (hr.status >= 300 && hr.status < 400)) best = { version: ANDROID.version, url: ANDROID.url };
    } catch { /* ignore */ }
  }
  if (best && !(liveA.v && verNewer(liveA.v.version, best.version))) { liveA = { at: Date.now(), ttl: 10 * 60000, v: best }; return best; }
  liveA = { at: Date.now(), ttl: 2 * 60000, v: liveA.v || ANDROID_FALLBACK };
  return liveA.v;
}

// The newest iPad offline app (tag ios-v<version> on GitHub, asset photobooth4u-kiosk-ipad.ipa).
export const IOS_FALLBACK = { version: '1.1.57', url: 'https://github.com/' + REPO + '/releases/download/ios-v1.1.57/photobooth4u-kiosk-ipad.ipa' };
let liveI = { at: 0, ttl: 0, v: null };
export async function liveIos() {
  if (liveI.v && Date.now() - liveI.at < liveI.ttl) return liveI.v;
  let best = null;
  try {
    const r = await fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=60', { headers: { accept: 'application/vnd.github+json', 'user-agent': 'photobooth4u-site' }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      for (const rel of await r.json()) {
        const m = /^ios-v(\d+(?:\.\d+)*)$/.exec(rel.tag_name || ''); if (!m || rel.draft) continue;
        const a = (rel.assets || []).find((x) => x.name === 'photobooth4u-kiosk-ipad.ipa'); if (!a || !/^https:\/\//.test(a.browser_download_url || '')) continue;
        if (!best || verNewer(m[1], best.version)) best = { version: m[1], url: a.browser_download_url };
      }
    }
  } catch { /* offline / rate limited */ }
  // Direct HEAD check avoids GitHub API rate limits / listing lag once the newest IOS_FALLBACK .ipa is live.
  if (!best || verNewer(IOS_FALLBACK.version, best.version)) {
    try {
      const hr = await fetch(IOS_FALLBACK.url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4000) });
      if (hr.status === 200 || (hr.status >= 300 && hr.status < 400)) best = IOS_FALLBACK;
    } catch { /* ignore */ }
  }
  if (best) { liveI = { at: Date.now(), ttl: 10 * 60000, v: best }; return best; }
  liveI = { at: Date.now(), ttl: 2 * 60000, v: liveI.v || IOS_FALLBACK };
  return liveI.v;
}

// Standalone 360 Arm Cam apps (tags spinarm-android-v<version> and spinarm-ios-v<version> on GitHub).
// Looked up from GitHub (cached 10 minutes) so new 360 Arm Cam releases appear in-app automatically.
export const SPINARM_ANDROID_FALLBACK = {
  version: '1.0.5',
  url: 'https://github.com/' + REPO + '/releases/download/spinarm-android-v1.0.5/photobooth4u-360-arm-cam-android.apk'
};
export const SPINARM_IOS_FALLBACK = {
  version: '1.0.6',
  url: 'https://github.com/' + REPO + '/releases/download/spinarm-ios-v1.0.6/photobooth4u-360-arm-cam-ios.ipa'
};
let liveSA = { at: 0, ttl: 0, v: null };
export async function liveSpinArmAndroid() {
  if (liveSA.v && Date.now() - liveSA.at < liveSA.ttl) return liveSA.v;
  try {
    const r = await fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=60', { headers: { accept: 'application/vnd.github+json', 'user-agent': 'photobooth4u-site' }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      let best = null;
      for (const rel of await r.json()) {
        const m = /^spinarm-android-v(\d+(?:\.\d+)*)$/.exec(rel.tag_name || ''); if (!m || rel.draft) continue;
        const a = (rel.assets || []).find((x) => x.name === 'photobooth4u-360-arm-cam-android.apk'); if (!a || !/^https:\/\//.test(a.browser_download_url || '')) continue;
        if (!best || verNewer(m[1], best.version)) best = { version: m[1], url: a.browser_download_url };
      }
      if (best) { liveSA = { at: Date.now(), ttl: 10 * 60000, v: best }; return best; }
    }
  } catch { /* offline / rate limited */ }
  liveSA = { at: Date.now(), ttl: 2 * 60000, v: liveSA.v || SPINARM_ANDROID_FALLBACK };
  return liveSA.v;
}

let liveSI = { at: 0, ttl: 0, v: null };
export async function liveSpinArmIos() {
  if (liveSI.v && Date.now() - liveSI.at < liveSI.ttl) return liveSI.v;
  try {
    const r = await fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=60', { headers: { accept: 'application/vnd.github+json', 'user-agent': 'photobooth4u-site' }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      let best = null;
      for (const rel of await r.json()) {
        const m = /^spinarm-ios-v(\d+(?:\.\d+)*)$/.exec(rel.tag_name || ''); if (!m || rel.draft) continue;
        const a = (rel.assets || []).find((x) => x.name === 'photobooth4u-360-arm-cam-ios.ipa'); if (!a || !/^https:\/\//.test(a.browser_download_url || '')) continue;
        if (!best || verNewer(m[1], best.version)) best = { version: m[1], url: a.browser_download_url };
      }
      if (best) { liveSI = { at: Date.now(), ttl: 10 * 60000, v: best }; return best; }
    }
  } catch { /* offline / rate limited */ }
  liveSI = { at: Date.now(), ttl: 2 * 60000, v: liveSI.v || SPINARM_IOS_FALLBACK };
  return liveSI.v;
}

export function appDownloads(v = APP.version) {
  const base = 'https://github.com/' + REPO + '/releases/download/desktop-v' + v + '/';
  return {
    version: v,
    windows: base + 'photobooth4u-' + v + '-windows-x64.exe',
    macArm: base + 'photobooth4u-' + v + '-mac-arm64.dmg',
    macIntel: base + 'photobooth4u-' + v + '-mac-x64.dmg'
  };
}

const WINDOWS_APP_RELEASES = [
  ...WINDOWS_ONLY_APP_RELEASES,
  ...APP_RELEASES.map((rel) => ({ ...rel, tag: 'desktop-v' + rel.version }))
].sort((a, b) => verNewer(a.version, b.version) ? -1 : verNewer(b.version, a.version) ? 1 : 0);
export function windowsAppDownloads(rel = WINDOWS_APP_RELEASES[0]) {
  if (typeof rel === 'string') rel = WINDOWS_APP_RELEASES.find((r) => r.version === rel) || { version: rel, tag: 'desktop-v' + rel };
  const version = String(rel && rel.version || APP.version);
  const tag = String(rel && rel.tag || 'desktop-v' + version);
  const base = 'https://github.com/' + REPO + '/releases/download/' + tag + '/';
  return { version, date: String(rel && rel.date || ''), tag, windows: base + 'photobooth4u-' + version + '-windows-x64.exe' };
}

// Is this version's release on GitHub with all 3 installers? (null = couldn't check)
async function released(v) {
  const d = appDownloads(v);
  try {
    const rs = await Promise.all([d.windows, d.macArm, d.macIntel].map((u) => fetch(u, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) })));
    return rs.every((r) => r.status === 200 || (r.status >= 300 && r.status < 400));
  } catch { return null; }
}
let live = { at: 0, ttl: 0, v: null };
// The app version to offer: the newest released one (checked at most every 10 minutes).
export async function liveApp() {
  if (live.v && Date.now() - live.at < live.ttl) return live.v;
  for (let i = 0; i < APP_RELEASES.length; i++) {
    const rel = APP_RELEASES[i];
    if (i === APP_RELEASES.length - 1) { live = { at: Date.now(), ttl: 2 * 60000, v: rel }; return rel; }
    // The newest version being out is stable (10 minutes). While a newer one is still being built an older one is offered, so look again every minute: the new one shows up shortly after its installers land on GitHub.
    if (await released(rel.version)) { live = { at: Date.now(), ttl: i === 0 ? 10 * 60000 : 60000, v: rel }; return rel; }
  }
  return APP;
}
let liveW = { at: 0, ttl: 0, v: null };
async function releasedWindows(rel) {
  const d = windowsAppDownloads(rel);
  try {
    const r = await fetch(d.windows, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    return r.status === 200 || (r.status >= 300 && r.status < 400);
  } catch { return null; }
}
// Windows can move ahead independently; Mac continues to use the shared release list above.
export async function liveWindowsApp() {
  if (liveW.v && Date.now() - liveW.at < liveW.ttl) return liveW.v;
  for (let i = 0; i < WINDOWS_APP_RELEASES.length; i++) {
    const rel = WINDOWS_APP_RELEASES[i];
    if (i === WINDOWS_APP_RELEASES.length - 1) {
      const v = windowsAppDownloads(rel); liveW = { at: Date.now(), ttl: 2 * 60000, v }; return v;
    }
    const ready = await releasedWindows(rel);
    if (ready) {
      const v = windowsAppDownloads(rel); liveW = { at: Date.now(), ttl: i === 0 ? 10 * 60000 : 60000, v }; return v;
    }
  }
  const v = windowsAppDownloads(WINDOWS_APP_RELEASES[WINDOWS_APP_RELEASES.length - 1]);
  liveW = { at: Date.now(), ttl: 2 * 60000, v }; return v;
}

// Newest first. for: 'website' | 'app' (laptop app) | 'android' | 'ipad' | 'helper' (Print Helper).
// Keep titles and items in plain client language (no markdown, hex codes, or internal symbols). Put technical notes in docs/dev-changelog.md.
export const NOTES = [
  {
    date: '2027-01-02', title: 'iPad & iPhone 1.1.142 & Website: the Qirui QR-368BT stops after each photo and no longer repeats it', for: ['ipad', 'website'], ipad: '1.1.142',
    items: [
      '🖨️ Qirui QR-368BT: no more long blank paper after a photo, and the last photo no longer prints again when you load new paper. A client checked this on her own printer.',
      '✂️ Much less blank paper at the end: about 1 cm after the last printed line, instead of about 3 cm. The last 1 cm is added by the printer itself.',
      '⚙️ Nothing to set. The booth now picks the right print mode for the QR-368BT by itself, even if you chose another one before.',
      '🧾 Other receipt and label printers print as before.',
      '🧪 The shorter space has not been tried on a real printer yet. Before an event, please print one test and check that the whole design comes out.'
    ]
  },
  {
    date: '2027-01-02', title: 'Laptop app 1.1.216: your booth phone stays connected, and the booth Wi-Fi no longer restarts by itself', for: ['app'], app: '1.1.216',
    items: [
      '📱 Fixed: the phone that confirms GCash payments or sends reprints could say Can’t reach the booth in the middle of a session, even on the booth Wi-Fi. The laptop was restarting the booth Wi-Fi to clear idle guest phones.',
      '📶 Auto-clear idle phones is removed. Windows cannot drop just one phone, so clearing always dropped your own booth phone and iPad too. The booth Wi-Fi now stays on through the whole event.',
      '👥 Up to 20 phones can join at once, your booth phone and booth iPad included. Some laptop Wi-Fi cards take only 8. Setup, 6 Share shows how many are on.',
      '🧹 When it is full, tap Clear idle phones in Setup, 6 Share, between guests. Every phone drops for a few seconds, then your booth phone connects again. For bigger crowds, use a pocket router.',
      '🔄 If the Wi-Fi does drop for a moment, the booth phone connects again by itself within a few seconds. Keep the page open, no need to reload it.',
      '🖥️ The iPad guest screen also notices a lost connection sooner and comes back by itself.',
      '💡 For the steadiest booth Wi-Fi, disconnect the laptop from the venue Wi-Fi, and turn mobile data off on the booth phone.',
      '🧪 This was tested on a simulated booth Wi-Fi. Before an event, please run one full session with your own laptop and phone.'
    ]
  },
  {
    date: '2027-01-02', title: 'iPad & iPhone 1.1.141 & Website: first fix for Qirui and similar Bluetooth label printers', for: ['ipad', 'website'], ipad: '1.1.141',
    items: [
      '🖨️ Our first fix for Bluetooth label printers that roll out long blank paper, or print the last photo again when you load new paper.',
      '⚠️ On the Qirui QR-368BT this was not enough. Please update to iPad 1.1.142, which fixes it for that printer.',
      '🔁 AiYin, Beeprt and other label printers: please print a test and load new paper. If the last photo prints again, set Picture mode to Label — CPCL in Setup, Printer.'
    ]
  },
  {
    date: '2027-01-02', title: 'Android 1.2.138: holding the screen in a photo session only shows Online and Offline', for: ['android', 'website'], android: '1.2.138',
    items: [
      '👆 Android tablet app: when you press and hold the screen during a photo session, the pop-up now has only Online, Offline and Cancel.',
      '🖥️ The other choices, such as the laptop guest screen, the website address, opening by itself and tablet settings, no longer show there. To use them, go to Setup and press and hold an empty spot.',
      '🔒 Tip: use Lock booth during an event. While the booth is locked, holding the screen shows nothing at all.',
      '🧪 This was tested with a simulated tablet only. Before an event, please try it once on your own tablet.'
    ]
  },
  {
    date: '2027-01-01', title: 'Android 1.2.137: a Canon SELPHY prints exactly the number of copies you set', for: ['android', 'website'], android: '1.2.137',
    items: [
      '🖨️ Canon SELPHY printing straight from an Android tablet: 1 copy is now 1 sheet, 2 copies are 2 sheets. Some booths got two sheets for every session.',
      '🔎 If the printer does not confirm a photo, the booth now says to look at the printer first. Press Print again only if nothing comes out.',
      '📲 Auto-print with the Sharing Station on: each guest now gets one print on a tablet, not two.',
      '💻 The laptop app and Print Helper already printed the right number, so nothing changes there.',
      '🧪 This was tested with a simulated printer only. Before an event, please print a test with 1 copy and one with 2 copies, and count the sheets.'
    ]
  },
  {
    date: '2027-01-01', title: 'iPad & iPhone 1.1.140, Android 1.2.136 and Roving DSLR Bridge 1.1.17 (Android) / 1.0.13 (iPhone & iPad): roving photos go straight to the Photographer Desk on your iPad', for: ['ipad', 'android'], ipad: '1.1.140', android: '1.2.136',
    items: [
      '📷 The Photographer Desk on the iPad can now receive photos straight from the Roving DSLR Bridge. No internet and no laptop needed.',
      '📶 How: turn on the hotspot of the phone that runs the bridge, join it in iPad Settings, Wi-Fi, then open Photographer Desk, Connect & QR and scan the QR with the bridge app. The same Wi-Fi for both works too.',
      '🔄 The QR appears by itself when the iPad joins the hotspot, and changes by itself on another Wi-Fi.',
      '🙂 Photos that arrive while guests are in a session wait, and show in the desk right after.',
      '📱 Update the Roving DSLR Bridge too: sending to an iPad or laptop that joined the phone\'s own hotspot is more reliable.',
      'ℹ️ The Photographer desk extra must be on for your code. Keep the booth app open on the iPad while you shoot.',
      '🧪 This was tested with a simulated iPad only. Before an event, please connect your own iPad and phone and take a few test photos.'
    ]
  },
  {
    date: '2026-12-31', title: 'Desktop 1.1.215, Android 1.2.135, iPad & iPhone 1.1.139 & Website: 14 new designs, and the design list opens much faster', for: ['website', 'app', 'android', 'ipad'], app: '1.1.215', android: '1.2.135', ipad: '1.1.139',
    items: [
      '🎟️ New group in Ready designs: Tickets & Retro. It has a movie ticket, an airmail letter, a barcode ticket, an event stub, a music player and big poster lettering.',
      '🎆 Five new New Year designs: gold pennants, black and gold countdown, black ink, paper white, and blue sparkle on a sideways 4R. The year fills in by itself.',
      '📰 Two newspaper strips for 2×6 paper, and a candy stripe Christmas strip with a gingerbread man and a snowman.',
      '✏️ Tap Edit text on a design to change its words, such as Best seats in the house. Your event name, date and colours work as usual, and you can use these designs on strips, 4R sheets and sideways layouts.',
      '⚡ The design list is faster: what is on your screen is drawn first, and a group you opened before comes back almost at once. Your prints look the same as before.',
      '🧪 This was tested on simulated screens. Before an event, please print one test of the design you picked.'
    ]
  },
  {
    date: '2026-12-31', title: 'Laptop app 1.1.214: put your layouts in folders, so guests pick the right one', for: ['app'], app: '1.1.214',
    items: [
      '📁 New, only if you want it: Put layouts in folders. Guests pick a folder first, such as Package A, then see only the layouts inside it. Handy when your layouts look alike.',
      '👆 In Setup, Layout, switch on Put layouts in folders. Type a name for each folder and tick its layouts. It only shows when guests have two or more layouts to choose from.',
      '✅ Folders start switched off, so nothing changes for your guests until you turn them on. Layouts you forget to put in a folder show under Other layouts.',
      '👀 Tap See what guests see to check it first.',
      '🧪 This was tested on simulated screens. Before an event, please run one full session on your own booth.'
    ]
  },
  {
    date: '2026-12-31', title: 'Android 1.2.134: the saved photo is now the moment of the flash, plus layout folders', for: ['android'], android: '1.2.134',
    items: [
      '📸 Fixed: if guests moved right after the flash, a later photo could be saved. Now the picture from the flash is kept.',
      '✋ With Screen flash on, the screen stays white a little longer and says Hold still until the camera has its photo. This is usually about one second.',
      '🔎 When guests hold still, you get the full-size photo as before. When they move, the flash picture is used, which is a little less sharp. Asking guests to hold their pose gives the best prints.',
      '📁 New, only if you want it: Put layouts in folders. Guests pick a folder first, such as Package A, then see only the layouts inside it. Handy when your layouts look alike.',
      '👆 In Setup, Layout, switch on Put layouts in folders. Type a name for each folder and tick its layouts. It only shows when guests have two or more layouts to choose from.',
      '✅ Folders start switched off, so nothing changes for your guests until you turn them on. Layouts you forget to put in a folder show under Other layouts.',
      '🧪 This was tested with a simulated camera. Before an event, please run one full session on your own tablet.'
    ]
  },
  {
    date: '2026-12-31', title: 'iPad & iPhone 1.1.138: the saved photo is now the moment of the flash, plus layout folders', for: ['ipad'], ipad: '1.1.138',
    items: [
      '📸 Fixed: if guests moved right after the flash, a later photo could be saved. Now the picture from the flash is kept.',
      '✋ With Screen flash on, the screen stays white a little longer and says Hold still until the camera has its photo. This is usually about one second.',
      '🔎 When guests hold still, you get the full-size photo as before. When they move, the flash picture is used, which is a little less sharp. Asking guests to hold their pose gives the best prints.',
      '📁 New, only if you want it: Put layouts in folders. Guests pick a folder first, such as Package A, then see only the layouts inside it. Handy when your layouts look alike.',
      '👆 In Setup, Layout, switch on Put layouts in folders. Type a name for each folder and tick its layouts. It only shows when guests have two or more layouts to choose from.',
      '✅ Folders start switched off, so nothing changes for your guests until you turn them on. Layouts you forget to put in a folder show under Other layouts.',
      '🧪 This was tested with a simulated camera. Before an event, please run one full session on your own iPad.'
    ]
  },
  {
    date: '2026-12-31', title: 'Website: put your layouts in folders, so guests pick the right one', for: ['website'],
    items: [
      '📁 New, only if you want it: Put layouts in folders. Guests pick a folder first, such as Package A, then see only the layouts inside it. Handy when your layouts look alike.',
      '👆 In Setup, Layout, switch on Put layouts in folders. Type a name for each folder and tick its layouts. It only shows when guests have two or more layouts to choose from.',
      '✅ It starts switched off, so nothing changes for your guests until you turn it on. Layouts you forget to put in a folder show under Other layouts.',
      '👀 Tap See what guests see to check it first.',
      '🧪 This was tested on simulated screens. Before an event, please run one full session on your own booth.'
    ]
  },
  {
    date: '2026-12-31', title: 'iPad and Android tablets: the saved photo is now the moment of the flash', for: ['website'],
    items: [
      '📸 Fixed: on an iPad or Android tablet, if guests moved right after the flash, a later photo could be saved. Now the picture from the flash is kept.',
      '✋ With Screen flash on, the screen stays white a little longer and says Hold still until the camera has its photo. This is usually about one second.',
      '🔎 When guests hold still, you get the full-size photo as before. When they move, the flash picture is used, which is a little less sharp. Asking guests to hold their pose gives the best prints.',
      '🧪 This was tested with a simulated camera. Before an event, please run one full session on your own tablet.'
    ]
  },
  {
    date: '2026-12-31', title: 'Laptop app 1.1.213: new Sharpen before printing, for crisper prints', for: ['app'], app: '1.1.213',
    items: [
      '🔎 New: Sharpen before printing. In Setup, Printer, All settings, open Fine-tune print, then Quality & paper. Pick Off, Low, Medium or High for each printer. It works on every photo printer.',
      '🖨️ Not sure which one? Take a photo, then tap Print all 4 on one sheet. Compare them on your own paper and tap the one you like best.',
      '✅ Off is the starting choice, so your prints stay as they are until you turn it on. Medium is a good first try for Epson and Canon ink printers.',
      '📱 It changes the print only. Colours and guests’ digital photos stay the same. Receipt and Instax printers do not use it.',
      '🧪 This has not been tried on a real printer yet. Please print the test sheet before an event. High can make skin and dark photos look rough.'
    ]
  },
  {
    date: '2026-12-31', title: 'Android 1.2.133: new Sharpen before printing, for crisper prints', for: ['android'], android: '1.2.133',
    items: [
      '🔎 New: Sharpen before printing. In Setup, Printer, All settings, open Fine-tune print, then Quality & paper. Pick Off, Low, Medium or High for each printer. It works on every photo printer.',
      '🖨️ Not sure which one? Take a photo, then tap Print all 4 on one sheet. Compare them on your own paper and tap the one you like best.',
      '✅ Off is the starting choice, so your prints stay as they are until you turn it on. Medium is a good first try for Epson and Canon ink printers.',
      '📱 It changes the print only. Colours and guests’ digital photos stay the same. Receipt and Instax printers do not use it.',
      '👆 New: move the OK to post on social media tick. Open Setup, Session, Welcome, Button & text, then tap Top, Middle or Bottom, or drag it on the Live preview.',
      '🔧 Fixed: a guest who ticked OK to post, then took longer than 45 seconds to pay or choose a layout, was saved as private.',
      '🧪 This has not been tried on a real printer yet. Please print the test sheet before an event. High can make skin and dark photos look rough.'
    ]
  },
  {
    date: '2026-12-31', title: 'iPad & iPhone 1.1.137: new Sharpen before printing, for crisper prints', for: ['ipad'], ipad: '1.1.137',
    items: [
      '🔎 New: Sharpen before printing. In Setup, Printer, All settings, open Fine-tune print, then Quality & paper. Pick Off, Low, Medium or High for each printer. It works on every photo printer.',
      '🖨️ Not sure which one? Take a photo, then tap Print all 4 on one sheet. Compare them on your own paper and tap the one you like best.',
      '✅ Off is the starting choice, so your prints stay as they are until you turn it on. Medium is a good first try for Epson and Canon ink printers.',
      '📱 It changes the print only. Colours and guests’ digital photos stay the same. Receipt and Instax printers do not use it.',
      '👆 New: move the OK to post on social media tick. Open Setup, Session, Welcome, Button & text, then tap Top, Middle or Bottom, or drag it on the Live preview.',
      '🔧 Fixed: a guest who ticked OK to post, then took longer than 45 seconds to pay or choose a layout, was saved as private.',
      '🧪 This has not been tried on a real printer yet. Please print the test sheet before an event. High can make skin and dark photos look rough.'
    ]
  },
  {
    date: '2026-12-31', title: 'Website: new Sharpen before printing, for crisper prints', for: ['website'],
    items: [
      '🔎 New: Sharpen before printing. In Setup, Printer, All settings, open Fine-tune print, then Quality & paper. Pick Off, Low, Medium or High for each printer. It works on every photo printer.',
      '🖨️ Not sure which one? Take a photo, then tap Print all 4 on one sheet. Compare them on your own paper and tap the one you like best.',
      '✅ Off is the starting choice, so your prints stay as they are until you turn it on. Medium is a good first try for Epson and Canon ink printers.',
      '📱 It changes the print only. Guests’ digital photos stay the same. Receipt and Instax printers do not use it.',
      '🧪 This has not been tried on a real printer yet. Please print the test sheet before an event. High can make skin and dark photos look rough.'
    ]
  },
  {
    date: '2026-12-31', title: 'Laptop app 1.1.212: your guests now see everything on the guest screen', for: ['app'], app: '1.1.212',
    items: [
      '✅ Using a laptop with a second monitor? The OK to post on social media tick now shows on the guest screen, small and near the top, so it no longer covers your design or the filters. It is no longer on the laptop while the guest screen is open.',
      '👆 New: put that tick where you want it. Open Setup, 7 Session, Welcome, Button & text, then tap Top, Middle or Bottom, or drag it on the Live preview. It works on one-screen booths too, and it keeps clear of the Start, Look and Lock buttons.',
      '⭐ The 1 to 5 star rating now shows on the guest screen too.',
      '🖨️ If you print first and show the QR after, guests now see that their photo is printing. Done waits, so nobody leaves before their QR code shows.',
      '📱 Using a Sharing Station? The Photos Ready message now shows on the guest screen.',
      '🔧 Fixed: a guest who ticked OK to post, then took longer than 45 seconds to pay or choose a layout, was saved as private.',
      '🔧 Fixed: when the internet was down, the guest screen kept saying Saving your photo.',
      '🧪 This was tested on simulated screens. Before an event, please run one full session on your own guest screen.'
    ]
  },
  {
    date: '2026-12-31', title: 'Website booth: your guests now see everything on the guest screen', for: ['website'],
    items: [
      '✅ Using a laptop with a second monitor? The OK to post on social media tick now shows on the guest screen, small and near the top, so it no longer covers your design or the filters. It is no longer on the laptop while the guest screen is open.',
      '👆 New: put that tick where you want it. Open Setup, 7 Session, Welcome, Button & text, then tap Top, Middle or Bottom, or drag it on the Live preview. It works on one-screen booths too, and it keeps clear of the Start, Look and Lock buttons.',
      '⭐ The 1 to 5 star rating now shows on the guest screen too.',
      '🖨️ If you print first and show the QR after, guests now see that their photo is printing. Done waits, so nobody leaves before their QR code shows.',
      '📱 Using a Sharing Station? The Photos Ready message now shows on the guest screen.',
      '🔧 Fixed: a guest who ticked OK to post, then took longer than 45 seconds to pay or choose a layout, was saved as private.',
      '🔧 Fixed: when the internet was down, the guest screen kept saying Saving your photo.'
    ]
  },
  {
    date: '2026-12-30', title: 'Laptop app 1.1.211: paper size and printer for each layout, a simpler Printer step, and keychain packages', for: ['app'], app: '1.1.211',
    items: [
      '📄 Each layout and each of your own frames can now have its own paper size. For example, the newspaper on A4 and your frames on 4R. Setting A4 on one no longer changes the others.',
      '🖨️ New: a layout or frame can have its own printer too. If you leave it on Automatic, the printer follows the paper size as before.',
      '👆 To set it, open Setup, 2 Layout, tap a layout or frame, then choose the size and printer below. Use for all my frames sets every frame in one tap.',
      '🔧 If your frames still come out on A4 after the update, open Setup, 4 Printer and tap 4R once.',
      '⚙️ Setup, 4 Printer now opens in Simple: paper, printer, what happens after each session, and a test page. For borderless, colour, strip cutting or alignment, tap All settings. Your saved settings have not changed.',
      '🔧 Fixed: Copy all settings from Printer 1 could copy from the strip printer, or copy nothing. If you used that button before, please check that printer and copy again.',
      '🔑 New: sell Strip + keychain or Keychain only as its own package. In Setup, Session, Payments, turn on Multiple payment options, then tap the button for it and type your price.',
      '📐 Fixed: Decorate your photo now fits every screen, upright or on its side, also when the tablet uses large text.',
      '🧪 This was tested with simulated printers. Before an event, please print one of each paper size on your own printer.'
    ]
  },
  {
    date: '2026-12-30', title: 'Android 1.2.132: paper size and printer for each layout, a simpler Printer step, and keychain packages', for: ['android'], android: '1.2.132',
    items: [
      '📄 Each layout and each of your own frames can now have its own paper size. For example, the newspaper on A4 and your frames on 4R. Setting A4 on one no longer changes the others.',
      '🖨️ New: a layout or frame can have its own printer too. If you leave it on Automatic, the printer follows the paper size as before.',
      '👆 To set it, open Setup, 2 Layout, tap a layout or frame, then choose the size and printer below. Use for all my frames sets every frame in one tap.',
      '🔧 If your frames still come out on A4 after the update, open Setup, 4 Printer and tap 4R once.',
      '⚙️ Setup, 4 Printer now opens in Simple: paper, printer, what happens after each session, and a test page. For borderless, colour, strip cutting or alignment, tap All settings. Your saved settings have not changed.',
      '🔧 Fixed: Copy all settings from Printer 1 could copy from the strip printer, or copy nothing. If you used that button before, please check that printer and copy again.',
      '🔑 New: sell Strip + keychain or Keychain only as its own package. In Setup, Session, Payments, turn on Multiple payment options, then tap the button for it and type your price.',
      '📐 Fixed: Decorate your photo now fits every screen, upright or on its side, also when the tablet uses large text.',
      '🧪 This was tested with simulated printers. Before an event, please print one of each paper size on your own printer.'
    ]
  },
  {
    date: '2026-12-30', title: 'iPad & iPhone 1.1.136: paper size and printer for each layout, a simpler Printer step, and keychain packages', for: ['ipad'], ipad: '1.1.136',
    items: [
      '📄 Each layout and each of your own frames can now have its own paper size. For example, the newspaper on A4 and your frames on 4R. Setting A4 on one no longer changes the others.',
      '🖨️ New: a layout or frame can have its own printer too. If you leave it on Automatic, the printer follows the paper size as before.',
      '👆 To set it, open Setup, 2 Layout, tap a layout or frame, then choose the size and printer below. Use for all my frames sets every frame in one tap.',
      '📱 If your iPad prints only through Apple’s own print screen, you still choose the printer there.',
      '🔧 If your frames still come out on A4 after the update, open Setup, 4 Printer and tap 4R once.',
      '⚙️ Setup, 4 Printer now opens in Simple: paper, printer, what happens after each session, and a test page. For borderless, colour, strip cutting or alignment, tap All settings. Your saved settings have not changed.',
      '🔧 Fixed: Copy all settings from Printer 1 could copy from the strip printer, or copy nothing. If you used that button before, please check that printer and copy again.',
      '🔑 New: sell Strip + keychain or Keychain only as its own package. In Setup, Session, Payments, turn on Multiple payment options, then tap the button for it and type your price.',
      '📐 Fixed: Decorate your photo now fits every screen, upright or on its side, also when the tablet uses large text.',
      '🧪 This was tested with simulated printers. Before an event, please print one of each paper size on your own printer.'
    ]
  },
  {
    date: '2026-12-30', title: 'Website booth: each layout can have its own paper size and printer', for: ['website'],
    items: [
      '📄 Each layout and each of your own frames can now have its own paper size. For example, the newspaper on A4 and your frames on 4R. Setting A4 on one no longer changes the others.',
      '🖨️ New: a layout or frame can have its own printer too. If you leave it on Automatic, the printer follows the paper size as before.',
      '👆 To set it, open Setup, 2 Layout, tap a layout or frame, then choose the size and printer below. Use for all my frames sets every frame in one tap.',
      '🔧 If your frames still come out on A4 after the update, open Setup, 4 Printer and tap 4R once.',
      '🧪 This was tested with simulated printers. Before an event, please print one of each paper size on your own printer.'
    ]
  },
  {
    date: '2026-12-30', title: 'Website booth: sell Strip + keychain as its own package, with Coloured and Receipt in groups', for: ['website'],
    items: [
      '🔑 New: sell Strip + keychain as its own package. In Setup, Session, Payments, turn on Multiple payment options, tap + Strip + keychain, then type your price.',
      '🖼️ The template is made for you from your own strip design. On the package you can choose another strip, another keychain design, and 1 or 2 keychains per sheet.',
      '👆 There are buttons for Strip, 4R photo, Keychain only and Receipt too. Each one fills in the name and print size for you.',
      '🎨 When you sell both Coloured and Receipt and have 3 or more options, guests now see them under two headings on the payment screen.',
      '✅ Once you sell a keychain package, guests who pay for Strips only no longer see your keychain templates. Your other options and prices stay as they are.',
      '🧹 If Option 1 and Option 2 are still in your list and you do not sell them, tap Remove on each.',
      '📱 The Laptop app has this from version 1.1.211, Android from 1.2.132 and iPad from 1.1.136. Please update before you sell keychain packages there.',
      '🧪 This has not been printed on a real booth yet. Before an event, please pay for one Strip + keychain yourself, print it, and check that the keychain fits your acrylic.'
    ]
  },
  {
    date: '2026-12-30', title: 'Website booth: the Printer step in Setup is now simpler', for: ['website'],
    items: [
      '🖨️ Setup, 4 Printer now opens in Simple: choose the paper, choose the printer, set what happens after each session, and print a test page. The pop-up that showed the same settings twice is gone.',
      '⚙️ Looking for borderless, colour, strip cutting or print alignment? Tap All settings at the top, then look under Fine-tune print. Your saved settings have not changed.',
      '👥 If you use a second printer, a separate strip printer or a print station, it still shows in Simple.',
      '🔧 Fixed: Copy all settings from Printer 1 could copy from the strip printer, or copy nothing, when strips had their own printer. If you used that button before, please check that printer and copy again.',
      '🧪 This was tested with simulated printers. Before an event, please print one test page on your own printer.'
    ]
  },
  {
    date: '2026-12-30', title: 'Website booth: Decorate your photo now fits every screen', for: ['website'],
    items: [
      '📐 Fixed: on some tablets the words on Decorate your photo were on top of each other, and Preview and Finish & Save were cut off. The screen now adjusts itself to your phone, tablet, laptop or TV, upright or on its side, also when the tablet uses large text.',
      '🔄 Turn the tablet while a guest is decorating and the buttons arrange themselves again. The stickers stay where they are.',
      '👆 Bigger screens now get bigger buttons, and photo strips leave more room for stickers.',
      '🧪 This was tested on simulated screens, not on every tablet. Before an event, please add one sticker on your own tablet and tap Finish & Save.'
    ]
  },
  {
    date: '2026-12-30', title: '360 Arm Cam 1.0.23 for Android: stays connected to your laptop and Sharing Station', for: ['android'],
    items: [
      '📶 Fixed: when the booth Wi-Fi has no internet and mobile data is on, the 360 phone no longer loses the laptop.',
      '🔴 When the Sharing Station loses the booth, it now says Connection to the booth lost, Reconnecting, instead of looking as if all is well. It comes back by itself.',
      '🚫 The guest QR no longer shows an address that guests cannot open. With no Wi-Fi it says No QR yet, and the QR comes back when the Wi-Fi does.',
      '⬇️ To update, install the new version from the Downloads page, over your current 360 app. You do not need to enter your code again.',
      '🧪 This was tested on a simulated phone, not a real one yet. Before an event, please do one spin, scan the QR with another phone, then turn the Wi-Fi off and on once.'
    ]
  },
  {
    date: '2026-12-30', title: '360 Arm Cam 1.0.20 for iPhone and iPad: the QR and Sharing Station keep working after you leave the app', for: ['ipad'],
    items: [
      '🔄 Fixed: after a call, a locked screen or another app, the guest QR and the Sharing Station could stop working. They now come back when you return to the 360 app.',
      '📤 Fixed: a video that could not reach the laptop is now sent again by itself when the laptop is back.',
      '🔴 When the Sharing Station loses the booth, it now says Connection to the booth lost, Reconnecting, instead of looking as if all is well. It comes back by itself.',
      '🚫 On the GoPro’s Wi-Fi, the app now says No QR yet instead of showing a QR that guests cannot open.',
      '📲 To get it, install it over your current 360 Arm Cam with Sideloadly and the same Apple ID. You do not need to enter your code again.',
      '🧪 This was tested on a simulated iPhone, not a real one yet. Before an event, please do one spin, scan the QR with another phone, then open another app and come back.'
    ]
  },
  {
    date: '2026-12-30', title: 'Laptop app 1.1.210: Sharing Station and TV wall come back after a lost connection', for: ['app'], app: '1.1.210',
    items: [
      '🔴 When the Sharing Station loses the booth, it now says Connection to the booth lost, Reconnecting, instead of looking as if all is well. It comes back by itself.',
      '📺 Fixed: the TV wall no longer stays dark after a lost connection. The next video starts when the booth answers again.',
      '📱 Using 360 Arm Cam with your laptop? Please update the 360 app on your phone too.',
      '🧪 This has not been tried at a real event yet. Before an event, please open the Sharing Station and turn its Wi-Fi off and on once.'
    ]
  },
  {
    date: '2026-12-30', title: 'Android 1.2.131: 360 phones stay connected to the laptop and Sharing Station', for: ['android'], android: '1.2.131',
    items: [
      '📶 Fixed in 360: when the booth Wi-Fi has no internet and mobile data is on, the 360 phone no longer loses the laptop.',
      '🔄 Fixed in 360: the Sharing Station and guest QR no longer stop when the phone or tablet is low on memory.',
      '🔴 When the Sharing Station loses the booth, it now says Connection to the booth lost, Reconnecting, instead of looking as if all is well. It comes back by itself.',
      '🚫 The 360 guest QR no longer shows an address that guests cannot open. With no Wi-Fi it says No QR yet.',
      '🧪 This was tested on a simulated phone, not a real one yet. Before an event, please do one spin, scan the QR with another phone, then turn the Wi-Fi off and on once.'
    ]
  },
  {
    date: '2026-12-30', title: 'iPad & iPhone 1.1.135: 360 videos are sent again by themselves', for: ['ipad'], ipad: '1.1.135',
    items: [
      '📤 Fixed in 360: a video that could not reach the laptop is now sent again by itself when the laptop is back.',
      '🔴 When the Sharing Station loses the booth, it now says Connection to the booth lost, Reconnecting, instead of looking as if all is well. It comes back by itself.',
      '🚫 On the GoPro’s Wi-Fi, the 360 now says No QR yet instead of showing a QR that guests cannot open.',
      '🧪 This was tested on a simulated iPhone, not a real one yet. Before an event, please do one spin, scan the QR with another phone, then open another app and come back.'
    ]
  },
  {
    date: '2026-12-29', title: 'Laptop app 1.1.209: voices and frames for the Video guestbook, and strip prints at the right size', for: ['app'], app: '1.1.209',
    items: [
      '🎙️ New for the Video guestbook: a voice can welcome guests before the countdown and thank them after they save. It is never in their video. Open Setup, 5 Extras, Video guestbook, then Voice prompts. Type your own words or upload a recording of up to 15 seconds.',
      '⏳ Ready-made voices are in the list too. They need internet the first time you choose one. If the list is still empty, please check again later or use your own words or recording.',
      '🖼️ New for the Video guestbook: put a frame on every video. Choose one of six designs, or upload your own (up to 8). With several of your own, each guest gets the next one. Voices and frames are off until you turn them on.',
      '✂️ Fixed: on a printer that cuts the sheet, such as DNP, two-strip prints no longer come out tiny in the middle of the paper when Photo size on paper is 2×6.',
      '🔁 Fixed: reprints on 2×6 paper now come out at the right size and are cut like the first print. A two-strip sheet from an older event prints whole, so please cut that one by hand.',
      '📷 Fixed: roving photos and photos from a watched folder are no longer skipped when the file was still being saved. The booth tries again until the photo is in.',
      '✅ Fixed: when you choose No QR, the QR code is now hidden on a wide (landscape) screen too.',
      '🍎 On a Mac, this version also brings everything new in 1.1.207 and 1.1.208.',
      '🧪 This has not been tried on a real booth or DNP printer yet. Before an event, please record one test message, and print and reprint one strip.'
    ]
  },
  {
    date: '2026-12-29', title: 'Android 1.2.130: voices and frames for the Video guestbook, printers that reconnect, and roving photos that all arrive', for: ['android'], android: '1.2.130',
    items: [
      '🎙️ New for the Video guestbook: a voice can welcome guests before the countdown and thank them after they save. It is never in their video. Open Setup, 5 Extras, Video guestbook, then Voice prompts. Type your own words or upload a recording of up to 15 seconds.',
      '⏳ Ready-made voices are in the list too. They need internet the first time you choose one. If the list is still empty, please check again later or use your own words or recording.',
      '🖼️ New for the Video guestbook: put a frame on every video. Choose one of six designs, or upload your own (up to 8). With several of your own, each guest gets the next one. Voices and frames are off until you turn them on.',
      '🔌 Fixed: a saved USB printer that was unplugged or switched off now reconnects by itself. You do not need to remove it and add it again.',
      '📷 Fixed: roving photos no longer stay behind on the camera’s SD card. The app keeps trying until each photo is saved, and gets the ones taken while the camera was disconnected.',
      '✂️ Fixed: on a printer that cuts the sheet, such as DNP, two-strip prints no longer come out tiny in the middle of the paper when Photo size on paper is 2×6.',
      '🔁 Fixed: a reprint is now cut by the photo you are printing, not by the template that is open. To reprint an older two-strip sheet and have it cut, open a two-strip template first.',
      '✅ Fixed: when you choose No QR, the QR code is now hidden on a wide (landscape) screen too.',
      '🧪 This has not been tried on a real tablet, camera or printer yet. Before an event, please record one test message, unplug your printer and plug it in again, then print one photo and one strip.'
    ]
  },
  {
    date: '2026-12-29', title: 'iPad & iPhone 1.1.134: AirDrop button for guests, voices and frames for the Video guestbook, and printers that reconnect', for: ['ipad'], ipad: '1.1.134',
    items: [
      '📲 New: guests with an iPhone can AirDrop their photo and GIF straight from the booth, even with no internet. The button is on the result screen, and on the thank-you screen of the Video guestbook.',
      '⚙️ To turn it on: open Setup, 7 Session, Result & QR, then QR, timer & sharing, and tick AirDrop button for guests. It is off until you turn it on. The same switch is in 5 Extras, Video guestbook.',
      '👋 Guests who are not in your contacts must set AirDrop to Everyone for 10 Minutes on their iPhone. The booth shows them how. On newer iPhones they may also be asked for an AirDrop code. Android guests still use the QR code.',
      '🎙️ New for the Video guestbook: a voice can welcome guests before the countdown and thank them after they save. It is never in their video. Open Setup, 5 Extras, Video guestbook, then Voice prompts. Type your own words or upload a recording of up to 15 seconds.',
      '⏳ Ready-made voices are in the list too. They need internet the first time you choose one. If the list is still empty, please check again later or use your own words or recording.',
      '🖼️ New for the Video guestbook: put a frame on every video. Choose one of six designs, or upload your own (up to 8). With several of your own, each guest gets the next one. Voices and frames are off until you turn them on.',
      '🖨️ Fixed: a saved printer now reconnects by itself after it was switched off or got a new Wi-Fi address. You do not need to remove it and add it again.',
      '✂️ Fixed: on a printer that cuts the sheet, such as DNP, two-strip prints no longer come out tiny in the middle of the paper when Photo size on paper is 2×6.',
      '✅ Fixed: when you choose No QR, the QR code is now hidden on a wide (landscape) screen too.',
      '🧪 These changes have not been tried on a real iPad yet. Before an event, please send one AirDrop photo to an iPhone (with Guided Access on if you use it), record one test message, and make one print.'
    ]
  },
  {
    date: '2026-12-29', title: 'Roving DSLR Bridge 1.1.16 (Android) and 1.0.12 (iPhone & iPad): no more photos left on the SD card, and printers that reconnect', for: ['android', 'ipad'],
    items: [
      '📷 Fixed: some photos stayed on the camera’s SD card and never reached the app. The app now keeps trying until each photo is saved, by cable and by Wi-Fi.',
      '🔄 If the camera disconnects or goes to sleep, it reconnects by itself, and the app gets the photos you took in the meantime. This works for up to 3 hours after a disconnect.',
      '🔔 The app now tells you when a photo could not be copied, or when the camera saves RAW only. Set the camera to JPEG or RAW + JPEG.',
      '🖨️ Fixed: a saved printer works again after it was switched off or unplugged. You do not need to remove it and add it again.',
      '💾 When the laptop is out of reach, a full-size copy of each photo is now kept on the phone or tablet.',
      '⬇️ To update, install the new version from the Downloads page.',
      '🧪 This was tested with a simulated Canon and Nikon only, not a real camera or printer. Before an event, please take about 10 test photos, unplug the camera once, and make one print.'
    ]
  },
  {
    date: '2026-12-29', title: 'Website booth: voices and frames for the Video guestbook, and No QR on every screen', for: ['website'],
    items: [
      '🎙️ New for the Video guestbook: a voice can welcome guests before the countdown and thank them after they save. It is never in their video. Open Setup, 5 Extras, Video guestbook, then Voice prompts. Type your own words or upload a recording of up to 15 seconds.',
      '⏳ Ready-made voices are in the list too. They need internet the first time you choose one. If the list is still empty, please check again later or use your own words or recording.',
      '🖼️ New for the Video guestbook: put a frame on every video. Choose one of six designs, or upload your own (up to 8). With several of your own, each guest gets the next one. Voices and frames are off until you turn them on.',
      '✅ Fixed: when you choose No QR in Setup, 7 Session, Result & QR, the QR code is now hidden on laptops and landscape tablets too. Before, it was only hidden on narrow screens.',
      '📲 New on iPad and iPhone: an AirDrop button for guests. Turn it on in Setup, 7 Session, Result & QR, then QR, timer & sharing.'
    ]
  },
  {
    date: '2026-12-28', title: 'Laptop app 1.1.208: Video guestbook only is now in Extras', for: ['app'], app: '1.1.208',
    items: [
      '🎥 Changed: Video guestbook only is now in one place. Open Setup, 5 Extras, Video guestbook and tick Video guestbook only (no photos). The two buttons at the top of Setup are gone.',
      '↩️ A message now tells you how to go back: to show the photo booth again, open Setup, Guestbook and untick it. Your designs and settings are kept.',
      '✅ A device that is already a video guestbook only stays that way after the update.',
      '🍎 On a Mac, this version also brings everything new in 1.1.207.',
      '🧪 This has not been tried on a real laptop booth yet. Before an event, please turn it on and off once and record one test message.'
    ]
  },
  {
    date: '2026-12-28', title: 'Android 1.2.129: Video guestbook only is now in Extras', for: ['android'], android: '1.2.129',
    items: [
      '🎥 Changed: Video guestbook only is now in one place. Open Setup, 5 Extras, Video guestbook and tick Video guestbook only (no photos). The two buttons at the top of Setup are gone.',
      '↩️ A message now tells you how to go back: to show the photo booth again, open Setup, Guestbook and untick it. Your designs and settings are kept.',
      '✅ A device that is already a video guestbook only stays that way after the update.',
      '🧪 This has not been tried on a real tablet yet. Before an event, please turn it on and off once and record one test message.'
    ]
  },
  {
    date: '2026-12-28', title: 'iPad & iPhone 1.1.133: Video guestbook only is now in Extras', for: ['ipad'], ipad: '1.1.133',
    items: [
      '🎥 Changed: Video guestbook only is now in one place. Open Setup, 5 Extras, Video guestbook and tick Video guestbook only (no photos). The two buttons at the top of Setup are gone.',
      '↩️ A message now tells you how to go back: to show the photo booth again, open Setup, Guestbook and untick it. Your designs and settings are kept.',
      '✅ A device that is already a video guestbook only stays that way after the update.',
      '📱 This version also brings everything new in 1.1.132.',
      '🧪 This has not been tried on a real iPad yet. Before an event, please turn it on and off once and record one test message.'
    ]
  },
  {
    date: '2026-12-28', title: 'Website booth: Video guestbook only is now in Extras', for: ['website'],
    items: [
      '🎥 Changed: the two buttons at the top of Setup (Photo booth and Video guestbook only) are gone. To use a device for video messages only, open Setup, 5 Extras, Video guestbook and turn on Video guestbook only (no photos).',
      '↩️ To show the photo booth again, open Setup, Guestbook and untick it. A message reminds you of this when you turn it on. Your designs and settings are kept. A device that is already a video guestbook only stays that way.'
    ]
  },
  {
    date: '2026-12-28', title: 'Laptop app 1.1.207: photos without a countdown, strip and keychain on one sheet, delete photos, and guest prints that wait their turn', for: ['app'], app: '1.1.207',
    items: [
      '📸 New: take photos without the 3, 2, 1. In Setup, Session, Countdown, find How each photo is taken and choose No countdown: tap or clicker. The live view stays on, and the photo is taken when someone taps the screen, presses a Bluetooth clicker or hits Space. It works with every camera.',
      '📷 New: No countdown: camera’s button. The photographer presses the shutter button on the camera itself, and each press fills the next photo. It needs a Canon or Nikon on a USB cable. With any other camera, the booth waits for a tap or clicker instead.',
      '⚙️ Countdown 3, 2, 1 is still the normal setting, so nothing changes until you choose another one. For the camera’s button, set the camera to JPEG or RAW + JPEG, not RAW only.',
      '🧪 The camera’s button has not been tried on a real camera yet. Before an event, please do one test session and press the button on the camera for every photo.',
      '🎥 New: use a device as a video guestbook only, without photos. At the top of Setup, find Use this device as and tap Video guestbook only. Guests tap the screen, record a message, and the screen goes back to Welcome for the next guest.',
      '↩️ To take photos again, tap Photo booth in the same place. Your designs and settings are kept. The choice is for that device only, so another device can stay a photo booth.',
      '🗑️ New: delete photos you do not want to keep. In Setup, Share, Browse & Reprint, tap Select, tap the photos (or Select all), then Delete. To delete just one, open the photo and tap Delete photo.',
      '🖼️ You can delete in Open gallery too. The Delete button shows only when you open the gallery on the booth itself. Guests never see it, and it is hidden while the booth is locked.',
      '☑️ Tick Also delete the other files from the same session to remove its single shots, GIF and video together.',
      '♻️ Deleted photos go to the Recycle Bin (Trash on a Mac), so you can still get them back. In Online Mode they are also removed from the online gallery. Copies in your own Google Drive or backup folder stay.',
      '🧪 Deleting has not been tried on a real laptop booth yet. Please try it with a test photo first.',
      '📷 New: guests can still retake a photo on the Decorate your photo screen. They tap Retake, pick the photo and take only that one again. Their stickers, text and drawing stay.',
      '⚙️ It is off until you turn it on: in Setup, Extras, Decorations, Stickers, tick Guests can still retake a photo here. You will see it once Customise stickers, text & photo framing before printing is on.',
      '🖨️ Guests need to retake before they tap Done & Print. After that the photo is already saved.',
      '🧪 This has not been tried on a real booth camera yet. Before an event, please do one test session with your own camera and retake one photo.',
      '🔑 New: print a strip and a keychain on one 4x6 sheet. In Setup, Layout, Frame collage, tick one or two strip templates, then tap Strip + keychain or Strip + 2 keychains.',
      '✂️ Cut into 2 strips sends the sheet to your strip printer. A printer that does not cut prints a dotted line, so you can cut it by hand.',
      '📏 Set Keychain size to fit your acrylic, then print one and try it before the event.',
      '✕ Changed: while photos are being taken, Cancel and Cancel photos are now one Cancel button. If Guests can start over is on (Setup, Session, Countdown, Timer & retake options), tapping Cancel asks first: Keep going, Start over (back to the layouts, and a payment is kept) or End session.',
      '📱 Reprint from your phone now shows the template, paper and printer state, and lets you choose the printer. Tap Show guest QR and the guest can scan it from your phone.',
      '📶 Booth Wi-Fi can now take up to 20 phones. This update raises the Windows limit of 8 for you. Some laptop Wi-Fi cards still take only 8.',
      '🧹 Auto-clear idle phones now also works before the booth Wi-Fi is full. When no phone has opened a photo for about 3 minutes, the Wi-Fi restarts for about 3 seconds to make room for new guests.',
      '🖼️ Fixed: a photo could be saved or printed as an empty template when a session ended very quickly. The booth now keeps each guest’s photos until they are saved and printed.',
      '🖨️ Fixed: a guest’s print could be skipped while another print was still going out. It now waits for its turn.',
      '🔁 Fixed: reprints from your phone now use the same paper and printer as the first print, and a sheet of two strips is cut again. For photos taken before this update, please choose the printer yourself.',
      '👀 Fixed: a photo you have open on your phone no longer changes to a newer one while you are looking at it.',
      '🧩 Fixed: a changed collage arrangement now stays for every guest, not only the first one.',
      '🎨 Fixed: the copy without the filter could be missing when a guest finished quickly.',
      '🧪 The strip and keychain sheet, the reprints and the print fixes have not been tried on a real booth yet. Before an event, please print one 4x6 and one strip on each printer, and reprint one of each from your phone.',
      '📷 Canon 1500D, 2000D, Rebel T7 and Kiss X90: you can now choose where photos are saved. In Setup, Camera, Canon photo options, SD card backup, choose Off to send photos straight to the laptop without waiting for the SD card. Auto and On still save to the SD card first, as before.',
      '💾 Important: if one of these cameras is already set to Off, photos will now go to the laptop only, with no copy on the SD card. Choose On if you want to keep a copy on the card.',
      '🧪 Off has not been tried on a real Canon 2000D yet. Before an event, please take about 10 test photos with your flash on.'
    ]
  },
  {
    date: '2026-12-28', title: 'Android 1.2.128: photos without a countdown, strip and keychain on one sheet, delete photos, and guest prints that wait their turn', for: ['android'], android: '1.2.128',
    items: [
      '📸 New: take photos without the 3, 2, 1. In Setup, Session, Countdown, find How each photo is taken and choose No countdown: tap or clicker. The live view stays on, and the photo is taken when someone taps the screen or presses a Bluetooth clicker. It works with every camera.',
      '📷 New: No countdown: camera’s button. The photographer presses the shutter button on the camera itself, and each press fills the next photo. It needs a Canon or Nikon on a USB cable. With any other camera, the booth waits for a tap or clicker instead.',
      '⚙️ Countdown 3, 2, 1 is still the normal setting, so nothing changes until you choose another one. For the camera’s button, set the camera to JPEG or RAW + JPEG, not RAW only.',
      '🧪 The camera’s button has not been tried on a real camera yet. Before an event, please do one test session and press the button on the camera for every photo.',
      '🎥 New: use a device as a video guestbook only, without photos. At the top of Setup, find Use this device as and tap Video guestbook only. Guests tap the screen, record a message, and the screen goes back to Welcome for the next guest.',
      '↩️ To take photos again, tap Photo booth in the same place. Your designs and settings are kept. The choice is for that device only, so another device can stay a photo booth.',
      '🗑️ New: delete photos you do not want to keep. In Setup, Share, Browse & Reprint, tap Select, tap the photos (or Select all), then Delete. To delete just one, open the photo and tap Delete photo.',
      '🖼️ You can delete in Open gallery too. The Delete button shows only when you open the gallery on the booth itself. Guests never see it, and it is hidden while the booth is locked.',
      '☑️ Tick Also delete the other files from the same session to remove its single shots, GIF and video together.',
      '⚠️ The photos are also removed from the tablet’s own Gallery, and you may not be able to get them back. The tablet shows this before it deletes.',
      '🧪 Deleting has not been tried on a real tablet yet. Please try it with a test photo first.',
      '📷 New: guests can still retake a photo on the Decorate your photo screen. They tap Retake, pick the photo and take only that one again. Their stickers, text and drawing stay.',
      '⚙️ It is off until you turn it on: in Setup, Extras, Decorations, Stickers, tick Guests can still retake a photo here. You will see it once Customise stickers, text & photo framing before printing is on.',
      '🖨️ Guests need to retake before they tap Done & Print. After that the photo is already saved.',
      '🧪 This has not been tried on a real tablet yet. Before an event, please do one test session and retake one photo.',
      '🔑 New: print a strip and a keychain on one 4x6 sheet. In Setup, Layout, Frame collage, tick one or two strip templates, then tap Strip + keychain or Strip + 2 keychains.',
      '✂️ Cut into 2 strips sends the sheet to your strip printer. A printer that does not cut prints a dotted line, so you can cut it by hand.',
      '📏 Set Keychain size to fit your acrylic, then print one and try it before the event.',
      '✕ Changed: while photos are being taken, Cancel and Cancel photos are now one Cancel button. If Guests can start over is on (Setup, Session, Countdown, Timer & retake options), tapping Cancel asks first: Keep going, Start over (back to the layouts, and a payment is kept) or End session.',
      '🖼️ Fixed: a photo could be saved or printed as an empty template when a session ended very quickly. The booth now keeps each guest’s photos until they are saved and printed.',
      '🖨️ Fixed: a guest’s print could be skipped while another print was still going out. It now waits for its turn.',
      '🧩 Fixed: a changed collage arrangement now stays for every guest, not only the first one.',
      '🎨 Fixed: the copy without the filter could be missing when a guest finished quickly.',
      '🧪 The strip and keychain sheet and the print fixes have not been tried on a real tablet yet. Before an event, please print one 4x6 and one strip.'
    ]
  },
  {
    date: '2026-12-28', title: 'iPad & iPhone 1.1.132: photos without a countdown, strip and keychain on one sheet, delete photos, and guest prints that wait their turn', for: ['ipad'], ipad: '1.1.132',
    items: [
      '📸 New: take photos without the 3, 2, 1. In Setup, Session, Countdown, find How each photo is taken and choose No countdown: tap or clicker. The live view stays on, and the photo is taken when someone taps the screen or presses a Bluetooth clicker. It works with every camera.',
      '📷 New: No countdown: camera’s button. The photographer presses the shutter button on the camera itself, and each press fills the next photo. It needs a Canon or Nikon on a USB cable. With any other camera, the booth waits for a tap or clicker instead.',
      '⚙️ Countdown 3, 2, 1 is still the normal setting, so nothing changes until you choose another one. For the camera’s button, set the camera to JPEG or RAW + JPEG, not RAW only.',
      '🧪 The camera’s button has not been tried on a real camera yet. Before an event, please do one test session and press the button on the camera for every photo.',
      '🎥 New: use a device as a video guestbook only, without photos. At the top of Setup, find Use this device as and tap Video guestbook only. Guests tap the screen, record a message, and the screen goes back to Welcome for the next guest.',
      '↩️ To take photos again, tap Photo booth in the same place. Your designs and settings are kept. The choice is for that device only, so another device can stay a photo booth.',
      '🗑️ New: delete photos you do not want to keep. In Setup, Share, Browse & Reprint, tap Select, tap the photos (or Select all), then Delete. To delete just one, open the photo and tap Delete photo.',
      '🖼️ You can delete in Open gallery too. The Delete button shows only when you open the gallery on the booth itself. Guests never see it, and it is hidden while the booth is locked.',
      '☑️ Tick Also delete the other files from the same session to remove its single shots, GIF and video together.',
      '⚠️ Deleted photos cannot be brought back. Copies in the Photos app stay, so delete those there too if you need to.',
      '🧪 Deleting has not been tried on a real iPad yet. Please try it with a test photo first.',
      '📷 New: guests can still retake a photo on the Decorate your photo screen. They tap Retake, pick the photo and take only that one again. Their stickers, text and drawing stay.',
      '⚙️ It is off until you turn it on: in Setup, Extras, Decorations, Stickers, tick Guests can still retake a photo here. You will see it once Customise stickers, text & photo framing before printing is on.',
      '🖨️ Guests need to retake before they tap Done & Print. After that the photo is already saved.',
      '🧪 This has not been tried on a real iPad yet. Before an event, please do one test session and retake one photo.',
      '🔑 New: print a strip and a keychain on one 4x6 sheet. In Setup, Layout, Frame collage, tick one or two strip templates, then tap Strip + keychain or Strip + 2 keychains.',
      '✂️ Cut into 2 strips sends the sheet to your strip printer. A printer that does not cut prints a dotted line, so you can cut it by hand.',
      '📏 Set Keychain size to fit your acrylic, then print one and try it before the event.',
      '✕ Changed: while photos are being taken, Cancel and Cancel photos are now one Cancel button. If Guests can start over is on (Setup, Session, Countdown, Timer & retake options), tapping Cancel asks first: Keep going, Start over (back to the layouts, and a payment is kept) or End session.',
      '🖼️ Fixed: a photo could be saved or printed as an empty template when a session ended very quickly. The booth now keeps each guest’s photos until they are saved and printed.',
      '🖨️ Fixed: a guest’s print could be skipped while another print was still going out. It now waits for its turn.',
      '🧩 Fixed: a changed collage arrangement now stays for every guest, not only the first one.',
      '🎨 Fixed: the copy without the filter could be missing when a guest finished quickly.',
      '🧪 The strip and keychain sheet and the print fixes have not been tried on a real iPad yet. Before an event, please print one 4x6 and one strip.'
    ]
  },
  {
    date: '2026-12-28', title: 'Print Helper 1.1.40: take photos with the camera’s own button, and choose where your Canon 2000D saves photos', for: ['helper'], helper: '1.1.40',
    items: [
      '📷 New on the website booth: the photographer can take each photo with the shutter button on the camera itself, with no countdown. It needs a Canon or Nikon on a USB cable. In Setup, Session, Countdown, find How each photo is taken and choose No countdown: camera’s button.',
      '🧪 The camera’s button has not been tried on a real camera yet. Before an event, please do one test session and press the button on the camera for every photo.',
      '📷 Canon 1500D, 2000D, Rebel T7 and Kiss X90 on the website booth: SD card backup now works on Off too. In Setup, Camera, Canon photo options, choose Off to send photos straight to the laptop without waiting for the SD card. Auto and On still save to the SD card first, as before.',
      '💾 Important: if one of these cameras is already set to Off, photos will now go to the laptop only, with no copy on the SD card. Choose On if you want to keep a copy on the card.',
      '📥 To get it, download the new Print Helper from the Downloads page, close the old one and open the new one.',
      '🧪 Off has not been tried on a real Canon 2000D yet. Before an event, please take about 10 test photos with your flash on.'
    ]
  },
  {
    date: '2026-12-28', title: 'Website booth: photos without a countdown, strip and keychain on one sheet, and guest prints that wait their turn', for: ['website'],
    items: [
      '📸 New: take photos without the 3, 2, 1. In Setup, Session, Countdown, find How each photo is taken and choose No countdown: tap or clicker. The live view stays on, and the photo is taken when someone taps the screen, presses a Bluetooth clicker or hits Space. It works with every camera.',
      '📷 New: No countdown: camera’s button. The photographer presses the shutter button on the camera itself, and each press fills the next photo. It needs a Canon or Nikon on a USB cable and the new Print Helper 1.1.40 on Windows. Without them, the booth waits for a tap or clicker instead.',
      '⚙️ Countdown 3, 2, 1 is still the normal setting, so nothing changes until you choose another one. For the camera’s button, set the camera to JPEG or RAW + JPEG, not RAW only.',
      '🧪 The camera’s button has not been tried on a real camera yet. Before an event, please do one test session and press the button on the camera for every photo.',
      '🔑 New: print a strip and a keychain on one 4x6 sheet. In Setup, Layout, Frame collage, tick one or two strip templates, then tap Strip + keychain or Strip + 2 keychains.',
      '✂️ Cut into 2 strips sends the sheet to your strip printer. A printer that does not cut prints a dotted line, so you can cut it by hand.',
      '📏 Set Keychain size to fit your acrylic, then print one and try it before the event.',
      '✕ Changed: while photos are being taken, Cancel and Cancel photos are now one Cancel button. If Guests can start over is on (Setup, Session, Countdown, Timer & retake options), tapping Cancel asks first: Keep going, Start over (back to the layouts, and a payment is kept) or End session.',
      '🖼️ Fixed: a photo could be saved or printed as an empty template when a session ended very quickly. The booth now keeps each guest’s photos until they are saved and printed.',
      '🖨️ Fixed: a guest’s print could be skipped while another print was still going out. It now waits for its turn.',
      '🧩 Fixed: a changed collage arrangement now stays for every guest, not only the first one.',
      '🎨 Fixed: the copy without the filter could be missing when a guest finished quickly.',
      '🧪 These have not been tried on a real booth yet. Before an event, please print one 4x6 and one strip.'
    ]
  },
  {
    date: '2026-12-27', title: 'Website booth: use it as a video guestbook only', for: ['website'],
    items: [
      '🎥 New: use a device as a video guestbook only, without photos. In Setup, 5 Extras, Video guestbook, turn on Video guestbook only (no photos). Guests tap the screen, record a message, and the screen goes back to Welcome for the next guest.',
      '↩️ To take photos again, open Setup, Guestbook and turn it off. Your designs and settings are kept. The choice is for that device only, so another device can stay a photo booth.',
      '🔒 Tap Lock before the event. Guests then have no Close button, so they stay in the guestbook.',
      '🧪 This has not been tried at a real event yet. Please record one test message with your own camera first.'
    ]
  },
  {
    date: '2026-12-27', title: 'Website booth: delete photos you do not want to keep', for: ['website'],
    items: [
      '🗑️ New: delete photos you do not want to keep. In Setup, Share, Browse & Reprint, tap Select, tap the photos (or Select all), then Delete. To delete just one, open the photo and tap Delete photo.',
      '🖼️ You can delete in Open gallery too. Always open it from the booth: that is what shows the Delete button. Guests who scan a QR or get your link never see it.',
      '☑️ Tick Also delete the other files from the same session to remove its single shots, GIF and video together.',
      '♻️ Deleted photos leave the online gallery and their QR links stop working. If you need one back, message us within 30 days. Copies in your own Google Drive stay.',
      '🧪 Deleting has not been tried on a real event yet. Please try it with a test photo first.'
    ]
  },
  {
    date: '2026-12-27', title: 'Website booth: guests can retake a photo while decorating', for: ['website'],
    items: [
      '📷 New: guests can still retake a photo on the Decorate your photo screen. They tap Retake, pick the photo and take only that one again. Their stickers, text and drawing stay.',
      '⚙️ It is off until you turn it on: in Setup, Extras, Decorations, Stickers, tick Guests can still retake a photo here. You will see it once Customise stickers, text & photo framing before printing is on.',
      '🖨️ Guests need to retake before they tap Done & Print. After that the photo is already saved.',
      '🧪 This has not been tried on a real booth camera yet. Before an event, please do one test session with your own camera and retake one photo.'
    ]
  },
  {
    date: '2026-12-26', title: 'Website: the separate 360 app now uses one device slot', for: ['website'],
    items: [
      '📱 A phone you activate in the 360 Arm Cam app now counts as one of your devices. You can see it, with its model, in My Account.',
      '✅ Already using the 360 app? It keeps working and you do not need to enter your code again.',
      '🔁 A phone or tablet that runs both the booth app and the 360 app uses only one slot.',
      '💻 Pair to Laptop 360 Desk still needs no code and no slot.'
    ]
  },
  {
    date: '2026-12-26', title: '360 Arm Cam 1.0.22 for Android: see which device number your phone is', for: ['android'],
    items: [
      '📱 The 360 app now uses one device slot on your code. The status card shows your phone\u2019s device number.',
      '✅ Install it over your current 360 app. You do not need to enter your code again.',
      '🌐 Changing phones? Tap Switch or Deactivate Code on the old phone while it has internet, so its slot is free for the new one.',
      '🧪 This has not been tried on a real phone yet. Please open the app once before your next event.'
    ]
  },
  {
    date: '2026-12-26', title: 'iPad & iPhone 1.1.131: clearer help when a camera is not found through a USB hub', for: ['ipad'], ipad: '1.1.131',
    items: [
      '🔌 If the iPad is charging but can’t find your camera, the app now tells you what to check first, and which port on your USB hub to use.',
      '📋 When a camera doesn’t connect, Send diagnostics log now tells us why, so we can help you faster.',
      '📖 The iPad guide now shows how to connect a camera through a USB hub, and how to test the hub with a flash drive.',
      '🧪 This has not been tried on a real iPad with a hub yet. Before an event, please take one test photo with your own camera and hub.'
    ]
  },
  {
    date: '2026-12-26', title: '360 Arm Cam 1.0.19 for iPhone and iPad: your exact model shows in My Account', for: ['ipad'],
    items: [
      '📱 The 360 app now uses one device slot on your code. My Account shows the exact model, for example iPhone 15 Pro Max, so you can tell your phones apart.',
      '✅ You do not need to enter your code again.',
      '🌐 Changing phones? Tap Switch or Deactivate Code on the old phone while it has internet, so its slot is free for the new one.',
      '🧪 This has not been tried on a real iPhone yet. Please open the app once before your next event.',
      '📲 To get it, install it over your current 360 Arm Cam with Sideloadly and the same Apple ID.'
    ]
  },
  {
    date: '2026-12-26', title: 'Laptop app 1.1.206: guests join the booth Wi-Fi first, then scan their photo', for: ['app'], app: '1.1.206',
    items: [
      '📶 New for Offline Mode: help guests join the booth Wi-Fi before they scan. In Setup, Session, Result & QR, open QR, timer & sharing and tick Show Join the booth Wi-Fi first. The Wi-Fi QR, name and password show on top as step 1, and the photo QR is step 2.',
      '✍️ New: add your own instructions under the QR, in any language. You can also make the QR card Large. Both are in the same place.',
      '🧪 This has not been tried on a real laptop hotspot yet. Before an event, please do one test with your phone: scan step 1 to join the Wi-Fi, then scan step 2.'
    ]
  },
  {
    date: '2026-12-26', title: 'Android 1.2.127: guests join the booth Wi-Fi first, then scan their photo', for: ['android'], android: '1.2.127',
    items: [
      '📶 New for Offline Mode: help guests join the booth Wi-Fi before they scan. In Setup, Session, Result & QR, open QR, timer & sharing and tick Show Join the booth Wi-Fi first. The Wi-Fi QR, name and password show on top as step 1, and the photo QR is step 2.',
      '✍️ New: add your own instructions under the QR, in any language. You can also make the QR card Large. Both are in the same place.',
      '🧪 This has not been tried on a real tablet yet. Before an event, please do one test with your phone: scan step 1 to join the Wi-Fi, then scan step 2.'
    ]
  },
  {
    date: '2026-12-26', title: 'iPad & iPhone 1.1.130: guests join the booth Wi-Fi first, then scan their photo', for: ['ipad'], ipad: '1.1.130',
    items: [
      '📶 New for Offline Mode: help guests join the booth Wi-Fi before they scan. In Setup, Session, Result & QR, open QR, timer & sharing and tick Show Join the booth Wi-Fi first. The Wi-Fi QR, name and password show on top as step 1, and the photo QR is step 2.',
      '✍️ New: add your own instructions under the QR, in any language. You can also make the QR card Large. Both are in the same place.',
      '🧪 This has not been tried on a real iPad yet. Before an event, please do one test with your phone: scan step 1 to join the Wi-Fi, then scan step 2.'
    ]
  },
  {
    date: '2026-12-26', title: 'Laptop app 1.1.205: guests get their online photo faster on weak internet, sharper Epson L8050 prints, and new print colours', for: ['app'], app: '1.1.205',
    items: [
      '☁️ Online Mode on weak internet: the guest’s own photo is always sent first, before solo shots and GIFs. Guests scan the QR with their own data, as before.',
      '🐢 Big files are no longer cut off and started again on slow internet. One big GIF no longer holds up the photos behind it.',
      '📷 Online photos have the same width and height as before, in a lighter file. On weak internet, solo shots from a DSLR go online in a lighter size too. The camera’s own file is always kept on your laptop.',
      '🛟 If the app closes while photos are being sent, they go up by themselves the next time you open it with internet.',
      '🔁 You can switch to Offline Mode while photos are waiting. They stay in the list and go online when you switch back to Online Mode.',
      '📶 Offline Mode: a guest’s photo page opens much faster on the booth Wi-Fi. The Save photo button still gives the full photo.',
      '🙈 New: hide the filters or the Mirror button on Are you ready. In Setup, Extras, Decorations, Filter, untick Show filters or Show the Mirror button.',
      '🖨️ Sharper Epson L8050 prints on Windows: 4x6 photos come out crisper. Photos you reprint from the Gallery or the Photographer desk are now as sharp as a new print. Before, reprints were softer.',
      '⚡ Less waiting on thin laptops such as a Surface Pro: on Windows, sending a photo to an Epson L8050 holds up the screen for much less time, so the next guest’s countdown runs smoother.',
      '🎨 New: Print colours. In Setup, Printer, open Fine-tune print and tap Natural, Vivid, Extra vivid, Pastel or Warm skin. Tap Print all looks on one sheet to compare them on paper. Guests’ digital photos do not change.',
      '🔎 New: Print sharpness, in the same place. Pick Soft, Normal or Extra for each printer. Normal is the starting choice.',
      '👆 New: Layout choices size. In Setup, Session, Display, make the cards guests tap bigger, and see the result live.',
      '✏️ New: Edit text. In Setup, Design, tap a design, then Edit text. Change the name, small line and date, and every word on receipt and newspaper designs. The picture changes while you type.',
      '🌈 Colour photo for the guest’s QR copy is easier to find. It is now in the design preview and in step 2, Layout. A receipt design now always uses its own layout.',
      '🔢 New: Start again at #0001, in Setup, Design, Aa Text. The number on the print starts over. Your saved photos keep their own count, so nothing is replaced.',
      '🪧 New: your Wi-Fi sign no longer has the photobooth4u logo. In Setup, Share, choose No logo or My logo, and tap Preview sign to see it before you download it. You can also rest the mouse on the QR.',
      '📷 New: Sony A7 III steps in Setup, Camera, Camera setup guides, including turning off phone control on the camera first.',
      '🧪 This has not been tried on a real Epson L8050, on a Surface, or with real weak internet at a venue yet. Before an event, please print a new photo and a reprint, and do one Online Mode test with your phone on mobile data.'
    ]
  },
  {
    date: '2026-12-26', title: 'Website: guests get their photo faster on weak internet, and you can hide the filters', for: ['website'],
    items: [
      '✍️ New: add your own instructions for guests under the QR, in any language, and make the QR card Large. In Setup, Session, Result & QR, open QR, timer & sharing.',
      '☁️ On weak internet, the guest’s own photo is always sent first, before solo shots and GIFs.',
      '🐢 One big GIF no longer holds up the photos behind it, and photos have the same width and height in a lighter file.',
      '🛟 If the page is closed while photos are being sent, they go up by themselves the next time you open the booth on the same device with internet.',
      '🙈 New: hide the filters or the Mirror button on Are you ready. In Setup, Extras, Decorations, Filter, untick Show filters or Show the Mirror button.',
      '🪧 New: your QR sign no longer has the photobooth4u logo. In Setup, Share, choose No logo or My logo, and tap Preview sign, or rest the mouse on the QR, to see it before you download it.',
      '📷 Sony A7 III: the Cameras page and Setup, Camera, Camera setup guides now show every step to connect it, including turning off phone control on the camera first.',
      '🧪 Please do one test session before an event and open the QR with your phone on mobile data.'
    ]
  },
  {
    date: '2026-12-25', title: 'Website: Vivid and other print colours, print sharpness, and bigger choices for guests', for: ['website'],
    items: [
      '🎨 New: Print colours. In Setup, Printer, open Fine-tune print and tap Natural, Vivid, Extra vivid, Pastel or Warm skin. Tap Print all looks on one sheet to compare them on paper. Guests’ digital photos do not change.',
      '🔎 New: Print sharpness, in the same place. Pick Soft, Normal or Extra for each printer. Normal is the starting choice.',
      '👆 New: Layout choices size. In Setup, Session, Display, make the cards guests tap bigger, and see the result live.',
      '🧪 Please print a test photo before an event.'
    ]
  },
  {
    date: '2026-12-26', title: 'Android 1.2.126: your templates stay when you enter a new code, and new print colours', for: ['android'], android: '1.2.126',
    items: [
      '🖼️ New code on the same tablet? Your uploaded frames and your card and certificate templates stay. They are added to the new code by themselves the first time you open the app with it.',
      '☁️ They are saved to the new code too, so your other devices on that code get them. The first time, please connect to Wi-Fi: every picture is sent once.',
      '💾 Saved profiles are kept in the new code with all their pictures, also when the internet dropped while they were being saved.',
      '✅ To let guests choose them, tick your frames in Setup, Layout, Customised frames. To get your whole old setup back, open Saved profiles and choose Use everything.',
      '🗑️ A template you delete in the new code stays deleted there. Your old code keeps its own list.',
      '🤝 Lending or selling your tablet to another operator? Remove your templates first, or they will see them too.',
      '🎨 New: Print colours. In Setup, Printer, open Fine-tune print and tap Natural, Vivid, Extra vivid, Pastel or Warm skin. Tap Print all looks on one sheet to compare them on paper. Guests’ digital photos do not change.',
      '🔎 New: Print sharpness, in the same place. Pick Soft, Normal or Extra for each printer. Normal is the starting choice.',
      '👆 New: Layout choices size. In Setup, Session, Display, make the cards guests tap bigger, and see the result live.',
      '🙈 New: hide the filters or the Mirror button on Are you ready. In Setup, Extras, Decorations, Filter, untick Show filters or Show the Mirror button.',
      '🐢 Also in this version: slow motion in 360 videos is really slow again. The video keeps the length you chose.',
      '🪧 New: your Wi-Fi sign no longer has the photobooth4u logo. In Setup, Share, choose No logo or My logo, and tap Preview sign to see it before you download it.',
      '🧪 This has not been tried on a real tablet yet. Before you enter a new code, please save your setup as a profile first, so you have a copy.'
    ]
  },
  {
    date: '2026-12-26', title: 'iPad & iPhone 1.1.129: your templates stay when you enter a new code, and new print colours', for: ['ipad'], ipad: '1.1.129',
    items: [
      '🖼️ New code on the same tablet? Your uploaded frames and your card and certificate templates stay. They are added to the new code by themselves the first time you open the app with it.',
      '☁️ They are saved to the new code too, so your other devices on that code get them. The first time, please connect to Wi-Fi: every picture is sent once.',
      '💾 Saved profiles are kept in the new code with all their pictures, also when the internet dropped while they were being saved.',
      '✅ To let guests choose them, tick your frames in Setup, Layout, Customised frames. To get your whole old setup back, open Saved profiles and choose Use everything.',
      '🗑️ A template you delete in the new code stays deleted there. Your old code keeps its own list.',
      '🤝 Lending or selling your tablet to another operator? Remove your templates first, or they will see them too.',
      '🎨 New: Print colours. In Setup, Printer, open Fine-tune print and tap Natural, Vivid, Extra vivid, Pastel or Warm skin. Tap Print all looks on one sheet to compare them on paper. Guests’ digital photos do not change.',
      '🔎 New: Print sharpness, in the same place. Pick Soft, Normal or Extra for each printer. Normal is the starting choice.',
      '👆 New: Layout choices size. In Setup, Session, Display, make the cards guests tap bigger, and see the result live.',
      '🙈 New: hide the filters or the Mirror button on Are you ready. In Setup, Extras, Decorations, Filter, untick Show filters or Show the Mirror button.',
      '☁️ This version also has everything listed under 1.1.128 below, including Online mode for the 360 Arm Camera. Version 1.1.128 was not available to download, so go straight to this one.',
      '🪧 New: your Wi-Fi sign no longer has the photobooth4u logo. In Setup, Share, choose No logo or My logo, and tap Preview sign to see it before you download it.',
      '🧪 This has not been tried on a real tablet yet. Before you enter a new code, please save your setup as a profile first, so you have a copy.'
    ]
  },
  {
    date: '2026-12-25', title: 'Edit text on every design, and an easier way to give guests a colour copy', for: ['website', 'android', 'ipad'],
    items: [
      '✏️ New: Edit text. In Setup, Design, tap a design, then Edit text. Change the name, small line and date, and watch the picture change while you type.',
      '🧾 On receipt designs you can change every word, like EXTRA EDITION, MEMORIES FOR KEEPS or THANK YOU!. Clear a box to leave that text off the print.',
      '📰 On newspaper designs you can change every word too: the headline, the small stories, the column titles and the picture caption. Write your own story about the celebrant.',
      '🖊️ The design you are using now has an Edit text button on its card, so you can fix a word in seconds. Bring back the original words undoes everything.',
      '🎨 Colour photo for the guest’s QR copy moved. It is now in the design preview and in step 2, Layout. Your receipt still prints in black and white, and guests get a colour photo.',
      '👆 Simpler: a receipt design now uses its own layout. You no longer have to choose between Use and Keep. To use another layout, pick it in step 2, Layout.',
      '🔢 New: Start again at #0001, in Setup, Design, Aa Text. The number on the print starts over. Your saved photos keep their own count, so nothing is replaced.'
    ]
  },
  {
    date: '2026-12-24', title: '360 Arm Cam 1.0.21 for Android: slow motion you can really see', for: ['android'],
    items: [
      '🐢 Fixed: a video set to Slow-Mo could look like normal speed. The slow part is now longer and always plays at its full slow speed, with a GoPro and with the tablet\u2019s own camera.',
      '⏱️ A 20-second Slow-Mo, Speed Ramp or Fast-Slow-Fast video now has about 6 seconds of slow motion in the middle. Fast → Slow has about 8 seconds at the end. The video is still as long as the time button you tap.',
      '⏩ The parts before and after the slow motion play a little faster than real life, so the whole spin fits in the time you chose.',
      '🎬 Want a stronger effect? Choose Super Slow in the 360 Studio. With a GoPro, set the camera to 1080p at 120 frames per second so Super Slow looks smooth, and try one spin first.',
      '🧪 This has not been tried on a real tablet yet. Please do a few test spins before an event.'
    ]
  },
  {
    date: '2026-12-24', title: 'Windows laptop app 1.1.204: print to a Canon SELPHY by USB cable, even when Windows 11 cannot add it', for: ['app'], app: '1.1.204', os: 'win',
    items: [
      '🖨️ Fixed: a Canon SELPHY on a USB cable was in the printer list, but every print failed with Could not open Canon SELPHY over USB. This happened when Windows 11 could not add the printer. The app now prints without that.',
      '✅ No Canon driver and no extra program needed. In Setup, Printer, pick Canon SELPHY CP1500 (USB direct) and the paper that is in the printer, usually Selphy postcard.',
      '💬 Clearer messages when the ink or paper is empty, the cable comes loose or the printer does not answer.',
      '🧪 This has not been tried on a real SELPHY with Windows 11 yet, so please do a test print before an event. If it does not print, put the printer and the laptop on the same Wi-Fi and use Find Wi-Fi / network printers.',
      '🍎 The Mac app stays on 1.1.203. This change is for Windows only.'
    ]
  },
  {
    date: '2026-12-24', title: '360 Arm Cam 1.0.18 for iPhone and iPad: Online mode, so guests can open their QR with their own data', for: ['ipad'],
    items: [
      '☁️ New: Online mode, in 360 Settings. When it is on, guests open their QR with their own mobile data on any phone, iPhone or Android, with no Wi-Fi to join. Turn it off any time to go back to the booth Wi-Fi.',
      '⚡ The QR shows right away, before the video has finished sending. Guests can scan and go: their video opens on the same page by itself when it arrives.',
      '🎞️ The video plays on the guest\u2019s page right away. Download saves it: on iPhone choose Save Video and it goes to Photos, on Android it is in Downloads. Each guest sees only their own video.',
      '📶 Lost signal? Videos wait on the device and are sent by themselves when the internet is back. Keep the app open until the cloud on the camera screen shows no number.',
      '📱 It uses the internet of the device that records: about 10 MB for a 20-second video. Videos stay online for 7 days.',
      '⬜ When there is no QR to show yet, the white box now tells you what to do instead of staying empty.',
      '🧪 Online mode is new. Please record a test video and scan it with a phone on its own mobile data before an event.',
      '📲 To get it, install it over your current 360 Arm Cam with Sideloadly and the same Apple ID.'
    ]
  },
  {
    date: '2026-12-24', title: '360 Arm Cam 1.0.20 for Android: Online mode, so guests can open their QR with their own data', for: ['android'],
    items: [
      '☁️ New: Online mode, in 360 Settings. When it is on, guests open their QR with their own mobile data on any phone, iPhone or Android, with no Wi-Fi to join. Turn it off any time to go back to the booth Wi-Fi.',
      '⚡ The QR shows right away, before the video has finished sending. Guests can scan and go: their video opens on the same page by itself when it arrives.',
      '🎞️ The video plays on the guest\u2019s page right away. Download saves it: on iPhone choose Save Video and it goes to Photos, on Android it is in Downloads. Each guest sees only their own video.',
      '📶 Lost signal? Videos wait on the device and are sent by themselves when the internet is back. Keep the app open until the cloud on the camera screen shows no number.',
      '📱 It uses the internet of the device that records: about 10 MB for a 20-second video. Videos stay online for 7 days.',
      '⬜ When there is no QR to show yet, the white box now tells you what to do instead of staying empty.',
      '🧪 Online mode is new. Please record a test video and scan it with a phone on its own mobile data before an event.'
    ]
  },
  {
    date: '2026-12-24', title: 'Android 1.2.125: Online mode for the 360 Arm Camera, and USB webcams that start slowly', for: ['android'], android: '1.2.125',
    items: [
      '☁️ New for the 360 Arm Camera: Online mode, in 360 Settings. When it is on, guests open their QR with their own mobile data on any phone, with no Wi-Fi to join. It is off until you turn it on.',
      '⚡ The QR shows right away, before the video has finished sending. Guests can scan and go: their video opens on the same page by itself when it arrives.',
      '📶 Lost signal? Videos wait on the device and are sent by themselves when the internet is back. A 20-second video uses about 10 MB.',
      '⬜ When there is no 360 QR to show yet, the white box now tells you what to do instead of staying empty.',
      '⏱️ 360 videos are now as long as the time button you tap. New buttons: 20s, 25s, 30s and 45s. If you want 20-second videos, tap 20s once after updating.',
      '📷 Fixed: some USB webcams, such as EMEET, need more time to start on a tablet. The booth now waits for the webcam instead of switching to the tablet camera. If it cannot start, the booth tells you why.',
      '🎥 If the GoPro refuses to start recording, the 360 camera now tries again and reconnects to it by itself.',
      '🧪 This has not been tried on a real device yet. Please do a few test spins, and scan one with a phone on its own mobile data, before an event.'
    ]
  },
  {
    date: '2026-12-24', title: 'iPad & iPhone 1.1.128: Online mode for the 360 Arm Camera', for: ['ipad'], ipad: '1.1.128',
    items: [
      '☁️ New for the 360 Arm Camera: Online mode, in 360 Settings. When it is on, guests open their QR with their own mobile data on any phone, with no Wi-Fi to join. It is off until you turn it on.',
      '⚡ The QR shows right away, before the video has finished sending. Guests can scan and go: their video opens on the same page by itself when it arrives.',
      '📶 Lost signal? Videos wait on the device and are sent by themselves when the internet is back. A 20-second video uses about 10 MB.',
      '⬜ When there is no 360 QR to show yet, the white box now tells you what to do instead of staying empty.',
      '⏱️ 360 videos are now as long as the time button you tap. New buttons: 20s, 25s, 30s and 45s. If you want 20-second videos, tap 20s once after updating.',
      '🎥 GoPro: the seconds now count from the moment the GoPro really records, and the app tries again if the GoPro is busy.',
      '🧪 This has not been tried on a real device yet. Please do a few test spins, and scan one with a phone on its own mobile data, before an event.'
    ]
  },
  {
    date: '2026-12-24', title: 'Website: 360 videos play and save better on the guest\u2019s phone', for: ['website'],
    items: [
      '🎞️ A guest\u2019s own page now plays the 360 video right away. Download shows how far it is. On iPhone, choose Save Video and it goes to Photos. On Android it is in Downloads.',
      '🔒 A guest who scans the QR of one 360 video sees only that video.',
      '📖 The 360 app guide has new steps with pictures for the guest QR: Online mode or Offline mode.'
    ]
  },
  {
    date: '2026-12-24', title: '360 Arm Cam 1.0.19 for Android: the video is as long as the button you tap', for: ['android'],
    items: [
      '⏱️ Fixed: videos came out shorter than the time you chose. Tap 8s and it records for 8 seconds and makes an 8-second video. Tap 20s and you get 20 seconds. Your intro and outro are added on top.',
      '🔢 New time buttons in Settings: 20s, 25s, 30s and 45s. If a time button is on and you choose a length in the 360 Studio, the button changes to match.',
      '👆 If you want 20-second videos, tap 20s once after updating. Tablets set to 15s now make 15-second videos.',
      '🐢 The slow part is still short. If Final Video Length is on Auto, the speed style decides how long the video is.',
      '🔄 Follow: if the tablet is not on the turning arm, recording no longer stops after 4 seconds. It uses the length chosen in the 360 Studio.',
      '🎥 If the GoPro refuses to start recording, the app now tries again and reconnects to it by itself. If it still will not record, unplug its cable and plug it in again.',
      '🔁 Boomerang and Roller now play smoothly backwards.',
      '🧪 This has not been tried on a real tablet with a GoPro yet, so please do a few test spins before an event.'
    ]
  },
  {
    date: '2026-12-24', title: '360 Arm Cam 1.0.17 for iPhone and iPad: the video is as long as the button you tap', for: ['ipad'],
    items: [
      '⏱️ Fixed: videos came out shorter than the time you chose. Tap 8s and it records for 8 seconds and makes an 8-second video. Tap 20s and you get 20 seconds. Your intro and outro are added on top.',
      '🔢 New time buttons in Settings: 20s, 25s, 30s and 45s. If a time button is on and you choose a length in the 360 Studio, the button changes to match.',
      '👆 If you want 20-second videos, tap 20s once after updating.',
      '🔄 Follow: if the phone or iPad is not on the turning arm, it now records for the length chosen in the 360 Studio.',
      '🎥 GoPro: the seconds now count from the moment the GoPro really records, and the app tries again if the GoPro is busy.',
      '🧪 This has not been tried on a real iPhone or iPad yet, so please do a few test spins before an event.',
      '📲 To get it, install it over your current 360 Arm Cam with Sideloadly and the same Apple ID.'
    ]
  },
  {
    date: '2026-12-23', title: 'Laptop app 1.1.203: bigger filters, choose how guests see the choices, and lighter on slow laptops', for: ['app'], app: '1.1.203',
    items: [
      '🎨 New: bigger filters. In Setup, Extras, Decorations, Filter, pick a Filter size, or drag it with Resize on the guest screen.',
      '📌 The filters now stay open on the Are you ready screen, so guests can pick one without tapping Filters first. Switch off Keep filters open if you prefer the button.',
      '🖥️ The second screen and a bridge tablet follow the same size and keep open settings when Let guests choose a look is on.',
      '📱 New: choose how guests see the choices. In Setup, Layout, under How guests see the choices, pick Follow the screen, Side by side, Top to bottom or Grid.',
      '↕️ Follow the screen is the starting choice: upright screens show the choices from top to bottom, and sideways screens show them side by side, with small arrows pointing the same way.',
      '🔲 Grid fits several designs on each row.',
      '🐢 Laptops with a 2-core processor now show a still welcome screen, so it looks different but runs lighter. To bring the movement back, switch off Still welcome screen in Setup.',
      '⚡ Slower laptops: shorter freezes between photos and when tapping a photo on the Photographer desk, and the camera rests while the desk covers the booth.',
      '⏳ On slower laptops a GIF and its download link may be ready a little later while the next guest is being photographed.',
      '🧪 Please check the guest screen before an event.'
    ]
  },
  {
    date: '2026-12-23', title: 'Android 1.2.123: bigger filters that stay open', for: ['android'], android: '1.2.123',
    items: [
      '🎨 New: bigger filters. In Setup, Extras, Decorations, Filter, pick a Filter size, or drag it with Resize on the guest screen.',
      '📌 The filters now stay open on the Are you ready screen, so guests can pick one without tapping Filters first. Switch off Keep filters open if you prefer the button.',
      '⚡ Tapping a photo on the Photographer desk should now hold up the screen for less time.',
      '🧪 Please check the guest screen before an event.'
    ]
  },
  {
    date: '2026-12-23', title: 'iPad & iPhone 1.1.127: bigger filters that stay open', for: ['ipad'], ipad: '1.1.127',
    items: [
      '🎨 New: bigger filters. In Setup, Extras, Decorations, Filter, pick a Filter size, or drag it with Resize on the guest screen.',
      '📌 The filters now stay open on the Are you ready screen, so guests can pick one without tapping Filters first. Switch off Keep filters open if you prefer the button.',
      '⚡ Tapping a photo on the Photographer desk should now hold up the screen for less time.',
      '🧪 Please check the guest screen before an event.'
    ]
  },
  {
    date: '2026-12-23', title: 'Print Helper 1.1.39: a bridge tablet follows your filter settings', for: ['helper'], helper: '1.1.39',
    items: [
      '📱 If you use a tablet as a bridge from the website, its filter buttons now follow Filter size and Keep filters open. Download the new Print Helper to get this.',
      '🔌 The bridge tablet also reconnects and holds its connection better.',
      '🧪 Please test the tablet before an event.'
    ]
  },
  {
    date: '2026-12-23', title: 'Website: bigger filters that stay open', for: ['website'],
    items: [
      '🎨 New: bigger filters. In Setup, Extras, Decorations, Filter, pick a Filter size, or drag it with Resize on the guest screen.',
      '📌 The filters now stay open on the Are you ready screen, so guests can pick one without tapping Filters first. Switch off Keep filters open if you prefer the button.',
      '🖥️ The second screen and a bridge tablet follow the same size and keep open settings when Let guests choose a look is on.',
      '⚡ Tapping a photo on the Photographer desk should now hold up the screen for less time.',
      '🧪 Please check the guest screen before an event.'
    ]
  },
  {
    date: '2026-12-23', title: 'Android 1.2.122: choose how guests see the choices, and Epson L3210 printing', for: ['android'], android: '1.2.122',
    items: [
      '📱 New: choose how guests see the choices. In Setup, Layout, under How guests see the choices, pick Follow the screen, Side by side, Top to bottom or Grid.',
      '↕️ Follow the screen is the starting choice: upright screens show the choices from top to bottom, and sideways screens show them side by side, with small arrows pointing the same way.',
      '🔲 Grid fits several designs on each row.',
      '🖨️ Epson L3210 only: fixed a page that could print turned the wrong way at Best quality, and added a Black ink slider for High and Best on photo paper.',
      '🧪 The L3210 changes are new and have not been test printed yet, so please do a test print before an event.'
    ]
  },
  {
    date: '2026-12-23', title: 'iPad & iPhone 1.1.126: choose how guests see the choices, and GoPro for the 360 Arm Camera', for: ['ipad'], ipad: '1.1.126',
    items: [
      '📱 New: choose how guests see the choices. In Setup, Layout, under How guests see the choices, pick Follow the screen, Side by side, Top to bottom or Grid.',
      '↕️ Follow the screen is the starting choice: upright screens show the choices from top to bottom, and sideways screens show them side by side, with small arrows pointing the same way.',
      '🔲 Grid fits several designs on each row.',
      '🎥 360 Arm Camera: you can now pick GoPro (HERO10 Black or newer) over the GoPro’s own Wi-Fi. While on that Wi-Fi, guests cannot scan the QR to download and there is no live picture.',
      '🧪 GoPro on iPad and iPhone is new and has not been tried with a real GoPro yet, so please test it well before using it at an event.'
    ]
  },
  {
    date: '2026-12-23', title: '360 Arm Cam 1.0.18 for Android: your own intro and outro, and a shorter slow part', for: ['android'],
    items: [
      '🎬 New: add a short intro and outro to your 360 videos on the Android phone or tablet itself. Open the 360 Studio, tap Music, then under Intro & Outro choose your videos.',
      '⏱️ Clips of 2 to 5 seconds work best. If a clip is longer, its first 5 seconds are used. For tall videos, make it 1080 × 1920.',
      '🎵 If your clip has its own sound, your music plays only during the spin. If the clip is silent, your music plays over it too.',
      '🐢 Slow motion is gentler and shorter: only a short highlight in the middle is slowed, so most of the video moves at normal or fast speed. A chosen video length now only makes a video shorter.',
      '📦 Videos are smaller, so guests can download them faster.',
      '🧪 Please do one test spin with your intro, outro and music before an event.'
    ]
  },
  {
    date: '2026-12-23', title: '360 Arm Cam 1.0.16 for iPhone: a shorter slow part and smaller videos', for: ['ipad'],
    items: [
      '🐢 Slow motion is gentler and shorter: only a short highlight in the middle is slowed, so most of the video moves at normal or fast speed. A chosen video length now only makes a video shorter.',
      '📦 Videos are smaller, so guests can download them faster.',
      '🎬 Your intro, outro and music settings stay as they are.',
      '🧪 Please do one test spin before an event.',
      '📲 To get it, install it over your current 360 Arm Cam with Sideloadly and the same Apple ID.'
    ]
  },
  {
    date: '2026-12-23', title: 'iPad & iPhone 1.1.125: guest choices side by side, only your frames, new designs, and 360 intro and outro', for: ['ipad'], ipad: '1.1.125',
    items: [
      '↔️ The choices your guests see now sit side by side, each with its number of shots. In Setup, Layout you can also show guests only your own frames.',
      '🖼️ New ready designs: newspaper front pages, Valentines, occasion receipts and more colour designs.',
      '🎬 360: add your own intro and outro under Music, in Intro & Outro. The slow part is now shorter and videos are smaller.',
      '🎵 Fixed: music could sound slow in 360 videos recorded at 120 FPS.',
      '🖨️ Fixed: with a separate strip printer, the Printer 1 card no longer changes the strip printer’s settings.',
      '🧪 Please test a photo, a print and a 360 spin before an event.'
    ]
  },
  {
    date: '2026-12-23', title: 'Android 1.2.121: guest choices side by side, only your frames, new designs, and 360 intro and outro', for: ['android'], android: '1.2.121',
    items: [
      '↔️ The choices your guests see sit side by side, each with its number of shots, also when the tablet is offline. In Setup, Layout you can show guests only your own frames.',
      '🖼️ New ready designs now work offline too: newspaper front pages, Valentines, occasion receipts and more colour designs.',
      '🎬 360: add your own intro and outro under Music, in Intro & Outro. The slow part is now shorter and videos are smaller.',
      '🎥 360 with a GoPro: the steadier picture, warnings and Diagnostics from the 360 Arm Cam app are now here too.',
      '🖨️ Fixed: with a separate strip printer, the Printer 1 card no longer changes the strip printer’s settings.',
      '🧪 Please test a photo, a print and a 360 spin before an event.'
    ]
  },
  {
    date: '2026-12-23', title: 'Laptop app 1.1.201: guest choices side by side, only your frames, new designs, and a shorter slow part for 360', for: ['app'], app: '1.1.201',
    items: [
      '↔️ The choices your guests see now sit side by side, each with its number of shots. When there are more than fit, swipe or tap the small arrows.',
      '🖼️ In Setup, Layout you can show guests only your own frames.',
      '🗞️ New ready designs: newspaper front pages, Valentines, occasion receipts and more colour designs.',
      '🐢 360: only a short highlight in the middle is slowed, so most of the video moves at normal or fast speed.',
      '📱 360: on an iPhone, the upload page now says how to use the 0.5× wide camera.',
      '🖨️ Fixed: with a separate strip printer, the Printer 1 card no longer changes the strip printer’s settings.',
      '🧪 Please test a photo, a print and a 360 spin before an event.'
    ]
  },
  {
    date: '2026-12-23', title: '360 Arm Cam 1.0.17 for Android: live GoPro picture while the arm spins', for: ['android'],
    items: [
      '🎥 With a HERO12 or HERO13 on the cable, the live picture now stays on while the GoPro records and the arm spins. It also moves more smoothly.',
      '⚡ Recording starts sooner on these models, because the app no longer has to switch the live picture off first.',
      'ℹ️ A HERO10 or HERO11 cannot send a picture while it records, so with those the picture still stands still during the spin. The finished video is the same.',
      '🧪 Please do 3 test spins before an event. Diagnostics in Settings now also says if the live picture stayed on during your recordings.'
    ]
  },
  {
    date: '2026-12-23', title: 'Guest choices now follow how the screen is turned', for: ['website', 'android', 'ipad'],
    items: [
      '📱 With the tablet upright, the choices your guests see now go from top to bottom, with small up and down arrows. Turned sideways, they sit side by side with left and right arrows.',
      '⚙️ Prefer one way all the time? In Setup, Layout, under How guests see the choices, pick Side by side or Top to bottom. Follow the screen is the starting choice.',
      '🔲 New choice: Grid fits several designs on each row, and guests move up and down to see more.',
      '💻 This is on the website, and on iPad and Android tablets when they are online. The Laptop app and offline tablets get it in a later app update.'
    ]
  },
  {
    date: '2026-12-23', title: 'Offer guests only your own frames', for: ['website', 'android', 'ipad'],
    items: [
      '🖼️ With Let guests choose layout on, you can now untick every ready layout, including Classic strip. Tick only your own frames and guests choose straight from them, one card for each.',
      '✅ You can untick everything while you set up. A photo session will not start until at least one ready layout or customised frame is ticked, and the booth takes you to Setup, Layout to tick one.',
      '💻 This is on the website, and on iPad and Android tablets when they are online. The Laptop app and offline Android get it in a later app update.'
    ]
  },
  {
    date: '2026-12-23', title: 'Guest choices side by side, shot numbers, and a switch to show only your frames', for: ['website', 'android', 'ipad'],
    items: [
      '↔️ The choices your guests see now sit side by side, with the tablet upright or sideways. When there are more than fit, swipe or tap the small arrows.',
      '📸 Each choice now shows how many shots it takes.',
      '🖼️ New switch in Setup, Layout: Guests see only my frames. It hides Ready designs from guests. It shows once you have added a frame of your own.',
      '💻 This is on the website, and on iPad and Android tablets when they are online. The Laptop app and offline Android get it in a later app update.'
    ]
  },
  {
    date: '2026-12-23', title: '360 Arm Cam 1.0.15 for iPhone: your own intro and outro on every 360 video', for: ['ipad'],
    items: [
      '🎬 New: add a short intro and outro to your 360 videos on the iPhone or iPad itself, no laptop needed. Open the 360 Studio, tap Music, then under Intro & Outro choose a video from Photos or Files.',
      '⏱️ Clips of 2 to 5 seconds work best. If a clip is longer, its first 5 seconds are used. For tall videos, make it 1080 × 1920.',
      '🎵 If your clip has its own sound, your music plays only during the spin. If the clip is silent, your music plays over it too.',
      '🖼️ Previews on the Sharing Station now show the middle of each video, so guests can still find theirs when every video starts with the same intro.',
      '📺 Sharing Station: the next guest’s video no longer takes over the screen while someone is still scanning. It moves on when they tap Done or Next video ready, or when the countdown ends.',
      '📷 The 0.5× button stays readable on small iPhones, and the app now tells you if the 0.5× camera could not start.',
      '⬇️ Fixed: Check for Update could offer the main photobooth4u app (1.1.124) instead of the 360 Arm Cam. Please do not install that one over your 360 app.',
      '🐢 If your music sounds slow in videos recorded at 120 FPS with version 1.0.13 or older, this update fixes that too.',
      '🧪 Please do one test spin with your intro, outro and music before an event.',
      '📲 To get it, install it over your current 360 Arm Cam with Sideloadly and the same Apple ID. Your settings stay.'
    ]
  },
  {
    date: '2026-12-22', title: '360 Arm Cam 1.0.16 for Android: steadier GoPro picture, and Diagnostics', for: ['android'],
    items: [
      '🎥 The GoPro live picture no longer breaks into blocks or wrong colours when some of its data is lost on the way to the tablet. The app keeps the last good picture until a full one arrives.',
      '🔌 Fewer Looking for the GoPro messages: the GoPro stays connected while a guest QR screen is open, and the app restarts a picture that stopped before it gives up on the camera.',
      '📲 Fixed: with a GoPro on the cable, the guest QR could point to the GoPro instead of your booth Wi-Fi or hotspot, so it did not open. If the tablet has no Wi-Fi or hotspot, the app now says so.',
      '⏱️ The recording time now counts from the moment the GoPro really records, so an 8 second spin is 8 seconds. The app also warns you about a full or missing SD card, a hot GoPro, a low battery or a video setting that your tablet cannot read, and it notices a pulled cable at once.',
      '🩺 New Diagnostics in Settings: it checks the GoPro, the recordings and the videos, tells you in plain words what it found, and has a Send report button so we can help you faster. The report has no access codes, Wi-Fi details or guest videos.',
      '🧪 Please do a test spin before an event. If the picture still flickers, send us the report.'
    ]
  },
  {
    date: '2026-12-22', title: 'iPad & iPhone 1.1.124: Online Mode in the 5-day free trial, plus the Epson L8050 paper sizes', for: ['ipad'], ipad: '1.1.124',
    items: [
      '☁️ The 5-day free trial (code TRIAL) on iPad can now try Online Mode as well as Offline Mode. Photos upload to Google Drive, a copy stays on the iPad, and guests can open the QR with any internet connection.',
      '📱 To use it: install this version, connect to the internet and open the app. After a short moment the Offline Mode and Online Mode buttons show in Setup, in the Share step. The booth still starts in Offline Mode, and your trial end date stays the same.',
      '🖨️ This version also has everything listed under 1.1.123 below, including the extra Epson L8050 paper sizes over Wi-Fi. Version 1.1.123 was not available to download, so go straight to this one.',
      '🧪 Please test a photo, the QR and a print before using it at an event. Rental and lifetime codes work as before.',
      '📲 To get it, install this iPad app over the old one with Sideloadly. Your frames, photos and activation stay.'
    ]
  },
  {
    date: '2026-12-22', title: 'New designs: newspaper front pages, Valentines, and more for birthdays, Christmas and New Year', for: ['website', 'android', 'ipad'],
    items: [
      '📰 New Newspaper designs: 51 front pages with your photos in them, on A4 or 4R, plus a sideways 6×4 style. Find them under Newspaper in Ready designs.',
      '💌 New Valentines category.',
      '🎉 Birthday, Christmas, New Year and Valentines each get 10 newspaper, 10 receipt and 10 colour designs.',
      '✏️ On a newspaper design you can type your own headline, and your own newspaper name or @handle.',
      '💻 These are on the website, and on iPad and Android tablets when they are online. The Laptop app and offline Android get them in a later app update.',
      '🖨️ Check one test print before an event.'
    ]
  },
  {
    date: '2026-12-22', title: '360 Arm Cam 1.0.15 for Android: GoPro picture fills your frame, and a Rotate button', for: ['android'],
    items: [
      '🖼️ The GoPro live picture now fills your portrait, square or landscape frame and shows what the finished video will keep. Before, it was a small wide picture behind the frame.',
      '🔄 New Rotate button for the GoPro, at the bottom next to the eye button. If the picture is lying on its side, tap it until it is upright. It turns the live picture and the finished video, and the tablet remembers your choice.',
      '📐 For portrait videos, stand the GoPro on its side on the arm. The whole picture is used, so guests are less likely to be cut off. With the GoPro lying flat, only about the middle third is kept.',
      '🧪 Please do one short test spin after you change Rotate, and check the finished video. Rotate works in Standalone 360. Clips sent to the Laptop 360 Desk are not turned by it.'
    ]
  },
  {
    date: '2026-12-22', title: 'Android 1.2.120 & Laptop app: Online Mode in the 5-day free trial', for: ['app', 'android'], android: '1.2.120',
    items: [
      '☁️ The 5-day free trial (code TRIAL) can now try Online Mode as well as Offline Mode. In Online Mode photos upload to Google Drive, a copy stays on your device, and guests can open the QR with any internet connection.',
      '💻 Windows and Mac trials: connect to the internet and restart the app. No update is needed. Then switch in Setup, in the Share step.',
      '📱 Android trials: install this update, connect to the internet and open the app. After a short moment the Offline Mode and Online Mode buttons show in Setup, in the Share step.',
      '🧪 The booth still starts in Offline Mode, and your trial end date stays the same. Please test a photo, the QR and a print in Online Mode before using it at an event. Rental and lifetime codes work as before.'
    ]
  },
  {
    date: '2026-12-22', title: '360 Arm Cam 1.0.14 for Android: use a GoPro as the 360 camera', for: ['android'],
    items: [
      '🎥 New: a GoPro can now be the camera of the 360 Arm Cam on an Android tablet. It works with a HERO10 Black or newer (HERO11, HERO12 and HERO13 too). You see the live picture on the tablet, the GoPro records while the arm spins, and when the spin ends the clip is copied to the tablet and turned into your 360 video, with the usual QR share.',
      '🔌 To use it: switch the GoPro on, plug it into the tablet with a USB-C cable that carries data (not a charge-only cable), then tap the new GoPro button with the other camera choices. A short guide opens the first time, and any time you tap the GoPro message on the screen. The full guide is on our website under Downloads. On the GoPro, choose Video, 1080p at 60 or 120 frames per second with the Standard option, and set Auto Power Off to Never.',
      '⚠️ Not every tablet can use a GoPro over a USB cable. If the app cannot find the GoPro, it now says why and what to try. HERO9 Black usually needs the GoPro’s own Wi-Fi instead, and the guest QR share does not work while the tablet is on that Wi-Fi. HERO8 and older, the MAX and the 2024 HERO do not work.',
      '🧪 This is new, so please test your tablet and GoPro together before an event. The picture freezes while the arm spins, and the next spin has to wait until the clip has been copied.'
    ]
  },
  {
    date: '2026-12-22', title: 'iPad & iPhone 1.1.123: Epson L8050 prints 3R, 5×7 and the other sizes over Wi-Fi, and shot numbers on design previews', for: ['ipad'], ipad: '1.1.123',
    items: [
      '🖨️ Epson L8050 over Wi-Fi: 3R (3.5×5), 5×7, postcard, 4×7 wide, 8×10, A4 and Letter now go out to the printer the same way 4R does. Before, only 4R came out and the other sizes did not print. A5 prints too, with a white margin.',
      '🧪 Please print one test of each size you use before an event: 3R and 5×7 first, then the bigger sizes. If a picture is a little off-centre or an edge is trimmed, send us a photo of the print with the paper size written next to it.',
      '📄 Load the matching paper for the size you pick, shiny side up in the rear feeder. 6×8 is not covered yet.',
      '🔢 Shot numbers on previews: the sample pictures of ready designs and custom frames now show a small number in each photo box, so you can see which shot goes where. This is for layouts with two or more shots. A frame’s own artwork or text can cover a number.',
      '📲 To get it, install this iPad app over the old one with Sideloadly. Your frames, photos and activation stay. The iPad + Epson L8050 guide has the steps.'
    ]
  },
  {
    date: '2026-12-22', title: 'Desktop 1.1.200 & Website: quicker start with saved Photographer Desk photos', for: ['website', 'app'], app: '1.1.200',
    items: [
      '⚡ Quicker start: photos left on the Photographer Desk from an earlier event now load much faster when you open the booth. The first opening after this update still takes a little longer, one time only.',
      '📷 Opening camera now shows on screen while the camera is starting.',
      '🌙 On lighter laptops such as a Surface Pro, extra low-light processing is now off to keep the booth light. If webcam photos look grainy in a dim room, open Setup, then Camera, then Webcam Image & Focus Controls, and tick Multi-frame low-light stacking.'
    ]
  },
  {
    date: '2026-12-21', title: 'Desktop 1.1.199, Android 1.2.119, iPad & iPhone 1.1.122 & Website: a different price for each design, frame or layout', for: ['website', 'app', 'android', 'ipad'], app: '1.1.199', android: '1.2.119', ipad: '1.1.122',
    items: [
      '💰 A different price for each design, frame or layout: in Setup, open Session, then Payments, and turn on Multiple payment options. On an option, open Only these designs, frames or layouts and tick the one it is for. Add one option for each, give each its own price, and guests tap the option they want, pay that price and go straight to that design, frame or layout.',
      '💰 Example: add an option called 1 Grid Receipt at 39 and tick that frame, then an option called 2 Grid Receipt at 45 and tick the other frame. A ticked design keeps all of its own layouts, so a Wedding design can have one price and a Birthday design another.',
      '🏷️ Easy to check: the layout cards and the design buttons in Setup show the price next to them, and on the pay screen each option shows what it is for.',
      '🖼️ An option with several things ticked shows guests only those to choose from. An option with nothing ticked works as before and lets guests use anything.',
      '👆 Guests pay before they choose a design or layout, so the price is picked by tapping the option on the pay screen.'
    ]
  },
  {
    date: '2026-12-21', title: 'Desktop 1.1.198, Android 1.2.118 & iPad & iPhone 1.1.121: Epson L8050 prints sharper and no longer smear sideways, and Android keeps its camera after Home', for: ['app', 'android', 'ipad'], app: '1.1.198', android: '1.2.118', ipad: '1.1.121',
    items: [
      '🖨️ Epson L8050 smearing fixed (iPad and laptop app): on 4×6 prints sent straight to the printer, rows of text and picture could smear sideways with broken borders beside them. This is fixed.',
      '🖨️ Sharper Epson L8050 on iPad: 4×6 photos are now prepared at a finer 600 dpi for the printer and lightly sharpened, so prints stay closer to what you see on screen. Draft quality, Simple mode, iPads with 3 GB of memory and other paper sizes stay as before.',
      '📱 Android camera after Home: when you press Home and come back to the booth, the camera picture now returns by itself. The booth keeps trying for about a minute instead of giving up after a few seconds.',
      '🔒 Android locked booth: when the booth is locked with its PIN, the tablet now pins the booth, so Home and Recents do nothing until the PIN is entered. Android shows its own “pin this app” message each time the booth locks.'
    ]
  },
  {
    date: '2026-12-21', title: 'Desktop 1.1.198, Android 1.2.118, iPad & iPhone 1.1.121 & Website: video guestbook with its own brightness, colour and noise removal, GIF picture settings, and a truer live view', for: ['website', 'app', 'android', 'ipad'], app: '1.1.198', android: '1.2.118', ipad: '1.1.121',
    items: [
      '🎥 Own picture settings: Setup, Camera, Settings now has two tabs, Photo and Video. The Video tab has Brightness, Contrast, Colour, Cool / warm and Sharpness, and the live view above shows each change. They change video messages only, never your photos. Tap Record a test video to try it without saving.',
      '🎙️ Clearer voices: choose Off, Standard or Strong noise removal. Strong keeps the voice and takes out most music, air-con and crowd noise. You can also raise the microphone volume and choose which microphone to use. On the iPad app the sound settings do not apply yet.',
      '✨ Best quality: a new video quality choice for 1080p with more detail and larger files. Long messages adjust by themselves so they still fit and save.',
      '🎞️ GIFs get their own picture settings too: Setup, Extras, Output mode now has Brightness, Contrast, Colour and Cool / warm for the photos inside the GIF, with a preview from your camera. Prints and saved photos do not change.',
      '📷 USB cameras in the laptop app (1.1.198) get two more things: sliders for a separate shutter, aperture, ISO and white balance for video messages, and the chosen look saved in Full HD camera videos.',
      '🎞️ Moving GIFs too dark when you use a flash? With a USB camera you can set Moving GIFs use to Video settings. The camera uses your video settings during the countdown, then goes back to your photo settings before each photo. Use a countdown of 5 seconds or more. This works in the laptop app 1.1.198.',
      '💡 Automatic live view brightness is now off, so the live view shows what your camera is really set to. If your booth is dark or uses a flash and you want it back, open Setup, Camera, Settings and tap Auto setup under Brighter live view. An ISO you set yourself is kept.'
    ]
  },
  {
    date: '2026-12-21', title: 'Desktop 1.1.198, Android 1.2.118, iPad & iPhone 1.1.121 & Website: “Are you ready?” and “No QR” now follow your Setup on every screen', for: ['website', 'app', 'android', 'ipad'], app: '1.1.198', android: '1.2.118', ipad: '1.1.121',
    items: [
      '✅ “Are you ready?” switch fixed: when “Show animated Are you ready? screen” is off in Setup, Session, the screen no longer appears after guests pick a layout or design. The countdown starts straight away. Guests also skip the Change layout button and the filters on that screen, so keep it on if you want those before the first photo.',
      '✅ “No QR” now covers the guest screen: when you choose a No QR option in Setup for the photo-ready screen, the QR code is also hidden on a second monitor or a tablet used as the guest screen. Before, only the main booth screen hid it. Both fixes are in the laptop app 1.1.198, Android 1.2.118 and iPad 1.1.121.'
    ]
  },
  {
    date: '2026-12-21', title: 'Desktop 1.1.197: faster roving photo queue, sharper Windows Epson L8050 prints, natural print colour, “OK to post” folder, and guest list & ratings', for: ['app'], app: '1.1.197',
    items: [
      '📷 Faster Roving DSLR desk queue (Windows & Mac): the laptop booth no longer re-saves the whole waiting queue every time a new photo arrives from the roving phone, keeping full quality with much less waiting between shots.',
      '🖨️ Sharper Epson L8050 prints on Windows: 4×6 photos sent to an Epson L8050 on Windows are now prepared at higher detail with light sharpening so prints stay closer to the soft copy. Direct USB/Wi-Fi printers, Mac and other printers are unchanged.',
      '🎨 Natural print colour & Colour test print: turn on Natural colour in your printer settings to adjust faces and backgrounds separately with Face brightness and Skin warmth sliders, or print a 9-version Colour test sheet and tap the best look to save it.',
      '✅ “OK to post” tick & folder: ask guests “OK to post my photos on social media?” on the Welcome screen. Photos from guests who ticked are automatically sorted into an “OK to post” folder on the laptop (and in Google Drive backup).',
      '📋 Guest list, ratings, guest emails & looks: download a spreadsheet of sessions with consent answers and 1–5 star guest ratings from Setup, Welcome. Guests can also email photos from their gallery page (with licence emails protected) and switch looks on Check your photos.',
      '🖨️ Printing help & smoother booth: Test print pages now show their settings, dye-sublimation printers show clearer quality guidance and an odd-copy 4×6 ribbon tip, Diagnostics tracks daily print totals, Bluetooth label printers log prints with a double-tap guard and paper length check, and the countdown is lighter on thin laptops.'
    ]
  },
  {
    date: '2026-12-21', title: 'Android 1.2.117, iPad & iPhone 1.1.120, Roving DSLR Bridge 1.1.15 / 1.0.11 & Website: natural print colour, an "OK to post" tick, guest list and ratings, guest emails, and steadier Epson L8050 printing on iPad', for: ['website', 'android', 'ipad'], android: '1.2.117', ipad: '1.1.120',
    items: [
      '🎨 Natural print colour (Website, Android & iPad): the Lightness and Colour Correction sliders used to change every part of the picture the same way, so fixing skin tones could turn a backdrop blue or make white shirts pink. The new Natural colour option in each printer’s settings corrects faces and the background separately, and adds Face brightness and Skin warmth sliders that only change skin. A new Colour test print puts your last guest photo on one sheet in 9 versions: tap the best one and it is saved for that printer. The Epson L8050 also gets a new starting point meant to look closer to what you see on the booth screen; use the Colour test print to fine-tune it. Printers you have already set up keep their current colour until you switch Natural colour on, so nobody’s prints change by surprise; new or reset printers start with it on.',
      '✅ “OK to post” tick (Website, Android & iPad): in Setup, Welcome you can ask guests “OK to post my photos on social media?” with a small tick on the Welcome screen. Tapping anywhere else starts the session as private, and the tick clears itself before the next guest. Photos from guests who ticked are marked OK to post and kept together in one “OK to post” folder on the tablets and in your own Google Drive backup. The laptop app gets the folder in its next version.',
      '📋 Guest list and ratings (Website, Android & iPad): Setup, Welcome now has Download guest list, which saves a spreadsheet of every session with its time, consent answer and rating, and a Clear list button. You can also switch on “Ask guests for a 1-5 rating” to show five stars on the photo-ready screen.',
      '✉️ Guest emails and looks (Website, Android & iPad): guests can tap “Email me my photos” on their photo page, up to 5 emails per photo page and per address each day. Licence emails are protected: when the day’s email allowance runs out, guests see “Email is busy today” and can scan the QR code or save from the page instead. On single-screen booths, “Let guests choose a look” now also works on the Check your photos screen, so guests can switch looks before saving.',
      '📱 Epson L8050 on iPad (1.1.120): the extra-fine 720 dpi choice is now hidden on iPad and High (360 dpi) is used instead, because the finer mode has not been proven on this printer. Choosing Plain paper now prints with margins instead of borderless, as on Android, since the printer stalls on borderless plain paper. Prints with several copies get more time before the app gives up waiting for AirPrint. The support log now records much more about each Epson Wi-Fi print, and Setup, Diagnostics has a new Share last print file button so you can send us the exact print job.',
      '🖨️ Printing help (Website, Android & iPad): the Test print page now shows the settings it was printed with. For dye-sublimation printers such as Mitsubishi, Print settings now explain that the Best, Normal and Draft buttons do not change the print, and the reprint window gives a ribbon tip when you ask for an odd number of 4×6 copies, because one ribbon panel makes two 4×6 prints. The Diagnostics log now also shows your print setup and how many prints were handed to the printer each day. Bluetooth label printers now log every print, a second Print tap within 10 seconds is held with a warning, and there is a new paper length check to find which language a label printer understands.',
      '📷 Roving DSLR Bridge (Android 1.1.15, iPhone & iPad 1.0.11): photos from the roving phone are sent to the laptop at full quality with less waiting. Big photos on a slow Wi-Fi now get more time to finish instead of starting over, and the booth no longer re-saves the whole waiting queue for every new photo. A new switch, Keep full-size copy on this phone, is off by default, so photos that are only being sent to the laptop no longer keep a second full-size copy on the phone. Turn it on in the roving app if you want one.',
      '🎞️ Smoother booth (Website, Android & iPad): the Polaroid print reveal no longer fades the photo itself in, which keeps older iPads steadier (the cream developing look stays). The countdown is also lighter on thin laptops.'
    ]
  },
  {
    date: '2026-12-20', title: 'Android 1.2.116 & Website: Epson L8050 prints at its best quality, with clearer errors', for: ['website', 'android'], android: '1.2.116',
    items: [
      '🖨️ Epson L8050 on the Android tablet: the quality choice now simply says "Best (recommended)". Photos always print at the best quality for a 4x6 print, and the paper you pick (glossy, semi-gloss, premium glossy or matte) is still used.',
      '🖨️ If the Epson L8050 stops taking the photo over USB, the message now also says what the printer reports, such as paper out or an error light, so the problem is easier to find. Nothing is sent a second time.'
    ]
  },
  {
    date: '2026-12-20', title: 'Android 1.2.115: Epson L8050 over USB prints exactly like the November fix', for: ['android'], android: '1.2.115',
    items: [
      '🖨️ Epson L8050 plugged into the Android tablet by USB: the way the photo is sent to the printer is now exactly the same as in the November colour-band fix, which printed on clients’ L8050 printers. Other printers are unchanged.'
    ]
  },
  {
    date: '2026-12-20', title: 'Android 1.2.114 & Website: Epson L8050 over USB back to how it printed in version 1.2.110', for: ['website', 'android'], android: '1.2.114',
    items: [
      '🖨️ Epson L8050 plugged into the Android tablet by USB: printing is set back to exactly how it worked in version 1.2.110, while we check a client’s printer that kept blinking. The later changes to this printer (the photo-mode-first rule and the shorter end-of-photo message) have been taken out for now. Other printers are unchanged.'
    ]
  },
  {
    date: '2026-12-19', title: 'Website: the first photo of a new session no longer shows the guest before', for: ['website'],
    items: [
      '📷 Fixed: on the website booth, the first photo of a new session could show the last photo of the previous guests. The booth now waits for a fresh camera picture before the first photo, and ignores any full-size photo that looks like the last session’s photo or that the camera has already given. You no longer need to open a new tab for each session.',
      '🛟 If the camera ever does give an old photo, the booth keeps the live picture the guests posed for, and the Diagnostics log notes it so support can see what happened. The laptop, Android and iPad apps get the same fix in their next update.'
    ]
  },
  {
    date: '2026-12-19', title: 'Android 1.2.113: Epson L8050 prints exactly the way it did after the colour-band fix', for: ['android'], android: '1.2.113',
    items: [
      '🖨️ Epson L8050 on the Android tablet: each photo is now sent to the printer exactly as it was after last November’s colour-band (rainbow) fix, which printed reliably. A small extra end-of-photo instruction added later has been taken out, as it may leave the printer blinking without printing. Other printers are unchanged.'
    ]
  },
  {
    date: '2026-12-19', title: 'Android 1.2.112 & Website: Epson L8050 over USB always uses Epson photo mode first', for: ['website', 'android'], android: '1.2.112',
    items: [
      '🖨️ Epson L8050 plugged into the tablet by USB: the app now always prints with Epson’s own photo mode first (the one that fixed the colour bands and blinking), even when the printer also offers a second USB print mode. Before, some printers got the other mode, which could leave the printer blinking with the photo stuck in the queue. The other mode is only tried when Epson photo mode cannot start at all.'
    ]
  },
  {
    date: '2026-12-18', title: 'Desktop 1.1.196, Android 1.2.111, iPad & iPhone 1.1.119 & Website: sharper DNP & dye-sublimation prints, Epson L8050 4×6 fix on iPad, and paper sheet counter per event', for: ['website', 'app', 'android', 'ipad'], app: '1.1.196', android: '1.2.111', ipad: '1.1.119',
    items: [
      '🖨️ Sharper DNP and dye-sublimation prints (Windows laptop app 1.1.196 & Website): prints sent to DNP, HiTi, Citizen, Mitsubishi and other dye-sublimation photo printers now match the printer’s exact sheet size instead of being stretched a second time by Windows (including tablets printing through a Windows Print Station laptop). On the laptop, those prints also go out at full quality without extra photo compression, and all dye-sublimation prints get a light sharpen made for paper. Digital and QR copies, Canon SELPHY, instax, Epson/Canon inkjet, receipt printers, and older apps keep their current behaviour, and saved Print alignment settings are mapped to stay where prints landed before.',
      '📱 Epson L8050 over Wi-Fi on iPad (1.1.119): 4×6 photos now go out in the same layout Epson’s own software sends, so the printer is less likely to accept a photo and stay busy without printing. If you need the older format back, open Setup, Printer and change Epson print mode to Simple. Other paper sizes and Android/laptop printing are unchanged. The support log now also records which connection and print mode each Wi-Fi print used.',
      '📄 Paper printed counter (all platforms): the booth now tracks how many sheets of paper have been printed for the current event name, counting every copy (for example, 3 copies count as 3 sheets). Once you print a sheet, the total shows on the operator toolbar (hidden while locked), in the Print pop-up, and on the Photoman Prints tab. Counts stay across idle time and multi-day events until you tap Restart count and confirm (the previous total stays saved as Before), and prints that fail before sending do not count.'
    ]
  },
  {
    date: '2026-12-18', title: 'Android 1.2.110: Epson L8050 USB printing back to direct photo mode', for: ['website', 'android'], android: '1.2.110',
    items: [
      '🖨️ Epson L8050 over USB: prints now go straight to the printer using the proven direct photo mode from the colour-band fix, skipping the extra USB packet handshake that could make the printer stop and blink without printing.',
      '📄 Borderless printing is automatically turned off if Plain paper is chosen on the Epson L8050, since the printer only allows borderless prints on photo or matte paper.'
    ]
  },
  {
    date: '2026-12-18', title: 'Desktop 1.1.195, Android 1.2.109, iPad & iPhone 1.1.118 & Website: Qirui Bluetooth label printers and clearer iPad support logs', for: ['website', 'app', 'android', 'ipad'], app: '1.1.195', android: '1.2.109', ipad: '1.1.118',
    items: [
      '🖨️ Bluetooth label printers: the Qirui QR-368BT, and similar Qirui, AiYin and Beeprt printers, are now supported on the laptop app, the Android tablet and the iPad. If one of them prints a blank paper or strange characters, open Setup, then Printer, and set Picture mode to Label — Qirui QR-368BT. Other Bluetooth printers keep working as before.',
      '🩺 iPad & iPhone: if the booth screen ever restarts by itself, Send diagnostics log now shows which iPad it is, how much memory it had left and why the booth restarted, so we can find the cause faster. A booth that keeps restarting no longer fills the whole log with the same line.'
    ]
  },
  {
    date: '2026-12-17', title: 'iPad & iPhone 1.1.117 & Website: steadier Wi-Fi printing to the Epson L8050', for: ['website', 'ipad'], ipad: '1.1.117',
    items: [
      '🖨️ Epson L8050 on your router: the iPad now sends photos the same way Epson’s own printer software does, and finishes each photo the way the printer expects. This fixes Test print making the printer hum and then stay busy without printing.',
      '📱 If you switch to another app for a moment while a photo is sending, the iPad keeps sending it. For long prints, stay in the booth app until the photo comes out.',
      '⚠️ The printer check now warns you when the printer says it is busy but nothing is printing, and tells you to turn the printer off and on.',
      '🔁 If a photo still gets stuck, turn the printer off and on, then print again.'
    ]
  },
  {
    date: '2026-12-17', title: 'iPad & iPhone 1.1.116, 360 Arm Cam 1.0.13 / 1.0.14 & Website: 360 videos play at normal speed in iPhone Photos and Mac, plus one-click slow-mo repair on the 360 text fixer', for: ['website', 'ipad'], ipad: '1.1.116',
    items: [
      '🎞️ iPhone & iPad (photobooth4u 1.1.116 and standalone 360 Arm Cam 1.0.14 for iPhone): 360 videos recorded at 120 frames per second now save at a steady standard speed instead of a high frame rate, so iPhone Photos and Mac QuickTime no longer open them as stretched slow-motion videos after saving. Video files are also smaller, making them faster for guests to save and easier to upload to the online gallery.',
      '🛠️ Website 360 text fixer: automatically spots high frame rate 360 videos and saves them back at normal speed with smaller file sizes. A new Fix iPhone slow-mo playback only (keep the current text) option lets you repair already-recorded event clips in batches without changing their text.',
      '📲 iPhone offline QR saving (iPad & iPhone 1.1.116, 360 Arm Cam 1.0.14 for iPhone and 1.0.13 for Android): the on-screen guide and confirmation banner now explain both the blue download arrow and the three-dots Downloads menu before tapping Share and Save Video.'
    ]
  },
  {
    date: '2026-12-17', title: 'Desktop 1.1.194, Android 1.2.108, iPad & iPhone 1.1.115 & Website: prints no longer wait for saves, safer photo retries, steadier Tablet Bridge and easier diagnostics', for: ['website', 'app', 'android', 'ipad'], app: '1.1.194', android: '1.2.108', ipad: '1.1.115',
    items: [
      '🖨️ Laptop app (offline mode): printing no longer pauses up to 10 seconds waiting for all photos to finish saving first. Prints now go out right away again, matching how the booth worked before Desktop 1.1.192.',
      '💾 Laptop app, Android tablet and iPad: when a photo, single shot or GIF fails to save on the device, the booth now retries up to 5 times before placing it in the waiting list to save later. On the laptop app, retries never create duplicate copies like photo (2) when the same picture is already saved.',
      '📱 Laptop app & Tablet Bridge: steadier long-event connection with lower memory use when sharing previews, cleaner restarts after installing an update, and faster memory cleanup when rotating or deleting shots.',
      '🩺 Laptop app & Android tablet: you can now send the diagnostics log and hang trace to support whenever you have internet, even while using Offline Mode.',
      '📶 iPad & iPhone 1.1.115 also includes the updated offline booth page with automatic Wi-Fi photo printer finding.'
    ]
  },
  {
    date: '2026-12-17', title: 'Website & iPad: the iPad finds your Wi-Fi photo printer on the Wi-Fi it is on', for: ['website', 'ipad'],
    items: [
      '🔎 Your printer was saved on its own Wi-Fi (its name starts with DIRECT-) but the iPad is now on your router? Before printing, the iPad looks for the same printer on the router and prints there. It shows Found, with the printer’s address, and remembers it for the next prints.',
      '🔁 If the router gives the printer a new address and a print does not reach it, the iPad finds the printer again and sends that photo once more. A photo that already started printing is never sent twice.',
      '📶 Printer not on your router yet? The message now says so and how to connect it: press the router’s WPS button, then hold the printer’s Wi-Fi button for 5 seconds, then print again.',
      '🖨️ In Setup > Printer, two printers with the same name now show their address, and a printer on another Wi-Fi says other Wi-Fi.'
    ]
  },
  {
    date: '2026-12-16', title: 'iPad & iPhone 1.1.114 & Website: Epson L8050 added by its IP address prints photos again', for: ['website', 'ipad'], ipad: '1.1.114',
    items: [
      '🖨️ Adding a Wi-Fi photo printer such as the Epson L8050 by typing its IP address no longer shows it as a receipt printer. While the iPad checks the printer it now says Checking…, then Photo. Wait for Photo before you tap it.',
      '⏳ The iPad no longer gives up on a photo when the Epson L8050 stops to clean its print head first (it hums for a minute or two). It now waits up to 5 minutes, so the photo prints when the printer is ready instead of stopping halfway.',
      '💬 If a Wi-Fi photo still stops partway, the message now tells you what to do: wait until the printer is quiet, turn it off and on, then print again.'
    ]
  },
  {
    date: '2026-12-16', title: 'Desktop 1.1.193, Android 1.2.107, iPad & iPhone 1.1.113 & Website: wait for a tap between the two halves', for: ['website', 'app', 'android', 'ipad'], app: '1.1.193', android: '1.2.107', ipad: '1.1.113',
    items: [
      '✂️ Cutting each print in the middle for two groups? Setup, Session, Countdown, Between photos has a new choice: Wait for a tap between halves. The first half of the photos runs by itself, then the booth stops and waits for a tap before the second half (photos 1 and 2, tap, photos 3 and 4 on a 4-photo strip), so the second group has time to step in. Tap Next photo, or press your clicker. It goes well with Two GIFs in Extras, GIF.'
    ]
  },
  {
    date: '2026-12-16', title: 'Desktop 1.1.192,Android 1.2.106, iPad & iPhone 1.1.112 and 360 Arm Cam 1.0.12 / 1.0.13 & Website: saved before printing, your own live text on frames, iPad Epson Wi-Fi printer finder and updates only when you choose', for: ['website', 'app', 'android', 'ipad'], app: '1.1.192', android: '1.2.106', ipad: '1.1.112',
    items: [
      '💾 Laptop app: each guest’s finished photo and single shots are now saved on the laptop before their print is sent. If the booth page ever runs out of memory while printing, that guest’s photos are no longer lost. The print waits up to 10 seconds for the save, and saving a single photo never waits for a print.',
      '🔔 Updates only happen when you choose. The laptop app (Windows and Mac) and the Android tablet app never download or install an update by themselves. Tap Download, then Restart now or Install now. Close the laptop app with an update waiting and it asks once: open App updates, or close without updating. On a Mac, tap Open installer to open the download.',
      '🏷️ Your own frames can now show live text that updates by itself: today’s date, a print number such as 0001, the time, or the event name. Open Edit design, then Auto text, to place them on a frame. Copy to all frames puts the same text on every frame.',
      '🖼️ Canva frames with sample pictures: more kinds of sample pictures now work, including a sky that fades to white and frames with leaves or flowers laid over a photo window. If a frame did not clear well before, upload it again.',
      '🧑 Photographer Desk (laptop app): the face mask no longer drifts or zooms in while you drag a slider. Lifting Shadows, Blacks or Exposure inside a skin mask keeps natural skin colour. Smoothing, shine and redness are more natural, the quick-start mask buttons now replace the sliders instead of piling up, and the Texture, Clarity and Dehaze labels now point the right way.',
      '🖨️ iPad with an Epson L8050 or other L-series printer: Setup, Printer has a new Find Wi-Fi printers button that looks for printers near the iPad, including a printer on its own Wi-Fi. The iPad now tells you when the printer is out of paper, out of ink, jammed or has its cover open. If one way of sending a photo does not work it tries the printer’s other way, and it no longer shows the misleading No AirPrint Printers Found message for these printers.',
      '✅ iPad: new Check Printer & QR Ready button in Setup, Printer. Tap it before an event to check that the printer answers and that guests will be able to open their QR. If the iPad uses mobile data while joined to the printer’s own Wi-Fi, Setup now shows that guests can still get their QR online.',
      '🎞️ 360 apps (Android tablet, iPad and the 360 Arm Cam apps): new Guest QR code choice in 360 Settings. One per video stays the default. Whole event gives one QR that opens a page with every video from the event, from the online gallery when you are online, or from the booth Wi-Fi.'
    ]
  },
  {
    date: '2026-12-16', title: 'Desktop 1.1.191, Android 1.2.105, iPad & iPhone 1.1.111 & Website: Canva frames with sample pictures, photo layer choice, tablet reconnect, steadier laptop app and AI skin masks', for: ['website', 'app', 'android', 'ipad'], app: '1.1.191', android: '1.2.105', ipad: '1.1.111',
    items: [
      '🖼️ Frames from Canva and other template sites: if your frame shows a sample picture in every photo window (a sky and hills, for example), upload it as usual. The app now finds the whole window, clears the sample picture, and your guests’ photos fill each window. Upload frames you made before this update again to get this.',
      '⬆️ New: choose a layer for each photo box. In Edit photo spots, Layer: Behind frame works as before, and In front of frame puts that photo over the frame artwork, across its whole box.',
      '📺 Laptop app: the tablet guest screen now reconnects by itself after you restart the laptop app. The pairing code stays the same, so there is nothing to pair again.',
      '🧠 Laptop app: steadier on busy sessions. On laptops with 8 GB of memory or less, the work after a session (saving, printing and the GIF) now runs one step at a time, and the tablet picture uses less memory. A memory stop no longer locks your laptop into Safe Graphics for 30 days, and laptops already stuck there after an earlier memory stop are released on update.',
      '🧑 Photographer Desk AI skin masks (laptop app): a new All skin choice (face and neck together), buttons for Face, Neck & body, Hair and Clothes, and a Main subject only tick that ignores people far behind. New skin sliders for smoothing, even skin tone, redness and shine, and background blur on the Background mask. Also fixes a mix-up that could break the mask when Hair was included, and a case where only one arm was picked.',
      '📘 The Setup guide and the laptop + Android tablet camera guide on the website were updated.'
    ]
  },
  {
    date: '2026-12-15', title: 'Desktop 1.1.190, Android 1.2.104, iPad & iPhone 1.1.110 & Website: two GIFs from one session and natural countdown voice', for: ['website', 'app', 'android', 'ipad'], app: '1.1.190', android: '1.2.104', ipad: '1.1.110',
    items: [
      '✂️ New: Two GIFs per session. Do you cut each print in the middle so two guests each take a half? In Setup, Extras, GIF, set GIFs per session to Two GIFs. A 4-photo strip then gives one GIF of photos 1 and 2, and a second GIF of photos 3 and 4.',
      '🖼️ When the GIF uses your layout, or your own uploaded GIF frame with a window for every photo, each GIF shows just its own half of the frame, the same as the piece the guest takes home. With a one-photo design, a Solo frame or a slideshow card, each GIF plays its own two photos.',
      '📱 Each GIF gets its own QR on the result screen. When guests only see their own photos, one QR opens a page with both GIFs. Works with GIF and MP4 video, both files go to the GIFs folder, and One GIF per session stays the default.',
      '🎙️ Natural countdown voice: the English Lively host now speaks with a real recorded voice instead of the device voice, and keeps working offline once downloaded. Pick Automatic (natural voice) or your preferred voice in Setup, Session, Sounds & voice (other languages and styles, or any device without a download yet, still use the device voice automatically).',
      '🔊 Ready for more recorded voices: when extra voices (such as a male host) are added to the voice pack, they appear automatically in Setup, Session, Sounds & voice without needing another app update.'
    ]
  },
  {
    date: '2026-12-15', title: 'Website & iPad: the iPad switches back to the printer’s own Wi-Fi before printing', for: ['website', 'ipad'],
    items: [
      '📶 Printing on an Epson’s own Wi-Fi (its name starts with DIRECT-)? In Setup > Printer, type that Wi-Fi name and its password once under Printer’s own Wi-Fi, then tap Save & join now. Both are on the printer’s network status sheet.',
      '🔁 Before each print, if the iPad has moved to another Wi-Fi, the app now switches it back to the printer’s Wi-Fi first. If a print still did not reach the printer, it switches back and sends it once more.',
      '💡 The iPad may ask to join the printer’s Wi-Fi: tap Join. That Wi-Fi has no internet, so use it with Offline mode. Guests who scan the QR still need a Wi-Fi of their own, such as a pocket router.'
    ]
  },
  {
    date: '2026-12-15', title: 'Website & iPad: clearer message when the iPad can’t reach a Wi-Fi printer', for: ['website', 'ipad'],
    items: [
      '📶 When a print can’t reach a Wi-Fi printer, the iPad now says why in plain words. For example: the iPad is on a different Wi-Fi from the printer, with the steps to join the printer’s own Wi-Fi (its name starts with DIRECT-).',
      '🖨️ Under Print after each session, the note now says each session prints on your Wi-Fi printer by itself when one is picked. It used to say AirPrint would open.',
      '💡 Printing on the Epson’s own Wi-Fi (DIRECT-)? In the iPad Settings, turn Auto-Join off on your other Wi-Fi so the iPad stays on the printer’s Wi-Fi during the event.'
    ]
  },
  {
    date: '2026-12-15', title: 'Website: Fix the names on finished 360 videos', for: ['website'],
    items: [
      '✏️ New page: photobooth4u.netlify.app/fix-360-text. Add the 360 videos that show the wrong names, drag a box over the old text and type the right names. The page erases the old text and puts the new names on every video you added.',
      '🎞️ The new videos keep the same size, frame rate and length, and the music and sound are copied as they are. Your videos stay on your device and are not uploaded.',
      '💻 On a laptop with Chrome or Edge, Replace the old file saves the new video over the old one, with the same name in the same folder. On a phone, save the new video to Photos or Gallery, then delete the old one.',
      '🔁 Videos made on the laptop app can also be made again from the start: open the video in 360, tap Edit again, change the text, then Process changes.'
    ]
  },
  {
    date: '2026-12-15', title: 'Desktop 1.1.189, Print Helper 1.1.38 & Website: Panasonic Lumix cameras over USB', for: ['website', 'app', 'helper'], app: '1.1.189', helper: '1.1.38',
    items: [
      '📷 New: Panasonic Lumix cameras work with the laptop app over USB. The S5 II, S5, S1, GH5, GH6, GH7 and G9 show live view on the booth screen, take the photo on the countdown and send the full-size photo straight to the laptop. No HDMI capture card and no memory card needed.',
      '⚙️ On the camera, set USB Mode to PC(Tether), turn Wi-Fi and Bluetooth off, and use AF-C with face detection. While the booth runs, the app sets the camera to JPEG Fine and puts your own settings back when you close it.',
      '💾 Want a copy on the camera card too? Set SD card backup to On in Setup, Camera. With RAW+FINE on the camera, the card also keeps the RAW files.',
      '📖 New Lumix setup guide on the website, and Panasonic Lumix is now on the Compatible cameras page.',
      '📱 Android and iPad: a Lumix still connects through an HDMI capture card for now.',
      '🧩 Print Helper 1.1.38 brings the same Lumix support to the booth in a browser on Windows.'
    ]
  },
  {
    date: '2026-12-15', title: 'Desktop 1.1.188, Android 1.2.103, iPad & iPhone 1.1.109 and 360 Arm Cam 1.0.11 / 1.0.12: the names you type stay on every 360 video', for: ['app', 'android', 'ipad'], app: '1.1.188', android: '1.2.103', ipad: '1.1.109',
    items: [
      '🎬 360 text: the names you type now stay on every video of the event. Before, some videos of the same event could show the names from an older template.',
      '📱 iPhone and iPad: the Overlay Title and subtitle you type in the 360 settings are now kept when you close and open the 360 screen again.',
      '☁️ iPhone, iPad and Android: syncing 360 templates no longer brings back an older template over the names you typed.',
      '💻 Laptop 360: with a different look for each video, or when the guest or the 360 phone picks the look, every video keeps your event text. A saved look no longer brings back the names it was saved with.',
      '📱 The standalone 360 Arm Cam apps get the same fix: 1.0.11 for Android and 1.0.12 for iPhone.'
    ]
  },
  {
    date: '2026-12-14', title: 'Desktop 1.1.187, Android 1.2.102, iPad & iPhone 1.1.108, 360 Arm Cam 1.0.10 / 1.0.11 & Website: Event videos for 360, brighter GIFs that match your prints', for: ['website', 'app', 'android', 'ipad'], app: '1.1.187', android: '1.2.102', ipad: '1.1.108',
    items: [
      '📁 360, new Event videos: in the 360 settings, tap Event videos to see every video of an event in one list. Tap Select all, then Share to send them all in one go (AirDrop, Google Drive, WhatsApp, Messenger and more), or Save to Photos (Save to Gallery on Android) to put them all on the phone. It works without internet and also lists the videos of earlier events.',
      '🗂️ 360 Arm Cam on iPhone and iPad: your event folders now also show in the Files app, under On My iPhone, then 360 Arm Cam, so you can copy them to a computer.',
      '✨ GIFs and MP4 videos: brighter and closer to the printed photo, and no more dark GIFs or black first frames.',
      '📱 The standalone 360 Arm Cam apps get the 360 changes above: 1.0.10 for Android and 1.0.11 for iPhone.'
    ]
  },
  {
    date: '2026-12-14', title: 'Desktop 1.1.186, Android 1.2.101, iPad & iPhone 1.1.107 & Website: your own GIF frame, sharper GIFs, a warning before a paid session is cancelled', for: ['website', 'app', 'android', 'ipad'], app: '1.1.186', android: '1.2.101', ipad: '1.1.107',
    items: [
      '🖼️ Your own GIF frame: under GIF frame layout, pick Uploaded design and upload a PNG or JPG frame just for your GIF or slideshow, or reuse one from Your frames. It is separate from the print choices, so guests do not see it. Transparent borders and frames with white or transparent photo windows work.',
      '✨ Sharper GIFs: smoother colours and clearer detail, and the MP4 video version is sharper too. For the best quality on Facebook or Instagram, choose MP4 Video as the GIF format.',
      '⚠️ Paid and voucher sessions: tapping Cancel now warns the guest that the voucher or payment has already been used and cannot be used again, and offers a retake instead. Retake and Cancel are also further apart, so guests do not tap the wrong one.',
      '🧹 Photographer Desk and Photoman: clearing the photo list or the prints list now asks first, and says how many photos are not printed yet or have edits. Your original files are not touched.',
      '✂️ Android tablets and iPads: 2×6 strips on DNP and other dye-sublimation printers now use your changes to alignment, size, Middle cut and colour from the next print, and 4×6 frames you marked as Strips are now cut in two. Laptops got this in 1.1.185.'
    ]
  },
  {
    date: '2026-12-14', title: 'Desktop 1.1.185: a warning when the chosen printer will not print on paper, and 2×6 strip fixes for DNP printers', for: ['website', 'app'], app: '1.1.185',
    items: [
      '🖨️ Wrong printer warning: if a PDF, XPS, OneNote or Fax printer is picked (for example "Microsoft Print to PDF"), the booth now tells you it will not print on paper. If a "Save" box pops up every time you print, open the Printer settings and choose your real photo printer.',
      '✂️ 2×6 strips on DNP and other dye-sublimation printers: changes to alignment, size, Middle cut and colour in the Strip templates card now apply to the next print. 4×6 frames you marked as Strips are now cut in two as well.'
    ]
  },
  {
    date: '2026-12-13', title: 'Android 1.2.100, iPad & iPhone 1.1.106 and 360 Arm Cam 1.0.9 / 1.0.10: 360 Show QR button, Quick stop for busy events, videos on the way', for: ['android', 'ipad'], android: '1.2.100', ipad: '1.1.106',
    items: [
      '✅ 360 videos, new "Video ready: Show QR" button: when a guest\'s video finishes while the next guest is already spinning, or their QR screen closed because the next spin started, tap the button between spins to show that guest their QR. It appears when QR screens are on. With Send straight to Sharing Station, videos go to the station as before.',
      '⏱️ 360, new Quick stop for busy events: in the 360 settings, with Follow chosen, pick Quick (0.5 s) instead of Normal (1.5 s). Guests can then follow each other about 2 seconds apart instead of 3. If one guest stops in the middle of a spin for more than about 1.5 seconds, Quick makes two videos. Normal stays the default.',
      '📺 360 Sharing Station: while the booth is still making videos, the screen now says how many more are on the way, so guests know to wait.',
      '📱 The standalone 360 Arm Cam apps get the same: 1.0.9 for Android and 1.0.10 for iPhone.'
    ]
  },
  {
    date: '2026-12-13', title: 'Desktop 1.1.184, Android 1.2.99, iPad & iPhone 1.1.105, Roving DSLR Bridge 1.1.13 / 1.0.10, 360 Arm Cam 1.0.8 / 1.0.9 & Website: simpler "Are you ready?" screen, no stops between photos, tablet saving fixes, 360 videos saved back-to-back', for: ['website', 'app', 'android', 'ipad'], app: '1.1.184', android: '1.2.99', ipad: '1.1.105',
    items: [
      '👋 Guest start screen: "Are you ready?" now shows only the title, Cancel and Tap to start. The step bar, photo count, countdown length and layout name are gone, and the intro animation just says ARE YOU READY?. The second guest monitor and the tablet guest screen (with the laptop app) look the same.',
      '📸 No stops during the photos: the countdown starts as soon as the guest taps Start (the LET\'S GO card before it is gone), and there is no "Next: photo 2 of 3" message between photos. If your photos wait for a tap, guests still see "Tap for photo 2 of 3".',
      '💾 iPad and Android tablets, not all photos saved: GIFs and photos that fail to save are now tried again and kept until they are saved, and one bad photo no longer holds up the rest. The tablet now tells you in a box on screen when it could not copy a photo to the Photos app or Gallery, when Photos access is turned off, or when storage is nearly full.',
      '📁 iPad: your booth photos now also show in the Files app. The first time the updated app opens, it moves its own working files out of the way once. Your events, guest codes and settings are kept.',
      '🗂️ Android tablets: deleting photos in the Gallery app can no longer empty All photos in the booth by mistake, and the booth now saves to the Gallery when it runs the online version too.',
      '🔄 360 videos back-to-back (iPhone, iPad and Android 360 screens, and the 360 Arm Cam apps 1.0.9 for iPhone and 1.0.8 for Android): when guests spin one after another, every video is now saved. The next spin can start about a second after the last one stops, the video is finished in the background, and Quick Share closes by itself when the next spin starts. With Quick Share on, a guest whose video was finished in the background gets no QR pop-up, but their video is still on the Sharing Station. Videos left unfinished when the 360 screen was closed are finished the next time you open it.',
      '⚙️ Setup, step 6 Share now has three tabs: Share & QR, Gallery & copies, and App & device (licence, app updates and diagnostics). The App & device pop-up is gone, and the menu entry opens that tab instead. On the website the third tab is called Diagnostics.',
      '📱 Roving DSLR Bridge 1.1.13 (Android) and 1.0.10 (iPhone): a new photo editor like the Photographer Desk, with Looks and look strength, Whites, Blacks, Temp, Tint, Vibrance, Clarity, Dehaze, Vignette, Grain, an 8-colour mixer, histogram, Auto fix, before and after, undo and redo, copy and paste settings, and masks, in a dark studio look. Tap the pencil on a photo to edit it straight away. On iPhone you can now pick which photos to send, like on Android.',
      '🎛️ Photoman phone control page: new dark look with a Light and Dark switch, template and flow settings in a fold-out drawer, a copies counter, printer picker, full-screen QR, an Edited badge and Clear button in the queue, and the main buttons stay at the bottom of the screen.',
      '💬 Website, AI Support chat: open photobooth4u.netlify.app/support (or /help), or tap the chat button on the help pages. Ask in English or Tagalog/Taglish and send up to 3 photos or screenshots of the problem. Tap Talk to a Human to send the chat to our team or open Messenger.'
    ]
  },
  {
    date: '2026-12-13', title: 'Desktop 1.1.183, Android 1.2.98, iPad & iPhone 1.1.104 & Website: easier masks in the Photographer Desk', for: ['website', 'app', 'android', 'ipad'], app: '1.1.183', android: '1.2.98', ipad: '1.1.104',
    items: [
      '🎭 Masks: every mask now has one-tap quick changes, so you see a difference straight away. Face skin has Brighten, Smooth skin and Warm, Background has Darken, Calm colours and Soften, Hair has Shine and Deepen, Clothes has Pop and Calm. Move the sliders after to fine-tune, or tap Reset sliders.',
      '🎭 Tapping the same mask twice (for example Person) now picks the one you already added instead of adding another empty one. Masks you have not changed yet show as not used yet.',
      '🎭 When you add a mask, its quick changes and sliders come into view by themselves. The panel also tells you when the AI is still looking at the photo, when it finds no person or face, and that the red colour only shows where the mask is and is never printed.',
      '🤖 The AI masks (Person, Background, Face skin, Body skin, Hair, Clothes) run on your device with Google MediaPipe models. Their licence is under the Masks list (AI masks: Google MediaPipe models). On the Mac and Windows laptop app they are built in and work with no internet.',
      'ℹ️ The Photographer Desk shows your app version at the top.'
    ]
  },
  {
    date: '2026-12-13', title: 'Desktop 1.1.182 & Website: Middle cut setting for 2 strips on one sheet', for: ['website', 'app'], app: '1.1.182',
    items: [
      '✂️ Two strips on one sheet, on a printer that cuts the sheet itself (HiTi, DNP, Mitsubishi and others): new Middle cut setting, under Cut line between the 2 strips in Print settings and on the 2x6 printer card. The app keeps a little of each strip\'s border in the middle so the cutter does not take it. Both strips show more border on the middle side than on the outer side: press the minus button until they match. Border on the middle side cut off: press plus. It stays at 1.5 mm unless you change it, so your strips print exactly as before until you do.'
    ]
  },
  {
    date: '2026-12-12', title: 'Android 1.2.97, iPad & iPhone 1.1.103 and 360 Arm Cam 1.0.7 / 1.0.8: 360 Sharing Station QR opens on more phones, new guest Wi-Fi QR', for: ['android', 'ipad'], android: '1.2.97', ipad: '1.1.103',
    items: [
      '📶 360 Sharing Station, new Guest Wi-Fi QR: on the 360 screen open Sharing Station, tap Add guest Wi-Fi QR and type your booth Wi-Fi or hotspot name and password. The Sharing Station then shows two QR codes side by side: 1 joins the Wi-Fi in one scan, 2 saves the video. Android guests also see a reminder to turn Mobile Data off after joining. Made for booths with no internet.',
      '📱 360 Sharing Station QR: once a video is uploaded online, its QR switches to the online link by itself, so any phone can open it, even on mobile data. Until then, guests are told to join the booth Wi-Fi first.',
      '⚡ Sharing Station keeps up: guests who leave halfway through a video no longer stop the next phones from opening their QR, a short Wi-Fi hiccup no longer leaves the iPad station waiting a minute for new videos, and videos load faster while the next 360 video is being made.',
      '📸 360 Arm Cam 1.0.7 (Android) and 1.0.8 (iPhone), the standalone apps for the phone in your spin arm: the same fixes and the Guest Wi-Fi QR.'
    ]
  },
  {
    date: '2026-12-12', title: 'Android 1.2.96 and iPad & iPhone 1.1.102: one print alignment for portrait and landscape layouts', for: ['android', 'ipad'], android: '1.2.96', ipad: '1.1.102',
    items: [
      '🖨️ Print alignment (Print settings): Scale, Horizontal and Vertical now move the print on the paper the same way for every layout, portrait or landscape. Set it once and landscape layouts come out right too, even when guests pick either one at the same event. Up, Down, Left and Right are for the print held tall. If you had set Horizontal or Vertical while a landscape layout was picked, make one landscape test print after updating.'
    ]
  },
  {
    date: '2026-12-12', title: 'Desktop 1.1.181 & Website: one print alignment for portrait and landscape layouts, strip printer edge test fix', for: ['website', 'app'], app: '1.1.181',
    items: [
      '🖨️ Print alignment (Print settings): Scale, Horizontal and Vertical now move the print on the paper the same way for every layout, portrait or landscape. Set it once and landscape layouts come out right too, even when guests pick either one at the same event. Up, Down, Left and Right are for the print held tall. If you had set Horizontal or Vertical while a landscape layout was picked, make one landscape test print after updating.',
      '📏 2x6 strip printer edge test: Print edge test (2x6 printer) now always prints standing up like your strips, whatever layout is picked in Setup, so its Top, Bottom, Left and Right match your strips.'
    ]
  },
  {
    date: '2026-12-12', title: 'Desktop 1.1.180, Android 1.2.95, iPad & iPhone 1.1.101 & Website: attendant phone page fix, per-device settings, upgraded Photographer Desk editor & masks, Sharing Station active event', for: ['website', 'app', 'android', 'ipad'], app: '1.1.180', android: '1.2.95', ipad: '1.1.101',
    items: [
      '📱 Laptop app, attendant phone page fix: opening the payment confirmation and Reprints page on the attendant\'s phone now loads the PIN sign-in screen properly instead of showing a locked error.',
      '🔁 Sync with other devices (Setup, Share): each device now keeps its own settings and layouts by default, so changing a second tablet or receipt booth will not overwrite your main laptop. Want devices to stay in sync? Go to Setup, Share, turn on Sync with other devices and tick the devices you want linked. Update the app on every device first. Uploaded frames, themes and saved profiles stay shared across all devices.',
      '🎨 Photographer Desk editor upgrade: faster editing with Looks, Adjust and Retouch tabs, new sliders (Whites, Blacks, Temp, Tint, Vibrance, Clarity, Dehaze, Vignette, Grain and an 8-colour mixer), histogram, Auto fix, before and after comparison, undo and redo, copy and paste settings, preset strength, and a cleaner one-tool-at-a-time editor on phones.',
      '🎭 Photographer Desk masks and blemish remover: moving a mask slider now hides the red mask overlay right away so you can see your edits clearly. Adds Mask strength, Add and Subtract areas, automatic Face skin, Body skin, Hair and Clothes masks, a tap-to-remove blemish tool, and smoother performance on older laptops.',
      '📲 Sharing Station follows your active event: switching back to an earlier event on Laptop, Android, iPad, iPhone or Online now updates the live Sharing Station and Live Wall automatically. Links opened for a specific event stay pinned to that event.',
      '🖼️ Tablet guest screen Result polish: your Result background now loads ahead of time on the tablet, the reveal waits until both the photo and background are ready, and custom photo areas stay aligned across upright and wide screens.',
      '🔍 Laptop app update checks & Website Features guide: when checking for updates cannot connect, Setup now explains why in plain English (for example wrong computer clock, offline, VPN or firewall). The website Features page is also reorganised into a step-by-step setup guide with a glossary.'
    ]
  },
  {
    date: '2026-12-12', title: 'Desktop 1.1.179, Android 1.2.94, iPad & iPhone 1.1.100, Roving DSLR Bridge 1.1.12 / 1.0.9, 360 Arm Cam 1.0.6 / 1.0.7 & Website: 360 sound stays at normal speed in slow motion, Mall mode, reprint from your phone', for: ['website', 'app', 'android', 'ipad'], app: '1.1.179', android: '1.2.94', ipad: '1.1.100',
    items: [
      '🎵 360 videos: the sound no longer goes into slow motion with the video. With Original video sound on the laptop, or Original Mic on Android, iPhone and iPad, the sound the camera heard (for example the song from your booth speaker) now plays at normal speed in Slow-Mo, Super Slow, Speed Ramp and the other speed looks, and repeats smoothly until the video ends. Before, the laptop slowed it down and the phones and tablets made these videos silent.',
      '🎶 Android 360: some songs picked on the phone itself played slow and deep in the finished video. They now play at their real speed. Songs sent from the laptop were not affected.',
      '📸 360 Arm Cam 1.0.6 (Android) and 1.0.7 (iPhone), the standalone apps for the phone in your spin arm: the same two fixes. Original Mic sound stays at normal speed in every speed look, and songs picked on an Android phone play at their real speed.',
      '🛍️ Mall mode (Setup, Session): keeps the line moving. Guests take double or triple the photos instead of retakes (for a 4-photo layout: take 8 or 12), then pick their favourites in order. Add an optional time limit and a Time left timer shows during the session.',
      '🖨️ Laptop app, Reprint from your phone (Setup, Display & lock): leave the booth locked and reprint any photo from this event on your own phone. Set your Lock booth PIN, scan the QR with your phone on the booth Wi-Fi and sign in with that PIN. The Reprints tab lets you choose 1 to 10 copies, shows the print status and marks photos already reprinted. Guests cannot reprint at the booth, every reprint is counted, and phones signed in with the cashier PIN never see this tab.',
      '📱 Roving DSLR Bridge 1.1.12 (Android) and 1.0.9 (iPhone): rebuilt on this version. Nothing changes in how you use it.'
    ]
  },
  {
    date: '2026-12-11', title: 'Desktop 1.1.178, Android 1.2.93, iPad & iPhone 1.1.99 & Website: Photographer Desk fills every spot of the template you picked', for: ['website', 'app', 'android', 'ipad'], app: '1.1.178', android: '1.2.93', ipad: '1.1.99',
    items: [
      '📸 Photographer Desk with Match Portrait / Landscape on: after you pick a 2-photo template (for example from Quick switch) and tap the first photo, tapping the next photo now puts it in the second spot. Before, it jumped back to the single-photo design and lost your first pick.'
    ]
  },
  {
    date: '2026-12-11', title: 'Desktop 1.1.177, Android 1.2.92, iPad & iPhone 1.1.98 & Website: your own Result & QR background now always shows', for: ['website', 'app', 'android', 'ipad'], app: '1.1.177', android: '1.2.92', ipad: '1.1.98',
    items: [
      '🖼️ Result & QR screen, Own image background: large pictures (a few MB, like a full-size poster) now show on the booth screen after the last photo. Before, the Setup preview showed them but the booth kept the plain backdrop.',
      '✂️ Simpler background setup: the optional separate pictures for portrait screens and for the QR screen are gone. Upload one Own image and it is used on the Result screen and the QR screen, on upright and wide screens.'
    ]
  },
  {
    date: '2026-12-11', title: 'Desktop 1.1.176, Android 1.2.91, iPad & iPhone 1.1.97 & Website: tablet guest screen follows your Result screen design, tidier top buttons', for: ['website', 'app', 'android', 'ipad'], app: '1.1.176', android: '1.2.91', ipad: '1.1.97',
    items: [
      '📲 iPad or Android tablet as the guest screen: after the last photo it now shows your own Result & QR screen design (background, photo area, button style, logo, footer and reveal effect) instead of a plain layout. Guests can also delete their session from the tablet when the Delete button is turned on.',
      '🔝 Result screen with buttons at the top: the Done button now sits in the top-right corner instead of covering the Delete button, Printing your photo shows as a small note under the buttons instead of pushing them onto the photo, and the Setup and Photo Session tabs no longer sit on top of the buttons.'
    ]
  },
  {
    date: '2026-12-11', title: 'Desktop 1.1.175, Android 1.2.90, iPad & iPhone 1.1.96 & Website: phone GCash confirmation, Change layout switch, calibrated filters, and GIF frame fix', for: ['website', 'app', 'android', 'ipad'], app: '1.1.175', android: '1.2.90', ipad: '1.1.96',
    items: [
      '↩️ New Setup option (Setup, Session, Timer & retake options): Show Change layout on Are you ready? (on by default). Turn it off to lock in the layout guests picked while still letting them choose a filter before tapping start. Works on the booth screen, the guest monitor, and the iPad or Android guest screen.',
      '📱 Laptop app with Your own GCash QR: confirm payments from the attendant\'s phone so guests never see the cashier PIN on the booth or iPad screen. Scan the QR in Setup, Payment, type the cashier PIN once, and tap Payment received as each guest pays. Optional switch: Ask for the PIN on every payment.',
      '🎬 Custom frames and GIF videos: GIFs and GIF videos now keep each guest\'s own custom frame without stretching even when the next guest starts picking a different frame.',
      '🎨 Refined photo filters: all 11 built-in looks are tuned to look more distinct while keeping natural skin tones across live preview, saved photos, guest screens, and iPad external cameras.'
    ]
  },
  {
    date: '2026-12-11', title: 'Desktop 1.1.174, Android 1.2.89, iPad & iPhone 1.1.95, Roving DSLR Bridge 1.1.11 / 1.0.8 & Website: Lightroom-style skin and masks, on the laptop and the roving phone', for: ['website', 'app', 'android', 'ipad'], app: '1.1.174', android: '1.2.89', ipad: '1.1.95',
    items: [
      '✨ Skin tone enhance in the Photographer Desk now works like Lightroom: Skin range picks how much counts as skin, plus Skin hue, Skin saturation, Skin luminance, Texture (smooths pores), Clarity (soft glow) and Even out redness. Turn on Show skin areas to see in red what it changes while you move a slider.',
      '🎭 New Masks in the Photographer Desk: change only part of a photo. Pick Person, Background, Brush (paint it on), Radial (an oval), Linear (a fade from one side), Colour (tap a colour) or Brightness (only the bright or dark parts), then use that mask\'s own sliders: Exposure, Contrast, Highlights, Shadows, Warmth, Saturation, Sharpness and Soften. A red overlay shows where the mask is. Up to 8 masks on one photo.',
      '⭐ My presets keep Person, Background, Colour and Brightness masks, so the same look works on every photo. Brush, Radial and Linear belong to one photo and are left out of presets.',
      '📱 Roving DSLR Bridge (Android and iPhone): new Skin & Masks tab in the photo editor with the same skin sliders and masks. Tap Send to Laptop Photographer Desk and the laptop applies the full look. The phone shows a close preview. Person and Background are found by the laptop when the photo arrives. Photos printed straight from the phone do not include skin and masks yet. Update the roving app from the Downloads page.'
    ]
  },
  {
    date: '2026-12-11', title: 'Desktop 1.1.173, Android 1.2.88, iPad & iPhone 1.1.94 & Website: Print works on the Photographer Desk when results show on the booth screen', for: ['website', 'app', 'android', 'ipad'], app: '1.1.173', android: '1.2.88', ipad: '1.1.94',
    items: [
      '🖨️ Photographer Desk with Show on booth screen turned on: the Print button on the Ready to Print & Share card can be tapped again. Before, it stayed greyed out, and the Crop & remake and Show on Booth buttons were missing.',
      '💡 Printer still not printing on a Mac? Open System Settings, then Printers & Scanners. Remove extra copies of the same printer, add it again over USB, then pick that printer again in Setup, Printer.'
    ]
  },
  {
    date: '2026-12-11', title: 'Desktop 1.1.172, Android 1.2.87, iPad & iPhone 1.1.93, Roving DSLR Bridge 1.1.10 / 1.0.7 & Website: arrange your frames, skin tone enhance, My presets on the roving phone, and a Change layout button for guests', for: ['website', 'app', 'android', 'ipad'], app: '1.1.172', android: '1.2.87', ipad: '1.1.93',
    items: [
      '↩️ Guests can go back from Are you ready? to choose another layout or design, with the Change layout button. It now also shows on the guest monitor.',
      '✕ Start over is now called Cancel photos (Setup, Session, Guests can start over). Tapping it asks first: Keep going or Cancel photos. The question closes by itself after 8 seconds and the session carries on.',
      '🗂️ Arrange your customised frames: turn on Custom frame order in Setup, then tap Arrange frames to drag them into the order you want, or use Quick sort (by name, by date added, strips first or 4R first). Guests see your frames in that order, and the order follows your licence code to your other devices.',
      '✨ New in the Photographer Desk: Skin tone enhance makes skin a little brighter and softer, and leaves the background alone. Adjust it with the Skin brightness and Skin smoothing sliders. Press and hold Hold to show skin areas to see what it changes.',
      '⭐ My presets in the Photographer Desk: set the sliders once, tap + Save current, and use that look again with one tap. Your presets follow your licence code to every device, and Sync now brings in presets made on another device.',
      '📱 Roving DSLR Bridge (Android and iPhone): your Photographer Desk presets now show first in Tune & Presets (marked with a laptop icon). Tap one, then Send to Laptop Photographer Desk, and the laptop gives the photo the full look, skin tone included. Photos printed straight from the phone get a close version. Update the roving app from the Downloads page.',
      '🖨️ Laptop app and website: the Borderless switch no longer shows in Print settings there, because it only works in the Android app. On a laptop, set borderless in the printer\'s own settings.'
    ]
  },
  {
    date: '2026-12-10', title: 'Desktop 1.1.171, Android 1.2.86, iPad & iPhone 1.1.92 & Website: a clear message when the camera is unplugged, instead of a black screen', for: ['website', 'app', 'android', 'ipad'], app: '1.1.171', android: '1.2.86', ipad: '1.1.92',
    items: [
      '📷 Using a DSLR or mirrorless camera on a USB cable: if the camera drops off (cable, USB hub without its own power, camera switched off or asleep), tapping Start no longer opens a black screen. The booth says the camera is not connected and keeps reconnecting by itself. Tap Start again once the camera is back.',
      '🔌 If your camera keeps dropping off on a tablet, use a USB hub that has its own power adapter (or plug the camera straight into the tablet), run the camera on its mains adapter, and set the camera\'s Auto power off to Disable.',
      '🧰 Send diagnostics log and Copy log now include the camera\'s own log, so support can see what the camera did from one log.'
    ]
  },
  {
    date: '2026-12-10', title: 'Desktop 1.1.170 & Website: move and resize your prints on the paper, and let guests start over', for: ['website', 'app'], app: '1.1.170',
    items: [
      '🖨️ New Print alignment in Print settings (open Print alignment & edges): Scale, Horizontal and Vertical. Use it when your printer prints a little off centre, for example a thin white line at the top or bottom, or a 2-strip sheet that is not cut in the middle. Each press moves the print 0.5 mm (Scale 0.5%). Each printer keeps its own setting. The small gap left by a move is filled with the colour at the edge of your design, not white.',
      '↺ New in Setup, Session: Guests can start over (off unless you turn it on). Guests get a Start over button while their photos are taken and checked. Tapping it twice throws those photos away and goes back to Choose your layout. A guest who already paid does not pay again and still sees only the layouts they paid for.',
      '✨ With Let guests choose a look on guest screen turned on, guests can now also change the look on the Check your photos screen. The photos they already took change to the new look.'
    ]
  },
  {
    date: '2026-12-10', title: 'Android 1.2.85 & Website: the first photo no longer shows the previous guests', for: ['website', 'android'], android: '1.2.85',
    items: [
      '📸 Android tablets: sometimes the first photo of a new session came back as a photo from the session before (for example the previous group instead of the guest posing now). The booth now checks every full-size photo against what the camera showed at that moment, and keeps the right picture.'
    ]
  },
  {
    date: '2026-12-10', title: 'Desktop 1.1.169, Android 1.2.84, iPad & iPhone 1.1.91 & Website: your background stays on the Result and QR screens, XL strip frames shown as fitting', for: ['website', 'app', 'android', 'ipad'], app: '1.1.169', android: '1.2.84', ipad: '1.1.91',
    items: [
      '🖼️ Result and QR screens now keep the background you uploaded, on landscape and portrait screens. Before, with Result background set to Match Welcome and a Live camera Welcome screen, some photo layouts showed a plain drawn background instead of your art.',
      '📐 New in Setup, Result & QR tab: Separate backgrounds (optional). Upload a different picture for portrait (upright) Result screens, for the QR screen, and for the QR screen on portrait screens. Anything left empty uses your main background.',
      '📏 XL strip frames (8 x 32 in) now show a green "XL 1:4, fits 8x32 in strip" label in Layout instead of a red "not 1:3" warning. Other tall frame shapes get a plain note, because they still print, fitted to the paper.',
      '🖨️ New guide for printing XL photo strips (4x12, 8x24 and 8x32 in) on the Epson L8050: open photobooth4u.netlify.app/xl.'
    ]
  },
  {
    date: '2026-12-09', title: 'Android 1.2.83 & Website: photos and videos show in the Gallery on older Android tablets', for: ['website', 'android'], android: '1.2.83',
    items: [
      '🖼️ Older Android tablets (Android 9 or lower): booth photos, GIFs and videos now also appear in the Gallery and the Files app, like on newer tablets. Look for the photobooth4u album, or in Files open Pictures, then photobooth4u (videos are in Movies, then photobooth4u), with one folder per event.',
      '🔓 After updating, the tablet asks once to allow access to photos and media. Tap Allow. Photos you already took on that tablet are copied to the Gallery too, so earlier events show up as well.'
    ]
  },
  {
    date: '2026-12-08', title: 'Desktop 1.1.168, Android 1.2.82, iPad & iPhone 1.1.90 & Website: smoother on Surface and other thin laptops, lighter on low-memory tablets', for: ['website', 'app', 'android', 'ipad'], app: '1.1.168', android: '1.2.82', ipad: '1.1.90',
    items: [
      '💻 Laptop app on thin laptops (Microsoft Surface Pro, Surface Go and other laptops with a small processor): the booth now does one heavy job at a time, saving the photo first, then the print and the GIF, so the camera view and buttons stay smooth. Photos, prints and GIFs look exactly the same as before.',
      '🔌 Thin laptops running on battery now show a short reminder to plug in the charger, because Windows slows the laptop down on battery. It shows on the laptop only, never on the guest screen.',
      '🖥️ If the Laptop app ever freezes for a moment, it no longer stays in the slower Safe graphics mode for weeks. Thin laptops stay in normal graphics and get more time to catch up.',
      '📱 Android tablets with little memory (3 GB or less, including budget tablets): one heavy job at a time and lighter on-screen previews, so the booth is less likely to freeze or restart during an event. Your photos and prints are unchanged.',
      '🎥 360 and Video guestbook QR codes now open the guest’s own video. With Only their own photos switched on, they could open the previous photo guest’s page instead.',
      '🎨 New option in Setup > Share: Also save copies without filters. When a filter or look is used, an unfiltered copy of the finished photo and each shot is saved too. Prints keep the filter.',
      '🎬 Laptop app Sharing Station: 360 videos show a small preview picture in the gallery, so they load faster and no longer show as black squares.'
    ]
  },
  {
    date: '2026-12-08', title: 'Android 1.2.81, iPad & iPhone 1.1.89 & Website: 360 videos load faster on the Sharing Station, neater QR box', for: ['website', 'android', 'ipad'], android: '1.2.81', ipad: '1.1.89',
    items: [
      '🎬 Sharing Station with 360 videos: each video in the gallery now shows a small preview picture instead of loading the whole video. Older videos no longer show as black squares, and the video a guest taps starts much sooner, even over a phone hotspot.',
      '▶️ When you open a 360 video on the Sharing Station, its preview picture shows right away while the video loads.',
      '🔳 Android 360 Arm Camera: the white box behind the QR code (on the Station screen and after each recording) now fits the QR and sits in the middle, instead of a wide white box with the QR at one side.'
    ]
  },
  {
    date: '2026-12-08', title: 'Desktop 1.1.167, Android 1.2.80, iPad & iPhone 1.1.88 & Website: 5-day free app trial with code TRIAL and tablet start-screen scroll fix', for: ['website', 'app', 'android', 'ipad'], app: '1.1.167', android: '1.2.80', ipad: '1.1.88',
    items: [
      '🎁 Free 5-day trial on the Windows, Mac, Android and iPad apps: enter code TRIAL and type your name to start testing right away with all booth features unlocked and no watermark. The trial can be used once per device.',
      '⏳ While testing on a trial, the booth shows a clear reminder with how much time is left in your 5-day trial and lets you message Rhoxette on the Photobooth4u Facebook page whenever you are ready for a full code.',
      '📥 The Downloads and Laptop App pages now show a 5-day free trial banner at the top and let you use code TRIAL to download and try the desktop app.',
      '📱 Android & iPad: the start screen now scrolls smoothly so the companion tools at the bottom (Roving Camera, Laptop Guest Screen and 360 Arm Camera) are never cut off on smaller screens or when the keyboard is open.'
    ]
  },
  {
    date: '2026-12-08', title: 'Android 1.2.79 & Website: USB webcam shows in the Camera menu again', for: ['website', 'android'], android: '1.2.79',
    items: [
      '📷 A USB webcam plugged into an Android tablet could be missing from the Camera menu, even after unplugging it and plugging it back in, if the tablet was still starting its own camera at that moment (often right after you tap OK on the Allow access message from Android). The booth now waits a moment and checks again, so the webcam appears in the menu by itself.'
    ]
  },
  {
    date: '2026-12-08', title: 'Desktop 1.1.166, Android 1.2.78, iPad & iPhone 1.1.87 & Website: choose Strips or 4R for each custom frame', for: ['website', 'app', 'android', 'ipad'], app: '1.1.166', android: '1.2.78', ipad: '1.1.87',
    items: [
      '📏 Each of your own frames now has a Print size choice: Auto, Strips or 4R. Find it next to the frame name in Setup, Layout, Your frames. It shows when your payment options are split by print size (Strips only or 4R only), and decides which option lists the frame.',
      '🖼️ A 4R frame with two matching columns of photos (for example a 2 by 2 grid) was counted as two strips. Set it to 4R and it is listed under your 4R option and printed as one whole 4R sheet. A HiTi set to 6x4-Split in its own printing preferences still cuts every sheet, so send 4R frames to a HiTi set to 6x4.',
      '🏷️ On the frame picker, each card now shows its own size (Strips or 4R) instead of the name of the option the guest paid for.'
    ]
  },
  {
    date: '2026-12-08', title: 'Desktop 1.1.165, Android 1.2.77, iPad & iPhone 1.1.86 & Website: Result screen fits portrait and landscape screens, easier Result background', for: ['website', 'app', 'android', 'ipad'], app: '1.1.165', android: '1.2.77', ipad: '1.1.86',
    items: [
      '🖼️ Result background: there is now an Own image choice next to Match Welcome and Classic Dark in Setup, Result & QR, Background. The highlighted choice always shows what guests will see, and Classic Dark now really gives a plain dark screen instead of your Welcome card.',
      '🔄 The Result screen now fits both portrait and landscape screens. If you laid it out on one shape and the guest screen is the other, the photo and buttons move to their normal places so nothing hangs off the screen, and a background made for the other shape shows in full over a soft blurred copy instead of being cut off.',
      '🖥️ With a guest monitor open, the Setup preview now shows the guest monitor shape, and the Result buttons always stay inside the screen.'
    ]
  },
  {
    date: '2026-12-08', title: 'Desktop 1.1.164, Android 1.2.76, iPad & iPhone 1.1.85 & Website: Keychain strip guest choices, Ready layouts in Frame collage, Epson L8050 iPad print fix', for: ['website', 'app', 'android', 'ipad'], app: '1.1.164', android: '1.2.76', ipad: '1.1.85',
    items: [
      '🔑 Keychain strip as its own guest choice: pick Keychain strip (3 shots) or Keychain strip 4 (4 shots) under Setup, Layout, Ready design layouts, and tick it alongside your normal layout in Let guests choose. Guests with a keychain stub get real 2.5×7.5 cm strips with cut lines (choose 1 to 5 per print) while everyone else prints at normal size.',
      '🧩 Ready layouts inside Frame collage: you can now add Classic strip, Strip 4, Polaroid 4, Grid 4, Solo or Duo onto a Frame collage sheet — on their own or mixed with your uploaded frames — and optionally switch that collage to print at 2.5×7.5 cm keychain size.',
      '✅ Fixed: picking a Frame collage arrangement or custom frame no longer jumps back to Ready design layouts while guest-picker thumbnails are being drawn.',
      '🖨️ iPad & iPhone: Epson L8050 wireless printing now uses the reliable print mode by default (matching Android) so prints finish cleanly instead of stalling.'
    ]
  },
  {
    date: '2026-12-07', title: 'Desktop 1.1.163, Android 1.2.75, iPad & iPhone 1.1.84 & Website: pay and guest screens on the guest monitor, Show guest QR for any past session, HiTi 6x4-Split cuts the session print', for: ['website', 'app', 'android', 'ipad'], app: '1.1.163', android: '1.2.75', ipad: '1.1.84',
    items: [
      'Guest monitor: the payment screen, ready screen, print screen and Look up now show on the guest monitor and the tablet guest screen too.',
      'Payment options can now be set to print Strips or 4R only, and guests only see the layouts that fit what they paid for.',
      'Show guest QR on a reprint brings back that past session own QR.',
      'HiTi: when 6x4-Split is picked on the main printer card, the session print is cut in two just like a reprint from All photos.'
    ]
  },
  {
    date: '2026-12-07', title: 'Desktop 1.1.162, Android 1.2.74, iPad & iPhone 1.1.83 & Website: receipt layouts keep Receipt 80 mm', for: ['website', 'app', 'android', 'ipad'], app: '1.1.162', android: '1.2.74', ipad: '1.1.83',
    items: [
      '🧾 Receipt 80 mm: choosing your receipt layout no longer changes the paper to Receipt 58 mm. The paper you pick yourself, or the paper you set for that layout, now stays.',
      '🖨️ If Receipt 58 mm has no printer of its own, it now prints on your receipt printer instead of opening the Android print screen for your photo printer.'
    ]
  },
  {
    date: '2026-12-07', title: 'Desktop 1.1.161: your idle video now plays on the tablet', for: ['app'], app: '1.1.161',
    items: [
      '📺 Tablet as guest screen: the idle video on the start screen now plays on the tablet too, instead of a still picture. Your Welcome card still shows on top of it.',
      '⏳ A big video can take a few seconds to reach the tablet the first time. The tablet shows a still picture until then. The tablet plays the video without sound. The sound still comes from the laptop.'
    ]
  },
  {
    date: '2026-12-07', title: 'Desktop 1.1.160, Android 1.2.73, iPad & iPhone 1.1.82 & Website: blank delete button removed, Receipt 80 mm stays picked, bigger session screens on mirrors', for: ['website', 'app', 'android', 'ipad'], app: '1.1.160', android: '1.2.73', ipad: '1.1.82',
    items: [
      '🗑️ Fixed: a blank square next to Print on the photo-ready screen asked guests "delete this session?". It is gone. The separate Delete button only shows if you turn it on in Setup, Design, Result and QR, Buttons, Done.',
      '🧾 Receipt 80 mm: a paper size you pick yourself in Setup now stays picked. It no longer jumps back to the SELPHY or to Receipt 58 mm after a session. If your printer looks like a 58 mm model, you get a warning instead.',
      '🪞 Mirror booths: the Choose your design and Are you ready? screens now grow with the live view. In Setup, Camera, Session screens size, keep Match live view on or drag the slider to set your own size.'
    ]
  },
  {
    date: '2026-12-07', title: 'Desktop 1.1.159: turn the screen to portrait from Setup', for: ['app'], app: '1.1.159',
    items: [
      '🖥️ Laptop app on Windows: you can now turn the screen to portrait right from the app. Go to Setup, Session, Screens, Display & lock and use Turn this screen. Handy for mirror booths with the monitor standing up.',
      '↩️ After turning, press Keep. If the picture looks wrong, press Undo, or wait 15 seconds and the screen goes back by itself.'
    ]
  },
  {
    date: '2026-12-07', title: 'Desktop 1.1.158, Android 1.2.72, iPad & iPhone 1.1.81 & Website: bigger live view for mirror booths', for: ['website', 'app', 'android', 'ipad'], app: '1.1.158', android: '1.2.72', ipad: '1.1.81',
    items: [
      '🪞 Mirror booths and tall screens: you can now make the live view bigger. In Setup, Camera, find Live view size and drag the slider from Fit toward Fill, or pick Bigger (keeps the whole photo in view) or Fill the screen.',
      '👀 A small screen next to the slider shows how the booth will look while shooting, how much of the screen the live view uses, and whether guests still see the whole photo. Photos and prints do not change.',
      '📷 For the biggest picture on a tall mirror, mount the camera sideways and press Rotate 90° under Session, Screens, Display & lock.'
    ]
  },
  {
    date: '2026-12-07', title: 'Desktop 1.1.157, Android 1.2.71, iPad & iPhone 1.1.80 & Website: easier Screen Designer, HiTi follows its own paper setting, colour copies of B&W receipts, livelier photo reveal', for: ['website', 'app', 'android', 'ipad'], app: '1.1.157', android: '1.2.71', ipad: '1.1.80',
    items: [
      '🎨 Screen Designer is simpler: Welcome screen, Result & QR, and Display & orientation are grouped under Screens. You can now drag and resize the Welcome logo, the Welcome icon tiles, and the Result logo, photo and buttons right on the preview, like in DSLRBooth. Reset auto puts them back.',
      '📱 Preview your screens in landscape or portrait with one tap, and save your favourite screen designs on this device to apply them again in one tap.',
      '✨ The finished-photo reveal is livelier: brighter confetti, a smoother develop effect, and four styles to choose from (Thermal printer feed, Studio glossy slide, Polaroid develop, Flash pop and confetti). Test reveal in Setup now plays it on your real finished layout.',
      '✂️ HiTi printers now print like DSLRBooth: the app uses the Paper Size set in your HiTi’s Printing preferences. Choose 6x4 for whole 4R prints, or 6x4-Split (6x2 2 prints) to cut each sheet into two 2x6 strips. Prefer the app to choose for you? Set Driver paper size to Auto match in the printer’s settings.',
      '🧾 Black and white receipts can now give guests a colour photo: tick Colour digital copy under Receipt template style. The receipt still prints in black and white, and the photo from the QR code keeps its colours.',
      '🖨️ Laptop app: a Canon printer with Preview before printing ticked no longer stops every print waiting for a click on the laptop.',
      '🔁 Smaller touches: a quick reprint of the last session from the Welcome screen corner, a print copies shortcut on the Result screen, and a separate Delete and Done on the finished photo.'
    ]
  },
  {
    date: '2026-12-07', title: 'Desktop 1.1.156, Android 1.2.70, iPad & iPhone 1.1.79, Print Helper 1.1.37 & Website: My events, HiTi two-strip cutting, Canon prints keep up, smoother laptops', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.156', android: '1.2.70', ipad: '1.1.79', helper: '1.1.37',
    items: [
      '📅 My events: each event now keeps its own setup and its own photo folder. In Setup, Share, tap My events (also in the More menu) to see your events and open one, or tap New event to set up next week\'s events ahead of time. A new event can copy the current setup, use a saved profile, or start blank. This now works in the laptop, Android and iPad apps on every code, not only Lifetime codes.',
      '🧾 Two booths, two setups: a photo booth and a receipt booth on the same account no longer have to share one design. Give each booth its own event and each keeps its own look. Two booths at the same event? Open the same event on both. Printer, payment and screen settings always stay with each device.',
      '✂️ HiTi printers: a 4x6 layout with two strips now prints whole and is cut into two strips, like in DSLRBooth. Set the HiTi paper to 6x4-Split. The HiTi multi-print paper sizes are no longer picked by mistake for strips or 4R.',
      '🖨️ Canon PIXMA and G series printers now print at Standard quality unless you pick Best in Setup, Print, so the printer keeps up at busy events. The printer button now shows how many prints are still waiting, and the printer\'s own message such as out of paper. With two printers set to Share the work, each print goes to the printer with the shortest queue.',
      '💻 Smoother laptops: the app uses the laptop\'s graphics again and only switches to Safe graphics by itself if the laptop ever freezes or crashes. A new Laptop check in Setup, licence and diagnostics tells you if the laptop is low on memory or disk space, or has a processor that runs the app slowly.',
      '📷 Canon SELPHY on iPad AirPrint: prints no longer lose the edges at the side or top when you use Pick Silent AirPrint printer. The Edge test now also prints through AirPrint.',
      '✨ Smaller fixes: a greyed-out paper size now says why when you tap it, the Layout screen is no longer headed by a leftover design name, the frame list says 2x6 first (also fits the 2.5 x 7.5 cm keychain), and each made print in the Photographer desk no longer has its own Print button.'
    ]
  },
  {
    date: '2026-12-06', title: 'Screen Designer: Resizable live camera window on branded cards, custom Scan & Print icon buttons, Result screen branding & reusable design files', for: ['website', 'app', 'android', 'ipad'],
    items: [
      '📸 Resizable live camera window & Branded icon tiles on Welcome screen: in Setup → Session → 1. Screens → Welcome screen, turn on Live cam window to upload any PNG or JPG event card (no cutout needed) and drag or resize the live camera box on the preview. Choose Branded icon tiles under Button & text to show custom rounded-square icon buttons below the live camera, with one-click sync to match your Result screen branding.',
      '🎨 Unified Screens hub & LumaBooth-style tap-to-edit Result Screen Designer: Setup → Session now groups Welcome screen, Result & QR, and Display & lock under one clean Screens tab. In Result & QR, pick Classic, Icon Share, or Live-Cam Card, then tap directly on the Live preview (or choose Background, Logo, Photo, Buttons, or Footer) to edit only that item with zero scrolling.',
      '🖼️ Draggable top logo, custom Result background & decorative footer strip: drag and resize your brand logo directly on the Live preview with quick Left, Center, and Right snaps, upload a dedicated Result screen background or solid colour, and add a repeating or full-width footer strip across Result, Welcome, or both.',
      '🔘 Custom Scan, Print & Done icon tiles and top floating buttons: choose between standard pill buttons, branded icon tiles with headings and captions, or circular icon buttons floating above the photo window. Upload your own PNG icons or recolour the built-in icons and headings to match any client brand on both single-screen kiosks and 2nd-monitor Guest Screens.',
      '💾 Save & reuse client screen designs: tap Save design file in Result & QR screen to download a portable design file containing your cards, background, logo, footer, icons, colours, and window positions, then tap Load design file to reuse the exact setup on another event or device.'
    ]
  },
  {
    date: '2026-12-06', title: 'Desktop 1.1.155, Android 1.2.69, iPad & iPhone 1.1.78, Roving DSLR Bridge 1.1.9 / 1.0.6, Print Helper 1.1.36 & Website: Themed Are You Ready animations, own GCash QR payments, strip cut-line choices & smoother performance', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.155', android: '1.2.69', ipad: '1.1.78', helper: '1.1.36',
    items: [
      '✨ Eye-catching themed Welcome & Are You Ready animations: pick from 14 welcome animations and 10 event themes (including Christmas, New Year, Wedding, Valentine, Halloween, Graduation, Neon Party, and Gold Luxe) with readable splash holds, a live LOVE & POSE launch beat, and a tap-through Preview simulator in Setup so you can test every theme before your event.',
      '🧾 Receipt printer paper-feed animation & studio photo reveals: Receipt Photobooth prints now slide out of a thermal printer slot with sound, and regular photo prints feature smooth studio slide, Polaroid develop, or flash-confetti reveals synced to the 2nd-monitor Guest Screen.',
      '⚡ Faster, lag-free performance on laptops, Android tablets & 2–3 GB iPads: animations automatically step down smoothly on lower-memory iPads and tablets, pause while building GIFs or previews, release offscreen image memory right away, and keep touch taps crisp without lag or crashes.',
      '💳 Accept payments with your own GCash QR (no PayMongo required): upload and crop your own GCash, Maya, or bank QR picture in Setup → Guest payment, set a separate 4-digit cashier PIN, and let an attendant confirm payments on the spot. In Online Mode, you can also paste your PayMongo secret key right inside Setup.',
      '✂️ Cut line between 2x6 strips (Off / Faint / Clear): choose how clear the cutting guide line looks per printer in Setup → Print. Canon SELPHY printers now print the cutting guide line too, while printers that cut the sheet themselves skip it automatically.',
      '📧 Gallery link email, narrow Guest Screen & Roving Bridge updates: Online Mode can now email the client their event gallery link alongside Drive sharing, narrow or portrait 2nd-monitor Guest Screens lay out the result and QR cleanly, Roving DSLR Bridge (Android 1.1.9 & iOS 1.0.6) supports dedicated Roving-only licences with an updated 7-page field guide, and Print Helper 1.1.36 adds Mitsubishi CP-D80DW auto-cut paper picking.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.154 & Website: Mitsubishi CP-D80DW and other cutting photo printers pick the right paper for 2x6 strips', for: ['website', 'app'], app: '1.1.154',
    items: [
      '🖨️ On the laptop app, the Mitsubishi CP-D80DW now gets the right paper automatically for a 4x6 photo and for two 2x6 strips cut from one sheet. The booth skips the paper choices that print a blank second strip, a white border, or two sheets at once.',
      '✂️ If you set up a separate printer in Windows just for 2x6 cut prints (its name has 2x6, split or cut in it), the booth keeps that printer’s cut setting even with a custom 4x6 frame. When the booth has to switch away from a printer’s own cut setting, it tells you on screen and shows how to choose the cut yourself.',
      '⚙️ The paper slot lists in Setup now include Driver default, which leaves the paper and cut settings to the printer’s own Windows or Mac settings. Opening Configure printer also makes the booth reload that printer’s paper list, so a change you make there is picked up right away.',
      '🧪 The Test 2x6 Cut print on the Offline Print Station is now a correct two-strip test page, with the two strips lined up on the centre cut. The how-to guide at /how-to-print-mitsubishi has the full CP-D80DW steps, auto-cut setup and fixes.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.154, Android 1.2.68, iPad & iPhone 1.1.77 & Website: Two-strip prints on DNP and other photo printers that cut the sheet themselves now keep your frame’s side border on both sides', for: ['website', 'app', 'android', 'ipad'], app: '1.1.154', android: '1.2.68', ipad: '1.1.77',
    items: [
      '✂️ On printers that cut the 4x6 sheet into two strips by themselves (like the DNP DS-RX1), a strip with a coloured side border, such as a navy card around a white ticket, now keeps that border on both sides after the cut. Before, the cut took the border on the inside edge, so each strip showed colour on one side only.',
      '🖨️ Nothing changes for strips with a white edge, or for printers that do not cut the sheet. If the inside border still looks thinner than the outside after cutting, tell us which printer you use and we will fine-tune it.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.153, Android 1.2.67, iPad & iPhone 1.1.76 & Website: Place your movable branded welcome card right over an idle video or poster', for: ['website', 'app', 'android', 'ipad'], app: '1.1.153', android: '1.2.67', ipad: '1.1.76',
    items: [
      '🎬 In Setup → Session → Welcome screen → Idle video / Poster, turn on Show branded card over video / poster to float your branded Welcome to card on a clear layer over your looping idle video, poster, or animated GIF.',
      '🎯 Move and size the card anywhere over the video using Top, Center, and Bottom presets, direct drag and corner resize in the live preview, or the new fine X and Y position sliders (available in both Branded card and Idle video / Poster modes).',
      '✨ Keeps your Welcome to spacing, card colours, Frosted Glass background, optional sample photo strip, logo slot, and Tap to start button across the main booth screen, 2nd-monitor Guest Screen, and Tablet Guest Screen with no duplicate buttons.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.153, Android 1.2.67, iPad & iPhone 1.1.76, Roving DSLR Bridge (Android 1.1.8 & iOS 1.0.5) & Website: Reliable Canon DSLR shooting without an SD card on Android & iPad, plus cleaner camera defaults', for: ['website', 'app', 'android', 'ipad'], app: '1.1.153', android: '1.2.67', ipad: '1.1.76',
    items: [
      '📸 Android tablets, iPads, and Roving DSLR Bridge now transfer photos straight from Canon EOS DSLRs (including older bodies like the EOS 1100D) even when no SD card is inserted, with smoother shutter triggering and more reliable photo downloads.',
      '💾 Roving DSLR Bridge on Android and iPhone/iPad now starts with SD card backup turned off by default so shots transfer faster straight to your laptop.',
      '💡 Setup → Camera now starts with Auto-adjust live view brightness turned off by default so your natural studio lighting stays true out of the box (you can still turn it on anytime for dark venues or mirror glass).'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.152, Android 1.2.66, iPad & iPhone 1.1.75 & Website: Two Layout tabs and a built-in frame editor, so you can make and change frames without leaving the booth', for: ['website', 'app', 'android', 'ipad'], app: '1.1.152', android: '1.2.66', ipad: '1.1.75',
    items: [
      '🗂️ Setup → Layout is no longer one long page. It now has two tabs: Ready design layouts and Customised frames. The booth opens on the tab of the layout you are using, and card and certificate booths look the same as before.',
      '🎨 New Create in app button on the Customised frames tab, and an Edit design button on each frame. Add your own text, turn things around, copy and paste with Ctrl+C and Ctrl+V, undo with Ctrl+Z, and tap Find photo spots to find the white or see-through photo windows in your artwork automatically. No Canva needed for small changes.',
      '🖼️ You can also add overlay photos (a logo, a sticker, a picture) on top of a frame. They are saved with the frame and shared with your other devices.',
      '💡 Good to know: the text you add and the background colour of a frame are kept on the device where you made them. On another device, Edit design opens with the frame picture as the starting artwork. Frames with cuttable sections cannot be opened in the editor yet.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.152, Android 1.2.66, iPad & iPhone 1.1.75 & Website: The paper size no longer jumps back to Receipt 80 mm when your booth prints on a photo printer', for: ['website', 'app', 'android', 'ipad'], app: '1.1.152', android: '1.2.66', ipad: '1.1.75',
    items: [
      '🖨️ Fixed: on a booth with a photo printer such as the Epson L8050, a black and white layout, a frame marked for the thermal printer, or a guest choosing black and white could move the paper to Receipt 80 mm. The photo then printed as a narrow grey receipt on the sheet, and the paper went back to Receipt for every guest, even with a saved profile.',
      '✅ Now the booth keeps your photo paper (4×6 or the size you chose) unless a thermal receipt printer is really connected. A booth that was already stuck on Receipt 80 mm with a photo printer goes back to 4×6 by itself, on the same printer.',
      '🧾 Booths with a thermal receipt printer work as before. If your thermal printer has an unusual name and black and white layouts no longer move to the receipt paper by themselves, choose Receipt 80 mm once in Setup → Printer and it will stay.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.151, Android 1.2.65, iPad & iPhone 1.1.74 & Website: Photoman Desk beginner 2-step setup, Canva-style Template Maker, and Bulk Print Queue', for: ['website', 'app', 'android', 'ipad'], app: '1.1.151', android: '1.2.65', ipad: '1.1.74',
    items: [
      '🧭 Photographer Desk now guides you through a simpler 2-step Template & Flow setup: pick either a Single Template or automatic Portrait/Landscape matching, with plain-English fill options and quick Live Preview shortcuts.',
      '🎨 Template Maker now features a smooth Canva-style editor with a left tool rail, quick top toolbar, double-click text editing right on the frame, floating quick actions, 26-step Undo and Redo, keyboard shortcuts, and automatic twin-text sync on 2-up strips.',
      '🖨️ New Bulk Print Queue & multi-select tools: select multiple guest photos in the Queue to batch-edit looks or switch between Framed and Original, add photos straight to the Print Queue from Edit photo or Live Preview, and run sequential Print All Queued or Print Selected with a live progress bar, Stop button, and safe pause on printer error.'
    ]
  },
  {
    date: '2026-12-05', title: 'Roving DSLR Bridge (Android 1.1.7 & iOS 1.0.4), Desktop 1.1.151, Android 1.2.65, iPad & iPhone 1.1.74 & Print Helper 1.1.35: Wireless cameras, auto-connect printers, touch Reframe & Tune editor, and 4-tab Printing Center', for: ['app', 'android', 'ipad', 'helper'], app: '1.1.151', android: '1.2.65', ipad: '1.1.74', helper: '1.1.35',
    items: [
      '📡 Go cable-free while roaming: Roving DSLR Bridge on Android and iPhone/iPad now connects wirelessly to Canon, Nikon, Sony, Fujifilm, and GoPro cameras over camera Wi-Fi or local folder watch, alongside wired USB OTG and phone camera backup.',
      '🖨️ Automatic printer discovery and printing: find and auto-connect to Wi-Fi Direct printers (Epson L8050, Canon SELPHY, Brother), local network printers, Android USB OTG printers, iPhone/iPad AirPrint, Bluetooth thermal receipt printers, the Offline Laptop Print Station, or your Laptop Photographer Desk.',
      '✨ New smooth touch Reframe, Crop & Tune editor right on your phone: pan, pinch-zoom, rotate 90°, flip, straighten without black corners, choose aspect ratios with rule-of-thirds guides, preview transparent frame overlays live, and tune Exposure, Contrast, Shadows, Saturation, and Warmth with presets and hold-to-compare.',
      '🗂️ Redesigned uncluttered studio with a 4-tab Printing Center (Print, Auto, Queue, and Printers) plus faster, smoother photo previews built to stay responsive during busy events.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.151, Android 1.2.65, iPad & iPhone 1.1.74 & Website: Optionally share your Online event folder with your Google account', for: ['website', 'app', 'android', 'ipad'], app: '1.1.151', android: '1.2.65', ipad: '1.1.74',
    items: [
      '📂 Online mode in Setup → Share now includes an optional "Also share with my Google account" field for paid event codes, so your event photo folder can appear right in your own Google Drive under Shared with me.',
      '⚡ Sharing happens once during event setup (never during a guest upload), so guest QR codes stay just as fast. Photos remain hosted in the online gallery and follow the standard 7-day cleanup window.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.151, Android 1.2.65, iPad & iPhone 1.1.74 & Website: Crisp half-second slideshow cuts, full-frame 1080p video, truer GIF colours, and smoother saving', for: ['website', 'app', 'android', 'ipad'], app: '1.1.151', android: '1.2.65', ipad: '1.1.74',
    items: [
      '🎬 Final Shots Slideshow now switches cleanly from photo to photo every half-second with crisp straight cuts (no slow fades or slides).',
      '📺 Slideshow MP4 videos now fill the entire frame in sharp 1080p quality (automatically scaled safely on older lower-memory iPads), while animated GIFs keep the classic photo card with improved colour smoothing for natural skin tones and soft backgrounds.',
      '⚡ Much less screen pause while building a slideshow: photos are resized one at a time as needed, and automatic video loops now repeat only as many times as needed to reach social media’s 3-second minimum.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.151, Print Helper 1.1.35 & Website: Photos saved on the laptop and the camera card at the same time, and a laptop copy of every finished strip in Online mode', for: ['website', 'app', 'helper'], app: '1.1.151', helper: '1.1.35',
    items: [
      '💾 The SD card backup in Setup → Camera now has three choices: Auto, On and Off, and Auto is the new default. On Auto, each photo is saved on the laptop and on the camera’s memory card at the same time, so the guest is not kept waiting for the card. A line under the setting tells you what is happening right now.',
      '📷 Auto works this way: Canon cameras on a Windows laptop and Sony cameras save to both at once. Nikon cameras and Canon cameras on a Mac keep saving to the laptop only, because they cannot do both at once. Canon EOS 1500D, 2000D and similar models still keep their card first, as before. On Android and iPad tablets nothing changes.',
      '🛟 If a Canon accepts the card copy but the photos stop reaching the laptop, the app switches to laptop-only by itself for the rest of the session, so guests are not left waiting. Choose On if you always want the card first (slower for each shot), or Off to turn the card copy off.',
      '🗂️ In Online mode on the laptop app, the finished strip or collage is now also saved on the laptop in the event folder, as well as uploaded online. It is saved quietly in the background, so the QR code does not appear any later.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.150, Android 1.2.64, iPad & iPhone 1.1.73 & Website: Seasonal & event themes for Are You Ready and Welcome animations, tuned for older iPads & tablets', for: ['website', 'app', 'android', 'ipad'], app: '1.1.150', android: '1.2.64', ipad: '1.1.73',
    items: [
      '🎉 New Event / Holiday themes for the animated Are You Ready intro, live mirror button, launch burst, and second-monitor Guest Screen: choose Auto, Studio Pop, Christmas, New Year, Wedding & Gala, Birthday Party, Valentine / Love, Halloween, Graduation, or Tropical / Fiesta, with Kinetic Pop, Curtain, or Minimal styles and a one-tap Preview button in Setup.',
      '🎄 Six new seasonal Welcome screen animations in Setup → Welcome screen: Christmas Snow & Lights, New Year Fireworks, Wedding Petals & Gold, Valentine Hearts, Halloween Spooky Glow, and Graduation Caps & Gold.',
      '⚡ Tuned specifically for lower-memory iPads and Android tablets: smaller animation buffers, lighter firework drawing, fewer overlay layers over the live camera, automatic slowdown protection, and instant cleanup if iPad signals low memory.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.150, Android 1.2.64, iPad & iPhone 1.1.73 & Website: Cleaner countdown (number only, 60% opacity) and smoother virtual host voice timing', for: ['website', 'app', 'android', 'ipad'], app: '1.1.150', android: '1.2.64', ipad: '1.1.73',
    items: [
      '⏱️ The on-screen countdown now shows only the clean ring and number (no extra shot counter label or blurred pill over guests’ faces) at 60% opacity by default, while keeping the between-shots cue neatly at the top when centered.',
      '🎙️ Virtual host voice timing is now calibrated to real speaking speed so introductions finish cleanly before 3, 2, 1 and never cut off the final "Smile!" cue before the shutter.'
    ]
  },
  {
    date: '2026-12-05', title: 'Desktop 1.1.150, Android 1.2.64, iPad & iPhone 1.1.73 & Website: Final Shots Slideshow in your own Ready design, Video Guestbook controls, and Photoman Crop & Reframe', for: ['website', 'app', 'android', 'ipad'], app: '1.1.150', android: '1.2.64', ipad: '1.1.73',
    items: [
      '🖼️ Final Shots Slideshow in Setup → Extras now lets you pick your own one-photo Ready design for each slide, and stays selectable whenever any layout or custom frame holds 2 or more photos.',
      '🎥 Video Guestbook in Setup → Extras now has an After recording section with separate switches for playback preview, Retake, and the QR code (turning preview and Retake off saves automatically as soon as the guest taps Stop).',
      '✂️ Photographer Desk Template Maker now keeps stickers cleanly above photo spots so tapping a sticker over a photo moves the sticker instead of the photo spot, and adds Crop & Reframe inside Edit photo plus Crop & remake on the finished print card.'
    ]
  },
  {
    date: '2026-12-05', title: 'Android 1.2.64: Reliable built-in camera recovery on Android & Huawei tablets after switching apps or long pauses', for: ['android'], android: '1.2.64',
    items: [
      '📷 On Android tablets (including Huawei tablets), returning to the booth after backgrounding the app or leaving a Bridge screen now wakes and restores the built-in camera cleanly without getting stuck on a blank or frozen preview.'
    ]
  },
  {
    date: '2026-12-04', title: 'Desktop 1.1.149, Android 1.2.63, iPad & iPhone 1.1.72 & Website: Welcome animations, Look Up camera cue, Thermal Printer Feed, and photo reveal effects', for: ['website', 'app', 'android', 'ipad'], app: '1.1.149', android: '1.2.63', ipad: '1.1.72',
    items: [
      '✨ New Attract screen animations in Setup → Welcome screen: choose Auto (matches your theme or Receipt Photobooth automatically), Golden Bokeh, Balloons & Confetti, Liquid Aurora, Coquette Bows, Chrome Holo, 35mm Film Leaks, Red Carpet Glam, Receipt Ticker, or Off, plus an optional gently floating sample photo strip.',
      '⬆️ New animated Look Up camera cue flashes bold upward arrows right after 3, 2, 1 so guests look straight into the camera lens right before the shutter fires (switch it on or off in Setup → Session → Countdown & retakes).',
      '🧾 New Photo reveal & print animations in Setup → Result & QR screen: Auto plays a realistic Thermal Printer Feed with printer sound for Receipt Photobooth layouts and a glossy Studio Slide for photo layouts, or pick Polaroid Develop, Flash Pop & Confetti, or Off, alongside a stylized Thank you! Printing card.',
      '⚡ Built to stay smooth and lag-free on laptops, Android tablets, and older iPads: animations automatically scale down on lower-memory devices, mirror to a second-monitor Guest Screen, and pause while a GIF is being built.'
    ]
  },
  {
    date: '2026-12-04', title: 'Desktop 1.1.149, Android 1.2.63, iPad & iPhone 1.1.72 & Website: Lively virtual host voice countdown in English and Tagalog', for: ['website', 'app', 'android', 'ipad'], app: '1.1.149', android: '1.2.63', ipad: '1.1.72',
    items: [
      '🎙️ Setup → Session → Sounds & voice now lets you choose between Lively host (new default), Party hype, and Classic voice styles in both English and Tagalog.',
      '🗣️ The virtual host guides guests through every shot with natural phrases ("Here we go! Get ready to smile in 3, 2, 1…", "Another one!", "Last shot!"), adapts automatically to your timer length and shot count so speech never clips into 3, 2, 1, and adds upbeat reactions between shots and at the end.',
      '📱 Works offline with your device’s installed voices on Laptop, Android, iPad, and Tablet Guest Screen, automatically picking the clearest local voice on the device.'
    ]
  },
  {
    date: '2026-12-04', title: 'Desktop 1.1.149, Android 1.2.63, iPad & iPhone 1.1.72 & Website: GIFs in a Ready design, matching photo shape, faster GIF builds, and Extras tabs', for: ['website', 'app', 'android', 'ipad'], app: '1.1.149', android: '1.2.63', ipad: '1.1.72',
    items: [
      '🎞️ GIF frame layout in Setup → Extras now has a Ready design (1 photo) option, so your GIF can use a one-photo design like Now Playing even when guests shoot with a custom frame or another design.',
      '🖼️ Solo and one-photo receipt GIFs now match the shape of a guest’s custom frame or landscape layout so wide photos are no longer cropped at the sides, while photo strips keep the classic portrait Solo card.',
      '⚡ Colour filters and GIF frames now process much faster with far less screen pause while a GIF is being built.',
      '🗂️ Setup → Extras is now organized into Output mode, Decorations, and Video guestbook tabs.'
    ]
  },
  {
    date: '2026-12-04', title: 'Desktop 1.1.149, Android 1.2.63, iPad & iPhone 1.1.72 & Website: Countdown position & opacity, Plain text style, Ready designs preview photos, and centered Canon SELPHY strips', for: ['website', 'app', 'android', 'ipad'], app: '1.1.149', android: '1.2.63', ipad: '1.1.72',
    items: [
      '⏱️ Move the countdown to Top, Center, or Bottom and adjust its opacity from 15% to 100% in Setup → Session or live on the camera screen (also carried to a second monitor and tablet guest screen).',
      '🔤 Guest Decorate your photo → Add Text now includes Plain as the first style choice (clean text with no box, outline, or glow), and Setup → Design → Ready designs lets you preview designs with the sample couple, blank boxes, or your own face photo.',
      '🖨️ Canon SELPHY CP-series borderless prints now compensate for printer edge trim so two 2×6 photo strips on 4R print centered with even borders across Laptop, Android, and iPad.'
    ]
  },
  {
    date: '2026-12-04', title: 'Desktop 1.1.149, Android 1.2.63, iPad & iPhone 1.1.72 & Website: Keychain printing now matches the standard 2.5 × 7.5 cm acrylic keychain, plus fresher USB camera starts', for: ['website', 'app', 'android', 'ipad'], app: '1.1.149', android: '1.2.63', ipad: '1.1.72',
    items: [
      '🔑 Keychain strips now print at the real size of a standard acrylic photo-strip keychain: 2.5 × 7.5 cm. That is the 7.5 × 2.5 cm window, also written as 3 × 1 inch. Before, strips printed about 2½ times too big and did not fit the keychain.',
      '🖨️ With Keychain strips at real size turned on in the Print box, an A4, Letter or 8R page now holds 21 keychains (7 across, 3 down), and a 4R photo page holds 3 upright or 5 sideways. 4R works for keychains now too. One frames sheet holds up to 10 strips.',
      '📏 The Keychain size button in the crop window, and the Keychain paper size in Admin and the Print Station, now say 2.5 × 7.5 cm. Your saved choices carry over, and a booth that had the Keychain paper size picked now prints the smaller, correct size.',
      '📷 USB cameras set to Balanced power now always refresh live view before the next guest’s first shot, so the previous guest’s last photo can never carry over.'
    ]
  },
  {
    date: '2026-12-04', title: 'Website: The Keychain Printing Guide now uses the real 2.5 × 7.5 cm keychain size', for: ['website'],
    items: [
      '📘 The Keychain Printing Guide and its PDF had the keychain size in inches by mistake. A standard acrylic photo-strip keychain has a window of 7.5 × 2.5 cm (3 × 1 inch), so each strip should be 2.5 × 7.5 cm. The guide now says so, with a size table for the keychain and for each paper.',
      '🖨️ The guide now shows how many keychains fit on each paper: 21 on A4, Letter or 8R, and 3 upright or 5 sideways on 4R. 4R photo paper works for keychains too.',
      '📑 The guide now shows how the keychains sit on the page with a tab for A4, Letter and 8R, and a tab for 4R photo paper. Tap the tab for the paper you use.',
      '📏 When you order blanks, look for a 7.5 × 2.5 cm (3 × 1 inch) window. Do not size by the outside of the blank, which is about 8.3 × 3.3 cm.',
      '✅ Booths that run from the website, such as a browser or the Android app while online, now print keychain strips at this real size. A booth that already had the Keychain paper size picked now prints the smaller, correct size.',
      '⏳ The Laptop app and the iPad app print the real size once you update them to the latest version, so wait for that update before printing keychains from them.'
    ]
  },
  {
    date: '2026-12-03', title: 'Android 1.2.62, iPad & iPhone 1.1.71 & 360 Arm Cam (Android 1.0.5 / iOS 1.0.6): Clear 360 live preview without buttons covering text, plus full-length 360 videos across all 8 motion styles', for: ['android', 'ipad'], android: '1.2.62', ipad: '1.1.71',
    items: [
      '👁 Clear 360 preview while editing: opening 360 Studio now hides camera buttons and frames your live frame, effects, and Top, Middle, and Bottom text clearly in the open space above or beside the controls—nothing covers your text anymore.',
      '🖼️ New one-tap Clean Full-Screen Preview (eye button) in the 360 Studio header and beside the Studio button on the camera screen hides every button so you can check the full overlay unobstructed; tap anywhere to go right back.',
      '🎬 All 8 motion styles now edit your entire raw spin in one smooth continuous pass with no repeating or cut-off endings, and switching between motion styles applies each style properly instead of getting stuck on Fast-Slow-Fast.',
      '⏱️ New 15-second capture length option in 360 Settings alongside Follow, 8s, and 12s, and typing a title or subtitle automatically switches event text on so it shows up right away.'
    ]
  },
  {
    date: '2026-12-03', title: 'Android 1.2.62: Deleting a photo in your tablet Gallery also removes it from the app and QR gallery', for: ['android'], android: '1.2.62',
    items: [
      '🗑️ When you delete a photo or video in your Android tablet’s Gallery app, the booth now removes its own copy too when you return to the app or when guests open the QR gallery.',
      '📱 Keeps deleted shots out of the guest QR gallery and helps free up storage space on Android 10 and newer tablets.',
      '✅ Only photos saved after updating to this version are linked, so older shots already on your tablet are left untouched.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.148: Copy log and Send diagnostics log now include the app’s own log, so support can see why it closed', for: ['app'], app: '1.1.148',
    items: [
      '🔎 In Setup → Diagnostics, Copy log and Send diagnostics log now add the end of the app’s own log after the usual log. It shows why the app closed (a crash, Task Manager, or Windows running short of memory), the laptop’s memory and graphics chip, and the latest camera and printer messages.',
      '📷 The Camera menu’s Copy camera log adds the same part, so one paste or one email gives support everything in one place.',
      '🧹 Before the log is emailed, network addresses and long strings of random-looking characters are taken out.',
      '💻 Tablets and the website don’t have this file, so nothing changes there.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.148, Android 1.2.61, iPad & iPhone 1.1.70 & Website: Choose the colour of the Print button, and pick any colour for the Welcome button', for: ['website', 'app', 'android', 'ipad'], app: '1.1.148', android: '1.2.61', ipad: '1.1.70',
    items: [
      '🎨 New Print button colour in Setup → Printer and in Setup → Result & QR screen. Auto follows your Welcome button colour, or you can pick any colour you like.',
      '🖨️ The colour is used for the Print button on the side-by-side, pop-up and no-QR screens, on the guest screen of a tablet or iPad, and on the guest copies sheet.',
      '🌈 The Welcome button colour now has a colour picker too, so you are no longer limited to the ready-made colours.',
      '✅ Nothing changes for your booth until you pick a colour: Auto keeps the Print button looking the way it does now.'
    ]
  },
  {
    date: '2026-12-03', title: 'Website: The Cameras page search finds your camera more easily', for: ['website'],
    items: [
      '🔍 Search on the Cameras page now matches camera names by word, by the first letters of a name, and by series, so you can find a camera even if you only type part of its name.',
      '💬 When nothing matches, the page now tells you so instead of showing an empty list.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.148, Android 1.2.61, iPad & iPhone 1.1.70 & Website: Show the QR right away now really is right away, after the last photo', for: ['website', 'app', 'android', 'ipad'], app: '1.1.148', android: '1.2.61', ipad: '1.1.70',
    items: [
      '⚡ In Setup → Session → Countdown & retakes, After the last photo now has three choices. Show the QR right away goes straight to the QR as soon as the last photo is taken, with no final preview to wait on and no button for the guest to tap.',
      '↩️ Because there is no final preview, guests can’t retake after the last photo. If Reposition & resize is on, the preview still shows first so guests can use it.',
      '🖼️ The way it used to work is still there and is now called Preview, then QR: the final preview stays for your pause time, then carries on to the QR if nobody touches the screen. Your booth keeps working this way until you change it. If you had picked Show the QR right away before, it now shows Preview, then QR, because that is what it did. Pick Show the QR right away again to skip the preview.',
      '✋ Wait for Save Photo is unchanged: the final preview stays until the guest taps Save Photo, and only then does the QR show.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.147: Safe graphics is on from the start on Windows laptops, and the app now records why it closed', for: ['app'], app: '1.1.147',
    items: [
      '🛡️ Windows laptops now start with Safe graphics already switched on, from the very first time you open the app. This helps laptops with unstable graphics drivers (some ASUS, Intel and AMD laptops) that were freezing or closing. There is nothing for you to do. A laptop where you already chose normal graphics stays on normal graphics.',
      '🎛️ If live view or video looks choppy on a laptop that never freezes, open Setup → This laptop’s licence & diagnostics and tap Use normal graphics & restart. You can tap Use Safe graphics & restart there any time to go back.',
      '🔎 On Windows, if the app ever closes by itself, the app’s own log now records why: a crash and which part crashed, the app being ended from Task Manager, or Windows running short of memory. Each start of the app also adds a line with the laptop’s memory and graphics chip. If you ask support for help, they can read it and find the cause faster.',
      '🔄 If the booth screen keeps stopping, the app now restarts itself instead of leaving a blank window. It does this at most once every 5 minutes.',
      '🧹 A rare background error no longer pops up an error box over the guest screen. It is written to the camera log instead.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.147, Android 1.2.60, iPad & iPhone 1.1.69 & Website: New Camera power setting keeps your camera ready between back-to-back guests', for: ['website', 'app', 'android', 'ipad'], app: '1.1.147', android: '1.2.60', ipad: '1.1.69',
    items: [
      '🔋 New Camera power choice in Setup → Camera: Balanced (the default), Always on, or Save battery. Balanced keeps a USB camera’s live view on while guests keep coming and lets the camera rest after 3 quiet minutes, so the next guest never waits for it to wake up.',
      '🔌 Always on never lets the camera rest. Save battery rests the camera right after each guest, the way it worked before, which is easier on the camera battery but can mean a short wait for the next guest.',
      '📷 On the camera itself, set Auto Power OFF to Disable. The booth wakes a sleeping camera by itself, but it cannot switch on a camera that has turned itself fully off.',
      '🧭 The choice is saved on each device. It is not shared between your devices.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.147, Android 1.2.60, iPad & iPhone 1.1.69 & Website: Choose whether the QR shows right away after the last photo, or waits until the guest taps Save Photo', for: ['website', 'app', 'android', 'ipad'], app: '1.1.147', android: '1.2.60', ipad: '1.1.69',
    items: [
      '📸 New choice in Setup → Session → Countdown & retakes, called After the last photo. Show the QR right away works the way it always has: the final preview moves on to the QR by itself after the pause you set. Wait for Save Photo keeps the final preview on screen until the guest taps Save Photo, and only then shows the QR.',
      '👆 Guests can still retake a photo before they tap Save Photo. The button is called Print Photo when automatic printing is on, and Next: Customize when guest stickers are on. The Space key and a Bluetooth clicker work the same as a tap.',
      '✅ Nothing changes for your booth until you switch it: Show the QR right away stays selected.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.146 & Website: Booth Wi-Fi sets up Windows Firewall for you and never stays switched off', for: ['website', 'app'], app: '1.1.146',
    items: [
      '🔥 Windows Firewall sets itself up: the first time this update opens on a laptop, and each time you turn the booth Wi-Fi on, the app checks that Windows isn’t blocking guests’ phones and fixes it for you. Click Yes when Windows asks. If you choose No, the app asks again the next time you turn the booth Wi-Fi on.',
      '🔘 The Fix Firewall button in Setup → Share is gone because you no longer need to press it. Setup → Share now just tells you when the firewall is being set up, or if something else, like another antivirus, may still be blocking guests’ phones.',
      '🔁 The booth Wi-Fi switch never stays greyed out any more. If the laptop shut down while it was starting the booth Wi-Fi, the app stops starting it by itself, but you can always tap the switch to try again. A laptop that an older version had locked out is unlocked as soon as you update.',
      '📶 No Wi-Fi found on the laptop? Turn Wi-Fi on and tap the switch again: the app looks again each time instead of giving up until you restart it.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.146, Print Helper 1.1.34 & Website: Brighter live view on Canon cameras, even behind mirror glass or flash lights', for: ['website', 'app', 'helper'], app: '1.1.146', helper: '1.1.34',
    items: [
      '💡 Brighter live view on Canon cameras (on by default): when the live picture is dark, for example in a mirror booth or with a flash light, the app raises the camera’s ISO by itself while guests get ready and puts it back before the photo is taken. Saved and printed photos are never changed, and a picture that is already bright is left alone.',
      '⚙️ Want to set it yourself? Setup → Camera → Adjust camera exposure has a Live view ISO list (Auto, Off, or a fixed ISO) and an Auto setup button that finds the right brightness from the live picture. It only shows for Canon cameras connected to a Windows laptop.',
      '🪞 In the whole-camera live view, the dim area around the photo box is lighter, so the picture looks brighter.',
      '⏱️ Canon live view stays ready while guests choose a layout, so the Get ready picture appears sooner.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.146, Android 1.2.59, iPad & iPhone 1.1.68 & Website: The QR waits until the print has really finished', for: ['website', 'app', 'android', 'ipad'], app: '1.1.146', android: '1.2.59', ipad: '1.1.68',
    items: [
      '🖨️ With “Wait for the print before showing the QR” on, the QR now waits until the printer has really finished, instead of appearing as soon as the print is sent. This works with Windows and Mac printers, network printers, the Print Station, and iPad and Android printing.',
      '⏳ If a print takes long, a Show QR now button appears after 20 seconds and Done unlocks, so guests aren’t kept waiting. The booth stops waiting after 45 seconds (a little longer for extra copies) and tells you when the printer is out of paper, jammed, offline or paused.',
      '⚠️ If waiting for the print is on but automatic printing is off, the booth now shows a warning with a quick switch to turn automatic printing on.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.146, Android 1.2.59, iPad & iPhone 1.1.68 & Website: Save GIFs and Flipbook QR clips as social-media-ready looping MP4 videos', for: ['website', 'app', 'android', 'ipad'], app: '1.1.146', android: '1.2.59', ipad: '1.1.68',
    items: [
      '🎬 Optional MP4 video format for GIFs and Flipbooks: in Setup → Extras, you can keep classic animated GIF (the default) or switch to MP4 video so guests can upload their saved clip straight to Instagram Reels, Stories, TikTok, Facebook, Messenger, or WhatsApp and keep the motion.',
      '🔁 Normal speed, repeated automatically: MP4 clips play at the exact same speed as your usual GIF and automatically repeat 2 or 3 times (or pick 1×, 2×, or 3× repeats) so social apps play them cleanly without rushing. Flipbook mode has its own independent format and repeat setting for the digital QR clip.',
      '⚡ Fast saving and tidy folders: looping MP4 clips stay organized inside your event’s GIFs folder and GIFs gallery tab instead of mixing into 360 Videos, and play smoothly right away on guests’ phones.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.146, Android 1.2.59, iPad & iPhone 1.1.68 & Website: Draw & Sign on photos, deleted vouchers stay deleted, a locked Android booth can’t be exited, and a new Preview signal for your ESP32', for: ['website', 'app', 'android', 'ipad'], app: '1.1.146', android: '1.2.59', ipad: '1.1.68',
    items: [
      '✍️ Draw & Sign: the Decorate screen has a new Draw & Sign tab, so guests can draw or sign right on their photo with a finger or pen before they print. Pick from 9 pen colours and 3 pen sizes, tap Undo to remove the last line, or Clear drawing to start over. Two fingers still zoom the photo. Stickers, text and photo framing work as before, and on black and white receipts the lines print dark.',
      '🎟️ Deleted vouchers stay deleted: fixed a bug where the last voucher batch you deleted came back after you switched between Free and Vouchers, or after you updated a saved profile. A batch deleted while the internet is off is also removed online as soon as the device is connected again.',
      '🔒 Android locked booth: while the booth is locked with its PIN, a long press no longer opens the operator menu, and the Back button no longer offers Exit or Tablet Settings. Unlock with the PIN first when you need to change something.',
      '💡 New Preview signal for your ESP32: while a guest is looking at their finished photo, moving it, drawing or adding stickers before pressing Print, the booth now tells your ESP32 so your lights can show a calm warm glow. Setup has a new Test Preview button. To use it, load the newest sketch from the Wiring and sketch page onto your ESP32. An older sketch simply ignores it.'
    ]
  },
  {
    date: '2026-12-03', title: 'Desktop 1.1.146, Android 1.2.59, iPad & iPhone 1.1.68 & Website: Cash acceptor: no more lost money, clearer messages for guests, safer buttons for you and a cash count that adds up', for: ['website', 'app', 'android', 'ipad'], app: '1.1.146', android: '1.2.59', ipad: '1.1.68',
    items: [
      '💰 Money is never lost: if Bluetooth drops, or the keyboard link isn’t connected, when a bill or coin goes in, the ESP32 now keeps the amount and hands it over as soon as the booth is listening again. It even survives a power cut. A bill that is already going in when the payment finishes is still counted. Load the newest sketch from the Wiring and sketch page onto your ESP32 to get this.',
      '⌨️ Keyboard connection fixed: an ESP32 using the full sketch with the keyboard connection used to ignore every coin and bill. It now credits them. Keyboard mode still can’t tell whether the ESP32 is paired, so check that it is.',
      '🧾 Guests see their money arrive: the payment screen now shows each bill or coin as it goes in, for example ₱50 received, insert ₱50 more. While a big bill is still being counted it says Counting your money, please wait (this needs the newest ESP32 sketch). When a guest pays too much, the finished screen says how much credit is saved for their next session.',
      '✅ Safer buttons in Setup: Clear credit and Start the cash count again now ask for a second tap, so one stray touch can’t wipe your numbers. Clear credit tells you when there is nothing to clear, and the Test button no longer counts as real cash.',
      '📊 A cash count that adds up: the cash summary now shows real cash in, test money, money not used because it expired or was cleared, and credit carried over, so the totals always match what is on the device.'
    ]
  },
  {
    date: '2026-12-02', title: '360 Arm Cam (Android 1.0.3 & iOS 1.0.4) & Website: Full 360 Studio on Phone, Laptop-to-Phone Sync & In-App Updates', for: ['website', 'android', 'ipad'],
    items: [
      '🔄 In-app Check and Install Update: open Settings (or the start screen) in 360 Arm Cam to check for new versions anytime. On Android, updates download and install right over the existing app with one tap without losing your activation, presets, frames, or clips; on iPhone and iPad, a direct download button opens the latest installer to refresh in Sideloadly.',
      '📱 Complete standalone 360 Studio on your phone: 30 designer presets, all 8 motion styles including Fast-Slow-Fast, Dynamic Zoom, and Beat Flash, 4 built-in frames plus custom PNG overlays, 40 animated effects, 6 colour looks, 8 stylish fonts, custom text colours, and background music preview.',
      '☁️ Two-way Laptop-to-Phone Template Sync: prepare your 360 event template and music on Laptop 360 Desk and sync it straight to 360 Arm Cam so everything is ready offline when you arrive at the venue.'
    ]
  },
  {
    date: '2026-12-02', title: 'Desktop 1.1.145, Android 1.2.58, iPad & iPhone 1.1.67 & Website: Live view fills the whole screen, clearer printer setup, and full 360 Studio on your phone', for: ['website', 'app', 'android', 'ipad'], app: '1.1.145', android: '1.2.58', ipad: '1.1.67',
    items: [
      '📷 Full-screen live view: while guests get ready and pose, the camera picture now fills the whole screen edge to edge, like the welcome card, instead of sitting in a small box with black bars. The bright box still shows exactly what goes into each photo. On a tall kiosk screen with a wide camera, the picture keeps its own shape so nothing gets cut off.',
      '⏱️ Countdown: it stays big at the top of the screen. When the picture fills the screen, the countdown sits over the top of the picture instead of making the picture smaller. This fixes the smaller live view some booths showed on the Get ready screen in Desktop 1.1.143 and 1.1.144.',
      '🖨️ Printer setup is clearer: Printer 1 now always means your photo-size prints (like 4R), and 2×6 strips have their own Strip templates card that can use the same printer. A new Where prints go summary shows which printer each kind of template uses and warns in red when none is chosen. Booths that already print keep working without changes, and the HiTi printing guide on the website matches the new screen.',
      '📱 Run a full 360 event with just your phone and iPad Sharing Station (no laptop needed at the venue): 360 Arm Cam on iPhone and Android now includes a translucent 5-tab 360 Studio drawer right over the live camera preview.',
      '🎬 All 8 motion styles on your phone: Fast-Slow-Fast, Slow-Mo, Super Slow, Speed Ramp, Fast then Slow, Slow-Mo Roller, Boomerang, and Original, plus Dynamic Zoom and Beat Flash accents.',
      '✨ 30 one-tap designer presets, 4 built-in frames (Wedding Floral and Gold, Gilded Art Deco, Neon Cyberpunk, Classic Label Band) plus custom PNG overlays, 40 animated effects, 6 colour looks, 8 stylish fonts, custom text colours, and background music preview.',
      '☁️ Laptop-to-Phone Template Sync: prepare your 360 look, custom PNG frame, event text, and music on your laptop 360 Desk at home and tap Sync to 360 Arm Cam. When you open 360 Arm Cam on your phone, your template and saved presets load automatically and stay cached for offline venue use.',
      '⚡ Faster non-stop events: choose 1080p, 720p Fast, or 540p Lite export quality, and when Skip Quick Share popup is turned on, clips render quietly in the background while the next guest steps on the platform.'
    ]
  },
  {
    date: '2026-12-02', title: 'Desktop 1.1.144, Android 1.2.57, iPad & iPhone 1.1.66 & Website: Final photo and QR appear sooner', for: ['website', 'app', 'android', 'ipad'], app: '1.1.144', android: '1.2.57', ipad: '1.1.66',
    items: [
      '⏱️ After the last photo, the final review now continues to the finished photo and QR after the Pause between photos setting. Choose 0 seconds to continue right away. Touch the screen, move the pointer or press a key to keep reviewing, retaking or printing.',
      '📲 The QR pop-up’s No wait setting still controls its own delay. If Print first is on and the booth is set to print automatically, the QR appears after printing finishes.'
    ]
  },
  {
    date: '2026-12-02', title: 'Desktop 1.1.143, Android 1.2.56, iPad & iPhone 1.1.65, Print Helper 1.1.33 & Website: Full camera live view with highlighted photo box, brighter dark-room preview, mirror booth fixes & Booth Wi-Fi Fix Firewall', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.143', android: '1.2.56', ipad: '1.1.65', helper: '1.1.33',
    items: [
      '📷 Full camera live view (on by default): while guests are posing, the screen now shows the whole camera picture and highlights the exact area that goes into the template photo box while dimming the edges — on the main booth, the laptop guest window, and the connected tablet guest screen. It changes shape from shot to shot when a template has different photo box sizes, and prints stay identical. Prefer the cropped live view? Turn off Show the whole camera picture in Setup → Camera.',
      '🪞 Mirror booths & sideways cameras: when a camera is mounted vertically (rotated 90° or 270°), the live view now fills the screen properly across every shot instead of shrinking into a small square, and mirrored previews and saved photos stay upright.',
      '⏱️ Full-screen countdown: the countdown now sits larger in the space above the live view instead of covering guests’ faces.',
      '💡 Automatic live view brightness (on by default): dark venues, flash setups, and mirror booths are now brightened automatically in the live view while protecting bright areas from washing out. For Canon USB cameras, the laptop app and Print Helper also turn off exposure simulation during sessions for a brighter live picture and restore the camera setting when done. Saved and printed photos are never changed.',
      '📶 Booth Wi-Fi on Windows: a new Fix Firewall button in Booth Wi-Fi setup checks and repairs Windows Firewall rules that can block guest phones from opening the QR gallery, and flags third-party antivirus firewalls if one is active.'
    ]
  },
  {
    date: '2026-12-02', title: 'Desktop 1.1.142, Android 1.2.55, iPad & iPhone 1.1.64 & Website: Window colours stay put after saving a template, and + Add circle in Edit photo spots', for: ['website', 'app', 'android', 'ipad'], app: '1.1.142', android: '1.2.55', ipad: '1.1.64',
    items: [
      '🎨 Templates with a different colour for each photo: the colours and photo numbers are now kept when the frame is saved. Before, opening Edit photo spots, or finishing a photo session, could bring the numbers back inside the windows. If a template you already uploaded shows numbers again, open Edit photo spots and tap Find spots again, or upload the template once more.',
      '⭕ Edit photo spots (the normal booth): a new + Add circle button next to + Add spot, and Box or Circle choices for the selected spot. A circle spot stays round when you resize it, and photos are cut to a true circle in the strip.',
      '⭕ Copying a photo spot now also copies its colour and round shape.'
    ]
  },
  {
    date: '2026-12-02', title: 'Desktop 1.1.141, Android 1.2.54, iPad & iPhone 1.1.63 & Website: Epson L3210 rich glossy colour, faster Android camera reconnect & design setup fixes', for: ['website', 'app', 'android', 'ipad'], app: '1.1.141', android: '1.2.54', ipad: '1.1.63',
    items: [
      '🖨️ Epson L3210 on Android: new Photo paper (glossy · L382 rich colour) option under Paper type for richer, deeper glossy colours matching the Epson L382 look while keeping 4×6 borderless printing. Standard glossy and matte options stay unchanged.',
      '📷 Android tablet cameras: when a plugged-in camera is disconnected and plugged back in, the booth reconnects right away, reminds you to tap OK if Android asks to allow access, and keeps retrying until the camera is ready.',
      '🎨 Setup → Design (Pick multiple): renaming a saved design now sticks on its button instead of reverting, and the guest category label stays tucked neatly behind a Rename category link until you need it.',
      '🌿 Boho & eucalyptus built-in frames: cleaner spacing for the floral sprigs, roses and pampas plumes so your event title text stays clear.'
    ]
  },
  {
    date: '2026-12-02', title: 'Desktop 1.1.140, Android 1.2.53, iPad & iPhone 1.1.62 & Website: Round photo windows & templates with a colour for each photo', for: ['website', 'app', 'android', 'ipad'], app: '1.1.140', android: '1.2.53', ipad: '1.1.62',
    items: [
      '⭕ Templates with round windows (keychains, badges, circle photos): when you upload a design with circle windows, the app now finds each circle whole and cuts a true circle, instead of a rough box with slivers of the background showing at the edges.',
      '🎨 Templates that use a different colour for each photo (for example green, blue and red windows marked 1, 2 and 3): the app now finds every window, gives windows of the same colour the same photo, numbered in the order they appear, and clears the numbers drawn inside the windows so they do not print over your photos. Want a different order? Change the photo number on that spot.',
      '➕ Photoman template maker: a new + Circle button next to the box button, and Box or Circle choices for the selected photo spot, so you can add a round photo spot by hand. A circle stays round when you resize it.'
    ]
  },
  {
    date: '2026-12-02', title: 'Android 1.2.52 & Website: Epson L3210 Paper Type, Quality & Matte + Best Options', for: ['website', 'android'], android: '1.2.52',
    items: [
      '🖨️ Epson L3210 over USB on Android tablets: fixed an issue where some L3210 printers showed up as a generic photo printer with no Paper type, Quality, Colour or Matte + Best options under Printer options.',
      '🖨️ After updating to Android 1.2.52, an already-saved Epson L3210 automatically unlocks Colour, Quality (including High 720 dpi and Best 1440×720 dpi matching Epson High), Paper type (including Matte and Glossy photo papers), and the one-tap Matte paper + Best quality button — no need to forget and reconnect the printer.',
      '🖨️ Epson L3276 over USB is now recognised by its hardware USB code as well.'
    ]
  },
  {
    date: '2026-12-02', title: 'Desktop 1.1.139, Android 1.2.51, iPad & iPhone 1.1.61 & Website: Send diagnostics log to support & a clearer laptop update screen', for: ['website', 'app', 'android', 'ipad'], app: '1.1.139', android: '1.2.51', ipad: '1.1.61',
    items: [
      '🛟 Something not printing, or the app jumped back? In Setup, open Diagnostics and tap Send diagnostics log. While you are online it emails a short log to support (steps, timings, errors and memory warnings, never photos), so we can see what happened. No internet? Tap Copy log and paste it into a message to us.',
      '📱 The booth now keeps that short log on the device by itself, so it is still there after the app restarts. On iPad and iPhone it also records how far a print got: building the page, the printer answering, the print window opening or closing.',
      '💻 Laptop app: after you tap Restart now to update, a small Updating photobooth4u window now stays on screen for the 3 to 4 minutes the update takes. It says the app was not uninstalled and your licence code, settings and photos are kept. It closes by itself when the app opens again.'
    ]
  },
  {
    date: '2026-12-02', title: 'Desktop 1.1.138, Android 1.2.50, iPad & iPhone 1.1.60 & Website: Epson matte photos, Matte + Best quality, 2×6 cut guide & steadier laptop booth', for: ['website', 'app', 'android', 'ipad'], app: '1.1.138', android: '1.2.50', ipad: '1.1.60',
    items: [
      '✂️ Printing a 2×6 strip? Two strips now print side by side with a faint dotted line down the middle, so you can see where to cut. It is light on purpose, and it is not added for DNP, HiTi and other printers that cut the sheet for you.',
      '🖨️ Epson L3210 on matte paper (Android): dark areas and black now print the way the Epson printer driver prints them on matte paper, so photos on Epson Matte look deeper and less muddy.',
      '🖨️ New one-tap button in the printer settings for Epson L-series printers: Matte paper + Best quality (like Epson Matte High). It sets the paper type and the quality together. It is in the Android printer options and in the laptop app (Setup and the Photographer desk).',
      '🖨️ Laptop app with an Epson L3210 or L8050: choosing a paper type no longer drops the quality back to Standard. The quality you picked (for example High) is now the one that prints.',
      '🖨️ The quality list now says which choice matches the Epson driver: Best 1440×720 is the same as the driver’s High, and High 720 dpi is the same as its Standard. The L3210 premium photo paper is now called Premium glossy (the paper it prints on is unchanged).',
      '💻 Laptop app: if the laptop restarts by itself, the app now notices on the next start and writes the reason in the camera log. If it happens twice in a week, Safe graphics turns on by itself.',
      '💻 Laptop app: the full-size lossless master copy of each session is now off by default, which saves memory on smaller laptops. You can turn it back on in Setup.',
      '📲 The switch that holds the QR until the print finishes is now called Wait for the print before showing the QR, with a clear explanation. Turn it off to show the QR right away next to the print.'
    ]
  },
  {
    date: '2026-12-01', title: 'Desktop 1.1.137 & Website: Photoman printer settings, smarter frame photo spots & online upload fixes', for: ['website', 'app'], app: '1.1.137',
    items: [
      '🖨️ Photoman Prints tab: a new Printer settings section lets you change print quality, paper type, borderless, edges and colour correction without going back to the main booth. What you set there is used by the booth too. Print quality and paper type show up when the Print Helper is on, the same as in Setup.',
      '🖼️ Uploaded frames now find their photo spots on their own, even when the windows are grey, red, yellow or another colour (not only white). Rounded corners and stickers that sit over the windows are handled too.',
      '📸 Photoman: a Canva or PNG template with white or coloured photo windows now sets up its photo spots, rounded corners and see-through windows by itself.',
      '☁️ Online mode: solo shots and GIFs are no longer lost on a weak connection. They wait and upload again. Photos are filed into Prints, Solo Shots, GIFs, 360 Videos and Masters folders inside the event folder, and the new Event Photo Sorter page sorts an event you already downloaded the same way.',
      'Fixed "This gallery is private" showing after a guest picked Mine first or Only their own.',
      '🎞️ A GIF keeps making when the guest taps Done or the next guest starts, and tells the guest it will be ready in a few seconds.',
      '🖨️ With separate B&W and colour prints on, Printer 1 and Printer 2 fill in from the two printers you picked at the top. The duplicate Auto-print switch is gone, and tapping the active design again renames it.',
      '🌗 Setup, Camera: a new Live view brightness setting makes a dim live view brighter on screen only (handy with a flash). Photos are not changed.',
      '📷 New step-by-step setup for the Sony A7 III, and the Sony A6300 is now recognised by the laptop app.'
    ]
  },
  {
    date: '2026-12-01', title: 'Desktop 1.1.136, Android 1.2.49, iPad & iPhone 1.1.59 & Website: Clearer Ready Design Choices', for: ['website', 'app', 'android', 'ipad'], app: '1.1.136', android: '1.2.49', ipad: '1.1.59',
    items: [
      'Added and customised frames now stay together in their own guest category by default.',
      'Layout choices now follow the category you picked a Ready design from: Receipt designs offer Receipt layouts, and other categories cannot select Receipt layouts.'
    ]
  },
  {
    date: '2026-11-30', title: 'Desktop 1.1.134, Android 1.2.47, iPad & iPhone 1.1.57 & Website: Faster Photo Preview and QR Handoff', for: ['website', 'app', 'android', 'ipad'], app: '1.1.134', android: '1.2.47', ipad: '1.1.57',
    items: [
      '📷 Canon shots appear in the filmstrip from the captured live view while the full-resolution photo transfers, then update to the camera still when ready.',
      '⚡ The result and QR screen can appear sooner because the booth reuses the reviewed photo and continues saving separate originals after the QR is shown.'
    ]
  },
  {
    date: '2026-11-30', title: 'Windows app 1.1.133: Faster webcam fallback and clearer camera saving status', for: ['app'], app: '1.1.133', os: 'win',
    items: [
      'Camera logs show whether the Canon photo is saving to the laptop, SD card, or both, and add battery and USB connection hints.',
      'If a full-resolution webcam photo is slow, the booth keeps the instant live-view photo so the guest session can continue.'
    ]
  },
  {
    date: '2026-11-30', title: 'Desktop 1.1.132, Print Helper 1.1.32, Android 1.2.46 & iPad/iPhone 1.1.56: Easier Camera Setup & Canon Card Backup', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.132', android: '1.2.46', ipad: '1.1.56', helper: '1.1.32',
    items: [
      '📷 Camera setup is easier to follow: Connect, Settings, and Focus & Test keep camera selection, supported controls, autofocus, and test shots in clear places while the live view stays visible.',
      '🎛️ Adjust shutter speed, aperture, ISO, and supported white balance from the app. If a camera does not allow a setting or cannot communicate, Settings explains what to check or change on the camera.',
      '💾 Windows Canon EOS cameras can keep a copy on the camera card while sending the booth photo to the laptop. Camera orientation controls are also easier to find.'
    ]
  },
  {
    date: '2026-11-30', title: 'Desktop 1.1.131, Android 1.2.45, iPad & iPhone 1.1.55 & Website: Full-Screen Welcome on All Displays & Lifetime Online + Offline Booth Mode', for: ['website', 'app', 'android', 'ipad'], app: '1.1.131', android: '1.2.45', ipad: '1.1.55',
    items: [
      '🖥️ Welcome screen now fills the full display on every screen size and orientation: The branded welcome card, event name, and Tap to start button now fill the entire screen edge-to-edge on landscape widescreen monitors, portrait tablets, ultrawide displays, and second guest monitors with no black bars or letterboxing regardless of which camera or layout is set up.',
      '🌐 Lifetime Online + Offline booth mode: Lifetime codes that include the offline app now start in Online + Offline mode by default so you can run events online and switch to fully offline on the go without reconfiguring, while Offline-Only codes stay offline as before.'
    ]
  },
  {
    date: '2026-11-30', title: 'Desktop 1.1.130, Android 1.2.44, iPad & iPhone 1.1.54 & Website: One-Tap Multi-Design Picker, 5 New Receipt Templates & 75+ Cute Trending Designs', for: ['website', 'app', 'android', 'ipad'], app: '1.1.130', android: '1.2.44', ipad: '1.1.54',
    items: [
      '✨ Pick multiple Ready & Receipt designs straight from Design: Tap the + badge on any Ready design or My theme card (or switch on Pick multiple) to add up to 24 designs for guests without switching to Layout first, use Tick all to add an entire category like Receipt in one click, and remove any design pill with one tap.',
      '🧾 5 trendy new thermal & colour receipt styles: Adds Boarding Pass Flight Slip, Kawaii Cafe Order Slip, Y2K Digicam Film Roll, Coquette Ribbon Love Note, and Artisan Matcha Menu Receipt — ready in both black-and-white thermal and pastel colour versions.',
      '🎀 75+ new cute & trending designs across every category: Every Ready designs category (Receipt, Minimalist, Wedding, Birthday, Debut, Kids Party, Baby Shower, Graduation, Christening, Christmas, New Year, Summer, Anniversary, Prom, and Corporate) now includes at least 5 fresh designs with satin bows, cherries, kawaii kitty & cloud illustrations, retro daisies, champagne flutes, graduation caps, and disco balls.',
      '📱 Reliable Tap to start & iPad recovery fallback: Keeps Tap to start responsive even with slight finger movement on touch screens, and adds an automatic native iPad reload banner if a startup check ever stalls.'
    ]
  },
  {
    date: '2026-11-29', title: 'iPad & iPhone 1.1.53 & Website: Instant Recovery on Reopen & Faster Laptop Print Station Reconnect', for: ['website', 'ipad'], ipad: '1.1.53',
    items: [
      '🔄 Never gets stuck on "Tap to start" after reopening the app: Adds a built-in startup recovery safeguard so closing and reopening the iPad app after printing always opens cleanly instead of freezing on the start screen.',
      '🖨️ Reliable first print to Laptop Print Station after reopening: Automatically reconnects to your paired Laptop Print Station when the iPad app launches or wakes from sleep, and retries automatically if local Wi-Fi takes a moment to wake up.',
      '📷 Smoother camera wake & lower memory use on 3 GB iPads: Automatically restores the native iPad camera after scanning a Print Station QR code or closing 360 Arm Cam, frees hidden background canvases, and unlocks the Welcome screen faster if a camera wake stalls.'
    ]
  },
  {
    date: '2026-11-29', title: 'Desktop 1.1.129, Print Helper 1.1.31 & Android 1.2.43: Driverless Windows USB & Auto 2×6 Cut for DNP DS-RX1', for: ['website', 'app', 'android', 'helper'], app: '1.1.129', android: '1.2.43', helper: '1.1.31',
    items: [
      '🔌 Driverless USB printing for DNP DS-RX1, DS620, and DS40 on Windows: Plug your DNP printer straight into a Windows laptop with no DNP driver needed — photobooth4u detects it automatically, prints full-bleed 4×6 photos and cut 2×6 strips, switches Glossy or Matte finish, and shows live remaining prints on the roll.',
      '✂️ Automatic 4×6 vs 2×6 strip cutting on a single DNP DS-RX1 Windows printer: When using the official DNP Windows printer queue, the app now automatically turns the 2-inch cut on for 2×6 strips and off for whole 4×6 prints, keeps borderless printing active, and never picks the 6×8-roll double-sheet paper slots by mistake.',
      '🖨️ Aligned direct USB printing on Desktop and Android tablets to match the exact official DNP DS-RX1 command sequence so prints and strip cuts run reliably across laptops and tablets.'
    ]
  },
  {
    date: '2026-11-29', title: 'Desktop 1.1.128, Android 1.2.42, iPad 1.1.52, 360 Arm Cam iOS 1.0.3 & Website: Photoman Preview & Reprint Tab, Smoother GIFs & Boomerangs, Mac 360 Video Editing, 360 Arm Cam Fixes & Balanced Welcome Spacing', for: ['website', 'app', 'android', 'ipad'], app: '1.1.128', android: '1.2.42', ipad: '1.1.52',
    items: [
      '📸 Photoman View First framing, phone preview & Made Prints tab: Preview and zoom or nudge each roving photo before printing (both on the laptop and right from the photographer phone remote), and browse every finished Photoman print in the new Prints tab with one-tap Reprints and a built-in printer and paper picker.',
      '🎞️ Cleaner GIFs and faster Boomerangs: Fixed GIFs that occasionally saved as still images, automatically disables motion styles that do not fit the chosen layout, and builds Boomerang loops much faster by reusing matching frames.',
      '🎬 Built-in 360 video editing on Intel and Apple Silicon Macs: Each Mac desktop download now ships with the matching native video engine for its processor, so 360 Desk speed effects, overlays, and music work reliably on both Intel and M-series Macs.',
      '🎥 360 Arm Cam improvements on iPhone and iPad: Tapping Stop & Exit mid-recording now waits until your 360 clip finishes saving before closing the screen so clips are never lost, and the Settings panel sizes cleanly and closes when tapping outside.',
      '✨ Balanced Welcome card spacing & automatic Auto-space: Keeps greeting, event headline, subtitle, steps, and start button evenly spaced without overlap across all fonts and screen shapes, cleans up the Style & media buttons on phones and laptops, and auto-spaces overlapping cards automatically when the app opens.',
      '🖨️ Improved Epson L8050 printing & smoother low-memory iPad sessions: Upgrades Epson L8050 direct USB and iPad printing support, prevents Print Station startup freezes on iPads, and lowers memory use during printing on older 3 GB iPads.'
    ]
  },
  {
    date: '2026-11-29', title: 'Desktop 1.1.127 & Print Helper 1.1.30: DNP DS-RX1 Paper Size Fix', for: ['website', 'app', 'helper'], app: '1.1.127', helper: '1.1.30',
    items: [
      'Fixed a false warning that said no 4x6 paper size for DNP DS-RX1 and DS620 printers on Windows. The app now correctly recognises the PR (4x6) slot even when the driver reports it as 105 x 156 mm.',
    ]
  },
  {
    date: '2026-11-29', title: 'Android 1.2.41: Better USB Printer Report', for: ['website', 'android'], android: '1.2.41',
    items: [
      '🧰 The printer status report now also shows what the printer says about itself (paper out, paper size mismatch, error), whether the tablet recognised it as an Epson L8050, how it is connected, and a short history of the last USB prints with the exact reason when one fails. Send a screenshot of it to support if a print does not work.'
    ]
  },
  {
    date: '2026-11-29', title: 'Android 1.2.40: Epson L8050 USB Back to the Print Method That Worked', for: ['website', 'android'], android: '1.2.40',
    items: [
      '🖨️ Epson L8050 over USB goes back to the print method that was printing correctly for clients after the colour-band fix. The newer experimental method from the last few updates is now off by default, so 4R and 2×6 strip prints use the proven one again.'
    ]
  },
  {
    date: '2026-11-29', title: 'Android 1.2.39: Epson L8050 Recognised on More USB Versions', for: ['website', 'android'], android: '1.2.39',
    items: [
      '🖨️ Some Epson L8050 printers report themselves to the tablet under a different USB code, so the tablet did not always treat them as an L8050. They are now always recognised, so the L8050 print fixes apply to them too.'
    ]
  },
  {
    date: '2026-11-29', title: 'Android 1.2.38: Epson L8050 USB Print Now Matches the Epson Driver', for: ['website', 'android'], android: '1.2.38',
    items: [
      '🖨️ Epson L8050 over USB now sends its print instructions exactly the way the official Epson Windows driver does (checked for every photo paper type at 360 and 720 dpi), so 4R and 2×6 strip prints start instead of leaving the printer light blinking.'
    ]
  },
  {
    date: '2026-11-29', title: 'Android 1.2.37 & Website: Epson L8050 Wired USB 4R & 2×6 Strip Fix (360 & 720 dpi)', for: ['website', 'android'], android: '1.2.37',
    items: [
      '🖨️ Fixed Epson L8050 wired USB printing on Android tablets (360 dpi & 720 dpi): Updates the tablet USB print engine to use the Epson L8050 native photo format and USB packet handshake so prints start immediately instead of leaving the printer light blinking without feeding paper.',
      '🎞️ Fixed 2×6 strips & built-in frames on Epson L8050: Choosing 2×6 strip paper with built-in strip frames on an Epson L8050 now automatically lays out crisp two-up strips (or a centered single strip when 1-strip mode is on) on real 4×6 photo paper so the printer never rejects narrow 2×6 dimensions.'
    ]
  },
  {
    date: '2026-11-28', title: 'Desktop 1.1.126, Android 1.2.36, iPad 1.1.51 & Website: Photoman Copies & Sync, Sharper SELPHY Prints, Mac USB Epson L805, Reliable Epson L8050 4R Printing, Separate Photoman Folders & Higher Wi-Fi Capacity', for: ['website', 'app', 'android', 'ipad'], app: '1.1.126', android: '1.2.36', ipad: '1.1.51',
    items: [
      '🖨️ Photoman copy selector & no more extra printouts: Choose the exact number of copies right next to the Print button in Photoman (automatically resetting to 1 for each new photo), see a clear Printed count badge after printing, and eliminate accidental duplicate prints from double-taps or using Show on Booth while Auto-Print is on.',
      '🔄 Popped-out Photoman stays synced with your Main Booth printer: Changing your printer, paper size, or print settings on the main booth now updates the popped-out Photoman window automatically and displays the active printer name right on the Photoman screen before you print.',
      '✨ Sharper Photoman prints on Canon SELPHY: Photoman now processes photos at higher detail with dedicated print-page sharpening and uncompressed local printing on Canon SELPHY so hard copies match the crispness of regular Photo Booth prints.',
      '🔌 Plug-and-play Mac USB printing for Epson L805: Plugging an Epson L805 into a Mac over USB cable now shows up and prints directly from the app without downloading a separate Mac printer driver, and no longer conflicts when an Epson L8050 is also installed on the same computer.',
      '🛠️ Reliable Epson L8050 4R & Strip printing on Android and iPad: Fixes the blinking printer-busy freeze when printing 4R layouts (such as Polaroid 4) and strips over Wi-Fi or wired USB by sending high-quality 300 dpi glossy photo prints that stay light on printer memory, keeps Strip and 4R printer choices in sync when switching between Wi-Fi and USB, prevents duplicate retry jobs while busy, and shows clear printer alerts if paper is empty or a stuck job needs clearing.',
      '📁 Separate Photoman folder with Prints & Solo Shots subfolders: Roving Photoman photos now save into their own Photoman event folder with dedicated Prints and Solo Shots subfolders on Desktop (including Online Mode local backups), Android, iPad, and Chrome Backup Folders — keeping roving files cleanly separated from booth shots on disk while still sharing one combined Event Gallery and Sharing Station for guests. Framed Solo-layout prints also now sort neatly into Prints instead of Solo Shots.',
      '📶 Higher Booth Wi-Fi crowd capacity & smart idle slot clearing (Windows laptop): Adds a one-time Boost limit option to raise Windows Booth Wi-Fi capacity from 8 up to 20 simultaneous phones without restarting, plus smart Auto-clear for lingering pocket phones that waits until active photo downloads finish and protects Sharing Stations and tablets.',
      '🎨 Color receipt prints stay on photo paper & photo printers: Color receipt templates now consistently route to your photo printer and photo paper size instead of falling back to an 80 mm thermal printer, including across app reloads and Photoman template switches.'
    ]
  },
  {
    date: '2026-11-28', title: 'Desktop 1.1.125, Android 1.2.35, iPad 1.1.50 & Website: Seamless Welcome Card Branding & Full-Screen Camera During Countdown', for: ['website', 'app', 'android', 'ipad'], app: '1.1.125', android: '1.2.35', ipad: '1.1.50',
    items: [
      '✨ Cleaner Welcome screen buttons with zero overlap or overflow: Classic pills now place your main start button on top with extra shortcuts neatly lined up below it, and Circular icons and Icons + short label stay in one crisp row inside the card — never covering the 3-step instructions or spilling past the card border at any size.',
      '🎨 Smoother Welcome screen drag & resize editor: Dragging and resizing the Welcome card and sample print now moves smoothly right under your finger or cursor, buttons on the preview no longer block dragging, Center snap keeps the card and sample cleanly separated, an Auto-space button fixes accidental overlaps in one tap, and the top step bar spans the full width while scrolling.',
      '📸 Full-size live camera during countdown with pause-only shot previews: Your live camera now stays full screen throughout the entire photo session instead of shrinking after the first shot. Previous shots hide cleanly during each countdown so guests can pose without distractions, then slide in cleanly at the bottom during in-between pauses and final review across the main booth, second-monitor Guest Screen, and Tablet Bridge.'
    ]
  },
  {
    date: '2026-11-28', title: 'Desktop 1.1.124, Android 1.2.34, iPad 1.1.49, Print Helper 1.1.29 & Website: Fix Windows Freezes, Movable Welcome Card, Readable Mirror Prints, Wireless SELPHY Borderless, Offline QR & HD Video Guestbook', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.124', android: '1.2.34', ipad: '1.1.49', helper: '1.1.29',
    items: [
      '🛡️ No more automatic “Not Responding” freezes on Windows laptops (including ASUS VivoBook): Uses a proven Windows display mode instead of the newer experimental graphics path that could freeze laptops with Intel or AMD integrated graphics, moves background USB scanning off the main window thread, staggers camera and printer startup, recovers automatically in Safe graphics mode if a graphics driver hangs, and adds a one-click Safe graphics toggle under Setup → This laptop’s licence & diagnostics.',
      '✨ Movable & resizable Welcome card, sticky Setup preview & bottom shot bar: Drag and resize the Welcome card and layout sample directly on the live preview with Top, Center, and Bottom snap, see a live sticky preview while editing Setup Step 7, review taken shots in a clean auto-sizing bottom bar (with optional Bottom or Side toggle), keep guest output mode choices intact across designs, and scale guest action buttons up to 200%.',
      '🪞 Natural Mirror Live View with readable saved & printed photos: Keeping Mirror on lets guests pose comfortably like looking in a mirror on screen while automatically flipping final prints, saved photos, solo shots, and GIFs back to normal orientation so text and signs read the right way. An optional switch under Camera lets you mirror saved photos too if preferred, while Video Guestbook stays mirrored by default.',
      '🖨️ Wireless Canon SELPHY borderless printing & Print Helper 1.1.29: Canon SELPHY printers (CP820–CP1500) now print full edge-to-edge borderless over Wi-Fi across Windows, Mac, Android, and iPad just like wired USB — and Print Helper 1.1.29 adds smoother back-to-back Laptop Print Station printing, one-scan QR pairing support, and the same borderless SELPHY improvements on Windows.',
      '📱 Stronger Offline QR for iPhones & weak-signal venues: Laptop Booth Wi-Fi now stays steady independently of weak venue Wi-Fi, shows live connected phone counts with a warning near the 8-phone Windows limit, serves fast thumbnails, replaces hard Not Found screens with auto-reloading waiting pages, and shows iPhone guests a quick Mobile Data recovery tip plus a disconnect reminder after saving.',
      '🎬 Smooth Full HD 1080p Video Guestbook on DSLR, iPad, iPhone & Android: Connected Canon and Nikon DSLRs now record true 1080p Full HD directly on the camera (with optional laptop microphone sound and clean Photo-dial guidance) instead of blurry live-view captures, while iPads, iPhones, and modern Android phones record smooth hardware-accelerated HD video without lag.',
      '📲 Updated standalone companion apps: 360 Arm Cam 1.0.2 (iPhone, iPad & Android) activates with your normal access code using 0 device slots automatically, Rush ID Station 1.0.7 brings wireless SELPHY borderless and printer improvements, and Roving DSLR Bridge (Android 1.1.6 & iOS 1.0.3) includes updated camera stability fixes.'
    ]
  },
  {
    date: '2026-11-28', title: 'iPad & iPhone 1.1.48: Official photobooth4u Home Screen App Icon', for: ['ipad'], ipad: '1.1.48',
    items: [
      '🎨 Official photobooth4u app icon on iPad & iPhone: Adds the full crisp camera-strip and 4u brand icon across the Home Screen, Dock, Spotlight Search, Settings, and Sideloadly installer so the booth app stands out cleanly on every iPad and iPhone.'
    ]
  },
  {
    date: '2026-11-28', title: 'iPad & iPhone 1.1.47 & Website: One-Scan Laptop Print Station Pairing & 3 GB iPad Speed Boost', for: ['website', 'ipad'], ipad: '1.1.47',
    items: [
      '📷 Scan QR to pair with Laptop Print Station right away: Tap Scan Laptop QR on your iPad to connect directly to your laptop USB printer over Booth Wi-Fi or venue Wi-Fi without typing addresses or PINs — and switch persistently onto the laptop Booth Wi-Fi for multi-hour events.',
      '📶 Stay connected and freeze-free on offline hotspots: Routes Laptop Print Station traffic strictly over Wi-Fi so cellular data never blocks local printing, recovers cleanly between back-to-back prints, fails fast with clear troubleshooting steps if the laptop hotspot drops, and guides you through turning off cellular or disconnecting venue Wi-Fi when needed.',
      '🧠 Much lighter photo, QR, and print memory use on 3 GB iPads (iPadOS 18): Reuses the finished photo canvas for printing instead of building a duplicate copy, saves individual guest solo shots one at a time after printing finishes (without dropping photos if the next guest starts right away), clears pop-up and review canvases right away, and shrinks QR and print transfer payloads so sessions stay smooth from start to finish.'
    ]
  },
  {
    date: '2026-11-27', title: 'iPhone & iPad 1.1.46 & Website: Native Full-Screen iPhone Layout & Instant 360 Arm Cam Preview', for: ['website', 'ipad'], ipad: '1.1.46',
    items: [
      '📱 Full-screen native layout on iPhone (including iPhone 15 Pro Max): Removes the black letterbox bars and zoomed display on iPhones so Setup, Photo Session, and 360 Arm Cam fill the entire screen cleanly with proper notch and Dynamic Island spacing.',
      '🎥 Instant 360 Arm Cam live camera on open: Releases the photo booth camera cleanly before opening 360 Arm Cam, skips conflicting HDR video modes on newer iPhones, and automatically recovers the live view if interrupted so the camera picture appears right away.',
      '✨ Cleaner phone controls and menus: Keeps the More menu fully inside the screen on phones, prevents step-bar labels from overflowing their pills, and gives the 360 Arm Cam buttons and QR scanner more room in both portrait and landscape.'
    ]
  },
  {
    date: '2026-11-27', title: 'iPad 1.1.45 & Website: Smoother Save & Print on 3 GB iPads (No More Freeze After Printing)', for: ['website', 'ipad'], ipad: '1.1.45',
    items: [
      '🖨️ Smooth, non-freezing AirPrint & Wi-Fi printing on older iPads: Printing now prepares the print page smoothly in the background right after saving a photo, prevents AirPrint pop-up clashes with save alerts, and keeps Epson and direct Wi-Fi print jobs lined up cleanly so iPads like the 7th generation (3 GB memory) stay responsive session after session.',
      '🧠 Lower memory use on 3 GB iPads during back-to-back sessions: Automatically tunes print image sizing, camera still storage, and local gallery thumbnails on 3 GB iPads, releases finished print buffers right after sending, and spaces out Photos library saves so saving and printing together never stalls the booth.',
      '⚡ Fewer background pauses while running an event: Stops the booth from needlessly redrawing your saved themes and setups every 30 seconds when nothing changed, and ensures individual guest solo shots stay clean without an orange date stamp by default.'
    ]
  },
  {
    date: '2026-11-27', title: 'Android 1.2.33, iPad 1.1.44 & Website: Android 360 Booth Mode with Gyro Auto-Start, Built-in Sharing Station & Admin 360 Control', for: ['website', 'android', 'ipad'], android: '1.2.33', ipad: '1.1.44',
    items: [
      '🎥 Full Standalone 360 Mode on Android: Phones and tablets can now run complete 360 video events directly on Android — or join a laptop 360 Desk for free by scanning the Desk QR code. Supports Slow-Mo, Super Slow, Speed Ramp, Boomerang, custom transparent frame overlays, custom colour LUT looks, and 9:16, 1:1, or 16:9 framing with smooth hardware video export and optional motion-sensor spin auto-start.',
      '📲 Built-in Android Sharing Station with Email & WhatsApp: Share finished 360 clips offline over the booth Wi-Fi QR code and local Sharing Station gallery, save or Quick Share on the spot, send via Email when online, or open WhatsApp in one tap to text guests directly.',
      '🎛️ Manual Admin toggle & iPad/Android reliability upgrades: Standalone 360 mode now starts turned off by default for standard photo booth codes and can be switched on anytime per access code or plan in Admin (while the lock-screen free companion stays available for laptop 360 Desk pairing). Also improves iPad file permissions when picking custom overlays or music, and includes smoother Huawei camera reconnection, faster Bluetooth receipt printing, and stronger cash-acceptor link recovery.'
    ]
  },
  {
    date: '2026-11-27', title: 'Desktop 1.1.122, Android 1.2.31, iPad 1.1.40 & Website: 24 New Christmas Ready Designs (2x6 Strips, 4R Sheets & Landscape 2-Shot)', for: ['website', 'app', 'android', 'ipad'], app: '1.1.122', android: '1.2.31', ipad: '1.1.40',
    items: [
      '🎄 9 new Christmas 2x6 photo strip designs: Highland Tartan plaid, Emerald Velvet ornaments, Peppermint Candy stripes, Winter Frost wonderland, Minimalist Noel 4-cut, Cranberry Studio 4-cut, Starry Fairy Lights, Gingerbread Crew, and Champagne Noel Gala.',
      '🖼️ 8 new Christmas portrait 4R templates: Highland Plaid 2x2 grid, Snowy Polaroids collage, North Pole Hero 1+3, Under the Mistletoe solo card, Scandi Kraft minimalist grid, Midnight Noel luxury 1+2, December Roll 6-shot film sheet, and Sugarplum Frosted 2x2.',
      '❄️ 7 new Christmas Landscape 2-shot designs plus festive accents: Evergreen Baubles, Tartan Hearth, Frosted Postcard, Peppermint Duo, Starlit Cabin, Studio Scarlet, and Cream & Pine — complete with new holly leaves, pine boughs, hanging baubles, frosted gingerbread buddies, minimalist pine trees, tartan plaid, fairy lights, peppermint trim, and frost backdrops.'
    ]
  },
  {
    date: '2026-11-27', title: 'Desktop 1.1.121, Android 1.2.30, iPad 1.1.39 & Website: Custom Colour LUTs, Standalone iPhone/iPad 360 Mode & Sharing Station', for: ['website', 'app', 'android', 'ipad'], app: '1.1.121', android: '1.2.30', ipad: '1.1.39',
    items: [
      '🎞️ Custom colour LUT filters (.cube): Import your own 3D or 1D .cube look files in Setup › Camera and the 360 Desk, adjust LUT strength from 0% to 100%, rename or remove uploaded looks anytime, and save them inside your event setups with smooth hardware-accelerated live preview on laptop, Android, iPad, USB cameras, and Tablet Bridge.',
      '🎥 Standalone iPhone & iPad 360 Mode: Run complete 360 events directly from your iPhone or iPad without a laptop — pick Slow-Mo, Super Slow, Speed Ramp, or Boomerang speeds, choose 9:16, 1:1, or 16:9 aspect ratio, add custom transparent PNG frame overlays and event titles, and export clips on the device with instant preview and AirDrop or Save.',
      '📲 Built-in Sharing Station with Email & WhatsApp redirect: Share 360 videos and photos offline over your booth Wi-Fi QR code and local Sharing Station page, and automatically unlock direct Email sending and one-tap guest WhatsApp redirect whenever internet is available.'
    ]
  },
  {
    date: '2026-11-27', title: 'Desktop 1.1.120, Android 1.2.29, iPad 1.1.38 & Website: Music Player & Aesthetic Receipt Templates + Minimalist Studio 4-Cut Ready Designs', for: ['website', 'app', 'android', 'ipad'], app: '1.1.120', android: '1.2.29', ipad: '1.1.38',
    items: [
      '🎵 Music player & trendy new thermal receipt styles: Choose from 11 receipt templates under Setup › Design › Text or pick them straight from Ready designs › Receipt — including Now Playing music player cards (1-shot, 3-shot, and colour card), Mixtape cassette tracklists, Collectible Stat Cards, Pop Zine covers, The Daily Gazette, Atelier fashion covers, Retro Wanted posters, Minimalist Studio receipts, Vintage Cinema tickets, and Wedding Love receipts.',
      '🤍 Minimalist & Korean 4-cut inspired studio designs: Adds a new Minimalist Ready designs category with 21 clean 4-cut strips, 4-grid sheets, 6-shot contact sheets, and sideways landscape twins — featuring flat borderless frames, editorial hairlines, aura glow gradients, silver gridlines, 35mm sprockets, dainty bows, and monochrome checker borders.',
      '🧾 Easier receipt design workflow: Tapping any receipt design in Ready designs now lets you keep or switch among receipt layouts without leaving your receipt setup, and saves your chosen receipt template in Guest designs and Setup presets.'
    ]
  },
  {
    date: '2026-11-27', title: 'Desktop 1.1.119, Android 1.2.28, iPad 1.1.37 & Website: Reliable Photoman Template Maker Canvas, Huawei Tablet Camera Endurance & LAN Print Station Paper Sizes', for: ['website', 'app', 'android', 'ipad'], app: '1.1.119', android: '1.2.28', ipad: '1.1.37',
    items: [
      '🎨 Fixes Photoman Template Maker canvas errors & missing backgrounds: Fixes the zero-size drawing error when uploading backgrounds or custom frames, makes background colours and images fill the entire card cleanly without white box leftovers, and keeps custom PNG overlays visible in both the editor and Photographer Desk preview.',
      '📷 Remembers your chosen front or back camera on Huawei & Android tablets: Keeps your selected built-in tablet camera saved cleanly between restarts, prevents USB printers from being mistaken for DSLRs, and resumes smoothly after granting camera permission.',
      '🔋 Cooler, steadier multi-hour Android tablet sessions: Clears temporary frame buffers on low-memory alerts, matches iPad by turning heavy noise clean-up and stacking off by default on tablet cameras, and recovers cleanly if the screen needs a refresh mid-event.',
      '🖨️ Supported printer paper types over LAN Print Station & clearer setup guides: Shows your connected laptop printer paper options inside Print Station and updates the Cash Acceptor, Features, and Lifetime portal guides to point directly to Setup › 7 Session › Payment & vouchers.'
    ]
  },
  {
    date: '2026-11-27', title: 'Desktop 1.1.118, Android 1.2.27, iPad 1.1.36 & Print Helper 1.1.28: Faster Instant Windows Printing, Driverless Desktop DNP USB, DNP Hot Folder Print & Reliable Windows Camera Start', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.118', android: '1.2.27', ipad: '1.1.36', helper: '1.1.28',
    items: [
      '⚡ Faster Windows direct printing with zero startup delay: Keeps the Windows printing service warmed up in the background on both the Desktop app and Print Helper so every print starts immediately instead of waiting a couple of seconds between guests.',
      '🔌 Driverless USB printing for DNP printers on Windows & Mac Desktop: Plug in a DNP DS-RX1, DS-RX1HS, DS620, DS620A, or DS40 over USB and print 4x6 photos or auto-cut 2x6 strips with Glossy or Matte finish — plus a low-media reminder when the roll gets down to 25 prints or fewer.',
      '📁 DNP Hot Folder Print support: Automatically detects your DNP Hot Folder watch folders (or lets you pick any folder) in the Desktop app and Print Helper so finished booth photos drop straight into DNP Hot Folder Print safely without half-written files.',
      '🖨️ Smarter DNP printer recognition & updated setup guide: Automatically detects more DNP models (including DP-QW410, RX1HS, and Mac printer names), switches 2x6 split cutting cleanly on single-queue setups, improves the Windows USB camera startup reliability, and expands the DNP printing guide with every laptop, tablet, and wireless setup.'
    ]
  },
  {
    date: '2026-11-27', title: 'iPad 1.1.35 & Website: Fixes iPad Freezing on "Tap to start", Sharper Built-in Camera Photos & All-Day Smooth Memory Handling', for: ['website', 'ipad'], ipad: '1.1.35',
    items: [
      '🛡️ Fixes iPad app hanging on "Tap to start" after idle or extended use: Keeps background services, camera wake-up, and screen resume reliable across hours of event sessions, and recovers automatically if the iPad screen locks or goes to sleep.',
      '📸 Sharper, cleaner built-in iPad & external USB-C camera photos: Enables full multi-frame camera processing, continuous auto white balance, and higher photo quality for crisper indoor event lighting and more natural skin tones.',
      '⚡ Faster, freeze-free AirPrint & photo saving: Prepares high-resolution print pages in the background so tapping Print never pauses the screen, and adds a safety timeout so a slow printer never blocks the next guest.',
      '🧹 Dramatically lower memory usage for long events & high-resolution DSLR sessions: Clears finished photo buffers immediately after each session and loads off-screen theme thumbnails only as you scroll, keeping both built-in iPad and USB DSLR sessions smooth from the first guest to the last.'
    ]
  },
  {
    date: '2026-11-26', title: 'Desktop 1.1.117, Android 1.2.26, iPad 1.1.34 & Print Helper 1.1.27: Print Station Queue & Review Controls, Per-Job Printer/Copies Switching & Smarter Coin/Cash Acceptor Sync', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.117', android: '1.2.26', ipad: '1.1.34', helper: '1.1.27',
    items: [
      '🖨️ Auto-print vs. Queue & view first across Offline and Online Print Stations: Choose whether incoming booth photos print automatically or wait in a review queue across the Desktop app, Windows/Mac Print Helper 1.1.27 dashboard, Online Print Station page, and iPad/Android booth settings.',
      '🔄 Two-way mode sync & pending queue alerts: Changing between Auto-print and Queue & view first on the booth tablet or the Print Station updates both sides automatically, with pending count badges and pop-up alerts when queued photos arrive.',
      '🎛️ Preview, change target printer & edit copies before printing: Open any queued photo full size to check it first, switch which printer it goes to (failed prints stay in the queue so you can retry on another printer) or adjust the number of copies per job, and Print, Dismiss, Print all, or Dismiss all.',
      '🪙 Smarter coin & cash acceptor credit sync & tier packages: Adds Coloured vs. Thermal package options, carry-over credit balance with automatic 10-minute idle expiry, live credit sync to the coin/bill controller, automatic scan resume after granting Bluetooth permission on Android tablets, and updated LED wiring safety notes.'
    ]
  },
  {
    date: '2026-11-26', title: 'Desktop 1.1.116, Android 1.2.25 & iPad 1.1.33: Epson L3210 Crisp 720 dpi Direct USB Printing, Edge-to-Edge Tablet Bridge & Rotation Sync, Centered Canva Overlay Bar & Lag-Free Design Picker', for: ['website', 'app', 'android', 'ipad'], app: '1.1.116', android: '1.2.25', ipad: '1.1.33',
    items: [
      '🖨️ Epson L3210 crisp 720 dpi & true colours on Android tablets (including Huawei): Calibrated direct USB photo printing for Epson L3210 with sharp 720 dpi default (plus 1440×720 Best, 360 dpi Normal, and Draft) tuned from the official Epson L3210 driver to prevent rainbow bands, shifted colours, and Borderless edge mismatches across 4×6, 3.5×5, 100×148 mm, and 16:9 paper.',
      '⚡ Faster, stall-free printing on Android & Huawei Chrome: Streams high-resolution photo prints smoothly without freezing the booth or overflowing tablet memory, unlocks Epson L3210 Print Helper selection in Android Chrome when USB printing is running, shows a clearer tap prompt for Android USB permission, and supports wireless Epson L3210 printing through Laptop Print Station.',
      '📱 True full-screen Tablet Bridge & instant rotation sync: Fills portrait and landscape Android tablets edge to edge in Welcome, design picker, live camera, and finished photo / QR views, and automatically refreshes orientation, framing, and sound when rotating the tablet or reconnecting.',
      '🎨 Centered Canva overlay button: Centers the "+ Add Canva overlay / sticker" bar cleanly inside Preview across Laptop, Android, and iPad apps.',
      '✨ Faster design chooser & smoother start: Opens layout choices right away without freezing while thumbnails load in the background, and jumps straight to Get Ready when a guest picks a design.'
    ]
  },
  {
    date: '2026-11-26', title: 'Desktop 1.1.115, Android 1.2.24, iPad 1.1.32, Print Helper 1.1.26 & Roving DSLR Bridge 1.1.5 / 1.0.2: Receipt Brightness & Compact Vouchers, Lag-Free Stickers & Text, Guided Flow & Camera SD Backup', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.115', android: '1.2.24', ipad: '1.1.32', helper: '1.1.26',
    items: [
      '✨ Fine-tune print now visible for Thermal Receipt Printers: When Receipt 80 mm or Receipt 58 mm is chosen, Fine-tune print stays open so you can adjust Brightness, Contrast, Saturation, Shadows, Highlights, and Sharpen cleanly before printing.',
      '🎟️ Compact Thermal Vouchers: Shortens 80 mm and 58 mm paper vouchers by over half with a tighter top-to-bottom layout while keeping tall upright orientation on receipt printers.',
      '⚡ Faster, lag-free stickers and custom text: Keeps your photo collage cached while dragging, resizing, typing, or changing sticker and text sliders so edits feel instant even on tablets.',
      '🧭 Seamless guest flow & live text controls: Adds a clear step progress bar (Style, Take Photos, Decorate, Done), a Change layout back button on Get Ready, live font, size, and colour restyling on selected text, Undo and Clear buttons, and clear black-and-white receipt preview notices.',
      '📺 Edge-to-edge Tablet Guest Screen & Welcome Fit: Fills camera-cutout borders cleanly on Android tablets and automatically fits welcome cards and layout previews to each guest tablet screen.',
      '💾 Save Backup + RAW on Camera SD Card & Offline Queue Upgrades: Optional switch across booth apps, Print Helper 1.1.26, and Roving DSLR Bridge (Android 1.1.5 / iOS 1.0.2) keeps full RAW and JPEG copies on your camera card while streaming JPEGs, alongside automatic phone upload queuing, reliable slow-Wi-Fi Photographer Desk processing, sharper Roving brightness export, mobile template-maker preview stacking, and a simpler beginner view for 360 Booth.'
    ]
  },
  {
    date: '2026-11-26', title: 'Desktop 1.1.113, Android 1.2.22, iPad 1.1.30 & Website: Guided Photoman Template Maker, Guest Screen Aspect Fixes & Clean Menu Gating', for: ['website', 'app', 'android', 'ipad'], app: '1.1.113', android: '1.2.22', ipad: '1.1.30',
    items: [
      '🎨 Guided Photoman Template Maker with hover previews: Work through clean step tabs (Presets and PNG, Background and Decor, Spots Text and Logo), hover any starter preset card to preview how it looks right on the canvas before creating, and tap the question-mark guide button anytime for a 5-step walkthrough.',
      '📷 Cleaner Photographer Desk: Switch cleanly between Queue, Template and Flow, Template Maker, and Connect and QR one view at a time, get guided Choose Photos and Connect buttons on an empty queue, and build custom frames directly inside Template Maker.',
      '📺 Portrait Guest Screen & Tap to Start fixes: Keeps portrait and extended display frames proportioned without stretching, prevents welcome logo overlap, and allows guests or tablets to tap to start a photo session when ready.',
      '🧰 Clean Setup menu visibility & Arrange and Print gating: Keeps Arrange and Print safely off unless enabled for a code in Admin, and keeps the Setup More menu clean across Desktop, Android, and iPad apps.'
    ]
  },
  {
    date: '2026-11-25', title: 'Desktop 1.1.112, Print Helper 1.1.25, Android 1.2.21 & iPad App (OTA): Clean Print Station Printer Picker & Dynamic Paper Sizes', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.112', android: '1.2.21', helper: '1.1.25',
    items: [
      '☑️ Untick all, search & hide unused printers in Offline Print Station: Click Untick all, filter by printer name instead of scrolling past office or PDF printers, tick only the printer(s) you use, and click Hide unused so unneeded printers stay hidden on both the laptop screen and the paired iPad/Android dropdown.',
      '📏 Dynamically add other paper sizes (+ Add paper size): Add 3.5×5 (3R), 5×7 (5R), 6×8 (6R), 8×10 (8R), Postcard, Keychain, A6, A5, A4, Letter, load sizes directly from your printer driver, or add custom inches/mm sizes (with optional 2-up cut) right alongside your 4×6 and 2×6 Cut test buttons.'
    ]
  },
  {
    date: '2026-11-25', title: 'Android 1.2.20: Offline Laptop Print Station over Booth Wi-Fi & Setup More Menu Tools', for: ['website', 'android'], android: '1.2.20',
    items: [
      '🖨️ Offline Laptop Print Station (Android Tablet App): Connect your Android tablet over your booth router or laptop hotspot to print straight to a Mitsubishi D80, DNP, HiTi, Canon, or Epson USB printer plugged into a Windows or Mac laptop — with zero internet and zero pop-ups.',
      '🔎 1-tap Wi-Fi detection & 6-digit PIN pairing: Open Laptop Print Station on the laptop (when enabled by your rental admin), tap Find Laptop on Wi-Fi in Setup → Printer on your Android tablet, enter the 6-digit PIN, and pick your printer for 4×6 or 2×6 cut strips.',
      '🧰 Quick Setup Menu & Faster Wi-Fi Printing: Open workspace tools directly from the ⋯ menu in Setup and send prints over local Wi-Fi as lightweight high-quality images for faster sessions.'
    ]
  },
  {
    date: '2026-11-25', title: 'Desktop 1.1.111 & iPad App (OTA): Setup More Menu Tools, Gated Offline Print Station & Faster Wi-Fi Printing', for: ['website', 'app', 'ipad'], app: '1.1.111',
    items: [
      '🧰 Tools inside Setup More menu (⋯): Open Photographer desk, 360 desk, Print requests, Arrange & Print, Video guestbook, All photos, Backup folder, and Booth Wi-Fi directly from Setup without starting a session first (keeps Camera, Printer, and resize controls focused inside Photo Session).',
      '🖨️ Built-in Offline Print Station in Laptop App Tools: Admin can enable Print Station per client code in Admin. Once enabled, it appears inside both Setup → ⋯ and Photo Session → Tools with your Laptop Wi-Fi address, 6-digit PIN, Mobile Hotspot switch, Driver Preferences, Test 4×6 / Test 2×6 Cut buttons, and live incoming iPad prints (while pausing laptop camera preview to save CPU).',
      '⚡ Faster iPad-to-laptop Wi-Fi printing: Photo sheets are sent as lightweight high-quality images and use cached printer status checks, cutting wireless send time per print.'
    ]
  },
  {
    date: '2026-11-25', title: 'Print Helper 1.1.24 & iPad App (OTA): Offline Laptop Print Station for Mitsubishi, DNP & HiTi USB Printers', for: ['website', 'ipad', 'helper'], helper: '1.1.24',
    items: [
      '🖨️ Offline Laptop Print Station (iPad & Android Apps): Print directly over your booth Wi-Fi or laptop hotspot to a Mitsubishi D80, DNP, HiTi, Canon, or Epson USB printer plugged into a Windows or Mac laptop — with zero internet and zero pop-ups.',
      '🔎 1-tap Wi-Fi detection & 6-digit PIN pairing: Open Laptop Print Station on the laptop (uses zero extra device slots), tap Find Laptop on Wi-Fi in Setup → Printer on your iPad app, enter the 6-digit PIN, and pick your printer for 4×6 or 2×6 strips.',
      '📋 Built-in Laptop Dashboard with Test Print: View your laptop Wi-Fi address, rotate your 6-digit PIN, open driver preferences, send Test 4×6 or Test 2×6 Cut prints right from the laptop, and watch incoming iPad prints live.'
    ]
  },
  {
    date: '2026-11-25', title: 'Roving DSLR Bridge v1.1.4 (Android) & Android 1.2.19: Pick-to-Send Review Mode, Brightness Before Sending & Photoman Polaroid/Landscape Designer', for: ['website', 'android'], android: '1.2.19',
    items: [
      '☑️ Pick-to-Send mode in Roving DSLR Bridge (Android): Switch between Auto-Send All and Pick to Send so DSLR shots stay on your phone for quick review — send only the best shots one by one, multi-select batches, or skip blinks before they reach the laptop.',
      '☀️ Brightness slider before sending (Roving DSLR Bridge Android): Lighten or darken shots (-30% to +40%) with instant live preview on each photo or set a default brightness boost for dim venues, while leaving 0% photos untouched at original DSLR quality.',
      '🖼️ Portrait & Landscape visibility everywhere: Uncropped photo thumbnails with Portrait and Landscape badges and filter pills in Roving Photoman Studio, Photographer Phone Control, and the Roving DSLR Bridge review gallery.',
      '⭐ Favorite templates, 1-tap switching & automatic orientation routing: Pin your go-to templates (such as 4R 2-up Polaroid and 4R Landscape 1-Spot) to a quick-switch bar, or turn on Auto-switch by orientation so solo portrait shots and group landscape shots automatically pick the right layout.',
      '🎨 Independent Photoman Landscape & Polaroid Template Maker: Design 2-up Polaroid and Landscape frames completely separately from your main booth setup with full patterns, decorative borders, florals, stickers with Mirror Half, rotated and outlined text, and 1-click Matching Pair creation.'
    ]
  },
  {
    date: '2026-11-25', title: 'Desktop 1.1.110, iPad 1.1.29 & Website: Desktop Online Mode with Google Drive & PayMongo, Device Labels, iPad Wireless Printing & DJI Osmo Pocket 3', for: ['website', 'app', 'ipad'], app: '1.1.110', ipad: '1.1.29',
    items: [
      'Desktop Online Mode (Windows & Mac): Run your online booth right inside the photobooth4u desktop app with built-in silent printing, USB DSLR cameras, and HDMI guest screen — no browser or separate Print Helper needed. Every photo saves a local copy on your laptop and uploads straight to Google Drive at the same time, with an online QR guests can scan or snap a photo of to download at home.',
      'PayMongo QR Ph in the Desktop App: Connect your PayMongo account once in My Events on the website, and any desktop device running in Online Mode accepts live QR Ph payments automatically.',
      'Per-device Online/Offline control & Device Labels: Give each laptop or tablet a friendly label (such as Main Booth or Studio Mac) when activating your code, in Setup, or on My Events so each slot is easy to tell apart on multi-device codes. Specific desktop devices can run in Online, Offline, or Both modes without affecting other devices on the same code.',
      'Direct wireless printing from iPad (Epson EcoTank L8050 & Wi-Fi printers): Print borderless glossy 4x6 photos directly from the iPad app over Wi-Fi Direct or your event Wi-Fi router — even on printers without Apple AirPrint, with no laptop needed.',
      'DJI Osmo Pocket 3 & external USB-C camera support on iPad: Plug a Pocket 3 into a USB-C iPad (iPadOS 17 or newer) and tap Webcam for automatic detection, crisp 1080p prints, proper framing on portrait stands, and automatic reconnect if bumped, plus a new step-by-step setup guide on the website.',
      'Faster, sharper animated GIF slideshows and Photographer Desk upgrades: Pin favorite layouts, automatically match portrait or landscape templates to each incoming shot, and generate cleaner GIF slideshows faster.'
    ]
  },
  {
    date: '2026-11-25', title: 'Roving DSLR Bridge v1.1.3 (Android): Offline Wi-Fi Routing, Screen-Off Queue Reliability & Duplicate-Safe Upload', for: ['website'],
    items: [
      '📶 Offline booth Wi-Fi / hotspot routing fix: binds local uploads and connection checks directly to the booth Wi-Fi network so reconnects succeed even when 4G/5G mobile data stays enabled.',
      '⚡ Faster reconnect & mid-upload recovery: detects Wi-Fi readiness immediately, aborts stalled connections on Wi-Fi drops, and starts fresh connections after drops.',
      '🔋 Screen-off Pocket Mode reliability: keeps the device awake while Pocket Mode or pending queue uploads are active so shutter capture and auto-retry keep running if the screen turns off.',
      '🛡️ Queue & receiver hardening: quarantines oversized (>80 MB) or empty files so they never block newer shots, closes startup restore races, arms auto-retry after failed Save & Test, and prevents duplicate or cut-off uploads on the laptop receiver.'
    ]
  },
  {
    date: '2026-11-25', title: 'Desktop 1.1.109, Android 1.2.18, iPad 1.1.28 & Website: Thermal voucher printing, Flipbook borders & overlays, printer fixes & Tablet Bridge reconnect', for: ['website', 'app', 'android', 'ipad'], app: '1.1.109', android: '1.2.18', ipad: '1.1.28',
    items: [
      '🧾 Print vouchers on thermal receipt printers (58 mm & 80 mm): Tap Print tickets in Setup › Session › Payment & vouchers to print clean black-and-white voucher slips straight to your Bluetooth, USB, Wi-Fi, or laptop thermal printer (or A4 sheets). Choose Next 1, a custom batch, or all unused codes, pick auto-cut or continuous tear strips, track which codes were already printed, and automatically include your event date when enabled.',
      '📖 Flipbook borders, custom PNG frame overlays & live Setup preview: Add clean borders around every flipbook card, upload your own transparent frame overlay, pick a wider left binding margin for stapling or binding, and preview changes right inside Setup.',
      '🖨️ Cleaner thermal prints & reliable Canon SELPHY printing (Android, iPad & Laptop): Removed grainy speckling on thermal receipt photos across Rongta, VOZY, and 58 mm / 80 mm models, protected 58 mm printers from cut-command glitches, and improved multi-sheet Canon SELPHY CP1300 / CP1500 printing on Android, iPad, and laptop.',
      '📱 Stronger Tablet Bridge reconnect on Huawei & Android tablets: Survives brief Wi-Fi drops without kicking back to the laptop webcam, automatically reconnects the tablet camera when Wi-Fi returns, and adds Huawei Wi-Fi+ troubleshooting steps to the setup guide.',
      '📶 New Offline QR Sharing & Booth Wi-Fi guide: Added a visual step-by-step guide explaining how guests download photos over your booth Wi-Fi when the venue has no internet.'
    ]
  },
  {
    date: '2026-11-25', title: 'Desktop 1.1.108 & Website: Wi-Fi & USB Mac Epson L8050 Auto-Glossy + High Quality fix', for: ['website', 'app'], app: '1.1.108',
    items: [
      '📶 Fixed Wi-Fi Mac Epson L8050 printing: Epson L8050 printers connected over Wi-Fi using Epson’s Mac driver now get automatic Photo Paper Glossy and High Quality at 720 dpi just like USB.',
      '🖨️ Print Station & iPad printing through a Mac: Remote prints sent through a Mac laptop to an Epson L8050 now default to Best quality, saving Configure printer refreshes paper slots right away, and AirPrint queues keep your chosen paper type.'
    ]
  },
  {
    date: '2026-11-25', title: 'Desktop 1.1.107 & Website: Mac Epson L8050 readable paper & quality names + automatic Glossy High Quality', for: ['website', 'app'], app: '1.1.107',
    items: [
      '🖨️ Readable English printer settings on Mac: Paper types, print quality, and driver options in Configure printer and Paper / media type now show real names like Photo Paper Glossy, Epson Premium Glossy, Matte, and High Quality instead of driver code numbers.',
      '✨ Automatic Glossy photo paper & High Quality on Mac Epson L8050: Borderless prints on Epson L8050 now automatically select Photo Paper Glossy and High Quality at 720 dpi when Print quality is set to Best, with Print Quality placed right at the top of Configure printer.'
    ]
  },
  {
    date: '2026-11-25', title: 'Desktop 1.1.106, Android 1.2.17, Print Helper 1.1.22 & Website: Tablet Bridge live-preview mirror fix + updated setup guide', for: ['website', 'app', 'android', 'helper'], app: '1.1.106', android: '1.2.17', helper: '1.1.22',
    items: [
      '🪞 Fixed Tablet Bridge camera mirroring (Android): The live preview on Android and Huawei front cameras now matches the Mirror On/Off toggle and the saved photo instead of appearing flipped opposite.',
      '📖 Updated visual Tablet Bridge guide: Clear step-by-step laptop-first Wi-Fi setup (Same Wi-Fi Router & Laptop Booth Wi-Fi) with visual mockups showing both the Activation screen and the long-press Operator Menu pop-up for already-activated tablets.'
    ]
  },
  {
    date: '2026-11-25', title: 'Desktop 1.1.105, Android 1.2.16, Print Helper 1.1.21 & Website: Reliable online & offline Tablet Bridge + built-in setup guide', for: ['website', 'app', 'android', 'helper'], app: '1.1.105', android: '1.2.16', helper: '1.1.21',
    items: [
      '📶 Fixed offline router timeouts (Android & Windows): Android and Huawei tablets now stay locked onto your offline pocket router, laptop hotspot, or USB cable instead of timing out or jumping to mobile data, and the Windows installer automatically allows local bridge traffic on both Private and Public Wi-Fi.',
      '🌐 Tablet Bridge on the online website: You can now pair an Android or Huawei tablet as your Guest Screen and Camera straight from the online website in Chrome or Edge using Print Helper 1.1.21 — and it keeps working even if venue internet drops mid-event.',
      '❓ Built-in ? guide in Setup Step 7: Added a quick ? guide button right next to Tablet Bridge with step-by-step online, offline, and timeout troubleshooting tips, plus automatic connection keepalive and auto-reconnect on quiet pocket routers.'
    ]
  },
  {
    date: '2026-11-24', title: 'Android 1.2.15 & Website: Epson L8050 Wi-Fi & Wi-Fi Direct printing + true-color fix', for: ['website', 'android'], android: '1.2.15',
    items: [
      '📶 Epson L8050 wireless printing (Android): The tablet app now finds and connects to Epson L8050 printers on Wi-Fi and Wi-Fi Direct automatically — even on printers where standard wireless printing is turned off by default.',
      '🎨 True-color and sharper Epson L8050 prints: Fixed faded or off-color prints over USB and Wi-Fi, made 4×6 prints sharper by default (with an optional extra-sharp setting), and added a Premium Glossy paper option alongside Epson Glossy.',
      '🧪 Easier Wi-Fi printer testing: Added one-tap Epson L8050 test presets to the Wi-Fi Printer Test tool that automatically pick the right connection when wireless settings differ.'
    ]
  },
  {
    date: '2026-11-24', title: 'Android 1.2.14 & Website: Sharper, borderless Epson L8050 printing over USB and Wi-Fi', for: ['website', 'android'], android: '1.2.14',
    items: [
      '🖨️ Epson L8050 color band fix (Android): Fixed rainbow color bands on 6-ink Epson L8050 and L18050 printers and automatically cleared older problem print settings.',
      '✨ Sharper 4×6 prints without tablet slowdowns: Improved Epson L8050 borderless print quality on 4×6 photo paper while keeping memory use low so tablets stay fast and stable.',
      '📐 Borderless setting stays turned on: Switching printers or pairing a receipt printer alongside a photo printer no longer resets your Borderless setting back to off.',
      '📶 Faster Wi-Fi Direct & USB reconnection: Switching between regular Wi-Fi and printer Wi-Fi Direct updates right away, sleeping printers wake automatically, and unplugged USB printers reconnect before your test print.'
    ]
  },
  {
    date: '2026-11-24', title: 'Desktop 1.1.104, Android 1.2.13, iPad 1.1.27 & Website: Simpler Photo Spot Editor, Working Frame Search & Overlay Fix', for: ['website', 'app', 'android', 'ipad'], app: '1.1.104', android: '1.2.13', ipad: '1.1.27',
    items: [
      '✨ Cleaner, faster Edit photo spots: Added a one-click bar to repeat photos across strips or keep every spot separate, kept advanced frame options neatly tucked away until needed, and showed resize/tilt handles only on the photo box you tapped.',
      '🔍 Working frame search & category tabs: Fixed the Your frames search box and All / Selected / Strips / 4R / Full filter tabs with live counts and a quick Show all frames reset.',
      '📍 No more jumping back to the top: Picking a frame near the bottom of Your frames now keeps your place instead of scrolling back to the top.',
      '🧩 Uploaded overlays appear right away: Fixed a timing issue and overly strict background removal that could leave newly added PNG or Canva overlays invisible.'
    ]
  },
  {
    date: '2026-11-24', title: 'Desktop 1.1.103, Android 1.2.12, iPad 1.1.26 & Website: Restored Layout Picker & Startup Sync', for: ['website', 'app', 'android', 'ipad'], app: '1.1.103', android: '1.2.12', ipad: '1.1.26',
    items: [
      '🛠️ Layout picker & uploaded frames restored: Fixed an error that stopped accounts with uploaded frames from displaying their frames and built-in layouts in Setup → Layout.',
      '🔄 Reliable startup sync: Your saved setup and uploaded frames now finish syncing cleanly every time the booth opens across Web, Laptop, Android, and iPad.'
    ]
  },
  {
    date: '2026-11-24', title: 'Desktop 1.1.102, Android 1.2.11, iPad 1.1.25 & Website: Account-Wide Uploaded Frames & Seamless Cloud Sync', for: ['website', 'app', 'android', 'ipad'], app: '1.1.102', android: '1.2.11', ipad: '1.1.25',
    items: [
      '🖼️ Uploaded frames stay in your account: Your uploaded frames now live in a permanent account library (with older frames rescued automatically). Switching events, loading a profile, updating the app, or resetting Setup will not erase your frames.',
      '🔄 Seamless syncing across Laptop, Android, iPad & Web: Fixed false offline warnings on hotspots and venue Wi-Fi, added automatic syncing when waking the app or reconnecting to Wi-Fi, and lets you tap the save status label to sync anytime.',
      '⚡ Reliable large-frame downloads & bigger setups: Large frame images now download smoothly one by one without timing out, larger event setups are supported, and a blank tablet can no longer overwrite a newer setup saved on another device.'
    ]
  },
  {
    date: '2026-11-24', title: 'Desktop 1.1.101, Android 1.2.10, iPad 1.1.24 & Website: Simpler Setup, Live Hover Layout Previews & Faster Mobile Preview', for: ['website', 'app', 'android', 'ipad'], app: '1.1.101', android: '1.2.10', ipad: '1.1.24',
    items: [
      '🖼️ Live hover layout previews: Hovering over Chosen layout, Solo layout, Plain camera, or Slideshow frame buttons now shows a live thumbnail preview alongside the active layout name.',
      '🧭 Clearer Session tabs & synced voucher-printer switch: Split Pay & photos into Countdown & retakes and Payment & vouchers (hidden when payments are off), and added a synced Link each option / voucher to its own printer switch.',
      '✨ Cleaner Design & Printer setup: Simplified the Design bar and tucked advanced printer options into tidy expandable sections while keeping everyday print controls up front.',
      '📱 Faster phone & tablet preview: Improved docked mobile preview controls with quick frame switching and fixed long layout name wrapping.'
    ]
  },
  {
    date: '2026-11-23', title: 'Android 1.2.09 & Website: Two-way smart lighting & relay control for cash-acceptor booths', for: ['website', 'android'], android: '1.2.09',
    items: [
      '⚡ Two-way Bluetooth & USB lighting control: Connect a compatible relay or LED light controller box over Bluetooth or USB (alongside coin/bill acceptors) on Android tablets and Chrome/Edge.',
      '💡 Lights react to every booth step: Booth lighting and relays can now turn on and off automatically for idle waiting, payment open, countdown, shutter flash, printing, and session end.',
      '🎛️ Built-in lighting controls & quick tests: Added lighting controls in Setup → Light, sound and start (works on free events too) with quick buttons to test lights, flash, and coin slot states, plus updated setup instructions on /cash-acceptor/.'
    ]
  },
  {
    date: '2026-11-23', title: 'Android 1.2.08, iPad 1.1.23 & Website: Lightness & Colour Correction Restored on Tablets', for: ['website', 'android', 'ipad'], android: '1.2.08', ipad: '1.1.23',
    items: [
      '🎨 Restored Lightness & Colour Correction (and Colour presets) in Print Settings on Android tablets, Android phones, iPads, and Print Station mode.',
      '📐 Restored Photo size on paper, Borderless, Edges (margins) / Edge test, and Thermal print quality / darkness & smooth-print test strips on Android and iPad.',
      '👆 Lightness & Colour Correction now appears directly in Print Settings on the Android app instead of being nested inside More options.'
    ]
  },
  {
    date: '2026-11-23', title: 'Android 1.2.07 & Website: Multi-Layout Selection on Uploaded Frames', for: ['website', 'android'], android: '1.2.07',
    items: [
      '✅ Fixed uploaded frames ("Your frames") so multiple frames and built-in layouts can be tapped and ticked together in Setup → 3. Layout on Android tablets and phones.',
      '👆 Larger touch-friendly tick targets and clear highlight borders on all ticked cards; tapping a frame card or tick automatically builds up multiple guest choices (and lets you untick the active main layout cleanly).',
      '💾 Preserved ticked uploaded frames across restarts and uploads (uploading multiple frames automatically enables guest layout choice), plus smoother Android preview touch handling.'
    ]
  },
  {
    date: '2026-11-23', title: 'Roving DSLR Bridge v1.1.2 (Android): Save photos when out of Wi-Fi range & send automatically on reconnect', for: ['website', 'android'],
    items: [
      '📦 Offline photo queue: Photos taken while out of Wi-Fi range stay saved safely on the phone even if the app closes, instead of failing.',
      '🔄 Automatic upload on reconnect: As soon as the booth Wi-Fi or laptop is back in range, queued photos send automatically in the order they were taken.',
      '⏳ Pending counter & 1-tap Retry Now: See how many photos are waiting on the main screen, Pocket Lock, and Session Gallery (and clearing the gallery protects unsent photos).'
    ]
  },
  {
    date: '2026-11-23', title: 'Android 1.2.06 & Website: Easier Wi-Fi Printer Test copy & live status refresh', for: ['website', 'android'],
    items: [
      '📋 Reliable Copy test report button: Copying the Printer Report or Wi-Fi Printer Test report now works reliably offline in the Android app.',
      '📶 Live Wi-Fi status refresh: Opening the Wi-Fi Printer Test drawer (or tapping Refresh Wi-Fi) checks your current connection right away and detects Epson Wi-Fi Direct automatically.',
      '📡 Send report to support: Works directly from the Android app whenever internet is connected, and automatically copies the report if you are offline.'
    ]
  },
  {
    date: '2026-11-23', title: 'Desktop 1.1.100, Android 1.2.05, iPad 1.1.22 & Website: Cooler, smoother iPad camera, DSLR & Welcome video playback', for: ['website', 'app', 'android', 'ipad'], app: '1.1.100', android: '1.2.05', ipad: '1.1.22',
    items: [
      '⚡ Cooler, smoother iPad camera & USB DSLR live preview: Pauses background camera filters while the Welcome video or branded card is showing, keeping the iPad cooler and eliminating preview stutter.',
      '🎬 Faster, lighter Welcome videos on iPad, Android & Laptop: Frees video memory when leaving Setup and handles large Welcome videos smoothly even on budget 2 GB tablets.',
      '🔋 Lower idle battery & CPU use: Stops unnecessary background checks when no remote or controller is connected and keeps screen orientation changes snappy.'
    ]
  },
  {
    date: '2026-11-23', title: 'Desktop 1.1.99, Android 1.2.04, iPad 1.1.21 & Website: Freeform Multi-Overlays in Layout, Remove-All Overlays, and Click-to-Slice Edit Layout', for: ['website', 'app', 'android', 'ipad'], app: '1.1.99', android: '1.2.04', ipad: '1.1.21',
    items: [
      '🧩 Sticker-style freeform overlays in 2 · Layout (Your frames & Frame collage): uploaded PNG overlays now start small with their natural aspect ratio so you can add multiple overlays, drag to move, resize from corners or slider, rotate from the top handle or slider, Duplicate to copy onto another strip, bring to front, or toggle Fit full frame — plus Canva Free outer-white knockout that keeps white inside outlines.',
      '🧹 Apply & Remove overlays across all frames: alongside Apply to all frames, a Remove overlays from all frames button lets you clear overlays across every uploaded frame in one step.',
      '📐 On-demand Edit layout slicing: uploaded frames stay whole by default and only slice into cuttable sections when you explicitly click Edit layout (with Clear sections to return to a whole frame anytime).'
    ]
  },
  {
    date: '2026-11-23', title: 'Android 1.2.03 & Website: Test guest payments in the free trial & easier DIY payment/lighting setup', for: ['website', 'android'], android: '1.2.03',
    items: [
      '🧪 Test guest payments in the free web trial: The free web trial now unlocks Guest payments in Setup so you can try coin/bill acceptors and your own QR payment setup in Chrome or Edge before renting.',
      '📄 Simpler DIY setup guide on /cash-acceptor/: Added 1-click file downloads, copy buttons, and a quick 2-minute dashboard guide with no command-line tools needed.',
      '📱 Android custom payment server fix: Fixed Android offline apps so your own custom payment server link connects smoothly without being blocked.'
    ]
  },
  {
    date: '2026-11-23', title: 'Desktop 1.1.98, Android 1.2.02 & iPad 1.1.20: Welcome-Matched QR Screen, Idle Video Sound, Offline Trial & Cash Acceptor', for: ['website', 'app', 'android', 'ipad'], app: '1.1.98', android: '1.2.02', ipad: '1.1.20',
    items: [
      '✨ Welcome-matched QR & sharing screen + clean guest flow: The QR & sharing screen now matches your custom Welcome screen theme, with the photobooth4u logo removed from active session and guest screens.',
      '🎬 Idle video sound toggle & iPad USB camera fix: Added an optional sound toggle for Welcome videos, fixed a black preview on iPad external USB cameras, and kept the event name editable inside Share.',
      '🖼️ Custom PNG overlays on Your frames: Add PNG overlays directly onto uploaded frames while keeping white doodles inside artwork intact.',
      '🪙 Offline app free trial & coin/bill cash acceptor: Try the offline Laptop, Android, and iPad apps with a trial code, connect a Bluetooth or USB coin/bill cash acceptor box, or connect your own PayMongo QR payment setup.'
    ]
  },
  {
    date: '2026-11-23', title: 'iPad 1.1.19: Silky-smooth live camera & filters on iPad A16 and Center Stage iPads', for: ['ipad'], ipad: '1.1.19',
    items: [
      '⚡ Faster, smoother iPad A16 & Center Stage camera: Live preview runs smoothly at full speed without lag while still capturing sharp high-resolution photos.',
      '🔄 No more 1-second stutter in portrait mode: Fixed camera rotation hiccups and smoothed out layout updates so movement feels instant.',
      '🎨 Smoother live filters & non-fullscreen previews: Live filters run smoothly without slowing down the screen, and viewfinder resolution choices in Setup apply cleanly.'
    ]
  },
  {
    date: '2026-11-23', title: 'Desktop 1.1.97, Print Helper 1.1.20, Android 1.1.101 & iPad 1.1.18: HiTi & Dye-Sub 2×6 Auto-Cut, Secondary Printer & Direct USB Canon SELPHY', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.97', android: '1.1.101', ipad: '1.1.18', helper: '1.1.20',
    items: [
      '✂️ New Secondary 2×6 Split Strips Printer card in Print settings: Assign Printer 1 to full 4×6 prints and a second printer slot to 2×6 cut strips (each with its own Lightness, Colour Correction, Edges, and paper slot) plus 1-tap test buttons.',
      '🖨️ Smarter HiTi, DNP & Citizen photo printer support (Windows & Mac): Automatically switches between full 4×6 and 2×6 cut paper modes, preserves your printer finish and color settings, prevents thin white edge hairlines, and pairs 2×6 strips neatly onto 4×6 sheets.',
      '📱 iPad & Android Print Station split routing: Choose separate printers for full 4×6 prints and 2×6 cut strips on /print-station/ with updated step-by-step HiTi setup tips on /how-to-print-hiti/.',
      '🔌 Direct USB Canon SELPHY printing (Windows & Mac Laptop App): Print straight to a Canon SELPHY (CP820–CP1500) over USB even when no system printer driver is installed.'
    ]
  },
  {
    date: '2026-11-22', title: 'Desktop 1.1.96, Android 1.1.100 & iPad 1.1.17: In-Place Edit Layout for Multi-Section & 4-in-1 Frames', for: ['website', 'app', 'android', 'ipad'], app: '1.1.96', android: '1.1.100', ipad: '1.1.17',
    items: [
      '📐 New Edit Layout mode for 4-in-1 and multi-section custom frames: Tap Edit layout right under your uploaded frame to slice, drag, and rotate individual sections (such as Polaroid, Mini Wallet, or Mini Photo Strips) inside one 4×6 sheet.',
      '🔒 Exact print sizes stay locked with zero stretching: Rotating a sideways section keeps its photo window aligned with gentle edge snapping, clean layering, 1-tap Reset layout, and automatic saving.'
    ]
  },
  {
    date: '2026-11-22', title: 'Android 1.1.99 & iPad 1.1.16: Epson L8050 Wi-Fi / Wi-Fi Direct printing fixes & built-in Wi-Fi Printer Test', for: ['website', 'android', 'ipad'], android: '1.1.99', ipad: '1.1.16',
    items: [
      '🖨️ Fixed Epson L8050 and other Wi-Fi photo printers refusing to print after the glossy update: Printers now receive paper type and quality settings cleanly, sleeping printers wake and retry automatically, and Wi-Fi Direct connections are found first.',
      '🔎 New built-in offline Wi-Fi / Wi-Fi Direct Printer Test (Setup → Printer → Wi-Fi / Wi-Fi Direct Printer Test, and /printer-test/): Checks printer compatibility without wasting paper, prints a 1-sheet sharpness and edge ruler test, warns if a job stalls, and lets you copy a full support report offline.'
    ]
  },
  {
    date: '2026-11-22', title: 'Desktop 1.1.95, Print Helper 1.1.19, Android 1.1.98 & iPad 1.1.15: Canon EOS 1500D SD Card + Rear Screen Live View & 2-Step Picker', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.95', android: '1.1.98', ipad: '1.1.15', helper: '1.1.19',
    items: [
      '📷 Canon EOS 1500D / 2000D / Rebel T7 support: Keeps saving backups onto the camera SD card while sending photos to the laptop, and keeps the live preview visible on both the camera screen and the booth screen.',
      '🎨 2-Step Black & White vs Coloured Layout Picker: When Separate B&W and colour prints is on, guests pick B&W designs or Coloured designs first and then pick their layout — synced across external guest screens too.',
      '🔄 Rotate individual photo spots (90° / 180° / 270°), auto-section 4-in-1 layouts, and build landscape collages.',
      '📱 New interactive 360 Booth guides (/how-to-360/dslr/ and /how-to-360/iphone/) plus iPhone/iPad 360 Arm Camera downloads on /downloads/.'
    ]
  },
  {
    date: '2026-11-22', title: 'Desktop 1.1.94 + Print Helper 1.1.18: 360 Booth for DSLR / Mirrorless, Capture Card & GoPro with Tablet Motion Trigger', for: ['website', 'app', 'helper'], app: '1.1.94', helper: '1.1.18',
    items: [
      '🌀 New Record 360 tab in the 360 Desk: Connect a Canon, Nikon, GoPro, or capture card on your 360 arm alongside a Windows tablet or laptop and save clips straight into your 360 Inbox with automatic speed effects, music, overlays, Live Wall cues, and QR sharing.',
      '⚙️ In-app camera video exposure controls: Adjust Shutter Speed (with 1/125 and 1/250 action presets), Aperture, ISO, White Balance, and Autofocus right inside the booth on Canon and Nikon cameras.',
      '📐 Automatic spin motion trigger: Surface Pro and Windows 2-in-1 tablets on the arm can start recording automatically when the arm spins and stop after a set time or when the arm stops, alongside iPhone/iPad Arm Sensor and remote clicker triggers.',
      '📦 Smooth large video transfers: High-frame-rate 360 clips transfer smoothly with a live progress bar so large recordings never freeze the app.'
    ]
  },
  {
    date: '2026-11-22', title: 'Desktop 1.1.93, Android 1.1.97 & iPad 1.1.14: in-app All Photos Reprint Pop-up, glossy defaults & steady preview', for: ['website', 'app', 'android', 'ipad'], app: '1.1.93', android: '1.1.97', ipad: '1.1.14',
    items: [
      '🖨️ New in-app Browse & Reprint gallery and pop-up: Tap All photos → Browse & Reprint to reprint earlier photos right inside the app without a system print pop-up. Switch printer, paper size, and copies on the spot.',
      '🛠️ Fixed gallery reprinting inside the Android app, iPad local gallery, private online galleries, and web browsers without Print Helper.',
      '✨ Glossy photo paper & Best quality by default: The laptop app and direct Wi-Fi/USB printers now start on glossy photo paper and best quality for borderless photo printers (any setting you pick manually still wins).',
      '📐 Steady Setup preview: Switching paper sizes across all 22 built-in layouts keeps the sheet centered at its true shape without jumping or shifting buttons.'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.92: fix blank booth screen on startup in 1.1.91, plus 3-mode Final Shots Slideshow GIF', for: ['website', 'app'], app: '1.1.92',
    items: [
      '🛠️ Fixed Desktop 1.1.91 failing to show the booth screen on startup and added an automatic build check so incomplete app builds cannot be released.',
      '🖼️ Final Shots Slideshow GIF now offers 3 slide frames: Polaroid card, Event design / my template (each photo framed in your 1-photo design), and Event layout, still photos (photos drop into your strip or grid one by one).'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.91, Print Helper 1.1.17, Android 1.1.96 & iPad 1.1.13: fix Canon 1300D zoom-in, Slideshow GIF & consistent print brightness', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.91', android: '1.1.96', ipad: '1.1.13', helper: '1.1.17',
    items: [
      '📷 Fixed Canon EOS 1300D (and other Canon cameras) zooming in after each shot: The booth automatically keeps the camera on full 3:2 framing while connected (and restores your camera setting afterwards) so the live preview matches the saved photo.',
      '🖼️ Final Shots Slideshow GIF mode: Turn guests’ final photos into a cross-fading slideshow on Polaroid-style cards or inside your event’s own design.',
      '📐 Tighter custom-frame framing & accurate review previews: Reduced hidden edge crop inside custom frames from ~8% to ~1.6% so heads and edges are not unexpectedly clipped.',
      '🖨️ Fixed occasional dark prints or lost print settings: Lightness and colour tweaks no longer reset when refreshing printers, and Windows printing retries automatically if the printer queue is briefly busy.',
      '⚡ Better timing for entry-level Canon cameras (1200D/1300D/1500D) and updated Canon flash guide tips.'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.90 + Print Helper 1.1.16: Canon EOS 60D / 6D capture fix, external flash sync & faster sessions', for: ['website', 'app', 'helper'], app: '1.1.90', helper: '1.1.16',
    items: [
      '📸 Fixed Canon EOS 60D and 6D cameras failing to take photos when connected to a laptop, and improved handling for RAW+JPEG so photos download reliably.',
      '⚡ Reliable external flash & studio strobe sync on Canon DSLRs: The camera pauses live view briefly during the "Pose" moment so hot-shoe flashes and studio strobes fire cleanly in sync with the shutter.',
      '🚀 Faster between shots and after the last shot: Reduced wait checks between photos so the booth moves straight to the Review and Result screen faster.',
      '🔌 Swapping between different Canon camera bodies resets camera settings cleanly, and unplugged cables are detected immediately.'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.89: the Windows camera part starts again, clearer webcam messages, and Photoman shows your framed photo', for: ['website', 'app'], app: '1.1.89',
    items: [
      '📷 Fixed: on Windows the camera part (DSLR / mirrorless control) never started in 1.1.87 and 1.1.88 ("The camera part could not start ... 127.0.0.1:0"). It starts again. Update, then reopen the app.',
      '🔎 If Windows does not answer the request for its list of webcams (a virtual camera driver such as Camo, EOS Webcam Utility or DroidCam is the usual cause), the booth now says so and what to switch off, instead of a helper error. When a webcam is busy, it names the app that is using it.',
      '🔁 The Camera step in Setup now has a Try again button under the camera message (before, only the guest screen had one).',
      '🖼️ Photoman: the Live Output Preview now shows the photos Auto-frame has received (the other spots stay sample) and, after a print, the finished framed print ("Just made · Session #N"), instead of going back to the sample.',
      '☝️ Photoman: Auto-frame no longer takes your hand-picked photos in arrival order. It waits 30 seconds after your last tap, and the hint shows "You picked 2 of 4".'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.88 + iPad 1.1.12: 360 Motion Trigger — starts recording by itself when the arm spins', for: ['website', 'app', 'ipad'], app: '1.1.88', ipad: '1.1.12',
    items: [
      '🌀 360 Motion Trigger: Mount an iPhone or iPad on the spinning arm and it automatically starts recording the moment the arm spins, then stops when the arm stops or after your chosen duration (3–60 seconds). No connection to the 360 motor needed.',
      '🎯 Guided sensitivity setup: A quick "Hold Still → Spin Arm" step calibrates start and stop speeds for your spinner, alongside a manual slider, cooldown, and 30/60/120 fps options.',
      '🆓 Free companion mode: On the iPad app’s activation screen, tap "360 Arm Camera (Free Companion)" and scan the QR in the laptop’s 360 Desk — uses no extra device slot.',
      '💻 Live status in 360 Desk: See the Arm Phone’s live spin state and battery with Start, Stop, and Calibrate controls while the guest TV shows "360 SPINNING". Clips transfer over booth Wi-Fi and wait safely if the laptop disconnects.',
      '📱 iPad 1.1.12 adds the new 360 Arm Camera screen with wide/standard/front lens switching, tap-to-focus, exposure/focus lock, and an accidental-tap screen lock.'
    ]
  },
  {
    date: '2026-11-21', title: 'iPad 1.1.11: fix portrait split/shifted camera preview and countdown frame lag', for: ['ipad'], ipad: '1.1.11',
    items: [
      '📸 Fixed iPad portrait camera preview bug: Fixed the issue where the camera preview could split or shift off-center with a black gap during countdowns.',
      '⚡ Smoother countdown & live filters: Live filters no longer pile up or lag during the countdown, and GIF/boomerang frame capture runs smoothly.',
      '🪟 Cleaner between-shot photo review: The live camera hides cleanly while reviewing each taken shot and stays aligned if the iPad rotates or resizes.'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.87 + Android 1.1.95 + iPad 1.1.10 + Helper 1.1.15: Photoman Studio Workspace, Template Maker & Canon Fixes', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.87', android: '1.1.95', ipad: '1.1.10', helper: '1.1.15',
    items: [
      '🎨 Photoman Template Maker: Build separate Photographer Desk templates (4R, 5R, 2×6 Strip, Square) with presets, draggable/tiltable photo spots, text layers, studio logos, and frame punch-out without changing your main booth design.',
      '🪟 Dedicated Photoman Studio & Pop-Out Window: Full-screen Photographer Studio workspace with instant previews (Framed + QR vs Print Original), guest QR card, helpful (?) tips, and live sync when popped out into its own window or tab.',
      '📸 Better Canon manual-focus & flash support (Desktop 1.1.87 + Print Helper 1.1.15): Skips autofocus pauses when the lens switch is set to MF and shows clear reminders for external flash and studio strobe camera settings.'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.86 + Android 1.1.94 + iPad 1.1.9 + Helper 1.1.14: Photographer desk templates, B&W / colour split, Camera check & direct printing', for: ['website', 'app', 'android', 'ipad', 'helper'], app: '1.1.86', android: '1.1.94', ipad: '1.1.9', helper: '1.1.14',
    items: [
      '📷 Photographer desk (Photoman): choose a template (the booth’s layout, Solo or any built-in layout, or an uploaded frame) without changing the booth’s own layout or paper, pick how photo spots fill (a photo per spot or one photo fills every spot), and enable Auto-frame to frame new arrivals automatically.',
      '📱 Phone control (laptop app): the Photoman desk’s phone page now syncs live state and lets you pick photos, change template, Make print + QR, Print copy, and move to the Next guest right from your phone.',
      '🧾 B&W / colour print split (opt-in, Setup → Layout): optional switch to tag B&W (thermal) vs Colour layouts and frames, and route each kind to its own printer in Setup → Printer. Off by default.',
      '🎛️ Cleaner Setup tabs & Camera check: Camera and Printer are now separate steps, Text sits inside Design, and Camera check reads your exposure settings and lets you apply suggested shutter, aperture and ISO to a Nikon over USB (Desktop, Android, Print Helper 1.1.14).',
      '🖨️ Built-in driverless USB and Wi-Fi printing on Laptop (no extra printer setup needed for many models), plus automatic printer re-discovery and print-problem alerts on iPad.'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.85 (Win/Mac): the camera shoots once, at the shutter sound and flash (Nikon and Canon), with a guide for Canon', for: ['website', 'app'], app: '1.1.85',
    items: [
      '📸 Windows laptop app, Nikon and Canon over USB: the camera now takes ONE real photo, at the moment of the shutter sound and flash. Before, the app fired the shutter early to make up for the camera’s delay, so a Nikon clicked at “2” or “1”, and a live-view picture sat in the strip until the real photo replaced it. Both are gone. If the camera fails, the live-view picture from the shutter moment is still used, so a session never ends with a missing photo.',
      '🎯 To keep the photo close to the flash, a Nikon or a newer Canon (6D and similar) is focused during the last seconds of the countdown, and the shot then fires without focusing again. If a Canon ever gives no photo that way, it goes back to focusing inside the shot for the rest of the run. An older Canon (60D and similar) cannot focus beforehand, so its photo is taken a moment after the flash. Sony and the Mac / tablet camera parts still fire early by the delay they measured, as before, but they too no longer put a live-view picture in the strip first.',
      '⏱️ Canon: when the first shutter press does nothing (for example it could not focus), the app now waits about twice the camera’s own delay (3.5 to 4.5 seconds at least) before pressing again, instead of 6 or 8 seconds. A “busy” answer to that second press no longer fails the shot.',
      'ℹ️ New Canon guide (Setup → Camera, a blue “Canon tip” box): it says when the photo comes after the flash because the lens focuses inside the shot (slide the lens switch from AF to MF and focus once on the spot where guests stand), when photos still go through the SD card (use a fast card, JPEG only), and, when a photo was not taken, a short checklist (lens switch, mode dial, SD card lock, closed menu). The “after the flash” tip also shows once on screen after two late photos in a row.',
      '🧪 Not tried on a real Nikon or Canon yet. Please tell us how the photo timing feels, and send camera.log (in the photobooth4u folder under %APPDATA%): each Canon photo line says whether it was focused beforehand and how long the camera took.'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.84 (Win/Mac): Epson L8050 4×6 borderless follows the driver’s Borderless Settings (Auto Expand Std / Med / Min, or Retain Size)', for: ['website', 'app'], app: '1.1.84',
    items: [
      '🖨️ Windows laptop app, Epson L8050: the driver’s Printing preferences > Borderless > Settings has a slider (Std / Med / Min) and “Retain Size”. They change how far the driver enlarges a borderless page: Std 5.3%, Med 2.6%, Min 1.4%, and Retain Size not at all. The app drew every picture for Std, so a driver on Med or Min left a white edge, and Retain Size left a white strip of about 3 mm along the right and bottom and cut the left and top. The app now reads that setting and draws the picture for it.',
      '⚠️ Retain Size cannot print edge to edge from the app (the page is smaller than the area the printer prints on). The picture now covers the left and top edges, and the booth says so: choose Auto Expand with the slider on Std in Printing preferences > Borderless > Settings. That is also what a client on Retain Size with a white strip along two sides needs.',
      '🧪 Measured on the driver’s file-port queue (no paper): where the picture lands for each setting matches the model. Not tried on a real L8050 sheet yet: print the Edge test and tell us how the edges look.'
    ]
  },
  {
    date: '2026-11-21', title: 'Desktop 1.1.83 (Win/Mac): Canon photos reach the booth faster, with a shorter wait between shots', for: ['website', 'app'], app: '1.1.83',
    items: [
      '📸 Canon cameras on a Windows laptop (60D, 6D and the like): the camera now sends each photo straight to the laptop instead of saving it on its SD card first. That removes most of the “Saving” wait after each shot, and RAW + JPEG no longer slows it down. The photo is the same full-size JPEG as before. When the booth lets go of the camera it puts “save to card” back, so photos you take on the camera itself are still saved.',
      '⏱️ Shorter wait between shots with a USB camera: the pause set in Setup → Photos now counts from the flash, not from the moment the photo arrives, so guests no longer wait for the camera and then wait the full pause again. The photo stays up for at least 2 seconds (or the whole pause, if you set it shorter) so guests can look at it or press Retake. Tap-to-continue and webcams work as before.',
      '🛟 If a Canon does not accept the new setting, or its photos stop arriving, the app goes back to saving on the card by itself and the shot still goes through.',
      '🧪 Not tried on a real Canon yet: please time “Saving” on a 60D or 6D and tell us. The camera log (camera.log in the photobooth4u folder under %APPDATA%) says “sent to computer” for each photo that took the new route.'
    ]
  },
  {
    date: '2026-11-20', title: 'Desktop 1.1.82 (Win/Mac) + Android 1.1.93: the tablet guest screen mirrors like the booth, and speaks, beeps and clicks by itself', for: ['website', 'app', 'android'], app: '1.1.82', android: '1.1.93',
    items: [
      '🗣️ With a tablet guest screen connected, the voice countdown (“Get ready… Three, Two, One… Smile!”) is now said by the tablet, not the laptop. Setup → Session → Voice lists the tablet’s own voices while it is connected (Tagalog only if the tablet has a Filipino voice). With no tablet, or a tablet with no voice, the laptop speaks as before.',
      '🔊 The countdown beeps, the “Pose” chime, the start chime and the shutter click now come out of the tablet too, and the laptop stays quiet. Your own uploaded shutter and beep files are sent to the tablet as well. If the tablet’s sound is not ready yet (a browser that wants one tap first), the laptop plays them as before.',
      '📸 New built-in shutter sound: a camera-style “ka-chak” (clack, second clack, soft thump) instead of one plain click. You can still upload your own in Setup → Session → Sound.',
      '🪞 Android tablet app 1.1.93: Mirror view in Setup → Camera now applies to the tablet’s own camera picture whichever camera is used. Before, the tablet only mirrored its front camera, so Mirror On did nothing on the rear camera. “Auto” follows the side the tablet reports, also after you flip the tablet camera. Update the tablet app for this one.',
      '🖨️ The tablet’s Print button shows “Printing, please hold…” in smaller letters so it fits inside the button.',
      '🧪 Not tried on a real tablet yet: please test the voice, the beeps, the shutter and Mirror, and tell us how they sound. The voice and the sounds need the new laptop app; Mirror and the tablet’s speech engine need the new tablet app too.'
    ]
  },
  {
    date: '2026-11-20', title: 'Desktop 1.1.81 (Win/Mac) + Android 1.1.92: Epson L8050 prints 4×6 borderless edge to edge', for: ['website', 'app', 'android'], app: '1.1.81', android: '1.1.92',
    items: [
      '🖨️ Windows laptop app, Epson L8050, 4×6 in with Borderless on: the printer’s Windows driver enlarges the page about 5% past the paper, so the edges of the picture were cut off (about 2.5 mm on the left and right, 3 mm at the top and 4.5 mm at the bottom). The app now draws the picture smaller and a little higher so it lands on the sheet edge to edge, with about 0.5 mm to spare. Other paper sizes are not changed.',
      '🖨️ Android app, Epson L8050, 4×6 in with Borderless on (USB or Wi-Fi): the printer started the picture about 2.7 mm to the left of the sheet, which left a white strip along one side and cut off the other side. The picture is now sent on a page the size of the printer’s own print area, so it lands on the sheet. If you moved Print settings → Edges by hand to fix this, set them back to 0.',
      '🧪 We could not try either change on a real L8050 sheet yet: please print a test and tell us how the edges look. Use glossy photo paper and tick Borderless in Print settings. The iPad app is not changed.'
    ]
  },
  {
    date: '2026-11-20', title: 'Desktop 1.1.80 (Win/Mac): the tablet guest screen now really gets its screen from the booth (photo after every shot, QR codes, QR pop-up, your sizes), and an Epson L8050 on Windows prints on glossy photo paper by default', for: ['website', 'app'], app: '1.1.80',
    items: [
      '🐞 Fixed: since the tablet guest screen (Laptop Guest + Camera Bridge) was first released, the booth could not build the screen it sends to the tablet. It called a function the booth does not have, and the error was hidden. So the tablet only showed the camera and the countdown. It never got the photo after each shot, the finished photo with its QR code, the QR pop-up, Print and Done, the layout choice, the welcome screen or your screen sizes. All of these now reach the tablet, the same as on the laptop’s own guest screen. After updating the laptop, pair the tablet again.',
      '🛠 If one part of the tablet screen cannot be built, the rest still goes to the tablet, and Setup → Guest screen → Tablet Bridge now says which part failed instead of failing silently.',
      '🖨️ Windows laptop app, Epson L8050: the printer’s Windows driver starts on Plain paper and Standard quality, so photos came out soft and dull unless a paper type was picked. The app already asks for Best quality; it now also asks for Epson Photo Paper Glossy when no paper type is picked. Choose another paper type (Plain paper included) in Print settings and that one is used instead. An iPad that opens the booth from this laptop (Setup → Share & start) prints through the same driver and gets the same result.',
      '🧪 We could not try the L8050 change on a real printer yet: print a test and tell us how it looks. Load glossy photo paper, or choose Plain paper in Print settings.'
    ]
  },
  {
    date: '2026-11-20', title: 'iPad 1.1.8: print straight to a Wi-Fi photo printer that is not AirPrint (Epson L8050)', for: ['ipad'], ipad: '1.1.8',
    items: [
      '🖨️ iPad app: A Wi-Fi photo printer that is not AirPrint (for example an Epson L8050 that only works with Epson Smart Panel) can now be used. In Setup → Printers, type the printer’s IP address and tap Add. The iPad checks the printer and shows it as Photo with its own name within a few seconds. Tap it to select it, then Test print. The iPad and printer must be on the same Wi-Fi, and tap Allow if the iPad asks for Local Network access.',
      '🎚️ For an Epson L8050 the Quality and Paper menus are available (High / Normal / Draft, and Glossy / Semi-gloss / Matte / Plain paper), and it prints on High quality, glossy photo paper unless you choose otherwise.',
      '⚠️ Please run a test print first; printers that do not support standard network photo printing cannot be added this way.',
      '🔢 Fixed the iPad app reporting its version number accurately when checking for updates.'
    ]
  },
  {
    date: '2026-11-19', title: 'Desktop 1.1.79 (Win/Mac) + Android 1.1.91: the tablet guest screen now matches the booth screen, and Epson L8050 over USB prints High quality on glossy photo paper', for: ['website', 'app', 'android'], app: '1.1.79', android: '1.1.91',
    items: [
      '🖨️ Android app, Epson L8050 over USB: the printer does not list its print qualities or paper types over USB, so the app sent none of them and every job came out on the printer’s own default (plain paper, standard quality), and the Quality and Paper menus never appeared. The app now asks for the quality and paper you pick anyway, the menus are there (High / Normal / Draft, and Glossy / Semi-gloss / Matte / Plain paper), and the L8050 prints on High quality, glossy photo paper unless you choose otherwise. The app also recognises the L8050 by its name. We could not try this on a real L8050 yet: please print a test and tell us how it looks.',
      '📸 Tablet as the guest screen (Laptop Guest + Camera Bridge): the photo the booth shows after each shot (Setup: show each photo after it is taken) now shows on the tablet too, with Retake and Next photo.',
      '🔳 The QR pop-up (Setup → Step 7 “Show the QR code in a pop-up”) now works on the tablet: the finished photo on its own for a few seconds, then a card with a big QR code, Print and Done. With “no QR code” the card holds Print and Done only.',
      '📐 The screen sizes you set (Display & monitor size, and “Resize on the guest screen”) now apply to the tablet: the countdown, the buttons and the photo strip follow your sizes and see-through levels, with a live preview on the tablet while you resize.',
      '🛡️ The tablet screen is steadier: each part (photo, QR code, buttons) is drawn on its own, a slow update can no longer replace a newer one, and one guest’s photo is never shown in place of the next guest’s.',
      '🔌 Setup → Guest screen → Tablet Bridge now says which link the tablet is using (Wi-Fi, laptop hotspot, USB tethering / Ethernet, or USB cable), and a numbered Ethernet adapter (how Windows names USB tethering) is listed first in the pairing QR. A cable is steadier than venue Wi-Fi.'
    ]
  },
  {
    date: '2026-11-19', title: 'Desktop 1.1.78 (Win/Mac) + Android 1.1.90 + iPad 1.1.7: offline-first cloud sync for Saved Profiles, My Themes, event setups and uploaded frames across all devices, plus smoother thermal receipt prints', for: ['website', 'app', 'android', 'ipad'], app: '1.1.78', android: '1.1.90', ipad: '1.1.7',
    items: [
      '☁️ Saved Profiles, My Themes, current event Setup and uploaded frames/logos/stickers/backdrops/sounds now sync automatically across the laptop app, Android tablet app, iPad app and web booth whenever connected to Wi-Fi — while keeping offline event operation 100% instant and unaffected.',
      '🖼️ All frames, logos, stickers and backdrops used inside synced Saved Profiles and My Themes are automatically downloaded and cached on the device while on Wi-Fi, so you can switch profiles offline at the venue with no internet.',
      '🔒 Each device now keeps its own 4-digit Lock PIN, voucher batches and print counts separately on that device (Admin’s Reset PIN still unlocks any device).',
      '🧾 Thermal receipt layout: removed the grainy preview dithering in Setup and upgraded thermal print tone, shadow detail and smooth dot shading for sharper receipt prints.'
    ]
  },
  {
    date: '2026-11-19', title: 'Desktop 1.1.77 (Win/Mac): the camera menu no longer freezes on laptops where Windows never lists the cameras, so the tablet camera starts', for: ['website', 'app'], app: '1.1.77',
    items: [
      '📷 On some laptops Windows never answers when the booth asks it for the list of cameras (a virtual camera such as Camo or EOS Webcam Utility with nothing behind it can do this). The booth waited for that answer forever, so the Camera menu stayed empty, no camera started, and “Use tablet camera” did nothing. The booth now waits a few seconds, then carries on with the cameras it knows.',
      '📲 The tablet camera (Laptop Guest + Camera Bridge) now starts as soon as the tablet is paired, without waiting for the laptop’s own camera list, and the “Use tablet camera” button starts it straight away and says if it is slow to start.'
    ]
  },
  {
    date: '2026-11-19', title: 'Desktop 1.1.76 (Win/Mac) + Android 1.1.89: tablet as the booth camera keeps its live picture running, Epson Wi-Fi printing fallback, and failed prints reported', for: ['website', 'app', 'android'], app: '1.1.76', android: '1.1.89',
    items: [
      '🖨️ Android app, Epson ink-tank photo printers over Wi-Fi (L805, L3250, L8050, L18050 and similar): when the standard Wi-Fi print job fails, for example on a printer’s own Wi-Fi Direct network, the photo is now sent in Epson’s own print mode instead, the same way the app already sends over USB. Once it works for a printer, later prints in that session go straight to it. A photo that may already be printing is never sent twice.',
      '🩺 Printer reports (Admin): a print that fails, or a failed test print, is now always reported to Admin → Printer reports, even when “Send printer diagnostics” is switched off. Only the printer’s name, USB ID, paper size and the error message are sent; no photos, guest details or network addresses. With the switch on, everything is reported as before.',
      '📷 Tablet as the booth camera (Laptop Guest + Camera Bridge): when the laptop was not showing the tablet’s own preview, the tablet camera could send the laptop only one picture every few seconds, so the laptop’s live view stayed black (“Waiting for the camera…”). The tablet app now keeps its camera feed running at full speed all the time. Update the tablet to Android 1.1.89, then tell us how the live view looks.',
      '🖥️ Laptop app: Setup → Guest screen → Tablet Bridge now has a “Use tablet camera” button next to “Flip tablet camera”. The Camera menu hides itself when the laptop has only one camera, so if the tablet camera was not picked automatically there was no way to choose it by hand. The button picks it, remembers the choice, and says why if it cannot start.',
      '📲 Tablet app: “🖥️ Laptop Guest + Camera Bridge” is now the first item of the Operator Menu (long-press the booth screen). Before, it was only inside “Booth Mode & URL”.'
    ]
  },
  {
    date: '2026-11-19', title: 'Android 1.1.88: Canon G1010 prints with Canon’s own colours, sharper, borderless on 4x6, and a slowest Best quality', for: ['android'], android: '1.1.88',
    items: [
      'Canon PIXMA G1010 (and other G-series over USB), 4x6: colours no longer come out faded. The ink for every colour is taken from what Canon’s own Windows driver puts down (measured on matte photo paper, glossy photo paper and plain paper), including its bigger dots for deep colours, so reds, blues and dark backgrounds print with the same depth as from a PC.',
      'Sharper: in High and Best quality, on photo paper and when printing borderless, the booth now builds a true 600 dpi page (2400 x 3600) instead of a 300 dpi one, so the extra dots carry real picture detail. The dots are also placed the way Canon places them, so flat tones no longer show faint stripes.',
      'Borderless on 4x6 now works on the Canon: the picture fills the whole sheet and the rim the printer sprays past the edge repeats the picture’s own edge, so nothing is cut off and no white edge shows. Switch Borderless on in the printer settings.',
      'New Best quality (600 dpi, slowest): Canon’s own High setting, with finer drops. White margins in a design are skipped the way Canon’s driver skips them. Normal and Draft are unchanged.'
    ]
  },
  {
    date: '2026-11-19', title: 'Android 1.1.87: Canon G1010 prints sharper in High quality (600 dpi) and on photo paper', for: ['android'], android: '1.1.87',
    items: [
      'Canon PIXMA G1010 (and G-series printers over USB): the High (600 dpi) quality is back and now works. It sends the same page data that Canon’s own Windows driver sends at its Standard 600 dpi setting, checked command by command with the driver, for 4x6 prints on plain paper. Photo paper (glossy) and matte photo paper are sent the way Canon’s driver sends them too: cyan, magenta and yellow ink only, 600 dpi. Other paper sizes stay at 300 dpi. Normal and Draft are unchanged. Please test a print on your own printer and tell us how it looks.'
    ]
  },
  {
    date: '2026-11-19', title: 'Android 1.1.86: Canon PIXMA G1010 prints reliably over USB; Brother USB printers recognised', for: ['android'], android: '1.1.86',
    items: [
      'Canon PIXMA G-series over USB (G1010 / G2010 and similar): prints at 300 dpi, the mode a G1010 was tried and printed on. The “Best (600 dpi, beta)” quality is removed for Canon printers because a G1010 did not print at all with it; use Normal or Draft. Newer G-series (G3010 family) ask the printer which page language it takes, and there is a new “Canon print language” choice in the printer options (Automatic is right for almost everyone).',
      'Brother ink-tank printers (DCP-T series) are recognised over USB, and the printer options list more paper types (inkjet paper, Brother BP71 photo). A printer that needs its own driver now says so on screen, with its USB ID, so it can be set up or reported.'
    ]
  },
  {
    date: '2026-11-19', title: 'Desktop 1.1.75 (Win/Mac): sharper high-resolution prints, original DSLR solo photos & backup masters', for: ['website', 'app'], app: '1.1.75',
    items: [
      '🖼️ Sharper prints: Laptop prints now render at much higher print detail (up to 750–900 DPI at top quality) so text, faces, and borders print crisper.',
      '📷 Original DSLR solo shots: On the laptop app, upright DSLR and full-size webcam solo shots keep the camera’s own untouched full-size photo whenever no mirror, background swap, or filter is applied.',
      '🎯 Sharper Nikon & low-ISO photos: Nikon DSLRs now automatically shoot at high-quality fine JPEG, and well-lit shots skip extra smoothing so skin and eyelash details stay crisp.',
      '💾 Optional Master photo copies: Keeps a private full-quality copy of every finished print in a "Masters" folder for you (on by default on the laptop app, never shown to guests), with faster photo saving.'
    ]
  },
  {
    date: '2026-11-19', title: 'Desktop 1.1.74 (Win/Mac): fixes "Tap to start" not responding in 1.1.73', for: ['website', 'app'], app: '1.1.74',
    items: [
      '👆 Fixed: in Desktop 1.1.73 the "Tap to start" screen could not be clicked, so the booth never opened. A start-up error in the new tablet guest-screen code stopped the booth page from finishing loading on the laptop app. If you are on 1.1.73, update to 1.1.74 from the update prompt on that screen (your activation, designs and photos stay).'
    ]
  },
  {
    date: '2026-11-19', title: 'Helper 1.1.13: Windows camera check says what Windows sees when a camera is not found', for: ['website', 'helper'], helper: '1.1.13',
    items: [
      '🔍 When the Windows helper cannot find a camera, it now checks Windows’ USB list and says what it found instead of only "No camera found": a camera whose driver did not start, one Windows is still setting up, one that is disabled in Device Manager, or a USB device Windows could not read. Each message says what to try.',
      '📝 The camera log now lists every camera-maker USB device Windows sees, with its device type, driver and Device Manager problem code, so a camera that shows up in Device Manager but not in the booth (for example a Canon EOS 1300D) can be traced from the Windows camera test report.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.73 (Win/Mac) + Android 1.1.85: Tablet Guest Screen + Camera Bridge & Guest Print Options', for: ['website', 'app', 'android'], app: '1.1.73', android: '1.1.85',
    items: [
      '📱 Tablet Guest Screen + Camera Bridge: Pair an Android tablet via QR over USB cable or laptop Wi-Fi to use the tablet as both the live Guest Screen and the booth camera.',
      '📷 Smooth guest live view & sharp photos: The tablet shows a smooth live camera preview behind the Guest Screen while sending full-quality photos straight to the laptop.',
      '🖨️ Guest Screen Print & Copies options: Both the paired tablet Guest Screen and extended-monitor Guest Screen now let guests tap Print, pick how many copies they want, see remaining print limits, and tap Done.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.72 (Win/Mac) + Helper 1.1.12: Canon EOS 1300D / Rebel T6 USB detection fix', for: ['website', 'app', 'helper'], app: '1.1.72', helper: '1.1.12',
    items: [
      '📷 Fixed Canon EOS 1300D / Rebel T6 / Kiss X80 not showing up: Resolved an issue where Windows listed these cameras as a generic USB device so the booth could not see them.',
      '🔍 Automatic Canon recognition: The booth now spots Canon cameras by their USB hardware signature even when Windows gives them a generic name, and retries connection cleanly on plug-in.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.71 (Win/Mac) + Android 1.1.83 + iPad 1.1.6: Camera preview between shots & live view hold', for: ['website', 'app', 'android', 'ipad'], app: '1.1.71', android: '1.1.83', ipad: '1.1.6',
    items: [
      '📷 Camera live view hold: camera live view now stays running through all shots and after the final shot until the result screen opens (eliminates premature camera sleep/blackout after last shot).',
      '🖼️ Between-shots review: still-image photo review with Retake option displays seamlessly between photos, and the full strip review screen allows retaking shot 3 before saving.',
      '🔋 Preserved battery saving: camera automatically goes to sleep during guest review and sticker decoration phase to preserve camera battery life.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.70 (Win/Mac) + Android 1.1.82 + iPad 1.1.5: iPad front camera & live preview fix', for: ['website', 'app', 'android', 'ipad'], app: '1.1.70', android: '1.1.82', ipad: '1.1.5',
    items: [
      '📱 iPad live camera preview fix: Fixed the black screen during photo sessions on iPad so the live camera view always shows clearly.',
      '📷 iPad Center Stage & Ultra-Wide front camera: The iPad app now discovers and uses the wide-angle Center Stage front camera on newer iPads (10th-gen / A16).',
      '⚡ Smooth real-time preview: Removed the 1-second lag and blank preview issue in Setup Step 4 for a smooth, responsive camera feed.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.69 (Win/Mac) + Android 1.1.81 + iPad 1.1.4: Smoother Canon EOS M50 II live view over USB', for: ['website', 'app', 'android', 'ipad'], app: '1.1.69', android: '1.1.81', ipad: '1.1.4',
    items: [
      '🎞️ Smoother live view with every USB camera in the app: the booth now asks for the next picture while the current one is being drawn, so the camera is never left idle between frames.',
      '📷 Canon EOS (M50 Mark II and others) on Android & iPad: the camera is checked for news every 6 s instead of 2 s while live view runs (no more small hitch), and a busy camera is asked again right away.',
      '📊 Live view speed and picture size are now recorded in the camera log so any lag can be checked easily.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.68 (Win/Mac) + Android 1.1.80 + iPad 1.1.3: More reliable Sony A7 III USB & iPad capture card support', for: ['website', 'app', 'android', 'ipad'], app: '1.1.68', android: '1.1.80', ipad: '1.1.3',
    items: [
      '📷 More reliable Sony A7 III USB connection (Windows, Mac, Android & iPad): Connects more consistently, retries automatically when the camera is briefly busy, and resets properly when opened or closed.',
      '⚙️ Steady Sony settings & startup: Applies single-shot and save-to-computer settings cleanly without errors during the first few seconds after plugging in.',
      '🍎 Better Mac Sony USB stability: Keeps the connection alive when idle and detects unplugged cables right away.',
      '🎥 iPad HDMI capture card stability: Takes snapshots smoothly from external HDMI capture cards without freezing and recovers automatically if a connection hiccups.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.67 (Win/Mac) + Android 1.1.79 + iPad 1.1.2: More reliable Sony A6400 & Alpha USB camera support', for: ['website', 'app', 'android', 'ipad'], app: '1.1.67', android: '1.1.79', ipad: '1.1.2',
    items: [
      '📷 Better Sony A6400 & Alpha USB support (Windows, Mac, Android & iPad): More reliable camera handshake and automatic setup for single shooting and saving photos straight to the booth.',
      '👁️ Faster, glitch-free Sony live view: Ignores blank warm-up frames and broken frames so the live camera view looks clean and steady.',
      '🖼️ Reliable RAW + JPEG & Android USB transfers: Skips unneeded RAW files cleanly and transfers full photos reliably on Android tablets.',
      '🍎 Better Windows & Mac Sony fallback: Windows automatically uses an alternate USB mode if the standard driver blocks the camera, and the Mac app now supports the same camera helpers and deep sleep behavior.'
    ]
  },
  {
    date: '2026-11-18', title: 'iPad app 1.1.1: Faster built-in iPad camera, smoother Video Guestbook & 1st-photo timer fix', for: ['ipad'], ipad: '1.1.1',
    items: [
      '⏱️ 1st-photo countdown timer saves properly: Your custom 2–60 second first-photo timer now saves and restores reliably across reloads and cloud sync.',
      '📷 Zero-lag built-in iPad camera & capture cards: Uses the iPad’s native camera engine for instant live preview, filters, and crisp photos (including HDMI capture cards on iPadOS 17+).',
      '🎥 Smoother Video Guestbook with sound: Records smoother video messages with all 15 looks and microphone audio.',
      '🔌 Stronger USB DSLR support: Automatically rescans connected cameras and shows clearer Canon M50 setup tips if a connection gets stuck.'
    ]
  },
  {
    date: '2026-11-18', title: 'iPad app 1.1.0: Zero-lag built-in iPad camera, smoother Video Guestbook & Canon M50 USB fix', for: ['ipad'], ipad: '1.1.0',
    items: [
      '📷 Zero-lag built-in iPad camera & capture cards: Switched from the slower browser camera to the iPad’s native camera engine for instant live preview, smooth filters, and fast capture.',
      '🎥 Smoother Video Guestbook with sound: Records crisp video messages with all 15 looks and microphone audio without preview lag.',
      '🔌 Stronger USB DSLR support: Automatically rescans connected cameras and shows clearer Canon M50 setup hints.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.66 + Android 1.1.78: Real-time branded card sync, direct preset selection & color profile enhancements', for: ['website', 'app', 'android'], app: '1.1.66', android: '1.1.78',
    items: [
      '⚡ Real-time admin welcome card sync: changes made in Admin to card layout, decoration, and palette now synchronize automatically to live and newly reopened booths without manual configuration.',
      '🎨 Default Studio Monochrome: newly created non-Charm booths default cleanly to Studio Monochrome and minimal decoration, while Charm Up booths retain signature Charm Blush and Waves.',
      '🎛️ Direct-selection preview toolbar: instant 1-click chip controls for welcome card layout, decoration, and palette inside the preview modal with auto-open on table click and reverse cycling support.',
      '📐 Spacing & responsive layout fix: generous distance between cards and photo strips in landscape with vertically stacked responsive hierarchy in portrait to eliminate crowding.',
      '🌈 Hardware color profile persistency: complete preservation of hue shift, saturation, temperature, tint, brightness, contrast, and color presets across app restarts.'
    ]
  },
  {
    date: '2026-11-18', title: 'Desktop 1.1.65 + Android 1.1.77: Optional Roving DSLR photo editing before QR & print', for: ['website', 'app', 'android'], app: '1.1.65', android: '1.1.77',
    items: [
      '✎ Photographer desk photo editor: optionally adjust brightness, contrast, warmth, and colour saturation (or pick 1-click presets like Brighten, Warm, Cool, Vivid, Matte, and Black & white) with live preview and Hold to compare before printing.',
      '📲 Edited QR delivery: when you apply an edit, both the print (framed or Print original) and the guest’s QR download use the edited photo while keeping the original file untouched in the Roving inbox.',
      '⏱️ Separate 1st & succeeding photo countdowns: configure independent 2–60 s countdown timers for the first shot and follow-up shots with quick preset chips or exact values.',
      '📷 Smoother iPad camera & feature guide: upgraded built-in iPad camera support for smoother sessions, plus a new Full app & feature guide at /features/.'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.64 + Android 1.1.76: Branded welcome cards, aesthetics, and 1-click color palettes', for: ['website', 'app', 'android'], app: '1.1.64', android: '1.1.76',
    items: [
      '🎀 Branded welcome card aesthetics: choose from 6 designer decoration styles including Luxe Corner Waves, Aura & Sparkles, Coquette Stitched, Pop Retro 3D, and Scrapbook Doodles.',
      '🎨 1-Click color palette harmonies: curated color combinations (Charm Blush & Navy, Sweet Berry, Matcha & Cream, Midnight Gold, Lilac Dream, Peach Sunset, and Studio Monochrome) coordinating card background, typography, button, and decorative accents.',
      '✨ Decoupled standalone cards: welcome cards can now be centered symmetrically without a side photo strip sample for a luxury billboard look.',
      '💼 Admin pre-customization: pre-set client brand names, logos, card styles, decorations, and color palettes right from the Admin dashboard before deployment.',
      '🖨️ Mac printer driver settings: inspect Mac printer driver options directly for color matching and print quality.'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.63: cleaner, more seamless green screen, and GoPro cameras', for: ['website', 'app'], app: '1.1.63',
    items: [
      'Green screen is cleaner. White shirts, black hair and skin used to be slightly see-through, so the new background ghosted through them; they are now solid. A shadow or fold in the cloth, or a bright wrinkle, no longer shows through either.',
      'Edges are softer and have no green rim: the cloth’s green is pulled off the guest hardest at the edge, the edge is feathered about a pixel, thin flyaway hairs are kept, and a little of the new background glows onto the edge so the guest sits in the scene.',
      'The live view is steadier (no shimmer along the edge, and a moving guest leaves no trail). On a slower laptop the live picture is worked on at a smaller size so it stays smooth; the photos themselves are always full quality.',
      'For the best result: stretch the cloth wrinkle-free, light it separately and evenly, and keep guests about a metre (3 ft) in front of it so green light doesn’t bounce onto their skin.',
      'GoPro cameras can be used as the booth camera (Open GoPro). This has not been tried on a real GoPro yet, so test it before an event.'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.62: Record 360 removed, 360 phone page is the way to record', for: ['website', 'app'], app: '1.1.62',
    items: [
      'The Record 360 screen is gone from the laptop app (Extras menu). A cable from a camera on a turning arm winds up, so the phone on the arm records with its own camera and sends the video from the 360 desk QR page. Nothing to install on the phone.',
      'The 360 phone page shows how long to record, lets you pick a look, music, speed, a name or a GIF, shows each video as it is edited with its guest QR, and can start the spin timer on the laptop.',
      'The 360 guide, How to 360 page and other docs now describe the phone page instead of Record 360.'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.61 + Android 1.1.75: Fix button clipping at large scale, eliminate webcam lag, and top-level uploaded frames', for: ['website', 'app', 'android'], app: '1.1.61', android: '1.1.75',
    items: [
      'Fixed Cancel, Look, Mirror, and filter swatches getting cut off when scaling up display/button sizes on the Get Ready screen.',
      'Fixed built-in laptop & external webcam hanging/lagging: streamlined filter previews and defaulted built-in laptop cameras to a smooth 720p live view.',
      'Guest Design Picker now shows Uploaded Frames (Frame 1, Frame 2...) right alongside Design 1 / Design 2 as standalone choices — tapping a frame goes straight to capture, while tapping a Ready Design opens its ticked standard layouts.'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.60: more Bluetooth pocket printers, and the 360 send page with more controls', for: ['website', 'app'], app: '1.1.60',
    items: [
      'Bluetooth pocket printers: added LIOTOG C19 / FunPrint (cat printer) and WalkPrint / Luck Jingle printers. The Bluetooth picker now asks you to select the printer to connect.',
      '360: the page a phone opens from the 360 desk QR shows how long to record and offers a look, music, speed, a name on the video and a GIF. It shows each video as it is sent, edited and ready with the guest QR, and can re-edit, share, print or delete it. Nothing to install on the phone.',
      '360 desk: new Phone send page & spin timer card (spin time, when the arm starts, cut each new video to the spin) with a full-screen 3-2-1 timer and stop beep.'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.59 + Android 1.1.74: Keep reset webcam defaults across Photo Session start & camera wake', for: ['website', 'app', 'android'], app: '1.1.59', android: '1.1.74',
    items: [
      'Fixed clicking Reset webcam controls reverting back to 1 Brightness and 1 Contrast when entering Photo Session or waking the camera stream.',
      'Clean reset defaults now stay saved across camera restarts and automatically fix webcams that opened with skewed default sliders.'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.58 + Android 1.1.73: Consolidated QR hub, hover guides, multi-design Ready designs, and clean Photo Session', for: ['website', 'app', 'android'], app: '1.1.58', android: '1.1.73',
    items: [
      'QR & after-session consolidated into one hub (Step 7 tab 4): Side-by-side + QR, LumaShare Pop-up + QR, LumaShare Pop-up No QR, Side panel No QR, and Sharing Station, along with synced Print first, gallery privacy, and Solo photos controls.',
      'Mouse hover & focus (?) help guides added across Setup and Printer Settings so secondary explanations stay out of the way until hovered or tapped.',
      'Ready Designs multi-design lineup (Design 1, Design 2...) with per-design colours/fonts/branding plus a one-click Tick all layouts button so guests can pick a design first and then pick any ticked layout in that style.',
      'Cleaner Photo Session screen: Camera, Printer, Backup, All photos, Wi-Fi, Resize UI, and add-ons live inside one compact Tools menu beside Lock, and filters/mirror fold into a single Look toggle.'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.57 + Android 1.1.72: revamped Extras & Welcome setup, full-screen Guest view default, webcam reset fix & Printer 1/2/3 cards', for: ['website', 'app', 'android'], app: '1.1.57', android: '1.1.72',
    items: [
      'Setup step 5 (Extras) revamped into 3 clear cards (Output mode, Decor & Stickers / Filters / Green screen, and Video guestbook) with visual filter swatches and clean switches.',
      'Step 7 Welcome preview now syncs Stretch / Fit / Crop right away without black bars or lag, and the external Guest screen now defaults to clean full-screen Photo Session mode from start to finish.',
      'Webcam Controls: Reset webcam controls now restores the camera\'s true opening defaults instead of snapping Brightness and Contrast to 1 and 1.',
      'Printer setup redesigned into collapsible Printer 1 -> + Add Printer 2 / 3... cards with per-printer quality, media, driver paper slot, edges, colour correction, Copy settings from Printer 1, round-robin sharing across all Share printers, and parallel Extra-size printing.',
      'Desktop app: "Let an iPad use this laptop\'s camera" is now off by default (Admin opt-in per code).'
    ]
  },
  {
    date: '2026-11-17', title: 'Desktop 1.1.56 + Android 1.1.71: cleaner guest screen between guests and a simpler Setup step 7', for: ['website', 'app', 'android'], app: '1.1.56', android: '1.1.71',
    items: [
      'Guest screen between guests: new "Picture only" option (the default) fills the whole second screen with your welcome picture, with no logo, "Welcome!", event name or Ready tag around it. Choose "With logo & welcome text" in Setup to keep the earlier look.',
      'Setup step 7 is split into numbered tabs in guest order: Welcome screen, Pay & photos, Sound & start, QR & sharing, and Screen & lock, with a Next button at the end of each tab instead of one long page.',
      'Fixed the Welcome screen block in Setup swallowing the Guest screen and Lock booth blocks.'
    ]
  },
  {
    date: '2026-11-16', title: 'Desktop 1.1.55 + Android 1.1.70: XL strips (4x12, 8x24, 8x32), Epson/generic driver media & paper slots, per-layout paper switching & Instax Link Wide upgrades', for: ['website', 'app', 'android'], app: '1.1.55', android: '1.1.70',
    items: [
      'XL strips up to 48 inches (1220 mm): added the XL Strip 4 (1:4 tall) layout, 1-tap XL presets (4x12, 8x24, 8x32 in), an optional faster-print mode for large sheets, and fixed 4x12 strips falsely matching 8x12 sheets.',
      'Generic Windows & Mac printer options (including Epson L8050 and L3210): pick Paper / media type (Glossy, Matte, Plain), bind an exact Driver paper slot / User-Defined preset per size, toggle 1 strip per sheet (no 2-up pairing), and see driver custom-size warnings.',
      'Per-layout paper size mapping in Setup lets switching layouts (or using the guest layout picker) automatically switch paper size and its assigned printer.',
      'Instax Link Wide improvements: automatic multi-printer Bluetooth reconnect, live film & battery readout, transfer % progress, cover-open check before printing, Chrome/Edge Bluetooth printing without Print Helper, and smoother Android tablet printing.'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.54 + Android 1.1.69: smarter USB webcam connection, low-light stacking, photo clean-up and webcam controls', for: ['website', 'app', 'android'], app: '1.1.54', android: '1.1.69',
    items: [
      'Plugging in a USB webcam or HDMI capture card now moves it ahead of built-in laptop/tablet cameras and switches automatically when not shooting. On Android tablets, external USB webcams also take priority even if the tablet camera was saved before.',
      'Webcam captures now run photo clean-up (noise reduction, edge-safe sharpening, highlight protection and skin-tone balance) and optional low-light multi-frame stacking (Off, Auto in dim light or Always).',
      'Setup now includes a Pro controls panel for USB webcams (brightness, contrast, saturation, autofocus/manual focus and auto/manual exposure where supported) plus a live preview speed warning when dim lighting slows the camera feed.',
      'Windows laptop app: closing a busy camera now also closes the Windows Camera app and Logitech Capture if they are holding the webcam.'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.53: Canon DSLRs (6D, 70D, 5D...) on Windows take the photo instead of "The camera didn\'t take a photo"', for: ['website', 'app'], app: '1.1.53',
    items: [
      'On Windows, a Canon DSLR such as the EOS 6D is now shot the way Canon\'s own remote tools do it (half press, let it focus, full press, release). Before, one combined press could return "OK" without the camera taking a photo.',
      'If a Canon still does not take the photo, the app now tries again by itself: first with live view off (the camera focuses with its viewfinder sensor), then without waiting for autofocus, instead of failing after one try. The shutter is always released afterwards so the next photo is not refused.',
      'Older Canon (60D...) that answer "mirror still up" now end live view and shoot again; a write-protected SD card is named as such. Newer Canon models that hand the photo over from camera memory are recognised too.'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.52: Insta360 Ace Pro and USB webcams open cleanly on Windows without "camera is busy" errors', for: ['website', 'app'], app: '1.1.52',
    items: [
      'On Windows, the laptop app now uses a smoother webcam driver mode so Insta360 Ace Pro and other USB webcams no longer get stuck saying "The camera is busy in another app".',
      'Insta360 Ace Pro is now recognised automatically as a USB webcam, closes conflicting Insta360 background apps if they are holding the camera, and gives it extra time to wake up.'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.51: Mac prints on an Epson L8050 balanced per-side (no white line, footer details and unicorn feet kept)', for: ['website', 'app'], app: '1.1.51',
    items: [
      'On a Mac, an Epson L8050 printing 4x6 borderless now uses measured per-side scaling and offset instead of a uniform shrink. This leaves about 0.5 mm of picture past every edge, keeping bottom details (like unicorn feet and hearts) intact without showing white lines.',
      'If you adjusted Edges for this printer previously, keep or reset them to 0 (Print settings > Edges > Reset to 0) after updating. Fine-tune with Edges only if an individual printer feed varies.'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.50: the start screen shows the name you set in My Events', for: ['website', 'app'], app: '1.1.50',
    items: [
      'If you changed your name in My Events, the start screen still showed the old one (the name of your photo folder). It now shows the name from My Events. Your photo folder keeps its name, so photos stay in the same place.',
      'A name typed for the print in Setup is still shown first. The laptop app picks up a new name the next time it is opened with internet.'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.49: Mac prints on an Epson L8050 now reach the paper edge (no thin white line)', for: ['website', 'app'], app: '1.1.49',
    items: [
      'On a Mac, 1.1.48 stopped an Epson L8050 from cutting the layout off, but an edge test on an L8050 showed the page then stopped a little short of the paper: about 0.6 to 0.8 mm of white on the top, bottom and left. Epson printers on a Mac are now sent the page at 96.5% (it was 94%), so the picture runs slightly past those edges. Canon G-series printers and Windows are unchanged.',
      'If you set Edges for this printer while on 1.1.48, set them back to 0 after updating (Print settings > Edges > Reset to 0), then print one photo to check. Use Edges only if a side still shows white (press −) or is trimmed (press +).'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.48: Mac prints on an Epson L8050 (and other Epson L-series) are no longer cut off at the top and right', for: ['website', 'app'], app: '1.1.48',
    items: [
      'On a Mac, an Epson L8050 (and similar Epson printers) printing borderless enlarged the page past the paper and trimmed the top strip, the footer and the right-hand photos. Epson printers now get their own, smaller page size on a Mac (94%), whether the printer was added over AirPrint or with Epson’s driver. Canon G-series printers keep their 98% setting, and Windows is unchanged.',
      'It was worked out from photos, not measured on an L8050 here. Print the edge test once on a fresh sheet and use Print settings > Edges for any side that is still trimmed (press +) or shows a thin white line (press −).'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.47: Nikon photo tips are optional, and a Classic Nikon behaviour switch', for: ['website', 'app'], app: '1.1.47',
    items: [
      'The Nikon photo improvements from 1.1.46 (sharper shrink, clean-up, JPEG Fine, autofocus wait) work quietly in the background. The warnings, the test shot’s 100% focus crop and the between-photo preparation are now off until you tick “Show Nikon photo tips” under Setup > Camera > Nikon photo options (shown only while a Nikon is connected).',
      'New “Classic Nikon behaviour” switch in the same place: it turns all the Nikon photo improvements off, including the autofocus timing, and the Nikon works as it did before 1.1.46. Use it if shots feel slower or different. It applies from the next photo.'
    ]
  },
  {
    date: '2026-11-15', title: 'Desktop 1.1.46: sharper, less grainy Nikon photos; a Nikon keeps its mirror down on the start screen', for: ['website', 'app'], app: '1.1.46',
    items: [
      'Nikon cameras (not yet tried on a real D5300): each photo is now shrunk into its frame in steps instead of one jump, then lightly cleaned of grain and sharpened at the size it is printed, and the printed page gets a last light sharpen. Under Setup > Camera, “Nikon photo clean-up” can be set to Off, Auto (default) or Strong. If a computer is too slow for it, it switches itself off.',
      'A Nikon is now set to JPEG Fine (before, only RAW was changed, so Basic or Normal stayed blocky at a high ISO).',
      'Nikon autofocus waits until the camera has finished focusing (up to about 2 s) and tries once more after a miss, instead of waiting a fixed 1.2 s. A lens switched to MF is left alone. A photo taken without a focus lock, a high ISO or a slow shutter shows a note in the Camera menu, and the test shot shows ISO, shutter and a 100% crop to judge focus.',
      'A Nikon no longer raises its mirror when a guest touches the start or welcome screen (Touch to Start); it wakes when the guest presses Start. Canon, Sony and webcams are unchanged.'
    ]
  },
  {
    date: '2026-11-14', title: 'Android 1.1.68: Epson L805 prints borderless edge to edge over Wi-Fi; the Lock button asks first', for: ['android'], android: '1.1.68',
    items: [
      'A Wi-Fi Epson L805 (and similar) now prints borderless to the edge of the paper. Tried on an L805 with four variants of the job: the two commands Epson’s driver expects before the job were what was missing, so the printer had been ignoring the start position and printing the picture about 3 mm inside the sheet. Borderless is sent as Premium Glossy photo paper, so load glossy photo paper; it covers 3.5x5 in (3R), 4x6 in, 5x7 in, 8x10 in, 100x148 mm, 16:9 wide, A4 and Letter. The 1.1.67 test picker is gone. Print the edge test once on the paper in use and use Edges for any side that is still a fraction of a millimetre off.',
      'The Lock button on the dock now asks “Lock the booth?” first, so a stray tap during a session does not lock it.'
    ]
  },
  {
    date: '2026-11-14', title: 'Android 1.1.67: borderless test methods for the Wi-Fi Epson L805', for: ['android'], android: '1.1.67',
    items: [
      'The Wi-Fi Epson L805 still printed borderless with the picture about 3 mm inside the sheet. Epson’s own Windows driver sends the printer a different job for borderless, with a full-bleed marker this app did not send. With the Admin debug option on, Print settings now has a Borderless test method (0 to 4) under Print edge test that adds those commands in different ways; the Printer report shows the method used. Normal use is unchanged (method 0). Once one works it will be built in.'
    ]
  },
  {
    date: '2026-11-14', title: 'Android 1.1.66: Epson L805 borderless is sent as Premium Glossy photo paper', for: ['android'], android: '1.1.66',
    items: [
      'A Wi-Fi Epson L805 (and similar) still started the picture about 3 mm inside the sheet in 1.1.65. The cause: the job named a paper type this printer does not have, and it does not print borderless on plain paper, so it stayed in its bordered mode. Borderless is now sent with the printer’s Premium Glossy photo paper setting, so load glossy photo paper. It could not be tried on a printer here: print the edge test once on the paper in use.',
      'Borderless on these printers now covers every size the L805’s Epson driver lists for it: 3.5x5 in (3R), 4x6 in, 5x7 in, 8x10 in, 100x148 mm, 16:9 wide, A4 and Letter. Other sizes print with the normal border.'
    ]
  },
  {
    date: '2026-11-14', title: 'Desktop 1.1.45: Canon SELPHY on Wi-Fi asked for the borderless page first, one photo per job on a SELPHY', for: ['website', 'app'], app: '1.1.45',
    items: [
      'On a Canon SELPHY (CP1500 and the other CP models) that prints through the computer’s printer driver, several photos are now sent as one print job each, one after the other. A CP1500 can stop halfway, print only yellow or freeze the print service when it gets several photos in one job.',
      'A Canon SELPHY lists each paper twice, with a border and without. The app now asks for the page with zero margins first (that is the borderless one), and only then for the paper by its name, which gets the bordered one. This is an attempt at the white border some SELPHY prints had; it could not be tried on a printer here.'
    ]
  },
  {
    date: '2026-11-14', title: 'Android 1.1.65: Epson L805 borderless now sent the way Epson’s own driver sends it', for: ['android'], android: '1.1.65',
    items: [
      'A Wi-Fi Epson ink-tank photo printer (L805 and similar) printing borderless now gets the same job layout Epson’s own driver uses: the page starts a little before the sheet edge and runs a little past every edge, and the picture fills the sheet exactly, so nothing is cut off. Android 1.1.64 started the picture about 3 mm inside the sheet (white top and left, trimmed bottom and right). Borderless is sent on 3.5x5 in (3R), 4x6 in, 5x7 in and A4, the sizes the L805’s Epson driver lists as borderless; other sizes print with the normal border. It could not be tried on a printer here: print the edge test once on the paper in use, and use Edges only if a side still shows white or is trimmed.',
      'The printer report for a Wi-Fi Epson without a paper list now says so and shows how the last photo was sent (borderless or border, paper size).'
    ]
  },
  {
    date: '2026-11-14', title: 'Android 1.1.64: Epson L805 prints borderless over Wi-Fi, tidier Edges settings', for: ['android'], android: '1.1.64',
    items: [
      'A Wi-Fi Epson ink-tank photo printer (L805, L850 and similar, L2xx and up) now prints borderless on photo paper when Borderless is ticked in Print settings, on 3.5x5 (3R), 4x6, 5x7, 8x10, A4, 16:9 and 100x148 mm paper. Before, the Borderless tick was ignored for these printers and every print had a 3 mm white border. On any other paper size the print keeps its border. It could not be tried on an L805 here: print the edge test once and use Edges if a side is trimmed or a white line shows.',
      'Print settings: the Edges rows (Top, Bottom, Left, Right) no longer run into each other, and the hint now says the edge test is printed without your Edges and that Edges cannot remove a border the printer keeps by itself.'
    ]
  },
  {
    date: '2026-11-14', title: 'Desktop 1.1.44 + Android 1.1.63: Canon SELPHY borderless attempt and a printer report', for: ['website', 'app', 'android'], app: '1.1.44', android: '1.1.63',
    items: [
      'A Canon SELPHY on Wi-Fi: if the printer lists a borderless version of the loaded paper, the app now uses it when Borderless is on, and the photo carries its 300 dpi size so a printer that prints it at its own size no longer shrinks it. This is an attempt at the white border some SELPHY prints had; it could not be tried on a printer here.',
      'Print settings (Android app) has a new Printer report button for a Wi-Fi printer. It shows the paper sizes the printer lists and how it last accepted a photo, and copies them, so support can see why a printer adds a border.',
      'The video guestbook saves the video mirrored, like the preview, and has a switch for it under Setup > Extras.'
    ]
  },
  {
    date: '2026-11-14', title: 'Desktop 1.1.43 + Android 1.1.62: choose the video guestbook quality, sharper video, a more reliable Flip camera', for: ['website', 'app', 'android'], app: '1.1.43', android: '1.1.62',
    items: [
      'New "Video quality" choice in Setup > Extras > Video guestbook: Auto, Smooth (480p, the lightest), Standard (720p) or High (1080p). If messages stutter on a phone or tablet, choose Smooth. It is saved on that device only, so a strong laptop on the same code can stay on High.',
      'Sharper video on Auto: looks start at a bigger picture, the video rate is higher, and a strong laptop or tablet keeps up to 1080p. A look still steps down by itself, or switches off, on a device that cannot keep up.',
      'Flip camera is more reliable: it tries the phone’s camera list first, then asks for the back or front camera by name, and says so clearly if the phone will not switch. The back camera is no longer shown mirrored.'
    ]
  },
  {
    date: '2026-11-14', title: 'Android 1.1.61: Canon SELPHY Wi-Fi prints fill the whole postcard', for: ['android'], android: '1.1.61',
    items: [
      'On a Canon SELPHY over Wi-Fi the app now asks the printer to scale the page to the whole postcard first, so the photo no longer comes out smaller than the paper with a white border all round. If the printer refuses, the app falls back to the way it asked before.'
    ]
  },
  {
    date: '2026-11-14', title: 'Desktop 1.1.42 + Android 1.1.60: smoother video guestbook on ordinary phones and tablets', for: ['website', 'app', 'android'], app: '1.1.42', android: '1.1.60',
    items: [
      'Video guestbook messages are recorded at 720p and 30 frames a second at most, with a lower video rate on ordinary Android phones and tablets, so recording no longer stutters. The booth’s own camera setting is put back when the guestbook closes.',
      'Looks draw on a smaller picture and only when the camera sends a new frame. On a device that cannot keep up, the picture shrinks further, and if that is still not enough the look switches itself off so the message stays smooth.',
      'While the guestbook is open the booth pauses its live green-screen picture and its wave / smile detection, so nothing else slows the recording (and a wave can no longer start a photo session by accident).'
    ]
  },
  {
    date: '2026-11-14', title: 'Desktop 1.1.41 + Android 1.1.59: video guestbook looks (beauty and more), flip camera, steadier camera and microphone', for: ['website', 'app', 'android'], app: '1.1.41', android: '1.1.59',
    items: [
      'Video guestbook looks: guests tap a small "Look" button and pick Beauty (soft skin), Dreamy glow, Golden hour, Pastel, Rosé, Fresh mint, Cinema, Neon night, Camcorder, Noir, Film, B&W, Warm or Cool. The look is part of the saved video. In Setup > Video guestbook, choose the starting look (or "Same as the photos"), or untick "Let guests choose a look" to hide the button.',
      'A Flip camera button on the guestbook screen switches between the front and back camera of a phone or tablet. The booth goes back to its own camera when the guestbook closes.',
      'The guestbook checks that the camera is really live before recording and opens it again if another app or a permission box took it, and the microphone no longer holds the screen if its permission box is not answered.',
      'Mac: the app now asks for microphone permission, so guestbook messages have sound. Windows and Android already did (Android since 1.1.58).'
    ]
  },
  {
    date: '2026-11-14', title: 'Android 1.1.58: video guestbook records the full length, with sound', for: ['android'], android: '1.1.58',
    items: [
      'Video guestbook messages are no longer cut short (a 30-second message could stop at about 10 seconds), and the camera picture no longer goes black while a guest is recording. The booth now keeps the camera on for as long as the guestbook screen is open, and the screen saver no longer dims the screen during a message.',
      'The Android app now asks for microphone permission, so video guestbook messages have sound. Tap Allow when the tablet asks after the update.',
      'If a recording ever does stop by itself, the guest sees "Stopped early" and can retake it.'
    ]
  },
  {
    date: '2026-11-14', title: 'Android 1.1.57: Epson L805 photos over Wi-Fi and a printer checklist that ticks', for: ['android'], android: '1.1.57',
    items: [
      'A Wi-Fi Epson ink-tank photo printer without AirPrint (L805, L800, L810, L850 and similar) is now listed as a photo printer, not a receipt printer, and prints photos over Wi-Fi the same way it does over a USB cable. If you had already picked it, open Print settings once so the app updates it.',
      'The printer setup checklist in Print settings now works on the Android app: it ticks when a printer is found, when one is chosen for the paper size, and after a print or test print works. It no longer mentions AirPrint or the iPad on a tablet.'
    ]
  },
  {
    date: '2026-11-13', title: 'Android 1.1.56: easier-to-tap tick boxes and clearer setup wording', for: ['android'], android: '1.1.56',
    items: [
      'Every tick box row in Setup is now at least 40 px tall with the same box size, so switches are easier to hit on a tablet. Nothing moved and every option is where it was.',
      'When "No QR code for guests" is on, "Show the QR code in a pop-up" now says why it is greyed out, and a note says guests still get their QR code on a Sharing Station if you use one.',
      'Plainer wording for a few options (faster video export, smoother slow motion, resize on the guest screen, display & monitor size), consistent spelling, and names for the colour dots so screen readers can read them.'
    ]
  },
  {
    date: '2026-11-13', title: 'Android 1.1.55: 80mm USB receipt printers (Xprinter XP-T80Q etc.) print in one go again', for: ['android'], android: '1.1.55',
    items: [
      'Since Android 1.1.40, prints to USB receipt printers were sent in tiny slow pieces to protect small 58mm printers. A fast 80mm printer (for example the Xprinter XP-T80Q at 200 mm/s) ran out of data, stopped and restarted while printing, and each stop left a line across the strip.',
      '80mm USB receipt printers and USB photo printers are now sent the picture at full speed again. The slow, careful sending stays for 58mm printers only.'
    ]
  },
  {
    date: '2026-11-12', title: 'Desktop 1.1.32: Epson photo prints now fill the 4R sheet edge to edge', for: ['website', 'app'], app: '1.1.32',
    items: [
      'Fixed Epson printers (L8050, L3210 and similar) on Windows printing 4R with white edges and the picture smaller than the paper. The app now switches on the Borderless mode of the printer driver for the booth paper size by itself, so you no longer have to tick it in the printer preferences. Printers without a Borderless option print as before.'
    ]
  },
  {
    date: '2026-11-12', title: 'Desktop 1.1.31 + Android 1.1.49: a Guestbook tab in the offline galleries', for: ['website', 'app', 'android'], app: '1.1.31', android: '1.1.49',
    items: [
      'The laptop and tablet photo pages now have their own Guestbook tab, with a Download all guestbook videos button that saves a few messages per zip so older phones keep up. Guestbook messages no longer show under 360 Videos or on the 360 live wall.',
      'Fixed the tablet guest photo page not loading its tabs.',
      'The online gallery zips guestbook videos three at a time, so it is lighter on older phones.'
    ]
  },
  {
    date: '2026-11-12', title: 'Desktop 1.1.30 + Android 1.1.48: more designs, a smarter 360 desk and video guestbook questions', for: ['website', 'app', 'android'], app: '1.1.30', android: '1.1.48',
    items: [
      '360 desk: a new Auto mode switch edits every new video by itself and gets its QR code ready. Use the same look, a different look each time, or let the guest choose on the booth screen or on their phone. There is no text on the video unless you want it.',
      '360 desk: 12 more looks (30 in all) with real previews, a song and opening or ending clip for each look, GIF and square clips, and a 540p Light size for busy Wi-Fi.',
      '360 desk: a Connect panel checks the editor, the inbox folder and the network, shows when the last video arrived, and warns if a recording started but no video came. The phone send page can be saved to the home screen, and Record 360 can start when a guest steps in.',
      'Video guestbook: up to 5 questions, messages of 15, 30 or 60 seconds, and a Guestbook tab in the online gallery with Download all.',
      'The Design picker has 23 new ready-made designs: Baby Shower, Summer, Anniversary and Prom, plus new Kids Party, Corporate, Debut, Christmas, New Year, Graduation and Wedding looks.',
      'There are 4 new categories (Baby Shower, Summer, Anniversary, Prom) and 4 new backdrops (sunset, neon, polka dots, gingham). They are drawn by the app, so the app does not get bigger.',
      'The design list loads faster: pictures are drawn only when you scroll to them.'
    ]
  },
  {
    date: '2026-11-12', title: 'Android 1.1.47: 58mm Bluetooth printers no longer print choppy after the first part', for: ['android'], android: '1.1.47',
    items: [
      'Small 58mm Bluetooth printers printed the first part of a dark strip correctly and then only short broken pieces. Dark areas print slower than light ones, and the printer cannot tell the tablet to wait, so its small buffer overflowed and data was lost.',
      'The strip is now sent band by band, and after each dark band the tablet waits for the printer to catch up. Light pictures print as fast as before; a dark strip takes a few seconds longer. 80mm printers are not changed.',
      'If a 58mm printer still breaks up, set Speed to Slow and safe in the Bluetooth printer settings.'
    ]
  },
  {
    date: '2026-11-11', title: 'Desktop 1.1.29 + Android 1.1.46: camera live view really switches off when idle', for: ['website', 'app', 'android'], app: '1.1.29', android: '1.1.46',
    items: [
      'Nikon: the camera is now asked again until it accepts live view off. Right after the last photo it answered busy, and live view stayed on through the result and Touch to Start screens. The booth also asks again for the first minute after the camera is put to sleep.',
      'On the Get ready screen the camera turns off 2 seconds after the last touch if the guest has not pressed Start. A touch wakes it, and pressing Start brings the picture back before the countdown begins.',
      'The camera now switches live view off 2 seconds after it is no longer needed (it was 2.5 seconds). Touching the Touch to Start or welcome screen wakes a resting camera early, so it is ready when the guest presses Start.',
      'Wave or smile to start still keeps the camera on, because it needs the picture. Turn the battery saver off in Setup > Camera if you prefer the camera always on.'
    ]
  },
  {
    date: '2026-11-11', title: 'Android 1.1.45: camera rests when not in use', for: ['android'], android: '1.1.45',
    items: [
      'The tablet no longer keeps the camera running on the Touch to Start screen. A built-in or USB webcam stops completely, and a Nikon or Canon switches its live view off, so the battery lasts longer. Turn it off in Setup > Camera.',
      'The camera wakes as soon as a guest touches the start or welcome screen, so it is ready when they press Start.',
      'Setup: the camera only runs on the Camera & Printer step, and pauses after 2 minutes without a touch.',
      'Sony cameras cannot switch live view off over USB, so after 10 idle minutes the tablet lets go of the camera so it can rest, and reconnects when a guest touches the screen (a few seconds). Turn this off in Setup > Camera if your Sony switches itself off.'
    ]
  },
  {
    date: '2026-11-11', title: 'Desktop 1.1.28: camera rests when not in use, guest Wi-Fi page, 360 presets', for: ['app'], app: '1.1.28',
    items: [
      'Camera battery saver: a webcam stops completely (its light goes off) and a Nikon or Canon switches its live view off. This happens on the Touch to Start screen, on the result and QR screens, and in Setup outside the Camera & Printer step. The camera wakes in about a second when a guest taps Start. Turn it off in Setup > Camera.',
      'Setup: the camera only runs on the Camera & Printer step, and pauses after 2 minutes without a touch.',
      'Sony cameras can not switch live view off over USB, so after 10 idle minutes the booth now lets go of the camera so it can rest, and reconnects when a guest touches the screen (a few seconds). Turn this off in Setup > Camera if your Sony switches itself off.',
      'New guest Wi-Fi page (/wifi or /join on the booth address) with a QR code to join the booth Wi-Fi, and an operator guide (/guide).',
      '360 desk: a gallery of ready-made looks, one-tap auto-edit and quick colour, motion, text and effect controls.'
    ]
  },
  {
    date: '2026-11-11', title: 'Desktop 1.1.27: safer booth Wi-Fi and graphics on older laptops', for: ['app'], app: '1.1.27',
    items: [
      'Booth Wi-Fi crash guard: if the laptop shuts down while starting its own booth Wi-Fi, the app stops starting it by itself. If that happens twice in a row, the switch is locked and the app asks you to use a pocket Wi-Fi router or a phone hotspot. It unlocks after the Wi-Fi driver is updated.',
      'Lighter on the laptop: the app no longer checks the booth Wi-Fi in the background every few seconds. It wakes the booth Wi-Fi when a guest starts a session, and the Wi-Fi checks on the settings page pause during sessions.',
      'Sleep: the booth Wi-Fi is turned off before the laptop sleeps and comes back after it wakes.',
      'A failed start (Wi-Fi switched off, or one-time set-up still needed) no longer blocks the switch: fix the cause and try again.',
      'The Join QR follows the booth Wi-Fi when it starts or stops, also during a session.',
      'Graphics: the app now respects the list of graphics drivers known to crash, so older laptops draw a little slower instead of crashing. After two graphics crashes in a week it starts in safe graphics for 30 days.',
      'One-time set-up also stops Windows 10 from switching the booth Wi-Fi off after 5 idle minutes.'
    ]
  },
  {
    date: '2026-11-11', title: 'Desktop 1.1.26 + Android 1.1.44: 58mm printer reliability & image quality improvements', for: ['website', 'app', 'android'], app: '1.1.26', android: '1.1.44',
    items: [
      '🔒 Print Lock for 58mm: disabled the Print button while a 58mm job is still physically printing — prevents double-tap garbled prints when tapped twice.',
      '🎨 Accurate brightness for USB prints: Bluetooth and USB receipt prints now read the same lightness/brightness slider value — USB previously ignored the slider setting.',
      '📡 Smoother Bluetooth Smooth mode on 58mm: sends Smooth-mode prints in smaller pieces so compact printers with tiny memory do not glitch or drop parts of the strip.',
      '⏱️ Scaled USB finish wait: waits longer for long custom strips to finish feeding out before closing the connection.',
      '🔑 Safer back-to-back USB printing: ensures two USB prints never overlap when multiple jobs wait in line.',
      '🖼️ Sharper 58mm text and borders: improved picture scaling for 58mm paper so borders and thin text print cleaner.',
      '🖨️ Smarter 58mm detection: automatically recognizes more 58mm portable printers (including MP-series models) even if "58" is not in the device name.'
    ]
  },
  {
    date: '2026-11-11', title: 'Desktop 1.1.25 + Android 1.1.43: Clean Wi-Fi UI, auto-linked hotspot, undistorted GIF scaling & solo white frame', for: ['website', 'app', 'android'], app: '1.1.25', android: '1.1.43',
    items: [
      '📶 Clean Wi-Fi UI: removed duplicate Wi-Fi name and password boxes when the laptop booth Wi-Fi is turned on.',
      '🔗 Auto-linked Hotspot Checkboxes: turning on "Make this laptop the booth Wi-Fi" now automatically turns on "Turn it on whenever the app opens", and keeps the dock Wi-Fi QR button accessible offline.',
      '🖼️ Clean Solo GIF White Border: when printing with multi-photo or strip frames, Solo (1 large photo) GIFs now use the clean default white border instead of stretching a strip frame.',
      '📐 Undistorted GIF Scaling: fixed stretched or squished GIFs in Multi-Box Boomerang and sequential GIFs across wide, portrait, and standard cameras.'
    ]
  },
  {
    date: '2026-11-11', title: 'Desktop 1.1.24 + Android 1.1.42: Deep DSLR battery saver, autofocus test shot & session QR', for: ['website', 'app', 'android'], app: '1.1.24', android: '1.1.42',
    items: [
      '🔋 Deep DSLR Battery Saver: Keeps the DSLR camera resting during the welcome screen, layout picker, payment, and review screens — greatly reducing battery drain and camera heat between guests.',
      '🎯 Quick Autofocus & Test Shot setup: Added Setup Step 4 tools ("Auto-Focus Lens" and "Take Test Shot") so you can focus once during setup and switch the lens to manual focus for instant shutter response all event.',
      '⏱️ Cooler Live View: Keeps camera live view running smoothly without overworking the camera processor.',
      '📋 Built-in Battery & Heat Tips: Added a quick DSLR battery and heat checklist inside Setup Step 4.',
      '🔒 "Only their own" privacy fix: guests scanning the sharing station QR can now view their own session photos (strip, solos, GIF all on one page) instead of being blocked.',
      '📲 Single session QR: when a session has multiple items (print strip + solo shots + GIF), the QR opens one page showing all of them together so guests only scan once.',
      '⏱️ Adjustable handoff pause: "Show photo Xs" now offers 2, 3, 5, 7, 10, and 15 seconds before switching back to the sharing screen.',
      '🔄 Auto-update fix: ensures tablets on older versions receive this update prompt reliably.'
    ]
  },
  {
    date: '2026-11-11', title: 'Desktop 1.1.23 + Android 1.1.40: Sharing Station QR fix, 58mm printer pacing & zero-waste paper feed', for: ['website', 'app', 'android'], app: '1.1.23', android: '1.1.40',
    items: [
      '📱 Sharing Station QR Fix: Fixed missing or broken QR codes on the Sharing Station offline and on Windows laptops.',
      '🚀 Steady 58mm USB printing: Slows data pacing slightly for compact 58mm portable receipt printers (like MP58C7 / POS-58) so strips never turn into garbled characters.',
      '🛡️ Multi-Copy protection: Adds a short pause between consecutive copies so back-to-back prints never collide.',
      '✂️ Zero-waste tear feed: Stops 58mm paper right at the tear bar (~8 mm feed) to avoid wasting blank receipt paper.',
      '🖨️ Automatic setup: All 58mm print fixes turn on by themselves whenever a 58mm printer is selected.'
    ]
  },
  {
    date: '2026-11-11', title: 'Desktop 1.1.22 + Android 1.1.39: Sharing Station — pure session mode, single-photo QR & multi-item pills', for: ['website', 'app', 'android'], app: '1.1.22', android: '1.1.39',
    items: [
      '🔒 Pure Session Mode: the Sharing Station no longer displays an event-wide photo grid by default. It stays on a clean, branded standby screen between sessions and automatically pops only the current session\'s photos.',
      '📲 Single-Photo QR Code: scanning the station QR with a phone camera now opens only that specific photo or strip directly in the high-res downloader, never the entire event gallery.',
      '✨ Multi-Item Session Selector: for sessions with composite strips, solo photos, or GIFs, interactive pills allow guests to switch between their session assets and scan direct QR codes for each one.',
      '⚡ Fresh Session Auto-Display: opening or refreshing the station page within 2 minutes of taking photos immediately shows that session instead of an empty screen.'
    ]
  },
  {
    date: '2026-11-10', title: 'Desktop 1.1.21 + Android 1.1.38: Live Layout Editor — sticker corner handles, dummy guest photos & top bar clearance', for: ['website', 'app', 'android'], app: '1.1.21', android: '1.1.38',
    items: [
      '🎯 Scoped Resize Handles: the 4 sticker corner handles and dashed outlines now strictly only show when actively inside "Resize Layout" mode, with zero handle leakage into live guest sessions.',
      '🖼️ Realistic Dummy Guest Photos: empty film track slots in the layout preview now render 4 colorful guest portraits with smiling cartoon avatars and "Photo 1"–"Photo 4" badges, providing an accurate, beautiful preview of side photo strips.',
      '📏 4th Photo Resizing & Viewport Clearance: each photo frame (including the 4th photo) has its own 4 corner handles and bottom breathing room, allowing operators to easily grab and resize the strip from any photo.',
      '📐 Top Bar Offset Clearance: countdown preview overlay is positioned below the header tabs so top corner handles are 100% visible, unobstructed, and clickable.'
    ]
  },
  {
    date: '2026-11-10', title: 'Desktop 1.1.20 + Android 1.1.37: Sharing Station — fix wrong event on separate phone', for: ['website', 'app', 'android'], app: '1.1.20', android: '1.1.37',
    items: [
      '🔧 Fixed: Scanning the Sharing Station QR on a separate phone no longer opens an old/previous event. The pairing QR now always uses the active event folder.',
      '🔄 "Seeing wrong event?" button: if the station phone is showing a different event\'s photos, a "⟳ Reload to resync" button appears on the standby screen after ~15 seconds so you can recover without re-scanning.',
      '📲 Offline (Desktop/Android): station pairing automatically resolves to the latest active event so an older QR scan will not lock you onto a past event.',
      '🌐 Online: the pairing QR now reads the live event name typed in the booth instead of an older saved value.'
    ]
  },
  {
    date: '2026-11-10', title: 'Desktop 1.1.19 + Android 1.1.36: Separate Sharing Station with live auto-pop, audio chime & fast booth hand-off', for: ['website', 'app', 'android'], app: '1.1.19', android: '1.1.36',
    items: [
      '📱 Separate Sharing Station: display your QR codes and photos on a separate phone or tablet stand, freeing the camera booth to start the next session immediately.',
      '⚡ 2-Second Fast Booth Handoff: skips the long 20–30s result wait on the main booth screen with an on-screen prompt directing guests to the sharing stand.',
      '✨ Live Auto-Pop on Phone: incoming photo strips automatically pop up full-screen on the phone with a large, high-contrast QR code for instant camera roll download.',
      '🔔 Melodic Audio Chime: plays a clean chime on the sharing stand whenever a session finishes — works 100% offline with no audio files needed.',
      '🔒 Privacy Mode: option to show only the current session (hides the past event gallery and auto-clears after 35s) for privacy-conscious weddings and corporate events.',
      '📴 Works 100% Offline & Online: supported over local booth Wi-Fi on Laptop & Android tablets, and via cloud sync on the web version.'
    ]
  },
  {
    date: '2026-11-10', title: 'Desktop 1.1.18 + Android 1.1.35: 58mm thermal printer — fix cut-off sides, blank paper feed, and bottom glitch', for: ['website', 'app', 'android'], app: '1.1.18', android: '1.1.35',
    items: [
      '🖨️ 58mm Right-Side Cutoff Fixed: receipt layouts and custom 2×6 strips now automatically select "Receipt 58mm" paper when a 58mm printer (e.g. MP58C7) is detected, preventing the right edge from getting clipped.',
      '🔁 Auto-Correction on Startup: if "Receipt 80mm" was saved from a previous session, the app now automatically switches to "Receipt 58mm" when a 58mm printer connects.',
      '📄 Blank Paper Feed Fixed: 58mm mobile printers have no auto-cutter — the app now stops cleanly instead of feeding endless blank paper after each print.',
      '🔧 Bottom Glitch / Repeating Strip Fixed: prints are now sent in smaller chunks to 58mm printers so compact printers with small memory never glitch at the bottom.',
      '✅ 80mm and all other thermal/photo printers are completely unaffected by these changes.'
    ]
  },
  {
    date: '2026-11-10', title: 'Desktop 1.1.17 + Android 1.1.34: Minimizable floating layout dock, bigger side photos & zero-lag budget tablets', for: ['website', 'app', 'android'], app: '1.1.17', android: '1.1.34',
    items: [
      '🚀 Zero-Lag Budget Tablets: Eliminated shutter capture delay on budget Android tablets by snapping directly from the live camera view.',
      '⚡ Smooth 720p Viewfinder & Countdown: Tuned tablet camera preview speed and animations so countdowns stay smooth without stutter.',
      '📐 Minimizable Floating Layout Dock: Replaced the bottom bar with a movable floating dock at top-right with one-tap minimize/expand so the Start button stays clear.',
      '📸 Bigger Side Photos: Raised side photo track scaling up to 250% with smooth scrolling so session previews look much bigger on widescreen and 11.5" monitors.'
    ]
  },
  {
    date: '2026-11-10', title: 'Desktop 1.1.16 + Android 1.1.33: Anti-glitch safeguard for camera capture & Surface tablets', for: ['website', 'app', 'android'], app: '1.1.16', android: '1.1.33',
    items: [
      '📸 Incomplete Photo Guard: Automatically spots incomplete camera photos from webcams and tablet cameras before saving.',
      '🛡️ Anti-Smear Protection: Prevents smeared lines at the bottom of photos (common on Surface tablets) by falling back cleanly to the clear live view frame.',
      '🔄 Automatic Retry: Retries photo capture automatically if the camera runs into a temporary buffer glitch.',
      '✨ Clean Collages: Keeps printed and saved photos sharp and glitch-free across all devices.'
    ]
  },
  {
    date: '2026-11-10', title: 'Desktop 1.1.15 + Android 1.1.32: Live on-screen layout & resize editor with instant preview', for: ['website', 'app', 'android'], app: '1.1.15', android: '1.1.32',
    items: [
      '📐 Live On-Screen Layout Editor: new Resize UI floating tool on the Photo Session dock lets you scale the countdown, buttons, and side photo strip directly on screen.',
      '👁️ Interactive Live Preview Overlays: temporarily shows a sample countdown, start button, and side photo strip right over your live camera view while editing.',
      '✓ One-Tap Done Editing: saves the sizes for that screen and returns straight to shooting mode.',
      '🖥️ Step 7 Live Jump: "Live Resize on Screen" button in Session setup switches directly to the camera screen and opens the editor.'
    ]
  },
  {
    date: '2026-11-10', title: 'Desktop 1.1.14 + Android 1.1.31: Monitor & display scaling, prominent guest countdown & side photos auto-fit', for: ['website', 'app', 'android'], app: '1.1.14', android: '1.1.31',
    items: [
      '🖥️ Display & Monitor Scaling: new Compact (11.5" Mini Monitor), Standard, and Large / TV presets in Step 7 (Session) with fine-tuning choices for buttons, countdown, and side photos.',
      '⏱️ Prominent Guest Countdown: larger countdown ring and numbers so guests can easily see them from a distance on compact 11.5" screens.',
      '📸 Adaptive Side Session Photos: automatically adjusts side thumbnail heights based on shot count (3 or 4) so every shot fits comfortably without squishing.',
      '🎯 Responsive Buttons & Touch Targets: keeps session and shutter buttons comfortable and easy to tap on any screen size.'
    ]
  },
  {
    date: '2026-11-09', title: 'Desktop 1.1.13 + Android 1.1.30: Dynamic GIF motion, session fast-forward & interactive popups', for: ['website', 'app', 'android'], app: '1.1.13', android: '1.1.30',
    items: [
      '⚡ Dynamic GIF motion & duration: removed fixed 2.2s clip limit. GIFs now capture natural countdown motion (up to 5.4s) and adjust playback speed cleanly.',
      'Full session fast-forward: Full Session mode automatically picks the right fast-forward speed (3x–10x) for smooth 4–5s recaps.',
      'Seamless Multi-Box & Story Replay: synchronized Multi-Box Boomerang and Story Replay loop smoothly with zero end-of-loop stutter.',
      'Interactive hover popups: hovering over animation styles and loop modes shows quick visual descriptions and recommendations.'
    ]
  },
  {
    date: '2026-11-09', title: '360 Video: 1 GB high-speed Wi-Fi upload & live progress', for: ['website', 'app'], app: '1.0.112',
    items: [
      '⚡ Fast local Wi-Fi uploads up to 1 GB: recording phones automatically spot your booth Wi-Fi or hotspot and transfer 360 clips straight to the booth in seconds.',
      'Live upload progress: shows live percentage and transferred MB counters while videos upload.',
      'Laptop app guide for 360 effects: clicking 360 Desk on the website explains how the Laptop app renders slow-motion and effects faster, with a one-click download link.',
      'Helpful size tips: suggests camera settings (1080p 30fps) for smaller clips when sending over regular web connections.'
    ]
  },
  {
    date: '2026-11-09', title: 'Android app 1.1.28: Offline in-app gallery preview & instant Back to booth', for: ['android'], android: '1.1.28',
    items: [
      '⚡ In-app gallery preview: tapping "Open gallery" on the tablet opens the event gallery right inside the app, avoiding router blocks and connection hangs.',
      'Offline gallery access: browse all photos saved on the tablet during the event even with no internet.',
      'Kiosk Back button: added "← Back to booth" in the gallery header to return straight to the camera without leaving kiosk mode.'
    ]
  },
  {
    date: '2026-11-09', title: 'Full resolution live viewfinder with downsize options & smoother preview', for: ['website', 'app', 'android'], app: '1.0.111',
    items: [
      '⚡ Crisp full-resolution live preview: camera live view now runs at full camera clarity (1080p+) by default on Android tablets and Laptop apps.',
      'Flexible live preview size controls: added an option in Setup → Camera to lower the live preview resolution (720p or 480p) on slower tablets while keeping saved photos at full quality.',
      'Smoother hardware rendering: smoother live camera display and faster countdown performance.',
      'Always-sharp photo captures: printed and saved photos always stay at the camera’s full resolution regardless of preview size.'
    ]
  },
  {
    date: '2026-11-09', title: 'Roving DSLR Bridge: Wired DSLR to Android phone streaming wirelessly to Laptop booth', for: ['website', 'app', 'android'], app: '1.0.110',
    items: [
      '📷 Roving DSLR Bridge on Android: connect any Canon, Nikon, or Sony DSLR via USB cable (OTG) to an Android phone in your pocket and stream photos wirelessly to your laptop booth in real time.',
      'Automatic Shutter Detection: automatically detects when the photographer presses the shutter button on the camera and transfers the photo in about half a second.',
      'Pocket Lock Mode & Vibration Alert: dims the phone screen to save battery and prevent accidental taps while keeping the connection live, vibrating when each photo is delivered.',
      'Photographer Desk Queue: incoming roving photos appear automatically in the Photographer Desk at the booth for reviewing, framing, and printing.',
      'No extra licence needed: the Android activation screen includes a direct "📷 Roving DSLR Bridge" button so any spare Android phone can send photos without using a device slot.'
    ]
  },
  {
    date: '2026-11-09', title: 'High-speed camera live view & capture pipeline performance', for: ['website', 'app'], app: '1.0.109',
    items: [
      '⚡ High-speed camera pipeline: restructured live view frame dispatch and capture processing for near-zero shutter delay on Android tablet and desktop apps.',
      'Silky smooth live preview: optimized frame buffer transfers and render scheduling to eliminate live view stutter while countdown runs.',
      'Faster photo processing: streamlined multi-box layout generation and reduced memory footprint during high-resolution burst captures.',
      'Includes Auto Smart Match GIF motion styles (Story Replay for strips, Multi-Box Boomerang for grids) and seamless 1.0s story replay hold.'
    ]
  },
  {
    date: '2026-11-09', title: 'Auto Smart Match for Live Motion GIFs & seamless story replay pause', for: ['website', 'app'], app: '1.0.108',
    items: [
      '⚡ Auto Smart Match: booth automatically pairs chosen layouts with their optimal motion style (vertical strips automatically use Story Replay Box 1 → 2 → 3 → 4, while 2×2 grids and multi-cut sheets use simultaneous Multi-Box Boomerang).',
      'Seamless Story Replay pause: added calibrated 1.0-second hold on the completed photo strip before repeating, allowing guests to admire the finished print.',
      'Dynamic operator feedback: Setup → Extras dynamically explains the auto-matched motion style whenever a layout is chosen.',
      'Full cross-platform synchronization across Desktop, Android, iOS, and Web.'
    ]
  },
  {
    date: '2026-11-08', title: 'Creative Live Motion GIFs, Radiant K-Film filter & Gallery enhancements', for: ['website', 'app'], app: '1.0.107',
    items: [
      'Multi-Box Boomerang GIF: each layout box records guests\' live motion before each photo snap and loops seamlessly together in strip and grid layouts.',
      'Flexible animation styles in Setup → Extras: choose between Multi-Box Boomerang, Story Replay (sequential 1 → 2 → 3 → 4), or Full Session.',
      'Radiant / K-Film filter: clean, aesthetic skin tones and crisp whites for modern booth shots in setup and live quick filters.',
      'Ultra-smooth looping: endpoint de-duplication removes pause stutter, and 6-frame palette sampling ensures high color fidelity.',
      'Gallery & Offline Sharing: guest personal QR view displays files in exact sequence (1st Print -> 2nd GIF -> 3rd Solo Shots) with solo & GIF badges and one-click "All Media" batch download.'
    ]
  },
  {
    date: '2026-11-08', title: 'Solo photos & roving: high-quality individual raw shots in gallery and dual roving uploads', for: ['website', 'app'], app: '1.0.106',
    items: [
      'New "Include solo shots in gallery" switch in Setup → Share (ON by default): saves high-quality individual raw shots without template design into the event folder for regular booth sessions and roving photoman.',
      'Dedicated "Solo Photos" tab in online and offline event galleries with solo badges, instant filtering, and one-click batch download.',
      'Roving photographer dual-upload: roving shots processed in the Photographer Desk now upload both the high-quality raw solo photo and the composite print with template design, ready for sharing and printing.'
    ]
  },
  {
    date: '2026-11-08', title: 'Rush ID Station 1.0.6: Epson L120 photo boost, printer diagnostics & instant cutting line controls', for: ['website'],
    items: [
      'Added Photo Paper & Ink-Tank Boost (+6% contrast, vibrant colors) and 3.5 mm safe margin guard for Epson L120 and L-series printers.',
      'New "Configure Printer" and "Run Head Cleaning" buttons in Review and Settings directly open Windows printer preferences and maintenance.',
      'Instant cutting line control on the Review screen: switch between None (borderless), subtle corner tick marks, and full borders with 1 tap.',
      'Calibration Test Print sheet with CMYK bars, 16-step grayscale ramp, and text sharpness targets.',
      '1-Tap popular Philippine ID combo packages (Combos A through E: Standard Job, Passport + 2×2, Universal Mix, Student Set, Executive 2×2).',
      'Daily print count and revenue tally in Staff Settings.'
    ]
  },
  {
    date: '2026-11-08', title: 'Android app 1.1.19: Auto-open on boot and Kiosk Home Launcher mode', for: ['android'], android: '1.1.19',
    items: [
      'The Android tablet app (v1.1.19) now includes an auto-start feature: when the tablet powers on or restarts, photobooth4u can open automatically.',
      'Long-press anywhere on the screen to open the new Operator Menu and toggle "Auto-Open on Boot: ON / OFF" with a single tap.',
      'For dedicated event booths, "Kiosk Home Launcher" can be enabled in the Operator Menu to set photobooth4u as the tablet\'s default Home app, launching straight into the booth and preventing guests from exiting with the Home button. To access tablet settings or Wi-Fi, tap Exit → Tablet Settings.',
      'Updated the PDF Tablet Guide (page 6 & 9) with step-by-step instructions for kiosk operation and auto-boot setup.'
    ]
  },
  {
    date: '2026-11-08', title: 'My frames: uploaded frames now stay after a restart, and you can keep up to 100', for: ['website', 'app', 'android'], app: '1.0.105', android: '1.1.18',
    items: [
      'Fixed: frames you uploaded could show up white (design missing) or not save after the app was restarted, especially offline. The pictures were kept in a small storage that fills up after a few big frames. They are now kept in the larger on-device storage, and pictures saved the old way are moved over the first time they load. Android app 1.1.18 has the same fix.',
      'My frames now holds up to 100 frames (it was 8). Big frame pictures are also downloaded a few at a time, so a new tablet can get them all back from your account.',
      'Frames that already lost their picture cannot be rebuilt by the update. If they were saved to your account, open the booth online once and they come back; otherwise upload them again.'
    ]
  },
  {
    date: '2026-11-08', title: 'Android tablet: your saved layouts, profiles and themes are back after the 1.1.16 update', for: ['android'], android: '1.1.17',
    items: [
      'Android app 1.1.16 fixed a bug that showed the word "null" on the start screen, but on tablets running offline with a normal rental code it also looked for the saved setup in a new place, so uploaded layouts, profiles and My themes seemed to be gone.',
      'Android app 1.1.17 copies them over from the old place the first time it opens, and keeps the old copies. If you already saved something since the update, that is kept and the uploaded layouts you had before are added back to it.',
      'Only tablets running offline with a normal (not Lifetime) rental code were affected. The website and the laptop app were not.'
    ]
  },
  {
    date: '2026-11-08', title: 'Saved profiles keep your vouchers, and offline no longer changes your payment mode', for: ['website', 'app', 'android'], app: '1.0.104', android: '1.1.16',
    items: [
      'A saved profile now includes the event’s voucher batches (which codes are unused, used or cancelled). Tap "Use everything" to bring them back; vouchers already used here stay used. "Design only" leaves vouchers alone.',
      'Profiles also remember your paper size, your own paper sizes, keychain printing and the photographer’s one-big-print setting. These load with "Use everything" too, and are included when you export or import profiles.',
      'Fixed: going offline (Android offline mode or the laptop app) used to switch QR payments off and save that. Your chosen payment mode is now kept; offline just skips QR for the moment.',
      'Fixed: a setup changed while offline is now sent to the server when the tablet is back online, instead of the older copy coming back on other devices. Android app 1.1.16 also gives the offline booth the same Lifetime options as online.',
      'Fixed: the start screen showed the word "null" under the button on the Android tablet when the code has no fixed folder name, and the top corner said "Ready · Traditional booth". It now shows just "Ready", and no "null".'
    ]
  },
  {
    date: '2026-11-08', title: 'Canon over USB: no more "Camera disconnected" between photos', for: ['website', 'app', 'android'], app: '1.0.103', android: '1.1.15',
    items: [
      'A Canon (for example the 60D) is still saving the photo when the next live view is asked for, and refuses it for a moment. The booth used to treat that as a lost camera and show "Camera disconnected. Reconnecting…" between shots even though the photo was saved. It now waits (up to 45 seconds), asks the camera for live view again every few seconds, and shows the last picture meanwhile.',
      'While a photo is being taken the booth no longer queues live view requests behind it, and a request that only timed out while the camera was busy saving no longer counts as a lost camera. A cable pulled or a camera switched off is still noticed at once.',
      'The camera log now records "live-back" with how long live view took to return after each photo. Same fix on the Android tablet (app 1.1.15).'
    ]
  },
  {
    date: '2026-11-07', title: 'Save power on the welcome screen: dim, then turn the display off', for: ['website', 'app', 'android'], app: '1.0.102', android: '1.1.13',
    items: [
      'New in Setup → Welcome screen → "Save power while waiting": choose after how many minutes without a touch the booth dims the screen, and after how many minutes it goes fully black. Both default to Never, so nothing changes until you set them.',
      'One touch wakes the screen. That first touch only wakes it, so a guest bumping the screen never starts a session by accident. Dimming only happens while the welcome screen is showing, never during a session.',
      'On the Android tablet (app 1.1.13) the tablet\'s own brightness is lowered too, then restored on wake. On a laptop the screen goes dark through the booth itself (the monitor backlight stays on).'
    ]
  },
  {
    date: '2026-11-07', title: 'Canon over USB: reconnects by itself after the camera went to sleep', for: ['website', 'app'], app: '1.0.101',
    items: [
      'A Canon (for example the 60D) left idle for a long time could go to sleep and then stay on "Camera disconnected. Reconnecting…" even though it was still plugged in. The booth now starts a clean camera session after a drop, so it comes back by itself without unplugging the camera.',
      'The app now also sends the camera its "stay awake" signal every 10 seconds, including on older EOS models that do not list it.',
      'The message now says when live view stopped (the camera may have gone to sleep) and to switch the camera off and on if it stays that way. On the camera, setting Auto power off to Disable is still the most reliable setup.'
    ]
  },
  {
    date: '2026-11-08', title: 'Android tablet: USB webcams that only work uncompressed (YUYV)', for: ['android'], android: '1.1.14',
    items: [
      'The Android app (1.1.14) now tries the same size as uncompressed YUYV right after MJPEG, before it steps down to a much smaller size. Some webcams show no picture in MJPEG on a weak tablet port or hub but work in YUYV (for example 1280×720). Uncompressed video is limited by USB, so the frame rate is lower (often about 10 fps at 720p).',
      'New under USB webcam preview: "Max YUYV" starts from the biggest uncompressed size the webcam lists. The Exact size list now shows every MJPEG and YUYV size, including bigger YUYV sizes (for a Logitech Brio on a fast USB port).',
      'If a size is rejected or makes the webcam reset, the app now tries that size once more with the USB library\'s bandwidth fix, and remembers it for that webcam if it gives a picture.'
    ]
  },
  {
    date: '2026-11-07', title: 'Android tablet: USB webcam that resets itself no longer stays black', for: ['android'], android: '1.1.12',
    items: [
      'The Android app (1.1.12) remembers webcam sizes that make the webcam reset itself (a weak tablet port or unpowered hub) and skips them next time. If the webcam drops out while starting, the app waits for it to come back and continues with the next size.',
      'Standard sizes (720p, 480p) are tried before odd ones, and the size that worked last time is tried first. For a webcam on a tablet, a powered USB hub is still the most reliable setup.',
      'New: under USB webcam preview you can pick one exact size from the list the webcam reports (for example 1280×960). The booth then uses only that size and shows an error instead of falling back. Max no longer skips sizes that reset the webcam before.'
    ]
  },
  {
    date: '2026-11-07', title: 'Android tablet: USB webcam no longer stays black', for: ['android'], android: '1.1.11',
    items: [
      'The Android app (1.1.11) now tries only a short list of sensible webcam sizes, including a lower frame rate for weak tablet USB ports, so a webcam that cannot start at full speed falls back in about 30 seconds instead of staying black.',
      'If the webcam still sends no picture, the message now points to a powered USB-C hub, and "Copy camera log" lists every step the app tried so we can see why.'
    ]
  },
  {
    date: '2026-11-07', title: 'Android tablet: print straight to a DNP photo printer over USB (beta)', for: ['android'], android: '1.1.10',
    items: [
      'The Android app (1.1.10) now prints to a DNP DS-RX1 / RX1HS, DS620 / DS620A or DS40 plugged into the tablet with a USB OTG cable. No driver, no laptop, and it works offline.',
      '4×6, 3.5×5, 5×7, 6×8 and 6×9, to match the paper loaded, with a Glossy or Matte finish. Strip layouts on 4×6 paper are cut into two 2×6 strips by the printer.',
      'Paper end, ribbon end, an open door or the wrong paper show as a message on the booth.',
      'This is a beta: run a Test print before your event. See the DNP printing guide for the steps.'
    ]
  },
  {
    date: '2026-11-07', title: '360 Desk: Redrawn Effects (Fire, Diamonds, Bats, Lightning and More)', for: ['website', 'app'], app: '1.0.100',
    items: [
      'Fire & Hot Embers now has real flames along the bottom and glowing embers in every shade rising up the frame, not plain red and orange circles.',
      'Diamond Facets are now cut gems whose facets flash as they tumble. Spooky Bats are flapping bat shapes over low mist. Electric Lightning is branching bolts that flash and fade. Twinkling Galaxy has spiked stars, glow and shooting stars.',
      'Also redrawn: Prism Light Leak, Rainbow Strobe, Art Deco, Hexagon Grid, Neon Frame, Stage Spotlights, Summer Flare, Film 8mm, Retro VHS, Midnight Fireworks (real bursts), New Year Sparklers, Stage Smoke, Disco Ball and UV Glow. Soft glows are now really soft instead of flat discs.',
      'In the 360 desk preview, border, light, lightning, fire and firework effects now play the real effect, so the preview matches the finished video.'
    ]
  },
  {
    date: '2026-11-07', title: 'Receipt printers: colour receipts print cleanly, stickers show, fewer lines', for: ['website', 'app'], app: '1.0.99',
    items: [
      'Colour receipts on a thermal printer now print like the black & white ones: the text stays solid black (before, Lightness greyed it and letters like the “1” in “1x SMILES” broke up), and the wall behind the guests, light clothes and faces keep their shading instead of turning white.',
      'Print quality Best no longer washes out receipt photos: it still sharpens, but keeps the light greys.',
      'Stickers on receipts print dark enough to see (a gold star or a pink bow used to come out almost blank).',
      'Fewer lines across the photos: a thermal print is sent in pieces, and each piece now ends in white paper (the gap between photos) where the printer’s short stop cannot be seen. Works for Bluetooth, and for USB and Wi-Fi printers on the tablet. If you still see a line, choose Smooth + slow printing (4) in the smooth-print test.',
      'Lightness for receipts now changes the photos only. Print the darkness test strip again to pick the level that suits your printer.'
    ]
  },
  {
    date: '2026-11-07', title: 'Check for updates by hand, cleaner receipt photos, stickers that match the filter', for: ['website', 'app'], app: '1.0.98',
    items: [
      'New in Setup › Share: App updates, with a Check for updates button on the laptop app and the tablet. Use it any time, also after you chose Later or Close on an update. Windows downloads and installs it, a Mac downloads it for you to drag into Applications, and the tablet asks Android to install it. It needs the internet.',
      'Receipt printers: photos are turned into dots once, at exactly the printer’s width, so they come out cleaner and sharper (before, they were dotted twice and looked grainy). The print preview shows the real dots. For the best result choose Print quality: Best.',
      'Stickers now take on the photo’s look in the saved photo, the QR copy and the print: black & white on a B&W photo, sepia on sepia, and so on. While guests place them they keep their colours; Preview shows the final look. They also print on receipts (as dots on a B&W receipt) and on keychain and strip sheets.',
      'Tablet: the Wi-Fi and QR signs are saved to the Gallery (Pictures › photobooth4u) so you can print them.'
    ]
  },
  {
    date: '2026-11-07', title: 'Edges: fix a printer that cuts off or leaves white at a side', for: ['website', 'app'], app: '1.0.97',
    items: [
      'New in Print settings: Edges (this printer). Move the picture in or out on the top, bottom, left and right, 0.5 mm a press. Saved for each printer, and used for every print on the laptop app, the tablet and the website.',
      'New: Print edge test. It prints a scale of coloured bars on every side. The first bar you can see on a side is the number to set there, so you do not have to guess: the preview cannot show how much a borderless printer enlarges the picture.',
      'Mac: borderless prints on Canon G-series and other AirPrint ink-tank printers are now sent at 98% (96% left a thin white line on a Canon G3030). Fine-tune any side with Edges.'
    ]
  },
  {
    date: '2026-11-07', title: 'Borderless prints on Mac no longer cut off (Canon G3030 and other ink-tank printers)', for: ['app'], app: '1.0.96',
    items: [
      'On a Mac, Canon G-series, Epson and other ink-tank printers added over AirPrint enlarge a borderless picture a little past the paper edge, which trimmed the title, the footer and the characters at the sides. The app now sends the page slightly smaller, so after the printer enlarges it the whole layout fills the paper edge to edge.',
      'SELPHY, DNP, HiTi and other dye-sub printers do not enlarge, so their prints are unchanged. Windows printing is unchanged.',
      'Tip: keep text about 3 mm in from the edges of a frame design. Borderless paper can sit up to about 1 mm off-centre in any inkjet printer.'
    ]
  },
  {
    date: '2026-11-06', title: 'Arrange & Print, and the QR code in a pop-up', for: ['app', 'website'], app: '1.0.95',
    items: [
      'New in Setup, step 7 Session, "After the photos": Show the QR code in a pop-up. After the last photo the finished picture is shown on its own for a few seconds (almost the whole screen on an upright tablet), then a pop-up shows a big QR code with Print and Done. With "Print first before showing QR" on, the pop-up says Printing and the QR code appears when the print is done. Also on the Android tablet app 1.0.107.',
      'New operator button "Arrange & Print" (it is hidden while the booth is locked, so it opens only after the PIN): pick finished strips from this computer, the event gallery or files, put as many as fit on A4, Letter and other paper, and print.',
      'Crop any strip with the new crop window (drag the edges or corners, or lock the shape to 1:3, 2:3 or square), then tap Keychain 2.5×7.5, 2×6 or 4×6 to fit it to that size. Drag strips in the preview to move them.',
      'Fixed: the Print button seemed to do nothing because its messages were hidden behind the screen. They now show under the button, and you can choose the printer for the paper right there.'
    ]
  },
  {
    date: '2026-11-06', title: 'Android Tablet Updates Download Inside the App', for: ['android'], android: '1.0.106',
    items: [
      'Android tablet app 1.0.106: from the next version on, tapping "Update" downloads it inside the app with a progress bar (no browser, no GitHub page), then Android asks "Update this app?".',
      'The first time, Android asks once to allow photobooth4u to install apps ("Allow from this source"); the update then carries on by itself. If the Wi-Fi drops, tap "Try again".'
    ]
  },
  {
    date: '2026-11-06', title: 'Clicker Fix and Smooth Thermal Prints', for: ['app', 'website'], app: '1.0.94',
    items: [
      'Presenter clicker / Space / Enter: each press now does one thing. Between photos it skips the wait, instead of also showing "Getting the camera ready… one moment".',
      'Thermal receipt printers (Bluetooth, USB and Wi-Fi): lines across the picture? In Print settings, "Print a smooth-print test strip" prints one strip in four ways (Careful, Standard, Smooth, Smooth + slow). Tap the cleanest one; it is saved for that printer only.'
    ]
  },
  {
    date: '2026-11-06', title: 'Bigger Sticker Screen, Printers That Reconnect by Themselves, and Arrange & Print', for: ['app', 'website', 'android'], app: '1.0.93', android: '1.0.104',
    items: [
      'Stickers: the Decorate screen now fills the whole screen. The photo is as big as it fits and nothing covers it; stickers sit beside it (landscape) or in a sheet under it that guests can pull up or down (portrait). Bigger sticker buttons, and Smaller / Bigger / Turn / Copy / Remove appear right next to the selected sticker.',
      'Stickers: zoom in to place small stickers (the + / Fit / − buttons, a two-finger pinch on the photo, or a double-tap). Pinch a sticker to resize and turn it.',
      'Bluetooth receipt printer (Android app 1.0.104): the tablet no longer forgets the printer when it is switched off or the app is closed. It links to it again by itself when it is switched back on, and a print sent while it was off waits and goes out when it is back, instead of opening the print screen.',
      'USB SELPHY and other USB printers (Android app): switched off and on again, or unplugged and plugged back in, the booth finds the printer again by itself and keeps its paper, colour and quality settings. Prints sent while it was off wait for it.',
      'New Printer status chip in the operator dock: green when ready, amber while reconnecting, red when a printer is off (with how many prints are waiting). Tap it to reconnect now, send a test print, clear waiting prints or open Print settings. Guests never see it on a locked booth.',
      'Laptop app: Arrange & Print lets you browse the pictures already saved on this laptop (this event first, then older ones) and print them.'
    ]
  },
  {
    date: '2026-11-06', title: 'Laptop App Opens Again (Fix for 1.0.90 and 1.0.91)', for: ['app'], app: '1.0.92',
    items: [
      'Laptop app versions 1.0.90 and 1.0.91 could stay stuck in the background without opening a window. This version fixes it. Because the stuck app cannot update itself, download and install this version from the app download page (/app/). Your settings, photos and licence are kept.'
    ]
  },
  {
    date: '2026-11-06', title: 'Laptop App: Choose Where to Save the Wi-Fi Sign', for: ['app', 'website'], app: '1.0.91',
    items: [
      'The Wi-Fi sign now opens a Save As box (File Explorer on Windows, Finder on Mac) so you pick the folder. It starts in the folder you used last time. If you cancel, nothing is saved and the app says so.'
    ]
  },
  {
    date: '2026-11-06', title: 'Vouchers: Every Payment Option Now Shows Up, Including Option 3', for: ['app', 'website'], app: '1.0.90',
    items: [
      'Fixed: when you added a third (or fourth) payment option, it was missing from the voucher picker next to "Make vouchers", so you could not make or print vouchers for it. Every option now appears as soon as you add, rename or remove it.',
      'Also in this release: named Saved profiles (save a whole setup under a name and load it on any device on your code), and small animated GIFs can be used as pictures.'
    ]
  },
  {
    date: '2026-11-06', title: 'Many Photo Spots, Few Photos: Every Strip Repeats the Same Photos', for: ['app', 'website'], app: '1.0.89',
    items: [
      'New option under your own frame: "Every strip repeats the same N photos, top to bottom". With 24 photo spots in 8 strips of 3 and N = 3, guests take just 3 photos and every strip shows photo 1, 2, 3 from top to bottom. Spots you add later repeat too. N is suggested from your frame; set it to 5 for strips of 5.',
      'In Edit photo spots, the number on each box shows which photo it uses. The setting is saved with the frame and shared with other devices on the same code.'
    ]
  },
  {
    date: '2026-11-06', title: 'Up to 40 Photo Spots per Frame and a Copy Spot Button', for: ['app', 'website'], app: '1.0.87',
    items: [
      'Your own frames can now have up to 40 photo spots (it was 8), for big sheets with many small pictures. Add spot, Split and Find again all use the new limit.',
      'New Copy spot button in Edit photo spots: select a box and tap Copy spot to make another with the same size and tilt, then drag it into place. The copy becomes the next photo in the order.'
    ]
  },
  {
    date: '2026-11-06', title: 'Prints per Payment Option (Softcopy Only), Thermal Darkness Test, Bluetooth Printer Fixes', for: ['app', 'website'], app: '1.0.86',
    items: [
      'Each payment option now has its own Prints choice: the default, No print (softcopy only), or 1 to 5 prints. A softcopy-only option still gives the QR, download and GIF you set in Extras, but the guest gets no paper print (no Print button, no auto-print). Guests see "Softcopy only, no print" or "1 print included" under each option, and voucher tickets show it too. Options must have different labels; a repeated label is numbered automatically.',
      'Thermal prints too dark: the Lightness setting now works on black and white receipt layouts (it used to have no effect on their photos). New Print a darkness test strip button under Print quality prints five Lightness levels on one strip; tap the one that looks best and it is saved for that printer.',
      'Small 58mm Bluetooth printers that printed gibberish, hex text or gaps: jobs are now sent in small pieces with short pauses, in shorter image bands, with no cut command on 58mm. The Test print now uses the right 58mm width. New "Prints gibberish?" checks in the Bluetooth printer settings (text, small picture, full strip) with Speed and Picture mode (Compatibility) choices. The GZQIANJI GZM5803L printer is recognised.',
      'Android app: the tablet now sends Bluetooth print data in paced pieces itself, and a failed print no longer makes the tablet forget the chosen printer.'
    ]
  },
  {
    date: '2026-11-05', title: '360 Desk: Rendered Effects Move Exactly Like the Live Preview', for: ['app', 'website'], app: '1.0.85',
    items: [
      'The 360 desk now draws the particle effect for the finished video with the same engine as the live preview, frame by frame, using your Effect Motion & Behavior settings (Trajectory, Speed, Opacity, Size, Wobble, Location). What moves in the preview now moves the same way in the rendered video.',
      'This covers the particle effects (confetti, hearts, petals, bubbles, snow, dust, stars and so on). Border, light and strobe effects keep their own look.',
      'Rendering a clip with an effect takes a few seconds longer while the effect is drawn. If it cannot be drawn, the video is still made with the previous effect loop.'
    ]
  },
  {
    date: '2026-11-05', title: 'No 360 Buttons on Android, Epson Borderless Test Mode (Android)', for: ['android'], android: '1.0.97',
    items: [
      'The 360 desk and Record 360 buttons no longer show in the Android app (phones and tablets). They stay in the laptop app and on the website.',
      'For testing only (hidden unless Admin turns the debug option on): the Epson L-series built-in Epson mode has Normal 720 dpi and Best 1440 dpi test qualities for 4x6 glossy photo paper, now with borderless as well. It has not been tried on every printer, so the normal printing choices stay as they are.'
    ]
  },
  {
    date: '2026-11-05', title: 'Choose Your Own Booth Wi-Fi Name and Password', for: ['app', 'android'], app: '1.0.84',
    items: [
      'Windows laptop: the booth Wi-Fi (the laptop making its own network, no router needed) now has a name and password you choose in Setup. Press "Save name & password"; if the booth Wi-Fi is on, it restarts with the new ones. It still needs no internet.',
      'Android tablet (Android 10 and newer): you can set the booth Wi-Fi password and the end of its name (Android always starts it with DIRECT-pb-). If Android makes its own network instead, Setup tells you the name it used and the Join QR uses that one.',
      'Android tablet: a new "Use the phone\'s own Hotspot instead" button opens Android\'s Hotspot settings, where any name and password can be chosen; type the same ones in the Wi-Fi boxes so the Join QR matches. The app no longer shows a made-up name when the phone\'s own Hotspot is on.',
      'Mac: Setup now explains that the name and password are set in System Settings > Sharing, and no longer locks the Wi-Fi boxes to a name the Mac is not using.'
    ]
  },
  {
    date: '2026-11-05', title: 'Insta360 and USB Camera Help, Epson L-Series Printing (Android)', for: ['android'], android: '1.0.95',
    items: [
      'If an Insta360 (or another USB camera) is plugged into the tablet and does not show as a webcam, the Camera panel and the camera error now say why: for example that it is in phone-control, picture-transfer or USB-drive mode and needs its USB mode set to Webcam on the camera, or that Android still needs your OK to use it. Every USB device the tablet sees is also written to the camera log (Copy camera log).',
      'Epson L3210, L3200, L3230, L1210, L1230 and L1250 printers now warn when a paper size cannot print borderless (these printers do borderless only on 4x6 in, 3.5x5 in, 16:9 wide and 100x148 mm) and print with a normal border on other sizes.',
      'Epson L8050, L3210 and L3276 over USB can be switched to the app\'s own Epson mode (Normal / Draft quality, colour mode, borderless) from the printer list. The default stays driverless printing.'
    ]
  },
  {
    date: '2026-11-05', title: 'Link Vouchers to Printers, Print Quality for Each Printer, More Thermal Printers', for: ['app', 'website'], app: '1.0.83',
    items: [
      'New optional switch in Camera & printer: Link vouchers to printers. When it is on, each payment option in Setup gets a Printer choice, and guests who pay or use a voucher for that option print on that printer, with that printer\'s own colour, brightness and quality. It is off by default, and a device that does not have the linked printer prints the normal way, by paper size.',
      'Print quality (Best, Normal, Draft) for each printer set up through the Print Helper or the laptop app. Best is the default, as before, and is only used if the printer driver offers it. It is saved per printer.',
      'More thermal receipt printers are listed and recognised: Rongta RP and RPP series (RP30, RPP30, RP326, RP80, RPP300), ArcticBreeze RP30, HPRT, Gprinter and iDPRT.'
    ]
  },
  {
    date: '2026-11-05', title: 'Print Queue, Separate Settings for Each Printer, Vouchers Linked to Printers and RP30 Thermal Printer (Android)', for: ['android'], android: '1.0.94',
    items: [
      'Print queue: while a printer is still printing, the next guest\'s print waits in line instead of the Print button staying on "Printing, please hold". Each printer has its own line, so a Canon SELPHY and a Bluetooth thermal printer print at the same time. The button shows how many prints are in the queue. If a queued print fails, the Android print screen opens so the sheet is not lost.',
      'Each printer now keeps its own colour, brightness, photo layout and print quality (Wi-Fi and USB quality, colour mode and paper type too). They are remembered by printer name, so a USB printer that is unplugged and plugged in again finds its settings, and the Bluetooth printer keeps its own settings by its Bluetooth name.',
      'Use two Wi-Fi or USB printers: pick the printer for each paper size, for example the Brother for A4 and the Epson for 4x6.',
      'Optional Link vouchers to printers switch (Camera & printer): each payment option can print on its own printer.',
      'Thermal printers: RP30 / RP30A-UB, Rongta RP and RPP series, ArcticBreeze, HPRT, Gprinter and iDPRT are recognised over Bluetooth and USB. A USB printer the app does not know, including one that only calls itself "USB Printer Port", can now be tried as a thermal receipt printer: choose a Receipt paper size, then tap it in the printer list.'
    ]
  },
  {
    date: '2026-11-05', title: 'Colour Correction for Prints Only, Thermal Print Quality (Best, Normal, Draft)', for: ['app', 'website'], app: '1.0.82',
    items: [
      'Lightness and Red, Green and Blue correction now change only the printed photo and the print preview. The guests\' camera, the photos on screen and the digital copies stay natural.',
      'Thermal printers: new Print quality choice (Best, Normal, Draft) when a receipt paper is selected. Best is sharper with balanced darkness, Normal is the standard look, Draft uses coarse dots for quick tests. It is remembered for each printer.',
      'The old "System Print Dialog · All available printers" button is now "Android print screen · any printer", with a note to use Bluetooth or a Receipt printer for thermal photos.'
    ]
  },
  {
    date: '2026-11-05', title: 'Colour for Prints Only, Thermal Quality, Calmer Print Settings and Lock PIN Fix (Android)', for: ['android'], android: '1.0.93',
    items: [
      'Lightness and colour correction now change only the print and the print preview, not the guests\' camera or screen.',
      'Print quality for thermal printers: Best, Normal or Draft.',
      'Calmer screens: helper sentences show as one line (tap to read it all), and photo size, borderless and colour correction sit behind one "More options" row in Print settings.',
      'Fixed: saving the lock PIN in the Android offline app no longer fails with "Check the internet". The PIN stays on the tablet and survives a code renewal.'
    ]
  },
  {
    date: '2026-11-05', title: 'Separate Colour and Photo Layout for Each Printer, with Printer Profile Chips', for: ['app', 'website'], app: '1.0.81',
    items: [
      'Each printer now keeps its own Lightness and Red, Green and Blue correction. Use it when a thermal printer prints too dark but a photo printer does not. Choosing a printer, or a paper size mapped to another printer, loads the values saved for that printer.',
      'Printer profile chips: tap a printer to edit its colour without changing the paper size. The printer in use is tagged, and a dot marks printers with custom colour. Copy colour from another printer in one tap.',
      'The Lightness & Colour Correction section is collapsed by default. Its header shows the current values (for example Light +25, R -5) and a dot when something is adjusted; Reset stays in the header.',
      'Photo size on paper and Borderless are also remembered per printer and switch with the paper size.',
      'Your existing adjustment stays with the printer you use now; other printers start at 0. Per-printer values are included in the saved setup, so they carry over when you restore it.'
    ]
  },
  {
    date: '2026-11-05', title: 'Separate Colour and Photo Layout for Each Printer (Android)', for: ['android'], android: '1.0.92',
    items: [
      'Each printer keeps its own Lightness and Red, Green and Blue correction, plus its own photo size on paper and Borderless setting. Printer profile chips let you edit another printer without changing the paper size.',
      'Lightness & Colour Correction is collapsed by default and shows its current values in the header.'
    ]
  },
  {
    date: '2026-11-05', title: 'Animated 360 Effects Now Really Move, with Trajectory, Size, Wobble & Location', for: ['app', 'website'], app: '1.0.80',
    items: [
      'Fixed static effects: most of the 40 animated effect loops froze after a few frames, so effects looked like a still picture in the finished video. All loops are rebuilt and now move through the whole clip.',
      'Effect Motion & Behavior now applies in the render, not only in the preview: Trajectory (vortex, falling, rising, burst, beat pulse, wind drift), Size, Wobble and Location (full screen, centre, edges, top, bottom). Frame-style effects such as neon and fire borders keep their own look.',
      'Updated effects reach existing installs: the app refreshes its built-in effect library on start, and keeps any effects you added yourself.',
      'The effect library is a little larger (about 20 MB) because the loops are now truly animated.'
    ]
  },
  {
    date: '2026-11-05', title: 'Animated 360 Effects Now Really Move, and No 360 Buttons on Phones (Android)', for: ['android'], android: '1.0.91',
    items: [
      'Record 360 and 360 desk are no longer shown on Android phones; they stay on tablets (and in the laptop app).',
      'Matches the laptop app version for the 360 desk. Effects are applied by the laptop app, which now renders them with real motion and the Trajectory, Size, Wobble and Location settings.'
    ]
  },
  {
    date: '2026-11-05', title: 'Safer 360 Studio Dialogs, Working Save-as-Preset, Smoother Thumbnails & Re-pick Spinner', for: ['app', 'website'], app: '1.0.79',
    items: [
      'In-page confirmations: Clear list and Remove now open an on-screen box (Cancel is selected by default) and ask whether to keep or delete the original files.',
      'Save as preset now opens a proper name box. The old pop-up does not exist in the laptop app, so naming a preset could fail.',
      'Smoother queue: thumbnails no longer reload while a video renders.',
      'Preset list shows “Current look” instead of a blank box, and Line 2 text now starts at a more readable size.',
      'Spin & Print preview shows a spinner and locks the controls while it takes the frames again after a re-pick.'
    ]
  },
  {
    date: '2026-11-05', title: 'Safer 360 Studio Dialogs, Save-as-Preset & Re-pick Spinner (Android)', for: ['android'], android: '1.0.90',
    items: [
      'On-screen confirmations for Clear list and Remove, a working Save as preset name box, steadier thumbnails, and a spinner while Spin & Print re-picks frames.'
    ]
  },
  {
    date: '2026-11-05', title: 'Sticker Packages, Decorate Timer, Resize & Rotate Handles & a Fixed Live Preview', for: ['app', 'website'], app: '1.0.78',
    items: [
      'Sticker packages: Usual, Birthday, Christmas, Debut, Party and Christening (27 new stickers and banners). Tick which packages guests can use; guests switch between them with tabs.',
      'Decorate timer: choose 15 seconds to 2 minutes, or No timer so guests take their time and tap Done when finished.',
      'Resize and rotate in the sticker’s own box: drag a corner to resize and the round handle to turn, on the guest screen and the Setup preview.',
      'Preview button on the guest sticker screen shows the final photo without the box or handles.',
      'Live 360 preview no longer disappears once the Share QR or progress bar appears, and the guest QR codes under it are compact side-by-side cards.'
    ]
  },
  {
    date: '2026-11-05', title: 'Sticker Packages, Decorate Timer & Resize / Rotate Handles (Android)', for: ['android'], android: '1.0.89',
    items: [
      'Six sticker packages the operator can tick for guests, a selectable decorate timer (or none), and drag-handle resize and rotate on the guest sticker screen.',
      'Fixed the 360 live preview collapsing when the QR codes or progress bar appear.'
    ]
  },
  {
    date: '2026-11-05', title: '360 Studio Polish: Working Share QR, Rendered Preview, Spin & Print Preview & Tablet Layout', for: ['app', 'website'], app: '1.0.77',
    items: [
      'Share + QR fixed: both QR codes show again next to the video, the Wi-Fi password stays hidden until you tap Show, and Back to Studio brings the live preview back.',
      'Rendered preview: a finished video opens as the rendered result with a Rendered badge, the overlay preview switches itself off, and one tap on Edit again unlocks the options.',
      'Spin & Print preview: see the strip or keychain layout and the frames in the 360 booth first, re-pick moments, switch Solo or Multi-angle, choose the paper, then continue to print.',
      'Typing fixed: spaces now work in every text line (the remote-shutter key no longer steals them), with length limits and a too-wide warning.',
      'Easier studio: mute button for the preview, locked options still scroll, the first clip is selected automatically, and a bigger preview that matches the clip shape.',
      'Tablets and phones: stacked layout with the preview on top, finger-sized buttons, and a header and timeline that fit narrow screens.'
    ]
  },
  {
    date: '2026-11-05', title: '360 Studio Polish: Share QR, Rendered Preview, Spin & Print Preview & Tablet Layout (Android)', for: ['android'], android: '1.0.88',
    items: [
      'Working Share + QR, rendered preview with Edit again, mute button, and the Spin & Print preview with re-pick and paper size.',
      'Stacked tablet layout with the live preview on top and finger-sized buttons for the Samsung tablet in portrait.'
    ]
  },
  {
    date: '2026-11-05', title: 'Seamless Side-by-Side 360 Studio Desk, Tab Alignment & Controls Lock Engine', for: ['app', 'website'], app: '1.0.76',
    items: [
      'Seamless Two-Column Studio Layout: Fixed layout spacing so editing options and live preview sit neatly side by side on all screen sizes without overlapping.',
      'Navigation Tab Alignment: Matched the top tab bar to the control sections in exact order (Queue -> Presets -> Look -> Text -> Audio) with smooth scrolling.',
      'Active Processing Lock: Editing controls dim and lock while a video is rendering, while keeping the Unlock/Edit banner ready.',
      'Easy Drag & Corner Resize: Smoother dragging and resizing on text boxes right inside the preview.'
    ]
  },
  {
    date: '2026-11-05', title: 'Seamless Side-by-Side 360 Studio Desk & Navigation Alignment (Android)', for: ['android'], android: '1.0.87',
    items: [
      'Two-Column Studio Layout: Restored side-by-side editing controls and sticky live preview for tablets.',
      'Tab & Section Synchronization: Seamless scrolling from header tabs directly to target control panels.',
      'Controls Lock Engine: Visual locking banner and dimming during background rendering.'
    ]
  },
  {
    date: '2026-11-05', title: 'Universal Bluetooth Remote, Beat-Drop Speed Ramping, Film Color Looks & Live TV Sync', for: ['app', 'website'], app: '1.0.75',
    items: [
      'Seamless Side-by-Side 360 Studio Layout: Two-column workspace keeps editing tabs and the live video preview side by side without overlap.',
      'Spin & Print: Pick crisp moments from 360 videos to print 3-shot photo strips, keychains, and 4R photos, with QR codes linking back to the clip.',
      'Universal Bluetooth Remote & Gamepad Shutter: Start sessions hands-free with wireless selfie remotes, presentation clickers, foot pedals, or pocket gamepads.',
      'Beat-Drop Sync Speed Ramping: Set a beat-drop moment where the video slows from 2× speed into smooth 0.25×/0.5× slow motion with a white flash and dynamic zoom.',
      'Cinematic Color Grading Looks: Professional color looks (Glamour B&W, Teal & Orange, Golden Hour, Vibrant Pop, Vintage Film) with live preview.',
      'Live TV Audience Sync: The TV display (/wall) shows synchronized crowd countdowns ("3... 2... 1... JUMP! 🎬") and replay banners ("✨ New 360 Spin Ready!") as new clips land.',
      'Smart Inbox Watcher: Waits for incoming videos to finish saving before editing so slow transfers never cut clips short.'
    ]
  },
  {
    date: '2026-11-05', title: 'Universal Bluetooth Remote, Beat-Drop Speed Ramping, Film Color Looks & Live TV Sync (Android)', for: ['android'], android: '1.0.86',
    items: [
      'Spin & Print Integration: Automatic photo strip generation and keychain printing from 360 clips on tablet.',
      'Universal Remote Triggering: Pocket Bluetooth selfie clickers and volume button triggering support.',
      'Cinematic Color Looks & Beat-Drop Ramping: Real-time look grading and synchronized speed transitions.'
    ]
  },
  {
    date: '2026-11-04', title: 'Square 1:1 Live Aspect, 40 Animated FX & Multi-Trajectory Motion Engine', for: ['app', 'website'], app: '1.0.74',
    items: [
      'Square 1:1 Live Aspect Ratio: Added non-letterboxed 1:1 Instagram square format with object-fit cover fill and continuous live looping.',
      'Full 40 Animated Effects Catalog: Unlocked all 40 professional animated particle overlays across 6 categories (Celebration, Weddings, VIP, Nightlife, Action, and Holidays).',
      'Live Physics & Motion Trajectories: Added real-time trajectory controls (360° Vortex Orbit, Falling Cascade, Rising Float, Radial Burst, Beat Pulse, Wind Drift).',
      'Motion Customizer Controls: Interactive sliders for effect speed (0.2x-3.0x), opacity (10%-100%), scale (0.4x-2.5x), turbulence/wobble, and screen focus areas.',
      'Spin & Print Hero Frame Extraction: Native high-res video frame extraction for multi-shot acrylic keychain strips and physical prints.'
    ]
  },
  {
    date: '2026-11-04', title: 'Square 1:1 Live Aspect, 40 Animated FX & Multi-Trajectory Motion Engine (Android)', for: ['android'], android: '1.0.85',
    items: [
      'Square 1:1 Live Aspect Ratio: Instant square format with continuous looping preview without freezing.',
      'Full 40 Animated Effects Catalog: Complete access to all 40 overlay effects across 6 categories directly on tablet.',
      'Live Physics Motion Engine: 6 selectable movement paths with live customizable speed, opacity, scale, and focus zones.'
    ]
  },
  {
    date: '2026-11-04', title: 'Multi-Collage Presets & Dynamic Guest Layout Selection', for: ['app', 'website'], app: '1.0.73',
    items: [
      'Collage Presets System: Operators can now save, update, and manage multiple named collage sheet arrangements (e.g. Collage A with 3-shot strips, Collage B with 4-shot strips) directly in Step 3.',
      'Dynamic Guest Layout Selection: When multiple collage presets exist and "Let guests choose layout" is enabled, guests can choose between different collage designs. The booth automatically adjusts camera countdowns, required shot count, and sheet placement per preset.',
      '2.5×7.5 in Keychain Compatibility: Perfect scale consistency when printing multiple keychain strip designs across A4, 4R, and other paper sizes.',
      'Persistent Preset Storage: Presets are saved with your event setup and restored automatically when you reopen the booth.'
    ]
  },
  {
    date: '2026-11-04', title: 'Multi-Collage Presets & Dynamic Guest Layout Selection (Android)', for: ['android'], android: '1.0.84',
    items: [
      'Multi-Collage Presets: Create and switch between multiple saved collage layouts on the tablet.',
      'Dynamic Guest Choice: Guests can pick between different collage presets on the start screen with automatic camera countdown and shot count adjustment.',
      'Keychain & Sheet Scaling: Flawless scaling for 2.5×7.5 in acrylic keychains when ganged on A4, 4R, and standard paper.'
    ]
  },
  {
    date: '2026-11-04', title: 'Post-Session Guest Sticker Customisation & Print-First Mode', for: ['app', 'website'], app: '1.0.72',
    items: [
      'Post-Session Guest Sticker Customisation: In Setup (Extras -> Stickers), enable the new toggle to let guests decorate and personalize their photos with stickers right after taking pictures and before printing.',
      'Touch-Friendly Guest Sticker Studio: Includes a 35-second countdown timer, drag-and-drop placement, pinch/tool resizing, rotation, duplicate, and delete controls on the preview canvas.',
      'Non-Destructive Host Templates: Preset host stickers configured in Setup remain protected and intact, while guest stickers are safely reset between sessions.',
      'Print First Before Showing QR: Added toggle in Print Settings (Automatic printing card) to print first, showing a clean "Printing your photo…" indicator and revealing the QR code once printing completes.',
      'Universal Output Sync: Guest stickers automatically reflect across all physical prints, uploaded QR downloads, and saved device backups.'
    ]
  },
  {
    date: '2026-11-04', title: 'Post-Session Guest Sticker Customisation & Print-First Mode (Android)', for: ['android'], android: '1.0.83',
    items: [
      'Post-Session Guest Sticker Customisation: Enable the new toggle in Extras -> Stickers to let guests add stickers to their photo before printing.',
      'Touch & Drag Placement: Interactive sticker tray with sizing, rotation, and deletion tools optimized for tablet touchscreens.',
      'Print First Before Showing QR: Option in Print Settings to print first and reveal the QR code once printing finishes.',
      'Isolated Guest State: Host template stickers stay untouched; guest stickers cleanly reset for each new guest.'
    ]
  },
  {
    date: '2026-11-04', title: 'Instant Live Text & Color Preview + Dual-QR Share Window', for: ['app', 'website'], app: '1.0.71',
    items: [
      'Instant Live Text & Color Updates: Text and color changes appear live on the video preview right as you type or pick a color, without re-rendering first.',
      'Live Draft Preview for Edited Videos: Adjusting text or style on a finished clip switches cleanly to live preview so you see changes immediately.',
      'Dedicated Share Window: Clicking Share + QR opens a clean presentation screen showing Booth Wi-Fi (Step 1), the finished video, and Guest Download QR (Step 2).',
      'QR Code Visibility Toggle: Switch between dual QR sharing and a clean full-screen video preview using "Hide QR Codes".',
      'One-Click Share Link Copy: Copy the guest download link directly from the share window.'
    ]
  },
  {
    date: '2026-11-04', title: 'Instant Live Text & Color Preview + Dual-QR Share Window (Android)', for: ['android'], android: '1.0.82',
    items: [
      'Instant Live Text & Color Updates: Text and color changes appear live on the video preview right as you type or pick a color, without re-rendering first.',
      'Live Draft Preview for Edited Videos: Adjusting text or style on a finished clip switches cleanly to live preview so you see changes immediately.',
      'Dedicated Share Window: Clicking Share + QR opens a clean presentation screen showing Booth Wi-Fi (Step 1), the finished video, and Guest Download QR (Step 2).',
      'QR Code Visibility Toggle: Switch between dual QR sharing and a clean full-screen video preview using "Hide QR Codes".',
      'One-Click Share Link Copy: Copy the guest download link directly from the share window.'
    ]
  },
  {
    date: '2026-11-04', title: 'Full-Page 360 Studio Desk with Sticky Live Side Preview & Turntable Simulation', for: ['app', 'website'], app: '1.0.69',
    items: [
      'Full-Page 360 Studio Workspace: Upgraded the 360 desk into a full-page studio with quick-jump navigation tabs.',
      'Sticky Live Side Preview: Preview stays pinned beside your controls and updates immediately as you customize frames, text, fonts, and colors.',
      'Turntable Preview Stage: Shows a rotating 360 platform preview even before a video is loaded so you can design branding ahead of the event.',
      'Interactive Playback & Scrubber: Seek bar with live timer and speed choices (0.25x, 0.5x, 1.0x, 2.0x) to inspect every moment.',
      'Animated Particle Simulation: Live preview shows gold dust, confetti, hearts, and bokeh directly on stage.'
    ]
  },
  {
    date: '2026-11-04', title: 'Full-Page 360 Studio Desk with Sticky Live Side Preview & Turntable Simulation (Android)', for: ['android'], android: '1.0.80',
    items: [
      'Full-Page 360 Studio Workspace: Upgraded the 360 desk into a full-page studio with quick-jump navigation tabs.',
      'Sticky Live Side Preview: Preview stays pinned beside your controls and updates immediately as you customize frames, text, fonts, and colors.',
      'Turntable Preview Stage: Shows a rotating 360 platform preview even before a video is loaded so you can design branding ahead of the event.',
      'Interactive Playback & Scrubber: Seek bar with live timer and speed choices (0.25x, 0.5x, 1.0x, 2.0x) to inspect every moment.',
      'Animated Particle Simulation: Live preview shows gold dust, confetti, hearts, and bokeh directly on stage.'
    ]
  },
  {
    date: '2026-11-04', title: 'Thermal Layouts, Dual Pricing, Custom Labels & Tiered Vouchers (Android)', for: ['android'], android: '1.0.79',
    items: [
      'Dual Option Selection & Pricing: Guests choose between Thermal (e.g. ₱50) and Canon/Dye-Sub Color (e.g. ₱100) directly on the welcome pay screen.',
      'Fully Customizable Option Labels: Personalize labels like "Thermal 50" or "Canon Color 100", seamlessly reflected on welcome buttons, layout picker badges, and printed voucher tickets.',
      'Tiered Vouchers & Auto-Routing: Generate separate vouchers locked to receipt or photo layouts; printer auto-switches between Bluetooth/USB thermal and dye-sub photo printers.',
      'Expanded Thermal Layout Suite: 6 new receipt formats (Solo 1-shot, Duo 2-shot, and 4-shot strip in both B&W and Color) with dynamic receipt height calculation.',
      'Custom Receipt Note & Ready Designs: Enter custom event messages/social handles for receipt slips, plus 5 instant ready-made thermal themes (Minimalist Cafe, Vintage Wedding, Cinema Ticket, Party Strip, and Color Cafe).'
    ]
  },
  {
    date: '2026-11-04', title: 'Dual Pricing, Custom Tier Labels, B&W & Color Thermal Layouts & Ready Designs', for: ['app', 'website'], app: '1.0.68',
    items: [
      'Dual Option Selection & Pricing: Guests choose between Thermal (e.g. ₱50) and Canon/Dye-Sub Color (e.g. ₱100) directly on the welcome pay screen.',
      'Fully Customizable Option Labels: Personalize labels like "Thermal 50" or "Canon Color 100", seamlessly reflected on welcome buttons, layout picker badges, and printed voucher tickets.',
      'Tiered Vouchers & Auto-Routing: Generate separate vouchers locked to receipt or photo layouts; printer auto-switches between Bluetooth/USB thermal and dye-sub photo printers.',
      'Expanded Thermal Layout Suite: 6 new receipt formats (Solo 1-shot, Duo 2-shot, and 4-shot strip in both B&W and Color) with dynamic receipt height calculation.',
      'Custom Receipt Note & Ready Designs: Enter custom event messages/social handles for receipt slips, plus 5 instant ready-made thermal themes (Minimalist Cafe, Vintage Wedding, Cinema Ticket, Party Strip, and Color Cafe).'
    ]
  },
  {
    date: '2026-11-04', title: '360 Live Studio Preview, Custom PNG Frame Upload & Dynamic Placement', for: ['app', 'website'], app: '1.0.67',
    items: [
      'Live Studio Preview Stage: Real-time layered canvas preview lets you view designer frames and custom overlays overlaid over the playing video before committing to rendering.',
      'Custom PNG Frame Upload: Upload bespoke wedding or corporate event PNG frames with instant real-time canvas rendering.',
      'Dynamic Text Placement & Y Slider: Position text at Top (12%), Upper Third (28%), Center (50%), Lower Third (72%), Bottom (84%), or drag a 5%-95% slider with live left/center/right alignment and font choices.',
      'Interactive Live Speed Preview: Preview 0.25x, 0.5x, 1.0x, and 2.0x playback speeds dynamically right on the player stage.',
      'Persistent Video Dismissal & Safe Deletion: Cleared videos stay cleared across app restarts and can optionally be removed from your computer.',
      'Smooth Laptop Performance: Limits background rendering load so the booth stays responsive while processing videos.'
    ]
  },
  {
    date: '2026-11-04', title: 'Wedding Floral & Gold Designer Frames, Dynamic Slow-Mo Zoom & Beat Flash', for: ['app', 'website'], app: '1.0.66',
    items: [
      'Wedding Floral & Gold Designer Frame: High-end 4-layer composition matching commercial Touchpix & dslrBooth standards — double metallic gold borders, botanical eucalyptus foliage, ruffled peach & blush garden roses, golden berry sprigs, bottom-left couple calligraphy ("Yustina & George"), and bottom-right serif date ("07.31.2022").',
      'Art Deco Gala & Neon Cyberpunk Frames: Additional luxury templates including 1920s Great Gatsby stepped chevron borders and electric cyan / magenta neon club designs.',
      'Dynamic Slow-Mo Punch-In Zoom: Automatic 1.0x to 1.14x camera push-in and pull-out during slow-motion segments, mimicking an expensive robotic camera arm.',
      'Beat Drop Optical Flash: 0.12s optical white flash at slow-motion speed changes and turnaround points to punctuate music drops and mask framerate changes.',
      'New UI Controls: Designer frame selector, Dynamic zoom toggle, and Beat flash toggle right in the 360 booth settings panel.'
    ]
  },
  {
    date: '2026-11-04', title: 'High-Fidelity 1080p Spin-FX Overlays & Text Overlay Fix', for: ['app', 'website'], app: '1.0.65',
    items: [
      'Redesigned 1080p Animated Spin-FX: Upgraded all 40 particle and overlay loops from low-resolution specks to rich, high-definition 1080p graphics.',
      'Iconic Dollar Bills Rain: Realistic 3D hundred-dollar banknotes with intaglio borders, portrait oval vignettes, holographic security ribbon, corner cartouches, and 3D tumbling physics.',
      'Commercial-Grade Confetti & Streamers: Heavy metallic foil rectangles with 2D yaw rotation, 3D tumbling, specular light sheen, and twisting party streamers.',
      'Festive Balloons & Satin Hearts: 180-280px party balloons with spherical shading, tied knot, and wavy string; large 3D glossy hearts with mathematical cardiac curves.',
      'Organic Rose Petals & Optical Bokeh: Teardrop velvety crimson rose petals with flutter physics; 180-440px prime lens optical bokeh discs with spherical aberration rims.',
      'Text Overlay Bug Fix: Resolved issue where empty modal input cleared global Line 1 text, decoupled text rendering from static frame borders, and enabled automatic text overlay generation.'
    ]
  },
  {
    date: '2026-11-04', title: '360 Photo & Video Booth Overhaul: Faster Video Rendering, Sharing Station & Live TV Wall', for: ['app', 'website'], app: '1.0.64',
    items: [
      'Faster 360 Video Rendering: Uses your laptop’s graphics hardware when available so 360 spin videos process up to 3× faster.',
      'Smooth High-Frame-Rate Slow Motion: Supports 60 fps and 120 fps recordings for crisp, buttery slow-motion clips.',
      'Sharing Station (/station): Dedicated iPad/tablet screen with instant QR code pop-ups and a 35-second auto-reset so guests clear the 360 platform quickly.',
      'Live Wall Display (/wall): Full-screen TV and projector slideshow automatically looping newest 360 spins with "New 360 Spin" banners and QR codes.',
      'Square 1:1 Video Format: Added Instagram-ready Square (1080×1080) format alongside Portrait (9:16) and Landscape (16:9).',
      'Custom Text Overlays: Two lines of customizable text with custom colors, sizing, drop shadows, placement, and smooth fades.',
      'Intro & Outro Video Stingers: Automatically attach sponsor clips before and after each 360 spin with balanced audio.',
      'Auto-Rotating Looks & Music: Automatically cycles video styles, particle effects, and soundtracks between guests.',
      'Online & Offline Sharing: Uses native phone sharing when online and high-speed direct downloads over booth Wi-Fi when offline.'
    ]
  },
  {
    date: '2026-11-04', title: 'Epson L120/L121 & Canon G1010/G3030 Direct USB Printing', for: ['android'], android: '1.0.78',
    items: [
      'Added built-in direct USB support for Epson L120 and L121 with default color printing.',
      'Added built-in USB support and automatic permissions for Canon PIXMA G1010 and G3030 printers.',
      'Improved background printing speed and color richness.'
    ]
  },
  {
    date: '2026-11-04', title: 'Cleaner Printer Settings, Streamlined Badges & Friendly Notices', for: ['app', 'website', 'android'], app: '1.0.77',
    items: [
      'Simplified printer settings to hide clutter and long hardware lists for a cleaner, easier setup screen.',
      'Streamlined printer labels with clear badges (Photo, Receipt, USB, Wi-Fi) and helpful status hints.',
      'Replaced technical pop-up messages on Android tablets with plain, easy-to-follow notices.'
    ]
  },
  {
    date: '2026-11-03', title: 'Video/GIF Tap-to-Start, Sponsor Playlist & Tablet Portrait Fitting', for: ['website', 'android'], android: '1.0.76',
    items: [
      'Video & Animated GIF Welcome Screens: Tap-to-start screen now accepts looping MP4/WebM videos and animated GIFs.',
      'Corporate Sponsor Playlist (Billboard Mode): Upload multiple sponsor videos and brand graphics that automatically cycle and crossfade between guests.',
      'Tablet Portrait Scale-to-Fit: Full-bleed edge-to-edge scaling on Android tablets with no black bars, custom button colors, and smooth tap transitions.',
      'Low-Memory Welcome Video Storage: Keeps looping videos running smoothly on budget tablets without slowing down the booth.'
    ]
  },
  {
    date: '2026-11-03', title: 'Android Print & Camera Helper for Chrome & Direct USB Printing', for: ['android'], android: '1.0.75',
    items: [
      'Built-in Print Helper on Android: Lets Google Chrome on Android phones and tablets connect straight to USB printers through the photobooth4u app.',
      'Silent direct USB printing: Print from Chrome to Epson L3210, L8050, L3276, Canon SELPHY CP1500, and USB receipt printers with no print pop-up.',
      'Automatic photo rotation: Ensures landscape photos automatically fit portrait photo printers without cutting off edges.',
      'Stays connected in background: Keeps USB printers ready while switching between Chrome and the helper app.'
    ]
  },
  {
    date: '2026-11-03', title: 'Landscape 4×6 borderless print fix, Lightness & RGB colour correction & camera stability (Windows & Mac)', for: ['app'], app: '1.0.63',
    items: [
      'Landscape & borderless 4×6 prints (Windows): Prints now fill the whole 4×6 in sheet right-side up even when the printer driver (such as Epson L3210 or L8050) is set to Landscape, fixing 2/3-size prints and upside-down Print Previews.',
      'Lightness / Exposure & RGB colour correction: Adjust lightness/darkness (-100 to +100) and Red, Green, and Blue balance directly in Setup Extras or Print settings, with real-time live preview and print support across thermal and photo printers.',
      'Camera glitch & false-disconnect fixes: Resolved false "Camera disconnected" messages on built-in webcams and paused result screens, improved camera error tips, and added USB webcam preview resolution options (Auto, Max, 1080p, 720p, 480p).',
      'Offline voucher sync & single Photo + GIF QR: Reliable offline voucher redemption with automatic cloud sync when back online, plus one unified QR code for guests in Photo + GIF mode.'
    ]
  },
  {
    date: '2026-11-03', title: 'External USB webcam support & resolution controls (Android)', for: ['android'], android: '1.0.74',
    items: [
      'Plug-and-play USB webcams: Supports Logitech Brio 4K, Logitech C270 HD, C920, and other standard USB webcams on Android tablets.',
      'Preview resolution selector: Choose Auto (up to 1080p), Max, 1080p, 720p, or 480p (smoothest for GIFs/boomerangs) to match your tablet speed.',
      'Max-resolution still capture: Keeps smooth 1080p/720p live view while snapping photos at the webcam\u2019s highest quality.',
      'Power & disconnect recovery: Automatic stall recovery, powered USB hub tips, and instant reconnection if a cable is replugged mid-event.'
    ]
  },
  {
    date: '2026-11-03', title: 'Offline voucher redemption, cloud batch sync & My Events tally (Android)', for: ['android'], android: '1.0.73',
    items: [
      'Guaranteed offline voucher redemption: Local offline batch lookup prevents offline-generated codes from being rejected as unrecognised.',
      'Offline batch syncing: Automatically synchronizes offline-generated voucher batches, used counts, and voided tickets to the server when connected to Wi-Fi.',
      'My Events voucher tally: Complete dashboard bar tallying total vouchers created, redeemed by guests, cancelled, remaining available, and total revenue.'
    ]
  },
  {
    date: '2026-11-03', title: 'Android app stability, faster color prints & smoother performance on budget tablets', for: ['android'], android: '1.0.72',
    items: [
      'Instant print color adjustments: Lightness and color adjustments apply immediately without slowing down printing.',
      'Lower memory use when printing: Prevents memory crashes on budget tablets during high-resolution photo bursts and print jobs.',
      'Automatic screen recovery: Automatically recovers the booth screen if a budget tablet runs low on memory mid-event.',
      'Stronger Bluetooth & USB reliability: Cleans up dropped connections right away and re-detects printers and cameras when replugged.'
    ]
  },
  {
    date: '2026-11-03', title: 'Single QR for Photo + GIF & tablet camera reliability (Android / Web)', for: ['android', 'website'], android: '1.0.71',
    items: [
      'Single unified QR code for Photo + GIF mode: Guests scan one QR code to view and save both their photo strip and animated GIF with separate save buttons.',
      'Fixed false "Camera disconnected" alerts on Android tablets: Resolved false disconnection alerts when returning from the result screen.',
      'Clearer camera error tips: Built-in tablet cameras no longer show misleading "Check USB cable" messages.',
      'Moved Lightness and color adjustment sliders directly into Print settings for faster reprint tweaks.'
    ]
  },
  {
    date: '2026-11-03', title: 'Lightness & RGB colour correction for thermal & photo printers (Android)', for: ['android'], android: '1.0.68',
    items: [
      'New Lightness / Exposure slider (-100 to +100) in Setup Extras to prevent dark or muddy prints on thermal receipt printers.',
      'Fine-tuned RGB color balance sliders (Red, Green, Blue from -100 to +100) with instant live preview after photo sessions.',
      'Adjustments update both the post-session preview and live camera view in real time.',
      'Works across all supported printers: Bluetooth/USB thermal receipt printers, Epson L-series, Canon SELPHY, Canon PIXMA G, and Wi-Fi photo printers.'
    ]
  },
  {
    date: '2026-11-03', title: 'Portrait centered welcome card & layout preview fix (Android)', for: ['android'], android: '1.0.67',
    items: [
      'In portrait mode, the sample print is centered horizontally and vertically cleared below the top navigation bar without clipping.',
      'The event details card with "Tap to start" sits neatly below the sample print, centered on the tablet screen with safe clearance from bottom dock controls.',
      'Welcome screen image is fully contained with zero edge cropping across all tablet screen aspect ratios.',
      'Shots preview thumbnails in both shooting and retake review screens are stacked vertically along the right side.'
    ]
  },
  {
    date: '2026-11-03', title: 'Bluetooth thermal printers, settings shortcut & USB detection (Android)', for: ['android'], android: '1.0.66',
    items: [
      'Connect Bluetooth Printer button is now always visible on tablets without needing to select receipt paper first.',
      'Direct shortcut to Android Bluetooth Settings and instant warning notification if Bluetooth is disabled on the tablet.',
      'Added recognized hardware support for VOZY G80, P50 and MP210 thermal receipt printers.',
      'Added recognized hardware support for Star Micronics TSP143III series and Xprinter XP-T80Q / XP-P300.',
      'Wi-Fi & USB printer section renamed and updated with clear [USB] connection indicators.'
    ]
  },
  {
    date: '2026-11-03', title: 'Portrait camera centering, side thumbnails & welcome card fix (Android)', for: ['android'], android: '1.0.65',
    items: [
      'Welcome card layout on vertical tablets: sample strip and card are proportionally balanced with guaranteed bottom padding so the start button is never clipped.',
      'Live camera stage in portrait mode is now vertically and horizontally centered with 100% width coverage.',
      '4R grid polaroid layout fix: camera viewfinder remains centered and full width after preview without shrinking.',
      'Shot preview thumbnails are now cleanly layered top-to-bottom along the right side of the screen.'
    ]
  },
  {
    date: '2026-11-02', title: 'Borderless prints follow the printer’s own setting (Windows)', for: ['app'], app: '1.0.62',
    items: [
      'With Borderless on, the picture is now sent edge to edge and the printer’s own enlargement setting decides the edge (for Epson: Borderless, Settings, Expansion). The extra 3 mm margin added in 1.0.61 is gone, so a printer set to Min no longer gets a white border.',
      'If a white line shows on an edge, move the printer’s Expansion slider one step to the right; if an edge is trimmed, move it back to the left.'
    ]
  },
  {
    date: '2026-11-02', title: 'Photos no longer cut off or zoomed in on ink-tank printers (Windows)', for: ['website', 'app'], app: '1.0.61',
    items: [
      'Printers such as the Epson L3210 no longer lose the edge of the picture. The whole picture is fitted inside the part the printer says it can print. With Borderless on, it is drawn slightly smaller so the printer’s own enlargement does not trim it.',
      'The Printer margins settings and the calibration sheet from 1.0.59 are gone. The app now follows the printer’s own settings (paper, Borderless, orientation) instead of its own margin options.',
      'Prints use the printer’s best quality when its driver offers one. Paper size, Borderless and orientation stay as set in the printer.',
      'Fit the page no longer zooms in and trims the photo when the layout is a little different in shape from the paper (for example a 4×6 layout on 4.3 × 6.2 in paper). The whole photo is kept, with thin white borders where the shapes differ.'
    ]
  },
  {
    date: '2026-11-02', title: 'Find Wi-Fi and network printers from the laptop app', for: ['app'], app: '1.0.60',
    items: [
      'New in Setup, Camera & printer: Find Wi-Fi / network printers. The app asks every address on the Wi-Fi or network you are on which ones are printers, shows each by name, and lets you use it. A printer your computer does not have yet can be added from the same list.',
      'If a printer is not listed, type its IP address (for example 192.168.1.50) and search again. The result says which addresses were searched when nothing is found.'
    ]
  },
  {
    date: '2026-11-02', title: 'Prints no longer cut off, and a second printer (Windows)', for: ['app'], app: '1.0.59',
    items: [
      'Printers that cannot print right to the paper edge (many Epson ink-tank models) no longer lose the edge of the picture. The whole picture is now fitted inside the part the printer can print.',
      'New in Print settings, Printer margins: Automatic, Calibrated, Safe margin, or Edge to edge. Calibrated prints a test sheet, you enter the four edge numbers once, and the print preview then shows the sheet exactly as it will print.',
      'New: a second printer in Print settings. Share the work alternates the sheets between two printers (for example Epson and Canon) so busy events print faster, and if one fails the other takes over. Also print another size prints a second paper at the same time, such as the photo on one printer and a receipt strip on a receipt printer.'
    ]
  },
  {
    date: '2026-11-02', title: 'Easier Setup: flipbook options and printing', for: ['website', 'app'], app: '1.0.57',
    items: [
      'Flipbook and GIF settings in Extras are now grouped into small cards with tap-to-pick buttons and clear on/off switches, with less text to read.',
      'Printing settings moved from Share to Camera & printer, next to the printer and paper choice. A quick summary shows the paper, printer and auto-print at a glance.'
    ]
  },
  {
    date: '2026-11-02', title: 'Print preview: look at every page', for: ['website', 'app'], app: '1.0.56',
    items: [
      'The "Check the print" preview now lets you browse all pages of a flipbook, strip sheet or keychain print, not just page 1. Tap a page number, use the arrows, swipe, or press the left and right arrow keys.'
    ]
  },
  {
    date: '2026-11-02', title: 'Update from the "Tap to start" screen', for: ['app'], app: '1.0.55',
    items: [
      'When a new version of the app is out, a small "Update available" button now shows at the top of the Tap to start screen. Tap it to download and install, so you can update even if the booth itself will not open.'
    ]
  },
  {
    date: '2026-11-02', title: 'Fix: "Tap to start" not responding after the flipbook update', for: ['website', 'app'], app: '1.0.54',
    items: [
      'Fixed a startup error in 1.0.53 that stopped the booth from loading fully, so tapping the start screen did nothing on both the website and the laptop app.'
    ]
  },
  {
    date: '2026-11-02', title: 'Flipbook suite: stack-cut imposition, branded covers, interactive preview, and printer pooling', for: ['website', 'app'], app: '1.0.53',
    items: [
      'Stack-cut collation & binding gutters: slices printed sheets directly into collated piles with 6mm spine margin and staple alignment dots, reducing manual sorting to ~3 seconds.',
      'Hybrid digital deliverables: back-cover dynamic QR codes linking to animated GIFs, plus customizable cover styles (Event Branding, Photo Cover with hero frame, Custom Artwork upload).',
      'Interactive on-screen flipbook experience: interactive scrubber timeline with 3D booklet player, tap-to-flip controls, sheet grid overview with click-to-jump, and phased motion prompts during recording.',
      'High-volume printer pooling: alternates sheets across dual dye-sub printers to cut print wait times in half, with per-printer queue management and 6-up / 8-up grid presets.'
    ]
  },
  {
    date: '2026-11-02', title: 'Mac: fix crash when closing the app', for: ['website', 'app'], app: '1.0.52',
    items: [
      'Fixed the "photobooth4u quit unexpectedly" pop-up that appeared every time the Mac app was closed.',
      'Stopped running an extra Mac permission check while the app is closing, so Internet Sharing stays on until you turn it off in System Settings.',
      'Cleanly stops background timers and camera checks when closing so the app shuts down smoothly.'
    ]
  },
  {
    date: '2026-11-02', title: '360 desk: natural color blending and transparent animated overlays', for: ['website', 'app'], app: '1.0.51',
    items: [
      'Fixed animated video overlays appearing tinted pink or washed out so skin tones and colors stay natural.',
      'Fixed Floating Hearts, Streamers, Confetti, Rose Petals, and Balloons overlays showing solid black behind particles instead of clear transparency.',
      'Overlays now blend cleanly over guests with crisp transparent backgrounds.'
    ]
  },
  {
    date: '2026-11-02', title: 'Mac & Windows laptops: standalone booth Wi-Fi with no router or internet', for: ['website', 'app'], app: '1.0.50',
    items: [
      'Mac laptops can now create their own booth Wi-Fi in Setup → Share with the new “Set up (one time)” and “Make this laptop the booth Wi-Fi” switch.',
      'The app configures Mac Internet Sharing automatically so it works offline without an active internet connection.',
      'Guests scan the Join QR and access photos and videos directly with no router, pocket Wi-Fi, or phone hotspot at the booth.'
    ]
  },
  {
    date: '2026-11-02', title: '360 desk: animated video overlay loops and reliability fix', for: ['website', 'app'], app: '1.0.49',
    items: [
      'Bundles all 40 animated video overlay loops (confetti, gold dust, streamers, rose petals, neon effects, fireworks, and more) with clean transparent backgrounds.',
      'Adds a safety fallback so 360 video edits still finish cleanly even if an overlay file is missing.'
    ]
  },
  {
    date: '2026-11-02', title: 'Android tablet: the tablet can make its own booth Wi-Fi', for: ['android'], android: '1.0.59',
    items: [
      'In Setup → Share there is a new switch, “Make this tablet the booth Wi-Fi”. It turns on a Wi-Fi network from the tablet itself, so guests can scan the Join QR and open their photos with no router, pocket Wi-Fi or phone hotspot. The name and password are made for you. Android 13 and newer asks to allow “Nearby devices”; older Android asks for Location.',
      'Switch the tablet’s Wi-Fi on first (it does not need to join a network). While it hosts, many tablets can’t also use another Wi-Fi, so activate and update the app beforehand. If a tablet can’t do it, the app says so and a router or phone hotspot works as before. Android app 1.0.59.'
    ]
  },
  {
    date: '2026-11-02', title: '360 desk: 40 animated video effects (confetti, sparks, neon, and more)', for: ['website', 'app'], app: '1.0.48',
    items: [
      'The 360 desk’s editing panel has a new "Animated effect" menu with 40 overlay effects: confetti cannons, gold dust storms, rose petals, neon laser grids, burning embers, snowfall, fireworks and more — grouped by Celebration, Weddings, VIP/Luxury, Nightlife, Action/Retro and Holidays.',
      'Effects blend directly over the slow-motion or boomerang clip right on the laptop with no internet or extra subscription required.',
      'The chosen effect is remembered between events. Picking "None" skips the overlay step entirely, keeping the same fast processing as before.'
    ]
  },
  {
    date: '2026-11-02', title: 'Windows app: the laptop can make its own booth Wi-Fi', for: ['website', 'app'], app: '1.0.47',
    items: [
      'On Windows, Share & start has a new switch, “Make this laptop the booth Wi-Fi”. It turns on the laptop’s own Wi-Fi, so guests can scan the Join QR and open their photos with no router, pocket Wi-Fi or phone hotspot at the booth. The Wi-Fi name and password are made for you.',
      'If the laptop has no network at all, Windows won’t start its hotspot by itself. Press “Set up (one time)”: Windows asks for permission once. While the laptop hosts the Wi-Fi it has no internet unless it is also connected by cable or Wi-Fi, so activate and update the app beforehand.',
      'Some laptops’ Wi-Fi chips can’t host a hotspot. The app tells you, and a router or a phone hotspot works as before. The Mac app is unchanged.'
    ]
  },
  {
    date: '2026-11-01', title: 'Mac: AirPrint printers print at the best quality automatically', for: ['website', 'app'], app: '1.0.46',
    items: [
      'On a Mac, a printer added as AirPrint now prints photos at its highest quality, and on photo paper when the printer offers it, without opening the printer settings. Printers with their own driver (DNP, HiTi and similar) keep their own settings.',
      'Some AirPrint printers list few quality options; then they print at their own default.'
    ]
  },
  {
    date: '2026-11-01', title: 'Mac app: Nikon and Sony Alpha cameras connect straight over USB', for: ['website', 'app'], app: '1.0.45',
    items: [
      'On a Mac the app now connects to a Nikon (D-series and Z-series) or a Sony Alpha camera by itself over USB, the same way it already does for Canon EOS and the same way the Windows app does, instead of through the browser layer. Live view and the real shutter work, and photos come straight to the laptop.',
      'Nikon: set the camera’s USB mode to PTP or MTP. The app records to the camera’s own memory (no SD card needed) and picks JPEG and a photo size that comes over USB quickly.',
      'Sony: set USB Connection to PC Remote (MENU > Setup > USB). Photos go to the computer only, so no memory card is needed. Allow about 3 seconds after connecting before the first photo.',
      'Setup → Camera → Camera check on the Mac now names the Nikon or Sony it finds, not only Canon.'
    ]
  },
  {
    date: '2026-11-01', title: 'Mac app: Camera check', for: ['website', 'app'], app: '1.0.44',
    items: [
      'Setup → Camera has a new Camera check button in the Mac app. It shows what the Mac lists on USB, whether the app can open the Canon camera and get a live picture, and the steps it tried. Copy check result sends the same detail to support.'
    ]
  },
  {
    date: '2026-11-01', title: 'Mac app: Canon EOS cameras connect straight over USB', for: ['website', 'app'], app: '1.0.43',
    items: [
      'On a Mac the app now connects to a Canon EOS camera by itself over USB, the same way the Windows app does, instead of through the browser layer. Nikon and Sony keep working as before.',
      'If the camera is not found, the message now says whether the Mac itself lists a camera (so it is the cable, adapter or camera mode) or whether the app could not open it.'
    ]
  },
  {
    date: '2026-11-01', title: 'Laptop app: a USB camera is found even with a hub or other USB devices plugged in', for: ['website', 'app'], app: '1.0.42',
    items: [
      'The app now only looks at cameras on USB (Canon, Nikon, Sony, Fujifilm, Olympus, Panasonic, Pentax), not at every USB device. A hub, a card reader or the laptop’s own camera could stop a Canon from being found (“Unknown model”).',
      'If the camera is still not found, the message now lists what the app sees, and Copy camera log has the same detail.'
    ]
  },
  {
    date: '2026-11-01', title: 'Photo size on the paper, in plain choices', for: ['website', 'android'], android: '1.0.57',
    items: [
      'Print settings now has one row under Photo size on the paper: Fit the page, a real size such as 2×6 strip or 4R, or Fill the page. A real size prints in the middle of a bigger paper such as A4.',
      'Setup step 4 is now Camera & printer, with the printer, paper and a print preview. Android app 1.0.57.'
    ]
  },
  {
    date: '2026-11-01', title: 'Android app: Android print dialog, print settings and more printers over USB', for: ['android'], android: '1.0.44',
    items: [
      'Android app 1.0.44: Print settings has a new Android print dialog choice. It opens Android\u2019s own print screen for any printer the tablet can reach, and a button opens Android print settings so print services (Mopria, Epson, Canon, HP, Brother) can be switched on.',
      'After you pick a Wi-Fi printer the app shows its own colour, quality and paper-type choices, only the ones that printer lists.',
      'USB (OTG): printers with driverless USB printing and receipt printers can be printed to, and some older Epson ink-tank models work in an experimental black-and-white and colour mode. Printers that need their own driver still need the laptop.'
    ]
  },
  {
    date: '2026-10-31', title: 'Android app prints to Wi-Fi and USB printers it finds itself', for: ['android'], android: '1.0.35',
    items: [
      'Android app 1.0.35: Print settings has a new Wi-Fi printer section. Tap Find Wi-Fi printers and the tablet lists printers on the same Wi-Fi, such as Epson, Canon, HP and Brother models that support AirPrint / Mopria, and prints photos straight to the one you pick, with no print dialog.',
      'Printers plugged into the tablet’s USB port appear in the same list. Receipt printers and driverless USB printers can be printed to. Printers that need their own driver (for example Epson L120 / L210, DNP, HiTi) are shown as detected but still need the laptop.',
      'Receipt printers on Wi-Fi or USB work too, and if a direct print fails the booth opens the Android print dialog instead. See the new Android printing guide.'
    ]
  },
  {
    date: '2026-10-31', title: 'Card booth: "Flip card" only shows when Card & certificate booths is on', for: ['website', 'app'], app: '1.0.41',
    items: [
      'Laptop app 1.0.41 and the website: the "Flip card" button on the result screen no longer shows on a normal photo booth. It only appears for codes that have Card & certificate booths turned on in Admin.'
    ]
  },
  {
    date: '2026-10-31', title: 'Photo + GIF: guests can retake photos again', for: ['website', 'app', 'android'], app: '1.0.40', android: '1.0.34',
    items: [
      'Laptop app 1.0.40 and Android app 1.0.34: with Photo + GIF, the Retake button is back, both between shots and on the final review screen.',
      'The GIF is the first complete run of shots. A retake pressed between shots is in the GIF; a retake at the final review changes the photo but not the GIF.',
      'GIF only still has no photo retakes, and Setup now says so.'
    ]
  },
  {
    date: '2026-10-31', title: 'Canon on Windows: the photo now lands on "Pose", and live view comes back after each shot', for: ['website', 'app'], app: '1.0.39',
    items: [
      'Laptop app 1.0.39: a Canon left on its self-timer (the beeps that get faster before the photo) is put back on single shot, so the picture is taken when the countdown ends instead of seconds later.',
      'The booth learns how long the camera takes from the shutter command to the photo and fires that much earlier, so the saved photo is the pose guests held at "Pose".',
      'After each photo the booth asks the camera for live view straight away and no longer flashes "Reconnecting" while it comes back. A photo that takes over 25 seconds is skipped and the live view picture is used.',
      'Also turn off the beep in the camera menu (Beep: Disable) so guests do not mistake it for the countdown.'
    ]
  },
  {
    date: '2026-10-31', title: 'Android tablet: the Bluetooth printer list shows your receipt printer first', for: ['android'], android: '1.0.32',
    items: [
      'Android app 1.0.32: when you connect a Bluetooth receipt printer, the list now shows the devices that look like printers first. Keyboards, headphones, speakers, watches and phones no longer appear.',
      'A printer with an unusual name is under “Other paired devices” at the bottom of the list, so you can still pick it. If only one printer is found, the tablet connects to it by itself.',
      'The printer must be paired first in Android Settings → Bluetooth, and be a standard (classic Bluetooth) receipt printer, 58 mm or 80 mm.'
    ]
  },
  {
    date: '2026-10-31', title: '360 desk: no more editing the same videos twice', for: ['website', 'app'], app: '1.0.38',
    items: [
      'Laptop app 1.0.38: a video you already edited stays marked as edited when you close and reopen the app, and "Edit new videos by themselves" no longer edits it again.',
      'On the website, the 360 desk has a new Choose folder button that adds every video in a folder.'
    ]
  },
  {
    date: '2026-10-31', title: 'Camera: a frozen or black live view now recovers (Canon on Windows, and webcams)', for: ['website', 'app'], app: '1.0.36',
    items: [
      'Fixed: with a Canon (such as the EOS R50) on Windows, the live view could freeze and then go black during a session, with no message and no way back. Laptop app 1.0.36 starts the live view again properly whenever the camera ends it, when frames stop, and right after every photo.',
      'The booth now watches the Windows camera too: after about 4 seconds without a new picture it asks the camera to start live view again and shows \u201cCamera not responding\u201d, and it reconnects by itself after 15 seconds.',
      'A webcam whose picture stops while the camera is still \u201con\u201d (for example Canon\u2019s EOS Webcam Utility when the camera goes to sleep) is noticed after 8 seconds and reconnected. This part works on the website too.',
      'If it still happens, open the Camera menu \u2192 Copy camera log right after and send it to us: it now says whether the picture stalled, what was tried and what came back.'
    ]
  },
  {
    date: '2026-10-31', title: 'Use a DSLR with an iPad: the iPad uses the laptop’s camera over Wi-Fi', for: ['website', 'app', 'ipad'], app: '1.0.37',
    items: [
      'Laptop app 1.0.37 (Windows): an iPad can now use the real DSLR shutter, live view and flash. Plug the Nikon, Canon EOS or Sony Alpha into the laptop, then in Setup → Share & start turn on “Let an iPad use this laptop’s camera”. The laptop shows an address and a 6-digit PIN: open it in Safari on the iPad (same Wi-Fi) and type the PIN. It works with no internet, and photos save on the laptop. An iPad with a camera and no laptop can’t do this.',
      'No laptop? An iPad can still use a camera through an HDMI-to-USB capture card (no real shutter or flash). The new iPad guide at /how-to-ipad/ explains both ways.',
      'About us: the three monthly plans now sit in one row, and the top menu has an FAQ link.'
    ]
  },
  {
    date: '2026-10-30', title: 'Flip book: sharper pages that differ from each other', for: ['website', 'app', 'android'], app: '1.0.34', android: '1.0.31',
    items: [
      'Flip book (website, laptop app 1.0.34 and Android app 1.0.31): pages are no longer near copies of each other, and fewer are blurry. The booth records more pictures than the book needs, keeps the sharpest one around each moment, then spaces the pages so each differs from the last: a still moment gets fewer pages and a lively one gets more.',
      'The default is now 24 frames in a 6 second clip (it was 30). Setups that already chose a number keep it. For bigger changes between pages choose fewer frames (16 or 24) and a 6 or 7 second clip.',
      'Blur also comes from a dim room: the camera then uses a slow shutter. A little more light on the guest helps more than any setting.'
    ]
  },
  {
    date: '2026-10-30', title: 'Windows laptop: a DSLR that stops answering now recovers instead of freezing the booth', for: ['website', 'app'], app: '1.0.33',
    items: [
      'Laptop app 1.0.33 (Windows, Nikon / Canon EOS / Sony Alpha over USB): when the camera stops answering, the booth now waits a moment, reconnects and resets a Canon’s remote mode first. If it happens twice in a row it tells you to switch the camera off and on and check the USB cable.',
      'Canon: if the camera ends live view by itself (heat, or its time limit), the booth switches it back on. Nikon: the booth now keeps the camera’s event list short during long live-view sessions. Memory use stays flat over a long event.',
      'The app now keeps a camera.log file (in %APPDATA%\\photobooth4u) that records which camera command was stuck, so a hang can be diagnosed. A Canon EOS R50 hang is not confirmed fixed yet: if it still happens, send us that file.'
    ]
  },
  {
    date: '2026-10-30', title: 'A Camera step in Setup, with a live view of your camera', for: ['website', 'app', 'android'], app: '1.0.32', android: '1.0.30',
    items: [
      'Laptop app 1.0.32 and Android app 1.0.30: Setup has a new step after Layout, Camera. It shows a live view of what the camera sees before you start: the full camera frame by default, or tap “Crop to layout” to see only the part that fits your layout.',
      'The camera picker, Mirror and the camera log moved there from the Session step. Mirror and the live filter show in the live view. The Camera button in Photo Session works as before.',
      'Setup now has 7 steps: Design, Text, Layout, Camera, Extras, Share and Session (Share is step 6 and Session is step 7).'
    ]
  },
  {
    date: '2026-10-30', title: 'Wi-Fi read for you, a Wi-Fi button in the bottom bar, and one-tap printing of earlier photos', for: ['website', 'app', 'android'], app: '1.0.31', android: '1.0.29',
    items: [
      'Laptop app 1.0.31: the booth now reads the Wi-Fi the laptop is connected to and fills in the Wi-Fi name and password in Setup → Share & start. Tap “Use current Wi-Fi” to read it again. If the password can’t be read, type it there (on a Mac, allow the Keychain request). The app does not create a Wi-Fi itself: connect the laptop to your router or a phone hotspot first.',
      'New Wi-Fi button in the bottom bar, beside Extras and Lock booth: it shows the Wi-Fi QR so guests can join, then scan their photo QR. In Share & start, “Download WIFI QR Sign” saves a printable Wi-Fi sign. After each session guests now see their Photo and GIF QR codes only.',
      'All photos: on the booth laptop, open an earlier photo and tap Print photo. It prints at once on the printer, paper size and copies you set in Print settings, with no print dialog. It works in the laptop app and in the online gallery when it is open in the same browser as the booth. Guests’ phones keep their own print.',
      'Android app 1.0.29: the USB camera no longer drops out when the camera answers slowly (it pauses and carries on instead of disconnecting), and a camera of another make now says plainly that it can’t be controlled by the app and to use its USB webcam mode instead.',
      'Android app 1.0.28: the same Wi-Fi button and Wi-Fi sign. On the tablet, type the Wi-Fi name and password in Share & start (the tablet does not read them by itself).',
      'The laptop app also includes using the laptop’s DSLR from an iPad over Wi-Fi: see the iPad guide at /how-to-ipad/.'
    ]
  },
  {
    date: '2026-10-30', title: '360 videos: join the Wi-Fi and download, with two QR codes', for: ['website', 'app', 'android'], app: '1.0.29', android: '1.0.27',
    items: [
      'Laptop app 1.0.27 and Android app 1.0.23: when you set the booth Wi-Fi name and password in Setup → Share & start, the 360 player shows two codes. Step 1: Network joins the guest’s phone to the booth Wi-Fi, and Step 2: Download opens the video. It works with no internet.',
      'With no Wi-Fi set, you still get the single download code as before.',
      'New look: the finished video now shows between the two codes, with numbered steps on a dark card (laptop 1.0.29, Android 1.0.26).',
      'Android app 1.0.25: the tablet now looks for a new version every 5 minutes while it is open (and when it comes back to the front), like the laptop app, instead of every 6 hours.',
      'What’s new now opens in a window inside the app (laptop 1.0.28, Android 1.0.24) instead of the browser.',
      'Android app 1.0.27: a Nikon, Canon EOS or Sony Alpha camera plugged into the tablet’s USB port now shows up in the Camera list (“Nikon / Canon / Sony camera over USB cable”). Set the camera to PTP / MTP (Nikon), Remote Control (Canon) or PC Remote (Sony), plug it in and tap OK when Android asks.'
    ]
  },
  {
    date: '2026-10-29', title: 'The Android tablet app now speaks the countdown', for: ['android'], android: '1.0.22',
    items: [
      'Android app 1.0.22: the spoken countdown (Get ready, Three, Two, One, Smile!) now works on the tablet, using the tablet\u2019s own text-to-speech voices. It works offline once an English voice is downloaded (Settings \u2192 System \u2192 Languages \u2192 Text-to-speech output).',
      'Choose English or Tagalog (when the tablet has a Filipino voice), the last 3 numbers or every number, and the voice in Setup \u2192 Session. With no voice on the tablet the beeps are used.'
    ]
  },
  {
    date: '2026-10-29', title: 'Guests can see only their own photos, and a spoken countdown', for: ['website', 'app', 'android'], app: '1.0.26', android: '1.0.21',
    items: [
      'New: Setup \u2192 Share \u2192 After guests scan their QR. Choose Everyone\u2019s photos (as before), Mine first (their own photos, with a Show photos with other guests button) or Only their own.',
      'Only their own: each guest\u2019s QR opens a page with just their photo, GIF and flipbook. The event gallery is closed to guests, so an old QR or a copied link cannot open it, and the booth hides its All photos button and the guest screen\u2019s All photos QR. Use Lock booth so guests cannot open Setup or Extras.',
      'In the laptop app and the Android tablet app (1.0.21) the event pages answer only the laptop or tablet itself in this mode. It works on the website too, including the free trial.',
      'New: a spoken countdown (Get ready, Three, Two, One, Smile!) using the voices on your device. On by default; choose English or Tagalog (when the device has a Filipino voice), the last 3 numbers or every number, and the voice in Setup \u2192 Session. With no voice on the device the beeps are used. The Android app keeps the beeps for now.'
    ]
  },
  {
    date: '2026-10-29', title: '360 videos work in the laptop app, a simpler bottom bar, print preview and poster fit', for: ['website', 'app'], app: '1.0.25',
    items: [
      'Fixed: in the laptop app the 360 desk could not take videos from Choose videos or play them (the app was blocking its own video server). Videos now upload, play and edit, and Record 360 on the laptop can save to its own inbox.',
      'Fixed: the 360 video player no longer covers the page, and card titles (such as Photographer desk) are readable again in the dark theme.',
      'A simpler bottom bar: Camera, Printer, All photos, Extras and Lock. Photographer desk, 360 desk, Record 360, Video guestbook and Print requests are in the new Extras menu, with a number for new items.',
      'Photographer desk: it now shows the phone QR code at the top. Photos a phone sends appear in the desk list (marked with a phone) next to memory-card photos, with Make print + QR and a new Print original. One photo per print is on by default, and the desk scrolls with many photos.',
      'Quick shot is gone: use the Photographer desk. Phone upload moved there.',
      'Print preview: the first print, and the first after you change the paper or printer, shows how the page will look before anything is sent. Switch it off in Print settings.',
      'Custom welcome poster: a Poster fit choice. Stretch to fill the screen is the default and trims nothing; you can also show the whole poster or fill and trim.',
      'The video guestbook and 360 recording buttons are smaller.'
    ]
  },
  {
    date: '2026-10-29', title: 'Phone photos, guest print requests, video guestbook, GIFs in your frame and 360 recording in the app', for: ['website', 'app', 'android'], app: '1.0.24',
    items: [
      'GIFs now get your chosen look and sit in your frame: by default the one-photo Solo layout with your title, even when the photos use a strip. Setup → Extras → Output mode has a GIF frame choice (Solo, the chosen layout, or the plain camera view).',
      'Quick shot and photographer desk photos use the Solo layout (no more one photo repeated on a strip). The desk has a One photo per print switch, and the Quick shot screen has Print framed and Print original.',
      'Photos from a phone: on the Quick shot screen tap Phone upload, the photographer scans the QR code and sends photos. On the laptop and Android apps they go straight to the booth over Wi-Fi; on the website they go through the event folder. Each one is framed, saved and gets a QR code.',
      'Guests can ask for a print: switch on Let guests ask for a print from their phone in the print settings. Their photo page gets an Ask for a print at the booth button and a Print requests button appears in the dock (website, laptop and Android apps).',
      'Guest screen (traditional booth): an optional Look button lets each guest pick a filter. It is off until you tick Let guests choose a look in Setup → Extras → Filter.',
      'Video guestbook: a guest records a message of up to 30 seconds, watches it and gets a QR code. It shows under Videos in the gallery.',
      '360 recording in the app (Android and laptop apps): Record 360 in the dock records the spin from a tablet or phone on the arm, starting with the button or when the arm moves, and sends the clip to the laptop. New speed styles (0.25×, fast then slow, fast slow fast, slow-mo roller) and Edit new videos by themselves can now also get the QR ready.',
      'Flipbook cards no longer have numbers: they print in order, left to right and top to bottom.'
    ]
  },
  {
    date: '2026-10-29', title: 'Vintage looks, photographer desk, flipbook and a 360 video desk', for: ['website', 'app'], app: '1.0.23',
    items: [
      'Vintage looks: Film, Faded, 70s, Instant and Noir, with grain, darker corners and a warm light leak, plus an optional orange date stamp on each photo. They are in the filter picker and on the guests’ filter strip, and apply to photos and flipbook frames (GIFs are recorded without filters).',
      'Photographer desk: a roving photographer’s photos go into your frame, print and get a QR code. Drop or choose the photos, or (laptop app) pick a folder the camera software saves into and new photos appear by themselves. Quick shot turns a phone or tablet into a handheld camera: every tap is saved quietly and you show the QR when a guest asks.',
      'Flipbook: guests record a short clip and the booth prints its frames as numbered cards on sheets (cut, stack, staple), with a cover card and a back card. They also get an animated GIF QR code.',
      '360 video desk: videos from the 360 arm’s camera arrive from a folder or from the recording phone’s browser. The laptop app edits them (slow motion, speed ramp or boomerang, your frame, logo and title, music, trim) and shares the finished video with a QR code. The website shares the original video, up to about 28 MB.',
      'All of these are included with every package and switched on by default. In Admin you can switch any of them off for a client.',
      'New Event Pass for ₱499 (24 hours, tablet or laptop) replaces the Tablet and Laptop booth passes, and the 1-hour practice code is gone: use the free trial to test first.'
    ]
  },
  {
    date: '2026-10-29', title: 'Android tablet app now needs a code, same as the laptop app', for: ['android'], android: '1.0.7',
    items: [
      'The Android app (v1.0.7) is still free to install, but now stays on an \u201cActivate this tablet\u201d screen until it\u2019s unlocked with a rental code that has the offline app add-on \u2014 the same signed-licence system the Windows/Mac app already uses.',
      'It needs Wi-Fi once to activate, then keeps working offline until the licence\u2019s own renewal is due, in the background, same as the laptop app.',
      'One code\u2019s offline-app device slots are now shared between the desktop and Android apps.',
    ]
  },
  {
    date: '2026-10-29', title: 'Fix: the Android tablet sometimes tried to load the live website and failed', for: ['android'],
    items: [
      'A tablet that had ever been pointed at the live website (via the hidden Booth Configuration screen) kept trying that on every launch, even at a venue with no Wi-Fi \u2014 showing Android\u2019s own \u201ccould not be loaded, internet disconnected\u201d page instead of the booth.',
      'The app now checks for a real internet connection before it ever tries the live site, and falls back to the bundled offline booth on any load failure, not just specific error types.',
    ]
  },
  {
    date: '2026-10-28', title: 'Android tablet app \u2014 photos, GIFs and QR codes now work fully offline', for: ['android'], android: '1.0.5',
    items: [
      'The Android tablet app (v1.0.5) now saves every photo and GIF on the tablet, so a photo QR works at a venue with no internet at all.',
      'Guests scan the QR with their phone, on the same Wi-Fi or hotspot as the tablet, to open their photo or GIF, tap Save, or browse the event\u2019s All photos page.',
      'Copies are also kept in the tablet\u2019s Pictures \u203a photobooth4u folder, one folder per event, so you can copy them off afterwards.',
      'Put your Wi-Fi name and password in Setup \u203a Share and the booth shows a \u201cjoin the Wi-Fi\u201d QR first.',
    ]
  },
  {
    date: '2026-10-28', title: 'USB cameras recover faster after a drop-out, and laptops hear about updates sooner', for: ['website', 'app'], app: '1.0.22',
    items: [
      'If a USB camera (Canon, Nikon or Sony) stops answering or is unplugged, the booth now notices within a few seconds and reconnects by itself, instead of leaving a frozen picture on screen for up to 20 seconds. \u201cReconnecting\u201d shows meanwhile.',
      'The booth now keeps a short camera log. If a camera keeps dropping out, open the Camera menu, tap \u201cCopy camera log\u201d and send it to us.',
      'The laptop app now checks for a new version every few minutes instead of every few hours.'
    ]
  },
  {
    date: '2026-10-28', title: 'Fix: \u201cTap to start\u201d sometimes stopped responding', for: ['website', 'app'], app: '1.0.21',
    items: [
      'The welcome screen no longer comes back while the camera is still being opened, and a tap during that time now says \u201cGetting the camera ready\u201d instead of doing nothing.',
      'If a start gets stuck for more than a minute and a half, or a session breaks halfway, the booth unlocks itself and returns to the welcome screen so guests can tap again.'
    ]
  },
  {
    date: '2026-10-28', title: 'Sony photos save straight to the computer, and a stuck camera no longer freezes the booth', for: ['website', 'app'], app: '1.0.20',
    items: [
      'Sony cameras now send each photo straight to the computer instead of writing it to the memory card first, so no memory card is needed and shots should save sooner.',
      'If a USB camera stops answering after a shot, the booth now gives up after a minute, uses the live view frame for that photo and carries on, instead of freezing.'
    ]
  },
  {
    date: '2026-10-28', title: 'Sony cameras over USB, and easier camera setup on Mac', for: ['website', 'app', 'helper'], app: '1.0.19', helper: '1.1.10',
    items: [
      'Sony Alpha cameras (built for the A7 III) can now be used over USB on Windows, in the laptop app or through the Print Helper 1.1.9 or newer: live view comes from the camera and every shot fires the real shutter, so the camera\u2019s own photo settings and flash apply.',
      'On the camera set USB Connection to PC Remote (MENU > Setup > USB), use JPEG, plug it in, then pick \u201cNikon / Canon / Sony camera over USB\u201d in the Camera menu. It reconnects by itself after that. This is the first Sony release: if your model does not connect, the booth shows what to check.',
      'Mac laptop app: the app now lets go of a camera that macOS grabbed (\u201cAnother app is using the camera\u201d) by itself and connects when you plug the camera in.',
      'Mac in Chrome: the Print Helper 1.1.10 does the same, so the booth can open a Sony, Canon or Nikon over USB without quitting Photos or Image Capture by hand.'
    ]
  },
  {
    date: '2026-10-28', title: 'Android tablet app \u2014 true offline kiosk mode', for: ['android'], android: '1.0.2',
    items: [
      'The Android tablet APK (v1.0.2) now opens and runs fully offline \u2014 no internet connection is required at the venue.',
      'The booth page is bundled inside the app; if the device has no network when opened, it automatically loads the local copy instead of showing a \u201cWeb page not available\u201d error.',
      'Bluetooth thermal printing and all booth features (GIF mode, retakes, lock screen) continue to work completely offline.',
      'You only need Wi-Fi or a hotspot once \u2014 to unlock a rental code before the event.',
    ]
  },
  {
    date: '2026-10-27', title: 'GIF mode in the offline laptop app', for: ['app'], app: '1.0.16',
    items: [
      'When GIF mode is switched on in the admin panel for a code, the offline laptop app now shows a "Take GIF" chip in Photo Session alongside the regular photo mode.',
      'The app captures a short burst of frames and stitches them into an animated GIF, saved next to the regular photos in your backup folder.',
      'A GIF gallery tab appears in My Events so guests can browse and download their GIFs, just like photos.'
    ]
  },
  {
    date: '2026-10-27', title: 'Reprint a photo and safer app updates', for: ['website', 'app'], app: '1.0.15',
    items: [
      'Open a photo in either gallery and choose Print photo to print that single image again.',
      'The laptop app now handles installer download and file errors without an uncaught main-process stream error.'
    ]
  },
  {
    date: '2026-10-27', title: 'Quicker event sharing and booth controls', for: ['website', 'app'], app: '1.0.14',
    items: [
      'Open the All photos event gallery QR from the Photo Session dock, or show it on the guest screen while the booth is idle.',
      'Save or change the booth PIN in Setup, then lock the booth from the Photo Session dock when guests are ready.',
      'Get Ready now has a larger Cancel button beside Start, or below the smile / wave cue in hands-free mode.',
    ]
  },
  {
    date: '2026-10-27', title: 'A clearer downloads page', for: ['website'],
    items: [
      'The downloads page now highlights a desktop installer for your device and includes clearer setup guidance for Windows, Mac, and Print Helper.'
    ]
  },
  {
    date: '2026-10-27', title: 'Open Mac printer settings', for: ['app'], app: '1.0.13',
    items: [
      'The desktop app now opens macOS Printers & Scanners for the selected printer instead of showing raw numeric driver option values.'
    ]
  },
  {
    date: '2026-10-27', title: 'Open printer settings from the web booth', for: ['website', 'helper'], helper: '1.1.7',
    items: [
      'Choose a printer in the web booth and open its Windows printer preferences or Mac Printers & Scanners settings through the Print Helper.'
    ]
  },
  {
    date: '2026-10-27', title: 'A clearer printer setup', for: ['website', 'app'], app: '1.0.12',
    items: [
      'Choose a printer and open its settings before printing in the laptop app.',
      'The web booth now explains the difference between choosing a print route and turning on automatic printing, with a checklist for browser printing, Print Helper, and the laptop print station.'
    ]
  },
  {
    date: '2026-10-27', title: 'Printer setup and sharing improvements', for: ['website', 'app'], app: '1.0.11',
    items: [
      'Laptop app: configure paper type and print quality from the selected printer’s installed driver. Save the settings once and later booth prints reuse them; Windows opens the printer preferences, while Mac shows the available driver options.',
      'Laptop app: the All photos QR is available during offline sessions and opens the event gallery over the booth Wi-Fi; each photo QR appears when that photo is ready.',
      'Website: clearer guest QR sharing and improved GIF capture quality and gallery browsing.'
    ]
  },
  {
    date: '2026-10-26', title: 'Expanded macOS support (Big Sur 11+ & Monterey 12.7+)', for: ['app'], app: '1.0.10',
    items: [
      'Expanded macOS compatibility: the offline app now supports macOS 11 (Big Sur) and macOS 12 (Monterey 12.7+) in addition to Ventura, Sonoma, and Sequoia.',
      'Universal Mac compatibility: packages both Apple Silicon (M1/M2/M3/M4) and Intel x64 architectures.'
    ]
  },
  {
    date: '2026-10-26', title: 'Custom frame naming and layout improvements', for: ['website', 'app'], app: '1.0.9',
    items: [
      'Custom frame names: give any uploaded frame a custom name (e.g. "Blue Teddy") directly from the frame settings panel, making it easy to identify frames in multi-frame layouts.',
      'Saved layout persistence: frame names are automatically saved with your layout snapshots, restored when loading designs, and preserved across export and import.',
      'UI enhancements: frame labels throughout the editor and sheet view now reflect your custom frame names.'
    ]
  },
  {
    date: '2026-10-25', title: 'Full-screen camera viewfinder & vertical filter options', for: ['website', 'app'], app: '1.0.8',
    items: [
      'Full-screen viewfinder: the live camera now fills the screen from top to bottom on the web as well as desktop, eliminating wide letterboxing during photo sessions.',
      'Vertical filters: filter options on the Get ready screen are now docked vertically in the bottom-right corner, keeping the Start button clean, centered, and completely unobstructed.'
    ]
  },
  {
    date: '2026-10-25', title: 'Step reorder: Share before Session', for: ['website', 'app'], app: '1.0.7',
    items: [
      'Setup steps reordered: Share is now Step 5 and Session is Step 6, so you set up your photo folder and sharing options before starting the booth session.',
      'Updated Step 5 and Step 6 summaries, folder validation, and navigation shortcuts.',
      'Updated About Us slides showcase.'
    ]
  },
  {
    date: '2026-10-24', title: 'Frame settings and photo spots right under your frame', for: ['website', 'app'], app: '1.0.6',
    items: [
      'Adding your own frame: the frame settings, Edit photo spots tools and collage sheet options now appear directly below your frame card instead of far down in the preview area.',
      '"Your frames" moves to the top of the Layout step when you upload a frame, so you see your frame and its editing tools first — no scrolling past preset layouts.',
      'Mobile: tapping "Edit photo spots" on small screens now docks the live canvas preview so you can see spot changes in real time.',
      'A "Preview" quick-toggle button on the frame toolbar lets you show or hide the live preview with one tap.',
      'Clicks inside the editing controls no longer accidentally re-select a layout card.'
    ]
  },
  {
    date: '2026-10-24', title: 'Your logo in Photo Session, and a wider camera view', for: ['website', 'app'], app: '1.0.5',
    items: [
      'The top-left logo (Setup → 5 Session → Your logo) now also shows at the top of Photo Session, on laptops and tablets. Setup keeps the photobooth4u logo.',
      'The bottom-left bar has Camera, Printer and Backup folder, with a small “Powered by photobooth4u” under them. Tap Backup folder to see where photos save, allow saving again, or change the folder.',
      'The camera view now uses the full width (the Backup folder card is gone from the right).',
      'Guest screen: between guests the welcome picture fills its box, matching the preview in Setup.'
    ]
  },
  {
    date: '2026-10-24', title: 'Save my design works in the laptop app', for: ['app', 'website'], app: '1.0.4',
    items: [
      'Save my design (Setup → 1 Design) now opens a box to name your design, in the laptop app too, where it didn’t open before.'
    ]
  },
  {
    date: '2026-10-24', title: 'Easier start for guests', for: ['website', 'app'], app: '1.0.3',
    items: [
      'Choose your layout: no layout is picked until the guest taps one, and there’s no Start button on that screen.',
      'Smile or Wave to start: the Get ready screen says “Smile to start” or “Wave to start” instead of showing a Start button. Tapping the screen still works.'
    ]
  },
  {
    date: '2026-10-24', title: 'Your logo on the guest screen', for: ['website', 'app'], app: '1.0.2',
    items: [
      'Setup → 5 Session → Your logo: a corner logo in place of the photobooth4u logo on the guest screen, and a logo on the welcome picture between guests.',
      'Each logo can be its own picture. Tap it in the preview to drag it anywhere and resize it with the round handle.',
      'A small “Powered by photobooth4u” shows under the event date. The start screen keeps the photobooth4u logo.'
    ]
  },
  {
    date: '2026-10-24', title: 'Prints on the right paper size', for: ['helper', 'app'], helper: '1.1.6', app: '1.0.2',
    items: [
      'Prints now tell the printer the paper size picked in the booth (for example 4R / 4×6 instead of the printer’s default A4), borderless when the printer has it.',
      'If the printer has no matching paper size, the printer checklist says so before you print.',
      'A printer already set to the right size keeps its own settings (like 2×6 cutting).'
    ]
  },
  {
    date: '2026-10-24', title: 'The laptop app updates itself', for: ['app'], app: '1.0.2',
    items: [
      'Windows: new versions download in the background; Setup then asks “Restart now” or “Later” (it installs when you close the app).',
      'Mac: Setup says when a new version is out; tap Download, then drag photobooth4u into Applications.',
      'Never during a guest session. Laptops on 1.0.1 or older update by hand once (photobooth4u.netlify.app/app/).'
    ]
  },
  {
    date: '2026-10-23', title: 'Tilt handle, photo layers and your own sounds', for: ['website', 'app'], app: '1.0.1',
    items: [
      'Edit photo spots: drag the round ↻ button under a box to tilt it. The angle shows while you turn it.',
      'Bring to front / Send to back: choose which photo is on top where two photo spots overlap.',
      'Upload your own shutter sound and countdown beep (Setup → 5 Session → Light, sound and start).',
      'New “What’s new” page, and laptop app downloads at photobooth4u.netlify.app/app/.'
    ]
  },
  {
    date: '2026-10-23', title: 'Canon EOS cameras on Windows', for: ['helper', 'app'], helper: '1.1.5', app: '1.0.1',
    items: [
      'Canon EOS cameras (DSLR, M and R) now work on Windows, like Nikon: live view and the real shutter, so the flash fires.',
      'Older Canons (60D, 70D, 600D…): turn on “Live View shoot” in the camera’s menu.',
      'The Windows camera test (/camera-test/windows/) shows each step as OK or NO, so it’s easy to see what to fix.'
    ]
  },
  {
    date: '2026-10-23', title: 'New packages and step-by-step guides', for: ['website'],
    items: [
      'Packages: Tablet Booth, Laptop Booth, Lifetime Online, Lifetime Offline, and Lifetime Online + Offline.',
      'Laptop, Tablet and Offline app guides (PDF) on the About Us page.'
    ]
  },
  {
    date: '2026-10-23', title: 'Simpler Layout step', for: ['website', 'app'],
    items: [
      'Layouts are grouped (your frames, strips, 4R, landscape, receipt). Tick the ones guests can choose from, right on the cards.',
      'Ready designs ask whether to keep your layout or use the design’s own.'
    ]
  },
  {
    date: '2026-10-23', title: 'Receipt printer layouts', for: ['website', 'helper'], helper: '1.1.4',
    items: [
      '80 mm and 58 mm receipt strips (black & white or colour) for thermal receipt printers.',
      'Print Helper 1.1.4 prints receipts at the roll’s full width.'
    ]
  },
  {
    date: '2026-10-23', title: 'The laptop app for Windows & Mac', for: ['app'], app: '1.0.0',
    items: [
      'The full booth as an app: works with no internet at the venue.',
      'Photos save on the laptop; guests scan a QR over the booth Wi-Fi to save their photo.',
      'Printing and the Windows camera are built in (no Print Helper needed).'
    ]
  },
  {
    date: '2026-10-22', title: 'Guest payments and the print station', for: ['website'],
    items: [
      'Guests pay per session with GCash / Maya QR through your own PayMongo, or with vouchers you sell.',
      'Laptop print station: tablets send prints to a laptop with the printer, no pop-up.'
    ]
  }
];
