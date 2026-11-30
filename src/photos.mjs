import { message } from '../public/messages.js';
import { createHash } from 'node:crypto';
import { HttpError } from './validation.mjs';

const maxPhotoBytes = 1024 * 1024;
export const maxEncodedPhotoSize = Math.ceil(maxPhotoBytes / 3) * 4;

export function savePartPhoto(db, partId, value) {
  if (value === undefined) return;
  if (value === null) {
    db.prepare('DELETE FROM part_photos WHERE part_id=?').run(partId);
    return;
  }
  if (typeof value !== 'string' || value.length > maxEncodedPhotoSize || value.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new HttpError(400, message('A foto precisa ser um JPEG válido de até 1 MB.'));
  }
  const image = Buffer.from(value, 'base64');
  if (image.length < 5 || image.length > maxPhotoBytes ||
      image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff || image.at(-2) !== 0xff || image.at(-1) !== 0xd9) {
    throw new HttpError(400, message('A foto precisa ser um JPEG válido de até 1 MB.'));
  }
  const revision = createHash('sha256').update(image).digest('hex');
  db.prepare(`INSERT INTO part_photos (part_id,image,revision) VALUES (?,?,?)
    ON CONFLICT (part_id) DO UPDATE SET image=excluded.image, revision=excluded.revision`).run(partId, image, revision);
}
