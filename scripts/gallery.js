const section = document.getElementById('gallery');
const byId = (id) => document.getElementById(id);
const album = byId('region-album');
const editor = byId('gallery-editor');
const viewer = byId('gallery-viewer');
const countries = new Map();
const regions = new Map();
const geometries = new Map();
let visits = new Map();
let globe;
let editable = false;
let selected = '';
let photoIndex = 0;

async function readJSON(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error('Could not load ' + url);
  return response.json();
}

function loadRegions(id) {
  if (!geometries.has(id)) {
    geometries.set(id, readJSON('data/geography/regions/' + encodeURIComponent(id) + '.json')
      .catch(error => { geometries.delete(id); throw error; }));
  }
  return geometries.get(id);
}

function showError(message) {
  byId('gallery-error').textContent = message;
  byId('gallery-error').hidden = false;
}

function openAlbum(id) {
  const region = regions.get(id);
  if (!region) return;
  selected = id;
  renderAlbum();
  album.showModal();
}

function renderVisits(manifest) {
  visits = new Map(manifest.places.map(place => [place.id, place]));
  globe?.setVisited(visits.keys());
  byId('map-key').hidden = visits.size === 0;
  if (selected) renderAlbum();
}

function renderAlbum() {
  const region = regions.get(selected);
  const photos = visits.get(selected)?.photos ?? [];
  byId('album-country').textContent = countries.get(region.country).name;
  byId('album-name').textContent = region.name;
  byId('album-status').textContent = photos.length
    ? photos.length + (photos.length === 1 ? ' photograph' : ' photographs')
    : 'No photographs from this region yet.';
  const grid = byId('album-photos');
  grid.replaceChildren();
  photos.forEach((photo, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', 'Open photograph ' + (i + 1) + ' from ' + region.name);
    const img = document.createElement('img');
    img.src = photo.src;
    img.alt = photo.caption || '';
    img.loading = 'lazy';
    button.append(img);
    button.addEventListener('click', () => { showPhoto(i); viewer.showModal(); });
    grid.append(button);
  });
  editor.reset();
  editor.hidden = !editable;
  editor.querySelector('[type=submit]').textContent = visits.has(selected) ? 'Save changes' : 'Mark as visited';
  byId('gallery-unvisit').hidden = !visits.has(selected);
  byId('editor-status').textContent = '';
}

function showPhoto(i) {
  const photos = visits.get(selected).photos;
  photoIndex = i;
  byId('photo-full').src = photos[i].src;
  byId('photo-full').alt = photos[i].caption || 'Photograph from ' + regions.get(selected).name;
  byId('photo-caption').textContent = photos[i].caption || '';
  byId('photo-count').textContent = (i + 1) + ' / ' + photos.length;
  byId('photo-prev').disabled = i === 0;
  byId('photo-next').disabled = i === photos.length - 1;
}

byId('photo-prev').onclick = () => showPhoto(photoIndex - 1);
byId('photo-next').onclick = () => showPhoto(photoIndex + 1);
byId('album-close').onclick = () => album.close();
byId('photo-close').onclick = () => viewer.close();
viewer.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft' && !byId('photo-prev').disabled) byId('photo-prev').click();
  if (event.key === 'ArrowRight' && !byId('photo-next').disabled) byId('photo-next').click();
});

async function editVisit(action) {
  if (!editable || !selected || editor.getAttribute('aria-busy') === 'true') return;
  const id = selected;
  const data = new FormData();
  data.append('id', id);
  if (action === 'visit') {
    for (const file of editor.elements.photos.files) data.append('photos', file);
    data.append('caption', editor.elements.caption.value.trim());
  }
  editor.setAttribute('aria-busy', 'true');
  byId('editor-status').textContent = 'Saving…';
  try {
    const response = await fetch('/__gallery/' + action, { method: 'POST', body: data });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Save failed.');
    renderVisits(result);
    if (id === selected) byId('editor-status').textContent = 'Saved to the local gallery.';
  } catch (error) {
    byId('editor-status').textContent = error.message;
  } finally {
    editor.removeAttribute('aria-busy');
  }
}

editor.addEventListener('submit', event => { event.preventDefault(); editVisit('visit'); });
byId('gallery-unvisit').onclick = () => {
  if (window.confirm('Remove ' + regions.get(selected).name + ' from visited places? The photo files will stay on disk.')) editVisit('unvisit');
};

async function startGallery() {
  try {
    const [index, manifest] = await Promise.all([
      readJSON('data/geography/index.json'), readJSON('gallery/places.json', { cache: 'no-store' })
    ]);
    for (const country of index.countries) {
      countries.set(country.id, country);
      for (const region of country.regions) regions.set(region.id, { ...region, country: country.id });
    }
    renderVisits(manifest);

    if (location.hostname === '127.0.0.1' && new URLSearchParams(location.search).get('edit') === '1') {
      try {
        editable = (await readJSON('/__gallery/session')).editable === true;
        if (editable) byId('gallery-map-help').textContent = 'Drag to rotate. Zoom in and select a region to mark a visit or add photographs.';
      } catch {
        showError('Start the local gallery editor to save changes here.');
      }
    }
    try {
      const [{ createGlobe }, boundaries] = await Promise.all([
        import('./globe.js'), readJSON('data/geography/countries.json')
      ]);
      globe = createGlobe(byId('gallery-globe'), {
        countries: boundaries, index, loadRegions, visited: visits.keys(),
        onSelect: feature => openAlbum(feature.id),
        onChange: ({zoom, minZoom, maxZoom}) => {
          byId('map-minus').disabled = zoom <= minZoom;
          byId('map-plus').disabled = zoom >= maxZoom;
        },
        onError: () => showError('Some regional boundaries could not be loaded. Refresh the page to try again.')
      });
      byId('map-minus').onclick = () => globe.zoomBy(1 / 1.6);
      byId('map-plus').onclick = () => globe.zoomBy(1.6);
      byId('map-reset').onclick = () => globe.reset();
      byId('map-reset').disabled = false;
    } catch {
      showError('The globe could not be displayed. Refresh the page to try again.');
    }
  } catch {
    byId('album-status').textContent = '';
    showError('The gallery could not be loaded. Please refresh to try again.');
  }
}

if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); startGallery(); }
  }, {rootMargin: '350px'});
  observer.observe(section);
} else {
  startGallery();
}
