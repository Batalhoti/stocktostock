import { drawerRow, el } from './ui.js';
import { fitsDrawer, overlaps } from './drawer-layout.js';

export function enableDrag(grid, scroller, location, pots, onMove, onSwapBlocked) {
  const [preview, exchangePreview] = Array.from({ length: 2 }, () => {
    const footprint = el('span', 'drop-preview');
    footprint.hidden = true;
    footprint.setAttribute('aria-hidden', 'true');
    grid.append(footprint);
    return footprint;
  });
  const rows = location.rows_count;
  const byId = new Map(pots.map((pot) => [pot.id, pot]));
  const styles = getComputedStyle(grid);
  const gap = Number.parseFloat(styles.columnGap);
  const axis = Number.parseFloat(styles.gridTemplateColumns);
  const step = Number.parseFloat(styles.getPropertyValue('--cell-size')) + gap;
  const header = document.querySelector('.topbar');
  let drag;
  let suppressClick = false;
  let pending = false;

  function pointCell({ clientX, clientY }) {
    const box = grid.getBoundingClientRect();
    return { x: Math.floor((clientX - box.left - axis - gap) / step),
      y: rows - 1 - Math.floor((clientY - box.top) / step) };
  }

  function showDestination(point) {
    const area = scroller.getBoundingClientRect();
    const visibleTop = Math.max(area.top, header?.getBoundingClientRect().bottom ?? 0);
    const inside = point.clientX >= area.left && point.clientX < area.right
      && point.clientY >= visibleTop && point.clientY < area.bottom;
    const { pot, offsetX, offsetY } = drag;
    const hovered = inside ? document.elementFromPoint(point.clientX, point.clientY)?.closest('[data-draggable]') : null;
    const other = hovered && grid.contains(hovered) && hovered !== drag.source ? byId.get(Number(hovered.dataset.pot)) : null;
    const cell = pointCell(point);
    const target = { ...pot, x: other?.x ?? cell.x - offsetX, y: other?.y ?? cell.y - offsetY };
    const exchange = other && { ...other, x: pot.x, y: pot.y };
    const fits = inside && fitsDrawer(target, location);
    const blocked = (candidate) => pots.some((item) => item.id !== pot.id && item.id !== other?.id && overlaps(candidate, item));
    const valid = fits && !blocked(target) && (!exchange ||
      (fitsDrawer(exchange, location) && !overlaps(target, exchange) && !blocked(exchange)));
    showFootprint(preview, fits ? target : other, valid, Boolean(other));
    showFootprint(exchangePreview, valid ? exchange : null, true, true);
    return { x: target.x, y: target.y, valid, swapWith: other };
  }

  function showFootprint(node, rect, valid, exchanging) {
    node.hidden = !rect;
    if (!rect) return;
    node.style.gridColumn = `${rect.x + 2} / span ${rect.width}`;
    node.style.gridRow = `${drawerRow(rows, rect.y, rect.depth)} / span ${rect.depth}`;
    node.dataset.valid = String(valid);
    node.toggleAttribute('data-swap', exchanging);
  }

  function stop() {
    if (!drag) return;
    const { source, pointerId, ghost, frame } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId);
    source.removeAttribute('data-drag-source');
    ghost?.remove();
    preview.hidden = true;
    exchangePreview.hidden = true;
  }

  function scrollAtEdge() {
    if (!drag?.ghost) return;
    if (!grid.isConnected) { stop(); return; }
    const area = scroller.getBoundingClientRect();
    const viewportTop = header?.getBoundingClientRect().bottom ?? 0;
    const viewportBottom = document.documentElement.clientHeight;
    const { clientX, clientY } = drag.point;
    const speed = (point, start, end) => {
      const margin = Math.min(38, (end - start) / 3);
      if (point < start + margin) return -Math.ceil((start + margin - point) / 4);
      if (point > end - margin) return Math.ceil((point - end + margin) / 4);
      return 0;
    };
    if (clientX >= area.left && clientX <= area.right &&
        clientY >= Math.max(area.top, viewportTop) && clientY <= Math.min(area.bottom, viewportBottom)) {
      const { scrollLeft } = scroller;
      const scrollY = window.scrollY;
      scroller.scrollBy(speed(clientX, area.left, area.right), 0);
      window.scrollBy(0, speed(clientY, viewportTop, viewportBottom));
      if (scrollLeft !== scroller.scrollLeft || scrollY !== window.scrollY) showDestination(drag.point);
    }
    drag.frame = requestAnimationFrame(scrollAtEdge);
  }

  grid.addEventListener('pointerdown', (event) => {
    suppressClick = false;
    const source = event.target.closest('[data-draggable]');
    if (!source || pending || event.button !== 0 || !event.isPrimary) return;
    const pot = byId.get(Number(source.dataset.pot));
    const point = pointCell(event);
    drag = { source, pot, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      offsetX: point.x - pot.x, offsetY: point.y - pot.y };
    source.setPointerCapture(event.pointerId);
  });
  grid.addEventListener('pointermove', (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const x = event.clientX - drag.startX;
    const y = event.clientY - drag.startY;
    drag.point = { clientX: event.clientX, clientY: event.clientY };
    if (!drag.ghost) {
      if (Math.hypot(x, y) < 5) return;
      const box = drag.source.getBoundingClientRect();
      const ghost = drag.source.cloneNode(true);
      ghost.removeAttribute('data-pot');
      ghost.removeAttribute('data-draggable');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.tabIndex = -1;
      ghost.classList.add('drag-ghost');
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      document.body.append(ghost);
      drag.ghost = ghost;
      drag.source.setAttribute('data-drag-source', '');
      drag.frame = requestAnimationFrame(scrollAtEdge);
    }
    drag.ghost.style.transform = `translate3d(${x}px,${y}px,0)`;
    showDestination(event);
  });
  grid.addEventListener('pointerup', async (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { pot, ghost } = drag;
    const target = ghost ? showDestination(event) : null;
    suppressClick = Boolean(ghost);
    stop();
    if (!target?.valid) {
      if (target?.swapWith) onSwapBlocked();
      return;
    }
    if (pot.x === target.x && pot.y === target.y) return;
    pending = true;
    try { await onMove(pot, target); }
    finally { pending = false; }
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    grid.addEventListener(type, (event) => { if (drag?.pointerId === event.pointerId) stop(); });
  }
  grid.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drag) { suppressClick = true; stop(); }
  });
  grid.addEventListener('click', (event) => {
    if (event.detail && suppressClick) { event.stopPropagation(); suppressClick = false; }
  }, true);
}
