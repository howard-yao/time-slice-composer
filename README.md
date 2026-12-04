# Time Slice Composer

Take a series of photos from the same spot (say, one every few minutes from sunset into the night), **align them automatically** in the browser, then cut them along a **projectable, rotatable pattern** and blend them into a single time-slice image or a looping GIF.

Pure front end: no backend, no build step required, and your photos never leave your machine.

**Live demo:** https://howard-yao.github.io/time-slice-composer/

![Screenshot](docs/screenshot.png)

## Features

- **Auto-alignment**: each photo is turned into a gradient image, then a coarse-to-fine normalized cross-correlation (NCC) search over an image pyramid finds the per-frame shift, and the black borders left after alignment are cropped. Gradients are used instead of brightness because day and night shots differ hugely in brightness while edges barely change.
- **Frames from video**: pick (or drop in) a video, set a start, an end and a frame count, and evenly spaced JPEG frames are extracted and treated just like photos. The browser has to be able to decode the video; convert HEVC `.mov` files to H.264 MP4 first.
- **Slice patterns**: concentric rectangles, concentric circles, stripes, wedges and a grid. The grid can be ordered row by row, snake, column by column, diagonal, rings (outside in) or random. Slice count, center, angle and edge feather are adjustable, and time can be reversed.
- **2D projection**: the pattern is drawn on a flat plane, which is rotated (roll / pitch / yaw) in 3D and projected back with perspective. A grid can look tilted, lie flat as a floor or stand up as a side wall. Or switch to “Corners” tool and pull the four corners into any perspective.
- **Outside the plane**: areas the projected plane doesn't cover can mirror, repeat or clamp to the first/last photo.
- **Mask**: areas you paint with the brush are not sliced and come entirely from one photo of your choice — e.g. take every building from the night shot and slice only the sky.
- **Playback & GIF**: each step moves every slice on to the next photo, so time ripples outward (or inward) ring by ring. Loop as ping-pong (seamless) or wrap-around, with optional smooth transitions between steps, and export a looping GIF (built-in encoder, no dependencies).
- **Full-resolution export**: on export every original is decoded again and re-composited, producing a JPEG or PNG at full resolution. If playback is paused on a step, that step is what gets exported.

## Usage

Online: https://howard-yao.github.io/time-slice-composer/

Running locally:

```bash
# Option 1: single-file build (just double-click)
dist/time-slice.html

# Option 2: dev version (ES modules, needs a local server)
python3 -m http.server 8000      # then open http://localhost:8000
```

On Windows you can double-click `start.bat` instead of option 2; it starts the server with whichever of `py`, `python` or `npx serve` it finds.

Shooting tips: use a tripod; lock or set exposure and white balance manually; around sunset, shoot every 3–5 minutes for 10–40 frames in total.

## Deploying to GitHub Pages

1. Push this folder to the `main` branch of a repository.
2. In the repository's **Settings → Pages**, set **Source** to **GitHub Actions**.
3. From then on, every push runs `.github/workflows/pages.yml`, which runs the tests, builds the single-file version and publishes it.

## Project structure

```
index.html              UI
style.css               Styles
src/
  main.js               State, interaction, preview rendering, playback, export
  align.js              Auto-alignment (gradient pyramid + NCC)
  slicer.js             Slicing: pixel → pattern space → slice index → photo index; animation loop
  projection.js         Homographies, parametric 3D projection
  gif.js                GIF encoder (median-cut quantization + dithering + LZW)
  demo.js               Procedurally generated demo material
test/*.test.mjs         Unit tests for projection, slicing, animation loops and GIF encoding (node --test)
scripts/build-single.mjs  Bundles everything into dist/time-slice.html
start.bat               Windows: start a local server
```

## How it works

For every output pixel `(x, y)`:

1. Map it back to pattern space with the inverse homography of the projection, giving `(u, v)`. The projected plane is the unit square in pattern space.
2. Evaluate `t = pattern(u, v)`. For concentric rectangles that is the relative distance to the center; for stripes, the projected length along a direction.
3. `floor(t × slices)` gives the slice index, which is spread evenly across the photos. With feathering, pixels near a boundary blend the two neighbouring photos.

Playback shifts the slice → photo mapping by one photo per step, so the whole pattern of time moves outward (or inward).

To add a new pattern, add a function returning `t` to `PATTERNS` in `src/slicer.js`.

## Limitations and ideas

- Alignment only corrects **translation**. Hand-held shots also rotate or change perspective between frames; that needs feature points (ORB/AKAZE) and RANSAC to estimate a homography, e.g. with OpenCV.js.
- Hard edges after projection aren't anti-aliased. Add a little feather, or export large and downscale.
- Browsers may not decode HEIC; convert to JPEG first.
- GIFs are limited to 256 colours per frame and can get large; MP4/WebM export would be smaller and look better.

## Development

```bash
npm test          # run unit tests
npm run build     # regenerate dist/time-slice.html
```

MIT License
