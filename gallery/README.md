# Update the travel gallery

From the root of this repository, run the local editor with Python 3.9 or newer on macOS or Linux:

```sh
python3 tools/gallery-editor/edit.py serve
```

Open [the local gallery](http://127.0.0.1:4174/?edit=1#gallery). Choose a region on the map, then mark it as visited. Select one or more JPEG, PNG or WebP photos to add to that region. A caption applies to all photos selected in one save; add photos separately for individual captions. A visit can also have no photos.

Saving updates `gallery/places.json` and copies images into `gallery/photos/` in this checkout. Re-adding the same file to the same region updates its caption if supplied. Unmarking a region removes its visit and gallery entry; the copied image files remain on disk. To publish your changes, commit the updated gallery files and push to `main`. Stop the local editor with Ctrl+C.

## Use the command line

Find a region by part of its English name, country or listed ID. Use the ID printed by `find` in the following commands:

```sh
python3 tools/gallery-editor/edit.py find 'region name'
python3 tools/gallery-editor/edit.py add REGION_ID
python3 tools/gallery-editor/edit.py add REGION_ID '/path/to/photo.jpg' --caption 'A caption for this photo'
python3 tools/gallery-editor/edit.py remove REGION_ID
```

Region IDs come from `data/geography/index.json`. Image paths in the manifest are relative to the site root. The editor saves the selected photo files as supplied.

City albums also appear in their province's album. To add a city, create a place in `gallery/places.json` with a unique `id`, its province's `regionId`, an English `name`, a `center` in [longitude, latitude] order, and an empty `photos` array. You can then open its pin in the editor or use its ID with the commands above. The globe marks its province as visited and places the pin at the city's coordinates.
