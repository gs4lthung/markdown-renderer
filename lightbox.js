// Diagram and image lightboxes. Both are self-contained IIFEs that only
// query the DOM directly (Mermaid SVGs, <img> tags) — no dependency on
// parser.js or diagram-math.js, so load order relative to them doesn't matter.
'use strict';

// ── Diagram Lightbox ─────────────────────────────────────────────────────────

(function initDiagramLightbox() {
  let lightbox = null;
  let zoom = 1;
  let svgClone = null;

  // Drag-to-pan state
  let panX = 0, panY = 0;
  let isPanning = false;
  let panPointerStartX = 0, panPointerStartY = 0;
  let panDownClientX = 0, panDownClientY = 0;
  let panMoved = false;
  let suppressNextClose = false;

  function applyTransform() {
    if (svgClone) {
      svgClone.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    }
  }

  function resetView() {
    zoom = 1;
    panX = 0;
    panY = 0;
    applyTransform();
  }

  // Pointer-based drag-to-pan (works for mouse, touch and pen)
  function onPanStart(e) {
    if (!e.isPrimary || e.button > 0) return;
    e.preventDefault();
    isPanning = true;
    panMoved = false;
    panDownClientX = e.clientX;
    panDownClientY = e.clientY;
    panPointerStartX = e.clientX - panX;
    panPointerStartY = e.clientY - panY;
    svgClone.classList.add('panning');
    try { svgClone.setPointerCapture(e.pointerId); } catch (_) {}
  }

  function onPanMove(e) {
    if (!isPanning) return;
    panX = e.clientX - panPointerStartX;
    panY = e.clientY - panPointerStartY;
    if (!panMoved &&
        Math.hypot(e.clientX - panDownClientX, e.clientY - panDownClientY) > 3) {
      panMoved = true;
    }
    applyTransform();
  }

  function onPanEnd(e) {
    if (!isPanning) return;
    isPanning = false;
    svgClone.classList.remove('panning');
    try { svgClone.releasePointerCapture(e.pointerId); } catch (_) {}
    if (panMoved) suppressNextClose = true;
  }

  function openLightbox(svgEl) {
    if (lightbox) return;
    zoom = 1;
    panX = 0;
    panY = 0;
    lightbox = document.createElement('div');
    lightbox.id = 'md-diagram-lightbox';

    svgClone = svgEl.cloneNode(true);
    svgClone.removeAttribute('width');
    svgClone.removeAttribute('height');

    const controls = document.createElement('div');
    controls.id = 'md-diagram-lightbox-controls';

    const btnOut = document.createElement('button');
    btnOut.textContent = '−';
    btnOut.title = 'Zoom out';
    btnOut.addEventListener('click', e => { e.stopPropagation(); zoom = Math.max(0.25, zoom - 0.25); applyTransform(); });

    const btnReset = document.createElement('button');
    btnReset.textContent = '1×';
    btnReset.title = 'Reset view';
    btnReset.addEventListener('click', e => { e.stopPropagation(); resetView(); });

    const btnIn = document.createElement('button');
    btnIn.textContent = '+';
    btnIn.title = 'Zoom in';
    btnIn.addEventListener('click', e => { e.stopPropagation(); zoom = Math.min(4, zoom + 0.25); applyTransform(); });

    controls.append(btnOut, btnReset, btnIn);
    lightbox.append(controls, svgClone);
    document.body.appendChild(lightbox);

    // Drag-to-pan
    svgClone.addEventListener('pointerdown', onPanStart);
    svgClone.addEventListener('pointermove', onPanMove);
    svgClone.addEventListener('pointerup', onPanEnd);
    svgClone.addEventListener('pointercancel', onPanEnd);
    svgClone.addEventListener('click', e => { e.stopPropagation(); });

    document.addEventListener('keydown', onKey);
    lightbox.addEventListener('wheel', onWheel, { passive: false });
  }

  function closeLightbox() {
    if (!lightbox) return;
    lightbox.remove();
    lightbox = null;
    svgClone = null;
    isPanning = false;
    zoom = 1;
    panX = 0;
    panY = 0;
    document.removeEventListener('keydown', onKey);
  }

  function onKey(e) { if (e.key === 'Escape') closeLightbox(); }

  function onWheel(e) {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    zoom = Math.min(4, Math.max(0.25, zoom + delta));
    applyTransform();
  }

  document.addEventListener('click', e => {
    if (lightbox) {
      // A just-finished drag can surface as a click on the backdrop — swallow it
      if (suppressNextClose) {
        suppressNextClose = false;
        return;
      }
      if (e.target.closest('#md-diagram-lightbox-controls')) return;
      closeLightbox();
      return;
    }
    const wrap = e.target.closest('.mermaid-wrap');
    if (!wrap) return;
    const svg = wrap.querySelector('svg');
    if (svg) openLightbox(svg);
  });
})();

// ── Image Lightbox ─────────────────────────────────────────────────────────────

(function initImageLightbox() {
  let lightbox = null;
  let lightboxImg = null;
  let currentIndex = 0;
  let images = [];
  let zoom = 1;

  // Drag-to-pan state
  let panX = 0, panY = 0;
  let isPanning = false;
  let panPointerStartX = 0, panPointerStartY = 0;
  let panDownClientX = 0, panDownClientY = 0;
  let panMoved = false;
  let suppressNextClose = false;

  function updateImage() {
    if (!lightboxImg || currentIndex >= images.length) return;
    lightboxImg.src = images[currentIndex].src;
    lightboxImg.alt = images[currentIndex].alt || '';

    // Update counter
    const counter = document.getElementById('md-image-lightbox-counter');
    if (counter) {
      counter.textContent = `${currentIndex + 1} / ${images.length}`;
    }

    // Update single image state
    if (images.length === 1) {
      lightbox.classList.add('single-image');
    } else {
      lightbox.classList.remove('single-image');
    }
  }

  function applyTransform() {
    if (lightboxImg) {
      lightboxImg.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    }
  }

  function resetView() {
    zoom = 1;
    panX = 0;
    panY = 0;
    applyTransform();
  }

  // Pointer-based drag-to-pan (works for mouse, touch and pen)
  function onPanStart(e) {
    if (!e.isPrimary || e.button > 0) return;
    e.preventDefault();
    isPanning = true;
    panMoved = false;
    panDownClientX = e.clientX;
    panDownClientY = e.clientY;
    // Anchor so the point under the cursor stays put while dragging
    panPointerStartX = e.clientX - panX;
    panPointerStartY = e.clientY - panY;
    lightboxImg.classList.add('panning');
    try { lightboxImg.setPointerCapture(e.pointerId); } catch (_) {}
  }

  function onPanMove(e) {
    if (!isPanning) return;
    panX = e.clientX - panPointerStartX;
    panY = e.clientY - panPointerStartY;
    if (!panMoved &&
        Math.hypot(e.clientX - panDownClientX, e.clientY - panDownClientY) > 3) {
      panMoved = true;
    }
    applyTransform();
  }

  function onPanEnd(e) {
    if (!isPanning) return;
    isPanning = false;
    lightboxImg.classList.remove('panning');
    try { lightboxImg.releasePointerCapture(e.pointerId); } catch (_) {}
    // If the drag ended over the backdrop, stop that click from closing the box
    if (panMoved) suppressNextClose = true;
  }

  function openLightbox(imgEl, allImages, index) {
    if (lightbox) return;

    images = allImages;
    currentIndex = index;
    zoom = 1;
    panX = 0;
    panY = 0;

    lightbox = document.createElement('div');
    lightbox.id = 'md-image-lightbox';

    lightboxImg = document.createElement('img');
    lightboxImg.id = 'md-image-lightbox-img';
    lightboxImg.src = imgEl.src;
    lightboxImg.alt = imgEl.alt || '';

    const navPrev = document.createElement('button');
    navPrev.id = 'md-image-lightbox-nav-prev';
    navPrev.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>';
    navPrev.title = 'Previous image (Left arrow)';
    navPrev.setAttribute('aria-label', 'Previous image');
    navPrev.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); navigateImage(-1); });

    const navNext = document.createElement('button');
    navNext.id = 'md-image-lightbox-nav-next';
    navNext.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>';
    navNext.title = 'Next image (Right arrow)';
    navNext.setAttribute('aria-label', 'Next image');
    navNext.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); navigateImage(1); });

    const counter = document.createElement('div');
    counter.id = 'md-image-lightbox-counter';
    counter.textContent = `${currentIndex + 1} / ${images.length}`;

    const controls = document.createElement('div');
    controls.id = 'md-image-lightbox-controls';

    const btnOut = document.createElement('button');
    btnOut.textContent = '−';
    btnOut.title = 'Zoom out';
    btnOut.setAttribute('aria-label', 'Zoom out');
    btnOut.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); zoom = Math.max(0.5, zoom - 0.25); applyTransform(); });

    const btnReset = document.createElement('button');
    btnReset.textContent = '1×';
    btnReset.title = 'Reset view';
    btnReset.setAttribute('aria-label', 'Reset view');
    btnReset.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); resetView(); });

    const btnIn = document.createElement('button');
    btnIn.textContent = '+';
    btnIn.title = 'Zoom in';
    btnIn.setAttribute('aria-label', 'Zoom in');
    btnIn.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); zoom = Math.min(3, zoom + 0.25); applyTransform(); });

    controls.append(btnOut, btnReset, btnIn);

    lightbox.append(navPrev, navNext, lightboxImg, counter, controls);
    document.body.appendChild(lightbox);

    // Drag-to-pan
    lightboxImg.addEventListener('pointerdown', onPanStart);
    lightboxImg.addEventListener('pointermove', onPanMove);
    lightboxImg.addEventListener('pointerup', onPanEnd);
    lightboxImg.addEventListener('pointercancel', onPanEnd);
    // A drag on the image shouldn't be read as a click that closes the box
    lightboxImg.addEventListener('click', e => { e.stopPropagation(); });

    // Trigger animation
    requestAnimationFrame(() => {
      lightbox.classList.add('visible');
    });

    document.addEventListener('keydown', onKey);
    lightbox.addEventListener('wheel', onWheel, { passive: false });
  }

  function closeLightbox() {
    if (!lightbox) return;

    lightbox.classList.remove('visible');

    setTimeout(() => {
      if (lightbox) {
        lightbox.remove();
        lightbox = null;
        lightboxImg = null;
        images = [];
        currentIndex = 0;
        zoom = 1;
        panX = 0;
        panY = 0;
        isPanning = false;
        document.removeEventListener('keydown', onKey);
      }
    }, 200); // Match CSS transition
  }

  function navigateImage(direction) {
    currentIndex += direction;

    if (currentIndex < 0) {
      currentIndex = images.length - 1;
    } else if (currentIndex >= images.length) {
      currentIndex = 0;
    }

    // Reset zoom and pan when moving to another image
    updateImage();
    resetView();
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      closeLightbox();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      navigateImage(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      navigateImage(1);
    }
  }

  function onWheel(e) {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    zoom = Math.min(3, Math.max(0.5, zoom + delta));
    applyTransform();
  }

  // Attach click handler using document-level event delegation
  document.addEventListener('click', e => {
    const mdContent = document.getElementById('md-content');

    if (lightbox) {
      // A just-finished drag can surface as a click on the backdrop — swallow it
      if (suppressNextClose) {
        suppressNextClose = false;
        return;
      }
      // If clicking on controls, don't close
      if (e.target.closest('#md-image-lightbox-controls') ||
          e.target.closest('#md-image-lightbox-nav-prev') ||
          e.target.closest('#md-image-lightbox-nav-next') ||
          e.target.closest('#md-image-lightbox-img')) {
        return;
      }
      closeLightbox();
      return;
    }

    // Only handle clicks within md-content
    if (!mdContent || !mdContent.contains(e.target)) return;

    const img = e.target.closest('img');
    if (!img || img.classList.contains('img-broken')) return;

    // Don't trigger lightbox when clicking download button
    if (e.target.closest('.img-download-btn')) return;

    // Collect all images in the document - be more flexible with selector
    const allImages = [...document.querySelectorAll('.md-body img:not(.img-broken)')];
    const index = allImages.indexOf(img);

    if (index !== -1) {
      e.preventDefault();
      console.log('Opening lightbox with image', index + 1, 'of', allImages.length);
      openLightbox(img, allImages, index);
    }
  });
})();
