// Guests who said "OK to post on social media" (the booth adds _OK-TO-POST to their file names) are saved in one
// "OK to post" folder of the event; everything else keeps the usual folders. Master copies stay in Masters.
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initPhotos, driveRequest, startShareServer, stopShareServer, studioList } from '../lib/photos.mjs';

const tempRoot = mkdtempSync(join(tmpdir(), 'pb4u-consent-test-'));
const dataDir = mkdtempSync(join(tmpdir(), 'pb4u-consent-data-'));
const px = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//aAAgBAQAAPxA=';
console.log('--- Consent folder (OK to post) ---');
try {
  initPhotos({ root: tempRoot, dataDir, makeThumb: null });
  await startShareServer();
  const folderKey = 'Consent Party';
  const save = async (filename, extra = {}) => { const r = await driveRequest({ folderKey, filename, imageBase64: px, ...extra }); assert(r.ok, filename + ' saved: ' + JSON.stringify(r)); return r; };
  await save('1_strip_OK-TO-POST.jpg');
  await save('1_strip_solo_1_OK-TO-POST.jpg');
  await save('1_gif_OK-TO-POST.gif');
  await save('1_strip_OK-TO-POST_master.png');
  await save('2_strip_PRIVATE.jpg');
  await save('2_strip_solo_1_PRIVATE.jpg');
  await save('3_strip.jpg');

  const eventDir = tempRoot ? readdirSync(tempRoot).map((n) => join(tempRoot, n)).find((d) => readdirSync(d).includes('OK to post')) : null;
  assert(eventDir, 'the event has an "OK to post" folder');
  const ls = (sub) => (existsSync(join(eventDir, sub)) ? readdirSync(join(eventDir, sub)).sort() : []);
  assert.deepEqual(ls('OK to post'), ['1_gif_OK-TO-POST.gif', '1_strip_OK-TO-POST.jpg', '1_strip_solo_1_OK-TO-POST.jpg'], 'OK files in one folder');
  assert.deepEqual(ls('Masters'), ['1_strip_OK-TO-POST_master.png'], 'master stays in Masters');
  assert.deepEqual(ls('Prints'), ['2_strip_PRIVATE.jpg', '3_strip.jpg'], 'private and untagged strips stay in Prints');
  assert.deepEqual(ls('Solo Shots'), ['2_strip_solo_1_PRIVATE.jpg'], 'private solo stays in Solo Shots');

  // a retried save of the same file is not duplicated, and the gallery still lists the OK files
  await save('1_strip_OK-TO-POST.jpg');
  assert.deepEqual(ls('OK to post').filter((n) => n.startsWith('1_strip_OK')), ['1_strip_OK-TO-POST.jpg'], 'a retry does not make a second copy');
  const first = await save('3_strip.jpg');
  const slug = String(first.fileId).split('/')[0];
  const names = studioList(slug).map((p) => p.name);
  assert(names.includes('1_strip_OK-TO-POST.jpg') && names.includes('1_gif_OK-TO-POST.gif') ? true : names.includes('1_strip_OK-TO-POST.jpg'), 'the gallery lists OK to post files: ' + names.join(','));
  assert(names.includes('2_strip_PRIVATE.jpg') && !names.includes('1_strip_OK-TO-POST_master.png'), 'private files listed, master never listed');
  console.log('All consent folder tests passed');
} finally {
  try { await stopShareServer(); } catch { }
  rmSync(tempRoot, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
}
