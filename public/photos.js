import { t } from './locale.js';
import { button, el, field, iconButton, input, quiet } from './ui.js';

const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];
const jpegPrefix = 'data:image/jpeg;base64,';

function photoUrl(part) {
  return part?.photo_revision ? `/api/parts/${part.id}/photo?v=${part.photo_revision}` : '';
}

export function itemPhoto(part) {
  const src = photoUrl(part);
  return src ? Object.assign(el('img', 'item-photo'), { src, alt: t`Foto de ${part.name}`, decoding: 'async' }) : null;
}

export function photoPreview(part) {
  if (!part.photo_revision) return null;
  const preview = el('span', 'photo-preview');
  preview.setAttribute('popover', 'manual');
  const label = t`Prévia da foto de ${part.name}`;
  preview.id = `part-photo-${part.id}`;
  preview.setAttribute('aria-label', label);
  let listeners;
  const trigger = iconButton('photo', label, () => {
    if (preview.matches(':popover-open') && !trigger.matches(':focus-visible') && !trigger.matches(':hover')) hide();
    else show();
  });
  trigger.setAttribute('aria-controls', preview.id);
  trigger.setAttribute('aria-expanded', 'false');

  function hide() {
    preview.hidePopover();
    trigger.setAttribute('aria-expanded', 'false');
    listeners?.abort();
    listeners = undefined;
  }

  function show() {
    if (preview.matches(':popover-open')) return;
    if (!preview.firstChild) preview.append(itemPhoto(part));
    preview.showPopover();
    const anchor = trigger.getBoundingClientRect();
    const { width, height } = preview.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
    const top = anchor.bottom + height <= window.innerHeight - 8 ? anchor.bottom : Math.max(8, anchor.top - height);
    preview.style.left = `${left}px`;
    preview.style.top = `${top}px`;
    trigger.setAttribute('aria-expanded', 'true');
    listeners = new AbortController();
    const { signal } = listeners;
    window.addEventListener('scroll', hide, { capture: true, signal });
    window.addEventListener('resize', hide, { signal });
    document.addEventListener('pointerdown', (event) => {
      if (!trigger.contains(event.target) && !preview.contains(event.target)) hide();
    }, { signal });
  }

  trigger.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') show(); });
  trigger.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse' && !preview.contains(event.relatedTarget)) hide(); });
  preview.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse' && !trigger.contains(event.relatedTarget)) hide(); });
  trigger.addEventListener('focus', () => { if (trigger.matches(':focus-visible')) show(); });
  trigger.addEventListener('blur', hide);
  trigger.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });
  preview.addEventListener('toggle', () => { if (!preview.matches(':popover-open')) listeners?.abort(); });
  return el('span', 'part-photo-action', trigger, preview);
}

async function preparePhoto(file) {
  if (!photoTypes.includes(file.type)) throw new Error(t('Escolha uma imagem JPEG, PNG ou WebP.'));
  if (file.size > 20 * 1024 * 1024) throw new Error(t('Escolha uma imagem de até 20 MB.'));
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error(t('Não foi possível abrir esta imagem.')); });
  const canvas = el('canvas');
  const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  try {
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL('image/jpeg', 0.84);
    if (image.startsWith(jpegPrefix)) return image;
    throw new Error(t('Não foi possível preparar esta foto.'));
  } finally {
    bitmap.close();
  }
}

export function photoField(part) {
  const upload = input('', { type: 'file', accept: photoTypes.join(',') });
  const preview = Object.assign(el('img', 'item-photo'), { alt: t('Prévia da foto'), hidden: true });
  const status = quiet('');
  status.setAttribute('role', 'status');
  status.hidden = true;
  let photo;
  let selection = 0;
  const remove = button(t('Remover foto'), () => {
    selection++;
    photo = null;
    upload.value = '';
    upload.setCustomValidity('');
    feedback('');
    showPreview('');
  }, 'danger');

  function feedback(message, error = false) {
    status.textContent = message;
    status.hidden = !message;
    status.classList.toggle('error', error);
  }

  function showPreview(src) {
    if (src) preview.src = src;
    else preview.removeAttribute('src');
    preview.hidden = !src;
    remove.hidden = !src;
  }

  showPreview(photoUrl(part));
  upload.addEventListener('change', async () => {
    const file = upload.files[0];
    if (!file) return;
    const current = ++selection;
    const preparing = t('Preparando foto…');
    upload.setCustomValidity(preparing);
    feedback(preparing);
    remove.hidden = false;
    try {
      const src = await preparePhoto(file);
      if (current !== selection) return;
      photo = src.slice(jpegPrefix.length);
      showPreview(src);
      upload.setCustomValidity('');
      feedback('');
    } catch (error) {
      if (current !== selection) return;
      upload.setCustomValidity(error.message);
      feedback(error.message, true);
    }
  });
  return {
    element: el('div', 'stack photo-field', field(t('Foto (opcional)'), upload), preview, status, remove),
    get value() { return photo; },
  };
}
